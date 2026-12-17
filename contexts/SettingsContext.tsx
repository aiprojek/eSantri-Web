
import React, { createContext, useContext, useMemo, useState, useRef, useCallback, useEffect } from 'react';
import { useLiveQuery } from "dexie-react-hooks";
import { PondokSettings, BackupModalState } from '../types';
import { db, PondokSettingsWithId } from '../db';
import { initialSettings, initialSantri } from '../data/mock';
import { logActivity as logActivityHelper, resolveActiveUsername } from '../services/logService';
import { CURRENT_PERMISSION_VERSION, migrateUserPermissions } from '../services/permissionMigrationService';
import { encryptBackupPayload } from '../utils/encryptedBackup';
import { sanitizeSettingsForExternalSync, sanitizeSettingsForPlainBackup } from '../utils/secretSanitizer';
import { triggerBlobDownload } from '../utils/blobDownload';
import { serializeObjectToJsonParts } from '../utils/chunkedJson';
import { compactAuditLogsList, DEFAULT_AUDIT_BACKUP_MAX_NON_WA } from '../utils/auditLogCompact';

export const prepareJsonBackupOutput = async (
    rawData: Record<string, any> & { settings: any[] },
    password?: string
): Promise<any> => {
    const compactedData = Array.isArray(rawData.auditLogs)
        ? {
              ...rawData,
              auditLogs: compactAuditLogsList(rawData.auditLogs, {
                  maxNonWa: DEFAULT_AUDIT_BACKUP_MAX_NON_WA,
              }),
          }
        : rawData;
    const cleanPassword = typeof password === 'string' && password.length > 0 ? password : undefined;
    if (cleanPassword) {
        return encryptBackupPayload(compactedData, cleanPassword);
    }
    return {
        ...compactedData,
        settings: Array.isArray(compactedData.settings)
            ? compactedData.settings.map((s: any) => sanitizeSettingsForPlainBackup(s))
            : compactedData.settings,
    };
};

const stableSerializeSettings = (value: unknown): string => {
    if (value === null || value === undefined) return 'null';
    if (typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) {
        return `[${value.map((item) => stableSerializeSettings(item)).join(',')}]`;
    }
    if (value instanceof Date) return JSON.stringify(value.toISOString());
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerializeSettings(obj[k])}`).join(',')}}`;
};

const normalizeSettingsWithoutCloudSyncAndMeta = (
    raw?: Partial<PondokSettingsWithId> | null
): Record<string, unknown> => {
    const base = raw || initialSettings;
    const merged: Record<string, any> = {
        ...initialSettings,
        ...base,
        psbConfig: { ...initialSettings.psbConfig, ...(base.psbConfig || {}) },
        backupConfig: { ...initialSettings.backupConfig, ...(base.backupConfig || {}) },
        aiConfig: { ...initialSettings.aiConfig, ...(base.aiConfig || {}) },
        portalConfig: { ...initialSettings.portalConfig, ...(base.portalConfig || {}) },
        perpusConfig: { ...initialSettings.perpusConfig, ...(base.perpusConfig || {}) },
        nisSettings: {
            ...initialSettings.nisSettings,
            ...(base.nisSettings || {}),
            jenjangConfig: base.nisSettings?.jenjangConfig || initialSettings.nisSettings.jenjangConfig,
        },
        jenjang: base.jenjang || [],
        kelas: base.kelas || [],
        rombel: base.rombel || [],
        tenagaPengajar: base.tenagaPengajar || [],
        mataPelajaran: base.mataPelajaran || [],
        biaya: base.biaya || [],
    };
    delete merged.id;
    delete merged.lastModified;
    delete merged.cloudSyncConfig;
    return merged;
};

export const isCloudSyncConfigOnlySettingsChange = (
    previous?: Partial<PondokSettingsWithId> | null,
    next?: Partial<PondokSettingsWithId> | null
): boolean => {
    return (
        stableSerializeSettings(normalizeSettingsWithoutCloudSyncAndMeta(previous)) ===
        stableSerializeSettings(normalizeSettingsWithoutCloudSyncAndMeta(next))
    );
};

export const hasSyncableSettingsChanged = (
    previous?: Partial<PondokSettingsWithId> | null,
    next?: Partial<PondokSettingsWithId> | null
): boolean => {
    const prevSyncable = sanitizeSettingsForExternalSync(normalizeSettingsWithoutCloudSyncAndMeta(previous));
    const nextSyncable = sanitizeSettingsForExternalSync(normalizeSettingsWithoutCloudSyncAndMeta(next));
    return stableSerializeSettings(prevSyncable) !== stableSerializeSettings(nextSyncable);
};

export const computeNextSettingsLastModified = (
    previous?: Partial<PondokSettingsWithId> | null,
    next?: Partial<PondokSettingsWithId> | null,
    nowMs: number = Date.now()
): number | undefined => {
    if (!hasSyncableSettingsChanged(previous, next)) {
        return previous?.lastModified;
    }
    return nowMs;
};

interface SaveSettingsOptions {
    skipAudit?: boolean;
    preserveLastModified?: boolean;
}

interface SettingsContextType {
    settings: PondokSettingsWithId;
    isLoading: boolean;
    backupModal: BackupModalState;
    onSaveSettings: (newSettings: PondokSettings, options?: SaveSettingsOptions) => Promise<void>;
    onUpdateSettings: (newSettings: PondokSettings, options?: SaveSettingsOptions) => Promise<void>;
    downloadBackup: (options?: { password?: string }) => Promise<void>;
    triggerBackupCheck: (forceAction?: boolean) => void;
    closeBackupModal: () => void;
    logActivity: (tableName: string, operation: 'INSERT' | 'UPDATE' | 'DELETE', recordId: string, oldData?: any, newData?: any) => Promise<void>;
}

const SettingsContext = createContext<SettingsContextType | null>(null);

export const SettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [isLoading, setIsLoading] = useState(true);
    const [backupModal, setBackupModal] = useState<BackupModalState>({ isOpen: false, reason: 'periodic' });
    const hasCheckedBackupRef = useRef(false);
    const hasMigratedPermissionsRef = useRef(false);

    // Core Data - Loaded via LiveQuery for reactivity
    const settingsList = useLiveQuery(() => db.settings.toArray(), []) || [];
    
    // DATA MIGRATION LOGIC (SELF-HEALING)
    const settings = useMemo(() => {
        const rawSettings = settingsList[0];
        if (!rawSettings) return initialSettings as PondokSettingsWithId;
        
        return {
            ...initialSettings,
            ...rawSettings,
            psbConfig: { ...initialSettings.psbConfig, ...(rawSettings.psbConfig || {}) },
            cloudSyncConfig: { ...initialSettings.cloudSyncConfig, ...(rawSettings.cloudSyncConfig || {}) },
            backupConfig: { ...initialSettings.backupConfig, ...(rawSettings.backupConfig || {}) },
            aiConfig: { ...initialSettings.aiConfig, ...(rawSettings.aiConfig || {}) },
            portalConfig: { ...initialSettings.portalConfig, ...(rawSettings.portalConfig || {}) },
            perpusConfig: { ...initialSettings.perpusConfig, ...(rawSettings.perpusConfig || {}) },
            nisSettings: { 
                ...initialSettings.nisSettings, 
                ...(rawSettings.nisSettings || {}),
                jenjangConfig: rawSettings.nisSettings?.jenjangConfig || initialSettings.nisSettings.jenjangConfig
            },
            jenjang: rawSettings.jenjang || [],
            kelas: rawSettings.kelas || [],
            rombel: rawSettings.rombel || [],
            tenagaPengajar: rawSettings.tenagaPengajar || [],
            mataPelajaran: rawSettings.mataPelajaran || [],
            biaya: rawSettings.biaya || [],
        } as PondokSettingsWithId;
    }, [settingsList]);

    // Initial Data Check
    useEffect(() => {
        const checkInit = async () => {
            // Cek apakah ini instalasi baru (Settings kosong)
            const settingsCount = await db.settings.count();
            const isSampleDeleted = localStorage.getItem('eSantriSampleDataDeleted') === 'true';

            if (settingsCount === 0 && !isSampleDeleted) {
                 // Inisialisasi Settings
                 await db.settings.put(initialSettings);
                 
                 // Inisialisasi Santri Sample jika kosong
                 const santriCount = await db.santri.count();
                 if (santriCount === 0) {
                    await db.santri.bulkAdd(initialSantri);
                 }
            }
            setIsLoading(false);
        };
        checkInit();
    }, []);

    useEffect(() => {
        if (isLoading || hasMigratedPermissionsRef.current) return;

        hasMigratedPermissionsRef.current = true;

        const migrateLegacyPermissions = async () => {
            const allUsers = await db.users.toArray();
            if (allUsers.length === 0) return;

            const migratedUsers: Array<{ id: number; username: string; reason: string }> = [];
            for (const user of allUsers) {
                const result = migrateUserPermissions(user);
                if (result.changed) {
                    await db.users.put(result.user);
                    migratedUsers.push({
                        id: user.id,
                        username: user.username,
                        reason: result.reason,
                    });
                }
            }

            if (migratedUsers.length > 0) {
                localStorage.setItem(
                    'esantri_permission_migration_report',
                    JSON.stringify({
                        timestamp: new Date().toISOString(),
                        targetVersion: CURRENT_PERMISSION_VERSION,
                        migratedCount: migratedUsers.length,
                        migratedUsers,
                    })
                );

                await logActivityHelper(
                    'UPDATE',
                    'users',
                    'permission-migration',
                    null,
                    {
                        targetVersion: CURRENT_PERMISSION_VERSION,
                        migratedCount: migratedUsers.length,
                        migratedUsers,
                    },
                    'Admin/System'
                );
            }
        };

        migrateLegacyPermissions().catch((error) => {
            console.error('Permission migration failed:', error);
        });
    }, [isLoading]);

    const logActivity = useCallback(async (tableName: string, operation: 'INSERT' | 'UPDATE' | 'DELETE', recordId: string, oldData?: any, newData?: any) => {
        // Assume context is passed or default to System if unknown. 
        // Real user info is usually injected at the AppContext level or passed here.
        await logActivityHelper(operation, tableName, recordId, oldData, newData, 'Admin/System');
    }, []);

    const onSaveSettings = useCallback(async (newSettings: PondokSettings, options?: SaveSettingsOptions) => {
        const latestDbRow = (await db.settings.toArray())[0] || null;
        const previousSettings = settingsList[0] || latestDbRow || null;
        const id = settings.id ?? latestDbRow?.id;
        const onlyCloudSyncChanged =
            isCloudSyncConfigOnlySettingsChange(previousSettings, newSettings) ||
            (latestDbRow !== null && isCloudSyncConfigOnlySettingsChange(latestDbRow, newSettings));

        if (onlyCloudSyncChanged && id !== undefined) {
            await db.settings.update(id, { cloudSyncConfig: newSettings.cloudSyncConfig });
        } else {
            const syncBase =
                latestDbRow !== null && !hasSyncableSettingsChanged(latestDbRow, newSettings)
                    ? latestDbRow
                    : previousSettings;
            const preservedBase = latestDbRow?.lastModified !== undefined ? latestDbRow : previousSettings;
            const nextLastModified = options?.preserveLastModified
                ? preservedBase?.lastModified
                : computeNextSettingsLastModified(syncBase, newSettings, Date.now());
            const { lastModified: _ignoredLastModified, ...restNewSettings } = newSettings as PondokSettingsWithId;
            const resolvedLastModified =
                nextLastModified !== undefined
                    ? nextLastModified
                    : !hasSyncableSettingsChanged(syncBase, newSettings)
                      ? latestDbRow?.lastModified
                      : undefined;
            const settingsWithId: PondokSettingsWithId = {
                ...restNewSettings,
                ...(id !== undefined ? { id } : {}),
                ...(resolvedLastModified !== undefined ? { lastModified: resolvedLastModified } : {}),
            };
            await db.settings.put(settingsWithId);
        }
        
        // Sync Firebase Custom Config to localStorage for firebase.ts
        if (newSettings.cloudSyncConfig?.firebaseApiKey && newSettings.cloudSyncConfig?.firebaseProjectId) {
            const config = {
                apiKey: newSettings.cloudSyncConfig.firebaseApiKey,
                authDomain: newSettings.cloudSyncConfig.firebaseAuthDomain,
                projectId: newSettings.cloudSyncConfig.firebaseProjectId,
                appId: newSettings.cloudSyncConfig.firebaseAppId,
                firestoreDatabaseId: newSettings.cloudSyncConfig.firebaseDatabaseId || '(default)'
            };
            localStorage.setItem('esantri_custom_firebase_config', JSON.stringify(config));
        } else {
            localStorage.removeItem('esantri_custom_firebase_config');
        }

        if (!options?.skipAudit) {
            await logActivityHelper('UPDATE', 'settings', id?.toString() || '1', previousSettings, newSettings, resolveActiveUsername());
        }
    }, [settings.id, settingsList]);

    const onUpdateSettings = onSaveSettings;

    const downloadBackup = useCallback(async (options?: { password?: string }) => {
        const [
            settingsRows,
            santriRows,
            tagihanRows,
            pembayaranRows,
            saldoSantriRows,
            transaksiSaldoRows,
            transaksiKasRows,
            chartOfAccountsRows,
            suratTemplatesRows,
            arsipSuratRows,
            pendaftarRows,
            auditLogsRows,
            usersRows,
            syncHistoryRows,
            raporRecordsRows,
            absensiRows,
            jurnalMengajarRows,
            tahfizhRows,
            bukuRows,
            sirkulasiRows,
            obatRows,
            kesehatanRecordsRows,
            bkSessionsRows,
            bukuTamuRows,
            inventarisRows,
            calendarEventsRows,
            jadwalPelajaranRows,
            arsipJadwalRows,
            jadwalUjianRows,
            payrollRecordsRows,
            piketSchedulesRows,
            produkKoperasiRows,
            transaksiKoperasiRows,
            riwayatStokRows,
            keuanganKoperasiRows,
            pendingOrdersRows,
            diskonRows,
            suppliersRows,
            pembayaranHutangRows,
            warehousesRows,
            stockTransfersRows,
            digitalAssetsRows,
        ] = await Promise.all([
            db.settings.toArray(),
            db.santri.toArray(),
            db.tagihan.toArray(),
            db.pembayaran.toArray(),
            db.saldoSantri.toArray(),
            db.transaksiSaldo.toArray(),
            db.transaksiKas.toArray(),
            db.chartOfAccounts.toArray(),
            db.suratTemplates.toArray(),
            db.arsipSurat.toArray(),
            db.pendaftar.toArray(),
            db.auditLogs.toArray(),
            db.users.toArray(),
            db.syncHistory.toArray(),
            db.raporRecords.toArray(),
            db.absensi.toArray(),
            db.jurnalMengajar.toArray(),
            db.tahfizh.toArray(),
            db.buku.toArray(),
            db.sirkulasi.toArray(),
            db.obat.toArray(),
            db.kesehatanRecords.toArray(),
            db.bkSessions.toArray(),
            db.bukuTamu.toArray(),
            db.inventaris.toArray(),
            db.calendarEvents.toArray(),
            db.jadwalPelajaran.toArray(),
            db.arsipJadwal.toArray(),
            db.jadwalUjian.toArray(),
            db.payrollRecords.toArray(),
            db.piketSchedules.toArray(),
            db.produkKoperasi.toArray(),
            db.transaksiKoperasi.toArray(),
            db.riwayatStok.toArray(),
            db.keuanganKoperasi.toArray(),
            db.pendingOrders.toArray(),
            db.diskon.toArray(),
            db.suppliers.toArray(),
            db.pembayaranHutang.toArray(),
            db.warehouses.toArray(),
            db.stockTransfers.toArray(),
            db.digitalAssets.toArray(),
        ]);

        const data = {
            settings: settingsRows,
            santri: santriRows,
            tagihan: tagihanRows,
            pembayaran: pembayaranRows,
            saldoSantri: saldoSantriRows,
            transaksiSaldo: transaksiSaldoRows,
            transaksiKas: transaksiKasRows,
            chartOfAccounts: chartOfAccountsRows,
            suratTemplates: suratTemplatesRows,
            arsipSurat: arsipSuratRows,
            pendaftar: pendaftarRows,
            auditLogs: auditLogsRows,
            users: usersRows,
            syncHistory: syncHistoryRows,
            raporRecords: raporRecordsRows,
            absensi: absensiRows,
            jurnalMengajar: jurnalMengajarRows,
            tahfizh: tahfizhRows,
            buku: bukuRows,
            sirkulasi: sirkulasiRows,
            obat: obatRows,
            kesehatanRecords: kesehatanRecordsRows,
            bkSessions: bkSessionsRows,
            bukuTamu: bukuTamuRows,
            inventaris: inventarisRows,
            calendarEvents: calendarEventsRows,
            jadwalPelajaran: jadwalPelajaranRows,
            arsipJadwal: arsipJadwalRows,
            jadwalUjian: jadwalUjianRows,
            payrollRecords: payrollRecordsRows,
            piketSchedules: piketSchedulesRows,
            produkKoperasi: produkKoperasiRows,
            transaksiKoperasi: transaksiKoperasiRows,
            riwayatStok: riwayatStokRows,
            keuanganKoperasi: keuanganKoperasiRows,
            pendingOrders: pendingOrdersRows,
            diskon: diskonRows,
            suppliers: suppliersRows,
            pembayaranHutang: pembayaranHutangRows,
            warehouses: warehousesRows,
            stockTransfers: stockTransfersRows,
            digitalAssets: digitalAssetsRows,
            
            version: '3.0',
            timestamp: new Date().toISOString(),
        };
        const backupPassword =
            options && typeof options === 'object' && 'password' in options && typeof options.password === 'string' && options.password.length > 0
                ? options.password
                : undefined;

        const outputObj = await prepareJsonBackupOutput(data, backupPassword);
        const dateStamp = new Date().toISOString().slice(0, 10);
        const fileName = backupPassword
            ? `backup_esantri_encrypted_${dateStamp}.json`
            : `backup_esantri_${dateStamp}.json`;

        const outputParts = serializeObjectToJsonParts(outputObj);
        const blob = new Blob(outputParts, { type: 'application/json' });
        triggerBlobDownload(blob, fileName);
        
        const newSettings = { ...settings, backupConfig: { ...settings.backupConfig, lastBackup: new Date().toISOString() } };
        onSaveSettings(newSettings);
    }, [settings, onSaveSettings]);

    const triggerBackupCheck = useCallback((forceAction: boolean = false) => {
        if (forceAction) { setBackupModal({ isOpen: true, reason: 'action' }); return; }
        if (hasCheckedBackupRef.current) return;
        if (!settings.backupConfig) return;
        const { lastBackup, frequency } = settings.backupConfig;
        if (frequency === 'never') return;
        const now = new Date(); const last = lastBackup ? new Date(lastBackup) : new Date(0); const diffDays = (now.getTime() - last.getTime()) / (1000 * 3600 * 24);
        if ((frequency === 'daily' && diffDays >= 1) || (frequency === 'weekly' && diffDays >= 7)) { setBackupModal({ isOpen: true, reason: 'periodic' }); hasCheckedBackupRef.current = true; }
    }, [settings.backupConfig]);

    const closeBackupModal = useCallback(() => setBackupModal(prev => ({ ...prev, isOpen: false })), []);

    const value = useMemo<SettingsContextType>(() => ({
        settings,
        isLoading,
        backupModal,
        onSaveSettings,
        onUpdateSettings,
        downloadBackup,
        triggerBackupCheck,
        closeBackupModal,
        logActivity,
    }), [settings, isLoading, backupModal, onSaveSettings, onUpdateSettings, downloadBackup, triggerBackupCheck, closeBackupModal, logActivity]);

    return (
        <SettingsContext.Provider value={value}>
            {children}
        </SettingsContext.Provider>
    );
};

export const useSettingsContext = () => {
    const context = useContext(SettingsContext);
    if (!context) throw new Error('useSettingsContext must be used within a SettingsProvider');
    return context;
};
