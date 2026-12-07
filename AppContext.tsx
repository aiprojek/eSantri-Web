
import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useLiveQuery } from "dexie-react-hooks";
import { SuratTemplate, ArsipSurat, PondokSettings, ConfirmationState, AlertState, ToastData, User } from './types';
import { db } from './db';
import { logActivity as logActivityHelper, setupGlobalAuditHooks } from './services/logService';
import { initialSantri, initialSettings } from './data/mock';
import { loadSyncService } from './utils/lazyCloudServices';
import { generateSyncSafeId } from './utils/idGenerator';
import { openExternalLinkSafe } from './services/waService';

// Import New Contexts
import { useUIActions } from './contexts/UIContext';
import { useAuthContext, LoginOptions } from './contexts/AuthContext';
import { useSettingsContext } from './contexts/SettingsContext';
import { useSantriContext } from './contexts/SantriContext';

import {
    getUnsupportedSyncProviderMessage,
    isDataSyncSupportedProvider,
    isHubSpokeProvider,
    isRealtimeProvider,
} from './services/syncProviderRegistry';
import { resolveAuditLogSyncIntervalMs } from './services/auditLogBatchUtils';

// Legacy Types Re-export (for compatibility)
export type { ToastData, ConfirmationState, AlertState, SyncStatus } from './types';
import { SyncStatus } from './types'; // Need specific import for value

const EMPTY_TOASTS: ToastData[] = [];
const STATIC_CONFIRMATION: ConfirmationState = { isOpen: false, title: '', message: '', onConfirm: () => {} };
const STATIC_ALERT: AlertState = { isOpen: false, title: '', message: '' };
const EMPTY_SURAT_TEMPLATES: SuratTemplate[] = [];
const EMPTY_ARSIP_SURAT: ArsipSurat[] = [];

interface AppContextType {
  // From SettingsContext
  isLoading: boolean;
  settings: PondokSettings;
  backupModal: any;
  onSaveSettings: (newSettings: PondokSettings) => Promise<void>;
  onUpdateSettings: (newSettings: PondokSettings) => Promise<void>;
  downloadBackup: (options?: { password?: string }) => Promise<void>;
  triggerBackupCheck: (forceAction?: boolean) => void;
  closeBackupModal: () => void;
  
  // From AuthContext
  currentUser: User | null;
  isAuthReady: boolean;
  login: (user: User, options?: LoginOptions) => void;
  logout: () => void;

  // From UIContext (actions always live; volatile state kept static here so toasts/modals never cascade)
  toasts: ToastData[];
  confirmation: ConfirmationState;
  alertModal: AlertState;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  removeToast: (id: number) => void;
  showAlert: (title: string, message: string) => void;
  hideAlert: () => void;
  showConfirmation: (title: string, message: string, onConfirm: () => void | Promise<void>, options?: any) => void;
  hideConfirmation: () => void;

  // From SantriContext
  santriFilters: any;
  setSantriFilters: React.Dispatch<React.SetStateAction<any>>;

  // Local/Legacy (Surat & Sync)
  suratTemplates: SuratTemplate[];
  arsipSuratList: ArsipSurat[];
  retainSuratData: () => () => void;
  syncStatus: SyncStatus;
  
  onSaveSuratTemplate: (template: SuratTemplate) => Promise<void>;
  onDeleteSuratTemplate: (id: number) => Promise<void>;
  onSaveArsipSurat: (surat: Omit<ArsipSurat, 'id'> & { id?: number }) => Promise<ArsipSurat>;
  onDeleteArsipSurat: (id: number) => Promise<void>;
  onDeleteSampleData: () => Promise<void>;
  onResetToSampleData: () => Promise<void>;
  isSampleDataDetected: boolean;
  triggerManualSync: (action: 'up' | 'down' | 'admin_publish', silent?: boolean) => Promise<void>;
  pendingChanges: number;
}

const AppContext = createContext<AppContextType | null>(null);

const generateUniqueId = (): number => generateSyncSafeId();
const addTimestamp = (data: any) => ({ ...data, lastModified: Date.now() });

const normalizeWhatsAppTarget = (value?: string) => {
    if (!value) return '';
    const trimmed = value.trim();
    if (!trimmed) return '';
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length >= 8) return digits;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
    return '';
};

const normalizeTelegramTarget = (value?: string) => {
    if (!value) return '';
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
    const username = trimmed.replace(/^@/, '');
    return username ? `https://t.me/${username}` : '';
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    // Consume sub-contexts
    const uiActions = useUIActions();
    const auth = useAuthContext();
    const sets = useSettingsContext();
    const santriCtx = useSantriContext();

    // Demand-activated State for Surat
    const [suratSubCount, setSuratSubCount] = useState(0);
    const isSuratActive = suratSubCount > 0;
    const retainSuratData = useCallback(() => {
        setSuratSubCount((c) => c + 1);
        return () => {
            setSuratSubCount((c) => Math.max(0, c - 1));
        };
    }, []);

    const suratTemplates = useLiveQuery(
        () => (isSuratActive ? db.suratTemplates.filter((t: SuratTemplate) => !t.deleted).toArray() : Promise.resolve(EMPTY_SURAT_TEMPLATES)),
        [isSuratActive]
    ) ?? EMPTY_SURAT_TEMPLATES;
    const arsipSuratList = useLiveQuery(
        () => (isSuratActive ? db.arsipSurat.filter((a: ArsipSurat) => !a.deleted).toArray() : Promise.resolve(EMPTY_ARSIP_SURAT)),
        [isSuratActive]
    ) ?? EMPTY_ARSIP_SURAT;

    const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
    const [pendingChanges, setPendingChanges] = useState(0);
    const autoSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pullSyncIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const cloudSyncConfig = sets.settings.cloudSyncConfig;
    const syncProvider = cloudSyncConfig?.provider;

    useEffect(() => {
        if (isHubSpokeProvider(syncProvider)) {
            let cancelled = false;
            const checkPending = async () => {
                const { getPendingChangesCount } = await loadSyncService();
                const count = await getPendingChangesCount(cloudSyncConfig!);
                if (!cancelled) {
                    setPendingChanges(count);
                }
            };
            void checkPending();
            const interval = setInterval(() => {
                void checkPending();
            }, 30000);
            return () => {
                cancelled = true;
                clearInterval(interval);
            };
        }

        if (syncProvider === 'firebase') {
            let cancelled = false;
            let unsub: (() => void) | undefined;
            const syncFbPending = async () => {
                const [{ getFirebasePendingAuditCount, ESANTRI_FB_AUDIT_PENDING_CHANGED_EVENT }, { auth: fbAuth }] = await Promise.all([
                    import('./services/firebaseRealtimeRuntime'),
                    import('./firebaseAuth'),
                ]);
                if (cancelled) return;
                const tid = cloudSyncConfig?.firebasePairedTenantId || fbAuth.currentUser?.uid || undefined;
                const update = () => {
                    if (!cancelled) {
                        setPendingChanges(getFirebasePendingAuditCount(tid));
                    }
                };
                update();
                window.addEventListener(ESANTRI_FB_AUDIT_PENDING_CHANGED_EVENT, update);
                unsub = () => window.removeEventListener(ESANTRI_FB_AUDIT_PENDING_CHANGED_EVENT, update);
            };
            void syncFbPending().catch(() => undefined);
            return () => {
                cancelled = true;
                unsub?.();
            };
        }

        if (syncProvider !== 'cloudflare_d1' && syncProvider !== 'supabase') {
            setPendingChanges(0);
        }
        return undefined;
    }, [cloudSyncConfig, syncProvider, syncStatus]);

    const d1ConfigRef = useRef(cloudSyncConfig);
    useEffect(() => {
        d1ConfigRef.current = cloudSyncConfig;
    }, [cloudSyncConfig]);

    // Real-Time Record-Store Runtime untuk Cloudflare D1
    useEffect(() => {
        const cfg = d1ConfigRef.current;
        if (syncProvider !== 'cloudflare_d1') {
            return;
        }
        const workerUrl = String(cfg?.d1WorkerUrl || '').trim();
        const ownerKey = String(cfg?.d1OwnerKey || '').trim();
        const memberKey = String(cfg?.d1MemberKey || '').trim();
        const legacyToken = String(cfg?.d1ApiToken || '').trim();
        const tenantId = String(cfg?.d1TenantId || 'default').trim() || 'default';

        if (!workerUrl || (!ownerKey && !memberKey && !legacyToken)) {
            setSyncStatus('idle');
            setPendingChanges(0);
            return;
        }

        let cancelled = false;
        let lastSavedAt = 0;

        const bootD1Sync = async () => {
            try {
                const [{ D1RecordStoreAdapter }, { startRecordStoreSync, stopRecordStoreSync, getPendingRecordOpsCount }, { setFirebaseSyncRoleState }] =
                    await Promise.all([
                        import('./services/syncProviders/d1Adapter'),
                        import('./services/recordStoreSync'),
                        import('./services/firebaseRolePolicy'),
                    ]);

                if (cancelled) return;

                const adapter = new D1RecordStoreAdapter({
                    workerUrl,
                    ownerKey: ownerKey || undefined,
                    memberKey: memberKey || undefined,
                    legacyApiToken: legacyToken || undefined,
                    tenantId,
                });

                setPendingChanges(getPendingRecordOpsCount('cloudflare_d1', tenantId));

                let role = cfg?.d1MemberRole || (ownerKey ? 'owner' : 'viewer');
                try {
                    const who = await adapter.whoami();
                    if (cancelled) return;
                    role = who.role;
                } catch (whoErr: any) {
                    if (cancelled) return;
                    if (Number(whoErr?.status) === 401 || whoErr?.code === 'UNAUTHORIZED') {
                        setFirebaseSyncRoleState({
                            active: true,
                            tenantId,
                            role: 'viewer',
                            readFailed: false,
                            isRevoked: true,
                            pushBlocked: true,
                            viewerReadOnly: true,
                            errorMessage: 'Kunci akses Cloudflare D1 Anda tidak valid atau telah dicabut (401 Unauthorized).',
                        });
                        setSyncStatus('error');
                        return;
                    }
                }

                startRecordStoreSync({
                    adapter,
                    tenantId,
                    role,
                    auditLogBatchIntervalMs: resolveAuditLogSyncIntervalMs(cfg),
                    onSyncStatusChange: (nextStatus) => {
                        if (!cancelled) {
                            setSyncStatus(nextStatus);
                        }
                    },
                    onPendingCountChange: (count) => {
                        if (!cancelled) {
                            setPendingChanges(count);
                        }
                    },
                    onSyncComplete: ({ nowIso }) => {
                        if (cancelled) return;
                        const nowMs = Date.now();
                        if (nowMs - lastSavedAt < 10000) return;
                        lastSavedAt = nowMs;
                        const latest = d1ConfigRef.current;
                        if (sets.settings.id && latest?.provider === 'cloudflare_d1') {
                            void db.settings.update(sets.settings.id, {
                                cloudSyncConfig: {
                                    ...latest,
                                    lastSync: nowIso,
                                },
                            }).catch(() => undefined);
                        }
                    },
                });

                if (cancelled) {
                    stopRecordStoreSync();
                }
            } catch (err) {
                console.warn('Gagal menginisialisasi sync real-time D1:', err);
            }
        };

        void bootD1Sync();

        return () => {
            cancelled = true;
            void import('./services/recordStoreSync')
                .then(({ stopRecordStoreSync }) => {
                    stopRecordStoreSync();
                })
                .catch(() => undefined);
        };
    }, [
        syncProvider,
        cloudSyncConfig?.d1WorkerUrl,
        cloudSyncConfig?.d1TenantId,
        cloudSyncConfig?.d1OwnerKey,
        cloudSyncConfig?.d1MemberKey,
        cloudSyncConfig?.d1ApiToken,
        cloudSyncConfig?.auditLogSyncIntervalMinutes,
        sets.settings.id,
    ]);

    const [supabaseSessionRev, setSupabaseSessionRev] = useState(0);
    useEffect(() => {
        if (typeof window === 'undefined') return;
        let handler: (() => void) | undefined;
        let active = true;
        void import('./services/supabaseClient')
            .then(({ ESANTRI_SUPABASE_SESSION_CHANGED_EVENT }) => {
                if (!active) return;
                handler = () => setSupabaseSessionRev((n) => n + 1);
                window.addEventListener(ESANTRI_SUPABASE_SESSION_CHANGED_EVENT, handler);
            })
            .catch(() => undefined);
        return () => {
            active = false;
            if (handler) {
                import('./services/supabaseClient')
                    .then(({ ESANTRI_SUPABASE_SESSION_CHANGED_EVENT }) => {
                        window.removeEventListener(ESANTRI_SUPABASE_SESSION_CHANGED_EVENT, handler!);
                    })
                    .catch(() => undefined);
            }
        };
    }, []);

    // Real-Time Record-Store Runtime untuk Supabase (PostgreSQL + WebSocket Realtime)
    useEffect(() => {
        const cfg = d1ConfigRef.current;
        if (syncProvider !== 'supabase') {
            return;
        }
        const rawUrl = String(cfg?.supabaseUrl || '').trim();
        const rawKey = String(cfg?.supabaseAnonKey || '').trim();
        const tenantId = String(cfg?.supabasePairedTenantId || 'default').trim() || 'default';

        if (!rawUrl || !rawKey) {
            setSyncStatus('idle');
            setPendingChanges(0);
            return;
        }

        let cancelled = false;
        let lastSavedAt = 0;

        const bootSupabaseSync = async () => {
            try {
                const [
                    {
                        completeSupabaseOAuthCallbackIfPresent,
                        extractSupabaseBaseUrl,
                        getSupabaseSyncSession,
                        isSupabaseSecretKey,
                    },
                    { SupabaseRecordStoreAdapter },
                    { startRecordStoreSync, stopRecordStoreSync, getPendingRecordOpsCount },
                    { setFirebaseSyncRoleState },
                ] = await Promise.all([
                    import('./services/supabaseClient'),
                    import('./services/syncProviders/supabaseAdapter'),
                    import('./services/recordStoreSync'),
                    import('./services/firebaseRolePolicy'),
                ]);

                if (cancelled) return;
                const cleanUrl = extractSupabaseBaseUrl(rawUrl);
                if (!cleanUrl || isSupabaseSecretKey(rawKey)) {
                    setSyncStatus('error');
                    setPendingChanges(0);
                    return;
                }

                if (
                    typeof window !== 'undefined' &&
                    (window.location.search.includes('code=') || window.location.hash.includes('access_token='))
                ) {
                    await completeSupabaseOAuthCallbackIfPresent({
                        supabaseUrl: cleanUrl,
                        anonKey: rawKey,
                    }).catch(() => null);
                }

                const activeSession = getSupabaseSyncSession(cleanUrl);
                if (!activeSession?.accessToken) {
                    setSyncStatus('idle');
                    setPendingChanges(getPendingRecordOpsCount('supabase', tenantId));
                    return;
                }

                const adapter = new SupabaseRecordStoreAdapter({
                    supabaseUrl: cleanUrl,
                    anonKey: rawKey,
                    tenantId,
                });

                setPendingChanges(getPendingRecordOpsCount('supabase', tenantId));

                let role = cfg?.supabaseMemberRole || 'viewer';
                try {
                    const who = await adapter.whoami();
                    if (cancelled) return;
                    role = who.role;
                    setFirebaseSyncRoleState({
                        active: true,
                        tenantId: who.tenantId || tenantId,
                        role: who.role,
                        readFailed: false,
                        isRevoked: false,
                        pushBlocked: who.role === 'viewer',
                        viewerReadOnly: who.role === 'viewer',
                    });
                } catch (whoErr: any) {
                    if (cancelled) return;
                    if (Number(whoErr?.status) === 401 || whoErr?.code === 'UNAUTHORIZED') {
                        setFirebaseSyncRoleState({
                            active: true,
                            tenantId,
                            role: 'viewer',
                            readFailed: false,
                            isRevoked: true,
                            pushBlocked: true,
                            viewerReadOnly: true,
                            errorMessage:
                                'Akun Supabase Anda belum terdaftar pada tenant ini atau telah dicabut aksesnya oleh Pemilik (401 Unauthorized).',
                        });
                        setSyncStatus('error');
                        return;
                    }
                }

                startRecordStoreSync({
                    adapter,
                    tenantId,
                    role,
                    auditLogBatchIntervalMs: resolveAuditLogSyncIntervalMs(cfg),
                    onSyncStatusChange: (nextStatus) => {
                        if (!cancelled) {
                            setSyncStatus(nextStatus);
                        }
                    },
                    onPendingCountChange: (count) => {
                        if (!cancelled) {
                            setPendingChanges(count);
                        }
                    },
                    onSyncComplete: ({ nowIso }) => {
                        if (cancelled) return;
                        const nowMs = Date.now();
                        if (nowMs - lastSavedAt < 10000) return;
                        lastSavedAt = nowMs;
                        const latest = d1ConfigRef.current;
                        if (sets.settings.id && latest?.provider === 'supabase') {
                            void db.settings.update(sets.settings.id, {
                                cloudSyncConfig: {
                                    ...latest,
                                    lastSync: nowIso,
                                },
                            }).catch(() => undefined);
                        }
                    },
                });

                if (cancelled) {
                    stopRecordStoreSync();
                }
            } catch (err) {
                console.warn('Gagal menginisialisasi sync real-time Supabase:', err);
            }
        };

        void bootSupabaseSync();

        return () => {
            cancelled = true;
            void import('./services/recordStoreSync')
                .then(({ stopRecordStoreSync }) => {
                    stopRecordStoreSync();
                })
                .catch(() => undefined);
        };
    }, [
        syncProvider,
        cloudSyncConfig?.supabaseUrl,
        cloudSyncConfig?.supabaseAnonKey,
        cloudSyncConfig?.supabasePairedTenantId,
        cloudSyncConfig?.auditLogSyncIntervalMinutes,
        supabaseSessionRev,
        sets.settings.id,
    ]);

    // Helper Log
    const logActivity = useCallback(async (tableName: string, operation: 'INSERT' | 'UPDATE' | 'DELETE', recordId: string, oldData?: any, newData?: any) => {
        const username = auth.currentUser?.username || 'System';
        await logActivityHelper(operation, tableName, recordId, oldData, newData, username);
    }, [auth.currentUser]);

    const triggerAdminNotifyPrompt = useCallback((syncResult: any, actorName?: string) => {
        const config = sets.settings.cloudSyncConfig || {};
        const waTarget = normalizeWhatsAppTarget(config.adminNotifyWhatsapp);
        const tgTarget = normalizeTelegramTarget(config.adminNotifyTelegram);
        if (!waTarget && !tgTarget) return;

        const changedTables = Array.isArray(syncResult?.changedTables) ? syncResult.changedTables : [];
        const topChanges = changedTables.slice(0, 8).map((item: any) => `${item.table}: ${item.count}`).join(', ');
        const totalChanges = Number(syncResult?.totalChanges || 0);
        const sender = actorName || auth.currentUser?.fullName || auth.currentUser?.username || 'Staff';
        const adminName = (config.adminNotifyName || '').trim();
        const message =
            `Assalamu'alaikum, ${adminName || 'Admin'}.\n` +
            `${sender} sudah setor data terbaru ke Cloud Hub.\n` +
            `Waktu: ${new Date().toLocaleString('id-ID')}\n` +
            `Total perubahan: ${totalChanges}\n` +
            `${topChanges ? `Rincian: ${topChanges}` : ''}\n` +
            `Mohon cek sinkronisasi di perangkat admin inti.`;

        uiActions.showConfirmation(
            'Notifikasi ke Admin Inti',
            'Setor data berhasil. Kirim notifikasi sekarang ke admin inti?',
            async () => {
                try {
                    await navigator.clipboard.writeText(message);
                } catch {}
                if (waTarget) {
                    const waUrl = waTarget.startsWith('http')
                        ? waTarget
                        : `https://wa.me/${waTarget}?text=${encodeURIComponent(message)}`;
                    openExternalLinkSafe(waUrl);
                    if (tgTarget) {
                        uiActions.showToast('Pesan disalin. Jika perlu, kirim juga ke Telegram admin.', 'info');
                    }
                    return;
                }
                if (tgTarget) {
                    const tgUrl = tgTarget.includes('?')
                        ? tgTarget
                        : `${tgTarget}${tgTarget.includes('t.me/share/url') ? '&' : '?'}text=${encodeURIComponent(message)}`;
                    openExternalLinkSafe(tgUrl);
                }
            }
        );
    }, [sets.settings.cloudSyncConfig, auth.currentUser, uiActions]);

    const triggerAutoSync = useCallback(() => {
        const cfg = sets.settings.cloudSyncConfig;
        if (!cfg?.autoSync || !isHubSpokeProvider(cfg.provider)) return;
        if (auth.currentUser?.role === 'admin' && sets.settings.multiUserMode) return;

        setSyncStatus('syncing');

        if (autoSyncTimeoutRef.current) clearTimeout(autoSyncTimeoutRef.current);

        autoSyncTimeoutRef.current = setTimeout(async () => {
            try {
                const username = auth.currentUser?.username || 'user';
                const { uploadStaffChanges } = await loadSyncService();
                const result = await uploadStaffChanges(sets.settings.cloudSyncConfig, username);
                
                if (!(result as any).skipped) {
                    const nowIso = new Date().toISOString();
                    const id = sets.settings.id;
                    await db.settings.update(id!, { 
                        cloudSyncConfig: {
                            ...sets.settings.cloudSyncConfig,
                            lastSync: nowIso,
                            lastPushAt: nowIso
                        } 
                    });
                    setPendingChanges(0);
                    triggerAdminNotifyPrompt(result, auth.currentUser?.fullName || auth.currentUser?.username);
                }

                setSyncStatus('success');
                setTimeout(() => setSyncStatus('idle'), 3000);
            } catch (error) {
                if ((error as Error)?.message?.includes('E2EE_LOCKED')) {
                    setSyncStatus('idle');
                    return;
                }
                setSyncStatus('error');
            }
        }, 5000); 
    }, [sets.settings, auth.currentUser, triggerAdminNotifyPrompt]);

    // Global Dexie listener for reactive pendingChanges badge & Hub-and-Spoke Auto-Sync
    useEffect(() => {
        setupGlobalAuditHooks();
    }, []);

    const cloudSyncConfigRef = useRef(sets.settings.cloudSyncConfig);
    const triggerAutoSyncRef = useRef(triggerAutoSync);
    useEffect(() => {
        cloudSyncConfigRef.current = sets.settings.cloudSyncConfig;
    }, [sets.settings.cloudSyncConfig]);
    useEffect(() => {
        triggerAutoSyncRef.current = triggerAutoSync;
    }, [triggerAutoSync]);

    useEffect(() => {
        const watchedTables = [
            'santri', 'tagihan', 'pembayaran', 'saldoSantri', 'transaksiSaldo', 'transaksiKas',
            'chartOfAccounts', 'payrollRecords', 'produkKoperasi', 'transaksiKoperasi', 'riwayatStok',
            'keuanganKoperasi', 'suratTemplates', 'arsipSurat', 'pendaftar', 'raporRecords', 'absensi',
            'jurnalMengajar', 'tahfizh', 'buku', 'sirkulasi', 'obat', 'kesehatanRecords', 'bkSessions',
            'bukuTamu', 'inventaris', 'calendarEvents', 'jadwalPelajaran', 'arsipJadwal', 'jadwalUjian',
            'piketSchedules', 'pendingOrders', 'diskon', 'suppliers', 'pembayaranHutang', 'warehouses',
            'stockTransfers', 'digitalAssets'
        ];
        let debounceTimer: ReturnType<typeof setTimeout> | null = null;

        const notifyLocalMutation = () => {
            const cfg = cloudSyncConfigRef.current;
            if (!cfg || !isHubSpokeProvider(cfg.provider)) return;
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(async () => {
                const latestCfg = cloudSyncConfigRef.current;
                if (latestCfg && isHubSpokeProvider(latestCfg.provider)) {
                    try {
                        const { getPendingChangesCount } = await loadSyncService();
                        const count = await getPendingChangesCount(latestCfg);
                        setPendingChanges(count);
                    } catch {}
                    triggerAutoSyncRef.current();
                }
            }, 800);
        };

        const unsubs: Array<() => void> = [];
        watchedTables.forEach((tName) => {
            const tbl = (db as any)[tName];
            if (!tbl?.hook) return;
            const onCreating = () => { notifyLocalMutation(); };
            const onUpdating = () => { notifyLocalMutation(); };
            tbl.hook('creating', onCreating);
            tbl.hook('updating', onUpdating);
            unsubs.push(() => {
                tbl.hook('creating').unsubscribe(onCreating);
                tbl.hook('updating').unsubscribe(onUpdating);
            });
        });

        return () => {
            if (debounceTimer) clearTimeout(debounceTimer);
            unsubs.forEach(fn => fn());
        };
    }, []);

    const triggerManualSync = useCallback(async (action: 'up' | 'down' | 'admin_publish', silent: boolean = false) => {
        const config = sets.settings.cloudSyncConfig;
        if (!config || config.provider === 'none') return;

        if (!isDataSyncSupportedProvider(config.provider)) {
            setSyncStatus('idle');
            if (!silent) {
                uiActions.showToast(getUnsupportedSyncProviderMessage(config.provider), 'error');
            }
            return;
        }

        if (isRealtimeProvider(config.provider)) {
            if (config.provider === 'cloudflare_d1') {
                setSyncStatus('syncing');
                try {
                    const [{ D1RecordStoreAdapter }, { pullRecordStoreChanges, pushAllToRecordStore, pushRecordStorePending }] =
                        await Promise.all([
                            import('./services/syncProviders/d1Adapter'),
                            import('./services/recordStoreSync'),
                        ]);
                    const adapter = D1RecordStoreAdapter.fromCloudConfig(config);
                    const tenantId = String(config.d1TenantId || 'default').trim() || 'default';
                    const who = await adapter.whoami();
                    const nowIso = new Date().toISOString();

                    const auditLogBatchIntervalMs = resolveAuditLogSyncIntervalMs(config);

                    if (action === 'admin_publish') {
                        const pushAll = await pushAllToRecordStore(adapter, { tenantId, role: who.role, auditLogBatchIntervalMs });
                        setPendingChanges(pushAll.remainingPending);
                        if (!silent) {
                            uiActions.showToast(
                                `Berhasil mengunggah ${pushAll.acceptedCount} rekaman ke Cloudflare D1.`,
                                'success'
                            );
                        }
                        if (sets.settings.id) {
                            await db.settings.update(sets.settings.id, {
                                cloudSyncConfig: {
                                    ...config,
                                    d1MemberRole: who.role,
                                    lastSync: nowIso,
                                    lastPushAt: nowIso,
                                },
                            });
                        }
                    } else if (action === 'up') {
                        const pushRes = await pushRecordStorePending(adapter, { tenantId, role: who.role, auditLogBatchIntervalMs, includeAuditLogs: true });
                        setPendingChanges(pushRes.remainingPending);
                        if (!silent) {
                            uiActions.showToast(
                                `${pushRes.acceptedCount} perubahan dikirim ke Cloudflare D1.`,
                                'success'
                            );
                        }
                        if (sets.settings.id) {
                            await db.settings.update(sets.settings.id, {
                                cloudSyncConfig: {
                                    ...config,
                                    d1MemberRole: who.role,
                                    lastSync: nowIso,
                                    lastPushAt: nowIso,
                                },
                            });
                        }
                    } else {
                        const pullRes = await pullRecordStoreChanges(adapter, { tenantId, role: who.role });
                        const pushRes = await pushRecordStorePending(adapter, { tenantId, role: who.role, auditLogBatchIntervalMs, includeAuditLogs: true });
                        setPendingChanges(pushRes.remainingPending);
                        if (!silent) {
                            if (pullRes.quarantinedCount > 0) {
                                uiActions.showToast(
                                    `${pullRes.quarantinedCount} dokumen plaintext D1 dikarantina (E2EE aktif). Buka Pusat Sinkronisasi Cloud untuk meninjau.`,
                                    'info'
                                );
                            } else {
                                uiActions.showToast(
                                    `Sinkronisasi Cloudflare D1 selesai (ditarik: ${pullRes.appliedCount}, dikirim: ${pushRes.acceptedCount}).`,
                                    'success'
                                );
                            }
                        }
                        if (sets.settings.id) {
                            await db.settings.update(sets.settings.id, {
                                cloudSyncConfig: {
                                    ...config,
                                    d1MemberRole: who.role,
                                    lastSync: nowIso,
                                    lastPullAt: nowIso,
                                },
                            });
                        }
                    }

                    setSyncStatus('success');
                    setTimeout(() => setSyncStatus('idle'), 3000);
                } catch (err) {
                    const msg = (err as Error)?.message || '';
                    if (msg.includes('E2EE_LOCKED')) {
                        setSyncStatus('idle');
                        if (!silent) {
                            uiActions.showToast('Perangkat E2EE masih terkunci. Klik tombol "Buka Kunci E2EE" pada banner kuning di atas aplikasi lalu ulangi sync.', 'error');
                        }
                        return;
                    }
                    setSyncStatus('error');
                    if (!silent) uiActions.showToast(`Gagal sinkronisasi Cloudflare D1: ${msg}`, 'error');
                }
                return;
            }

            if (config.provider === 'supabase') {
                setSyncStatus('syncing');
                try {
                    const [{ SupabaseRecordStoreAdapter }, { pullRecordStoreChanges, pushAllToRecordStore, pushRecordStorePending }] =
                        await Promise.all([
                            import('./services/syncProviders/supabaseAdapter'),
                            import('./services/recordStoreSync'),
                        ]);
                    const adapter = SupabaseRecordStoreAdapter.fromCloudConfig(config);
                    const tenantId = String(config.supabasePairedTenantId || 'default').trim() || 'default';
                    const who = await adapter.whoami();
                    const nowIso = new Date().toISOString();

                    const auditLogBatchIntervalMs = resolveAuditLogSyncIntervalMs(config);

                    if (action === 'admin_publish') {
                        const pushAll = await pushAllToRecordStore(adapter, { tenantId, role: who.role, auditLogBatchIntervalMs });
                        setPendingChanges(pushAll.remainingPending);
                        if (!silent) {
                            uiActions.showToast(
                                `Berhasil mengunggah ${pushAll.acceptedCount} rekaman ke Supabase.`,
                                'success'
                            );
                        }
                        if (sets.settings.id) {
                            await db.settings.update(sets.settings.id, {
                                cloudSyncConfig: {
                                    ...config,
                                    supabaseMemberRole: who.role,
                                    lastSync: nowIso,
                                    lastPushAt: nowIso,
                                },
                            });
                        }
                    } else if (action === 'up') {
                        const pushRes = await pushRecordStorePending(adapter, { tenantId, role: who.role, auditLogBatchIntervalMs, includeAuditLogs: true });
                        setPendingChanges(pushRes.remainingPending);
                        if (!silent) {
                            uiActions.showToast(
                                `${pushRes.acceptedCount} perubahan dikirim ke Supabase.`,
                                'success'
                            );
                        }
                        if (sets.settings.id) {
                            await db.settings.update(sets.settings.id, {
                                cloudSyncConfig: {
                                    ...config,
                                    supabaseMemberRole: who.role,
                                    lastSync: nowIso,
                                    lastPushAt: nowIso,
                                },
                            });
                        }
                    } else {
                        const pullRes = await pullRecordStoreChanges(adapter, { tenantId, role: who.role });
                        const pushRes = await pushRecordStorePending(adapter, { tenantId, role: who.role, auditLogBatchIntervalMs, includeAuditLogs: true });
                        setPendingChanges(pushRes.remainingPending);
                        if (!silent) {
                            if (pullRes.quarantinedCount > 0) {
                                uiActions.showToast(
                                    `${pullRes.quarantinedCount} dokumen plaintext Supabase dikarantina (E2EE aktif). Buka Pusat Sinkronisasi Cloud untuk meninjau.`,
                                    'info'
                                );
                            } else {
                                uiActions.showToast(
                                    `Sinkronisasi Supabase selesai (ditarik: ${pullRes.appliedCount}, dikirim: ${pushRes.acceptedCount}).`,
                                    'success'
                                );
                            }
                        }
                        if (sets.settings.id) {
                            await db.settings.update(sets.settings.id, {
                                cloudSyncConfig: {
                                    ...config,
                                    supabaseMemberRole: who.role,
                                    lastSync: nowIso,
                                    lastPullAt: nowIso,
                                },
                            });
                        }
                    }

                    setSyncStatus('success');
                    setTimeout(() => setSyncStatus('idle'), 3000);
                } catch (err) {
                    const msg = (err as Error)?.message || '';
                    if (msg.includes('E2EE_LOCKED')) {
                        setSyncStatus('idle');
                        if (!silent) {
                            uiActions.showToast('Perangkat E2EE masih terkunci. Klik tombol "Buka Kunci E2EE" pada banner kuning di atas aplikasi lalu ulangi sync.', 'error');
                        }
                        return;
                    }
                    setSyncStatus('error');
                    if (!silent) uiActions.showToast(`Gagal sinkronisasi Supabase: ${msg}`, 'error');
                }
                return;
            }

            setSyncStatus('syncing');
            try {
                const { loadFirebaseRealtimeRuntime } = await import('./utils/lazyFirebaseRuntimes');
                const { pushAllToFirebase, downloadAllFromFirebase, syncPsbWithFirebaseHub, flushPendingFirebaseAuditBatch } = await loadFirebaseRealtimeRuntime();
                const { auth: fbAuth } = await import('./firebaseAuth');
                const activeTenantId = config.firebasePairedTenantId || fbAuth.currentUser?.uid;

                if (!activeTenantId) {
                    if (!silent) uiActions.showToast('Koneksi Firebase belum aktif atau belum login Google.', 'error');
                    setSyncStatus('idle');
                    return;
                }

                const nowIso = new Date().toISOString();
                if (action === 'up' || action === 'admin_publish') {
                    await pushAllToFirebase(activeTenantId);
                    if (!silent) uiActions.showToast('Semua data berhasil diunggah ke Firebase Hub.', 'success');
                    await db.settings.update(sets.settings.id!, {
                        cloudSyncConfig: { ...config, lastSync: nowIso, lastPushAt: nowIso }
                    });
                } else {
                    await flushPendingFirebaseAuditBatch(activeTenantId).catch(() => undefined);
                    await downloadAllFromFirebase(activeTenantId);
                    await syncPsbWithFirebaseHub(activeTenantId);
                    if (!silent) uiActions.showToast('Semua data berhasil disinkronkan dari Firebase Hub.', 'success');
                    await db.settings.update(sets.settings.id!, {
                        cloudSyncConfig: { ...config, lastSync: nowIso, lastPullAt: nowIso }
                    });
                }

                setSyncStatus('success');
                setTimeout(() => setSyncStatus('idle'), 3000);
            } catch (err) {
                const msg = (err as Error)?.message || '';
                if (msg.includes('E2EE_LOCKED')) {
                    setSyncStatus('idle');
                    if (!silent) {
                        uiActions.showToast('Perangkat E2EE masih terkunci. Klik tombol "Buka Kunci E2EE" pada banner kuning di atas aplikasi lalu ulangi sync.', 'error');
                    }
                    return;
                }
                setSyncStatus('error');
                if (!silent) uiActions.showToast(`Gagal sinkronisasi Firebase: ${msg}`, 'error');
            }
            return;
        }

        setSyncStatus('syncing');
        try {
            const { publishMasterData, uploadStaffChanges, downloadAndMergeMaster, getPendingChangesCount } = await loadSyncService();
            if (action === 'admin_publish') {
                if (auth.currentUser?.role !== 'admin' && !auth.currentUser?.permissions?.syncAdmin) {
                    throw new Error("Anda tidak memiliki izin untuk mempublikasikan master data.");
                }
                const result = await publishMasterData(config);
                const nowIso = result.timestamp || new Date().toISOString();
                
                await db.settings.update(sets.settings.id!, { 
                    cloudSyncConfig: {
                        ...config,
                        lastSync: nowIso,
                        lastPushAt: nowIso,
                        lastPullAt: nowIso,
                        ...(result.masterVersionTag !== undefined ? { masterVersionTag: result.masterVersionTag } : {}),
                        masterVersionTimestamp: nowIso,
                    } 
                });
                setPendingChanges(0);
                
                if (!silent) uiActions.showToast('Data Master berhasil dipublikasikan.', 'success');
            } else if (action === 'up') {
                const username = auth.currentUser?.username || 'user';
                const result = await uploadStaffChanges(config, username);
                
                if (!(result as any).skipped) {
                    const nowIso = new Date().toISOString();
                    await db.settings.update(sets.settings.id!, { 
                        cloudSyncConfig: {
                            ...config,
                            lastSync: nowIso,
                            lastPushAt: nowIso
                        } 
                    });
                    setPendingChanges(0);
                    if (!silent) uiActions.showToast('Perubahan lokal berhasil dikirim ke Cloud.', 'success');
                    triggerAdminNotifyPrompt(result, auth.currentUser?.fullName || auth.currentUser?.username);
                } else {
                    if (!silent) uiActions.showToast('Tidak ada perubahan baru untuk dikirim.', 'info');
                }
            } else {
                const result = await downloadAndMergeMaster(config);
                if (result.status === 'merged') {
                    try { sessionStorage.removeItem('esantri_sync_plaintext_master_rejected'); } catch {}
                    const effectiveWatermark = (result as any).effectiveWatermark || result.timestamp;
                    const updatedConfig = {
                        ...config,
                        lastPullAt: result.timestamp,
                        lastSync: effectiveWatermark,
                        ...((result as any).masterVersionTag !== undefined
                            ? { masterVersionTag: (result as any).masterVersionTag }
                            : {}),
                        masterVersionTimestamp: result.timestamp,
                    };
                    await db.settings.update(sets.settings.id!, { 
                        cloudSyncConfig: updatedConfig
                    });

                    const remainingPending = await getPendingChangesCount(updatedConfig);
                    setPendingChanges(remainingPending);
                    
                    if (!silent) {
                        const extraNote = remainingPending > 0
                            ? ` (${remainingPending} data lokal Anda yang belum disetor tetap aman dan siap dikirim).`
                            : '';
                        uiActions.showToast(`Data terbaru dari Admin berhasil digabungkan.${extraNote}`, 'success');
                        setTimeout(() => window.location.reload(), 1500);
                    } else if (remainingPending > 0) {
                        uiActions.showToast(
                            `Master Data terbaru telah diunduh. Anda masih memiliki ${remainingPending} perubahan data lokal yang belum disetor ke Cloud — silakan klik tombol Cloud Sync untuk mengirimnya.`,
                            'info'
                        );
                    }
                } else if (result.status === 'no_master') {
                    try { sessionStorage.removeItem('esantri_sync_plaintext_master_rejected'); } catch {}
                    if (!silent) uiActions.showToast('Belum ada Master Data dari Admin di Cloud.', 'info');
                }
            }
            setSyncStatus('success');
            setTimeout(() => setSyncStatus('idle'), 3000);
        } catch (e) {
            const msg = (e as Error)?.message || '';
            if (msg.includes('E2EE_LOCKED')) {
                setSyncStatus('idle');
                if (!silent) {
                    uiActions.showToast('Perangkat E2EE masih terkunci. Klik tombol "Buka Kunci E2EE" pada banner kuning di atas aplikasi lalu ulangi sync.', 'error');
                }
                return;
            }
            if (msg.includes('E2EE_PLAINTEXT_REJECTED')) {
                try {
                    sessionStorage.setItem('esantri_sync_plaintext_master_rejected', '1');
                    window.dispatchEvent(new CustomEvent('esantri:master-plaintext-rejected'));
                } catch {}
                setSyncStatus('error');
                if (!silent) {
                    uiActions.showToast('Data Master Cloud masih berbentuk plaintext padahal E2EE modul Sync aktif (tidak ditimpa/dihapus). Buka Pusat Sinkronisasi Cloud untuk "Terima & enkripsi ulang" bila sumber tepercaya.', 'error');
                }
                return;
            }
            setSyncStatus('error');
            if (!silent) uiActions.showToast(`Gagal Sync: ${msg}`, 'error');
        }
    }, [sets.settings.cloudSyncConfig, sets.settings.id, auth.currentUser, uiActions, triggerAdminNotifyPrompt]);

    // Sync Logic: Auto-Pull on Login (First login in session)
    useEffect(() => {
        if (auth.currentUser && auth.currentUser.id !== 0 && isDataSyncSupportedProvider(sets.settings.cloudSyncConfig?.provider)) {
            triggerManualSync('down', true);
        }
    }, [auth.currentUser?.id]); 

    useEffect(() => {
        if (sets.settings.cloudSyncConfig?.autoSync && isDataSyncSupportedProvider(sets.settings.cloudSyncConfig.provider)) {
            if (pullSyncIntervalRef.current) clearInterval(pullSyncIntervalRef.current);
            pullSyncIntervalRef.current = setInterval(() => {
                triggerManualSync('down', true);
            }, 300000); 
        }
        return () => { if (pullSyncIntervalRef.current) clearInterval(pullSyncIntervalRef.current); };
    }, [sets.settings.cloudSyncConfig, triggerManualSync]);

    const onSaveSettingsWithSync = useCallback(async (newSettings: PondokSettings) => {
        const oldSettings = sets.settings || null;
        await sets.onSaveSettings(newSettings, { skipAudit: true });
        await logActivity('settings', 'UPDATE', String(newSettings.id || 1), oldSettings, newSettings);
        triggerAutoSync();
    }, [sets.onSaveSettings, sets.settings, logActivity, triggerAutoSync]);

    // Surat Actions
    const onSaveSuratTemplate = useCallback(async (template: SuratTemplate) => {
        const withTs = addTimestamp({ ...template, deleted: false });
        const existing = template.id ? await db.suratTemplates.get(template.id) : undefined;
        if (template.id && existing) {
            await db.suratTemplates.put(withTs);
            await logActivity('suratTemplates', 'UPDATE', template.id.toString(), existing, withTs);
        } else {
            const newId = template.id || generateUniqueId();
            const newItem = { ...withTs, id: newId };
            await db.suratTemplates.put(newItem);
            await logActivity('suratTemplates', 'INSERT', newId.toString(), null, newItem);
        }
        triggerAutoSync();
    }, [logActivity, triggerAutoSync]);

    const onDeleteSuratTemplate = useCallback(async (id: number) => {
        const item = await db.suratTemplates.get(id);
        if (!item) return;
        const deletedItem = { ...item, deleted: true, lastModified: Date.now() };
        await db.suratTemplates.put(deletedItem);
        await logActivity('suratTemplates', 'DELETE', id.toString(), item, null);
        triggerAutoSync();
    }, [logActivity, triggerAutoSync]);

    const onSaveArsipSurat = useCallback(async (surat: Omit<ArsipSurat, 'id'> & { id?: number }): Promise<ArsipSurat> => {
        const id = surat.id || generateUniqueId();
        const withTs = addTimestamp({ ...surat, id, deleted: false }) as ArsipSurat;
        await db.arsipSurat.put(withTs);
        await logActivity('arsipSurat', 'INSERT', id.toString(), null, withTs);
        triggerAutoSync();
        return withTs;
    }, [logActivity, triggerAutoSync]);

    const onDeleteArsipSurat = useCallback(async (id: number) => {
        const item = await db.arsipSurat.get(id);
        if (!item) return;
        const deletedItem = { ...item, deleted: true, lastModified: Date.now() };
        await db.arsipSurat.put(deletedItem);
        await logActivity('arsipSurat', 'DELETE', id.toString(), item, null);
        triggerAutoSync();
    }, [logActivity, triggerAutoSync]);

    // Sample Data Detection & Reset
    const isSampleDataDetected = useMemo(() => {
        const isMarkedDeleted = typeof window !== 'undefined' && localStorage.getItem('eSantriSampleDataDeleted') === 'true';
        if (isMarkedDeleted) return false;

        // Cek apakah santriList mengandung nama santri sample awal
        const sampleNames = ['Ahmad Fauzi', 'Fatima Azzahra', 'Muhammad Rizky', 'Siti Aisyah', 'Umar Faruq'];
        const hasSampleSantri = santriCtx.santriList?.some(s => sampleNames.includes(s.namaLengkap));
        const hasDefaultPonpes = sets.settings?.namaPonpes === 'Pondok Pesantren Al-Ikhlas';

        return Boolean(hasSampleSantri || hasDefaultPonpes);
    }, [santriCtx.santriList, sets.settings?.namaPonpes]);

    const onDeleteSampleData = useCallback(async () => { 
        await (db as any).transaction('rw', db.santri, db.santriBerkas, db.tagihan, db.pembayaran, db.saldoSantri, db.transaksiSaldo, db.transaksiKas, db.chartOfAccounts, db.auditLogs, db.absensi, db.tahfizh, db.kesehatanRecords, db.bkSessions, db.bukuTamu, db.buku, db.sirkulasi, db.inventaris, db.calendarEvents, db.jadwalPelajaran, db.arsipJadwal, db.jadwalUjian, db.jurnalMengajar, db.pendaftar, db.raporRecords, db.users, db.payrollRecords, db.piketSchedules, db.produkKoperasi, db.transaksiKoperasi, db.riwayatStok, db.keuanganKoperasi, db.pendingOrders, db.pembayaranHutang, db.diskon, db.suppliers, db.warehouses, db.stockTransfers, db.arsipSurat, async () => { 
            const deletedSantriIds = (await db.santri.toArray()).map((s) => s.id).filter((id): id is number => typeof id === 'number');
            if (deletedSantriIds.length > 0) {
                await db.santriBerkas.where('santriId').anyOf(deletedSantriIds).delete();
            }
            await db.santri.clear(); await db.tagihan.clear(); await db.pembayaran.clear(); 
            await db.saldoSantri.clear(); await db.transaksiSaldo.clear(); await db.transaksiKas.clear(); 
            await db.chartOfAccounts.clear();
            await db.auditLogs.clear(); await db.absensi.clear(); 
            await db.tahfizh.clear(); await db.kesehatanRecords.clear(); await db.bkSessions.clear(); await db.bukuTamu.clear();
            await db.buku.clear(); await db.sirkulasi.clear(); await db.inventaris.clear(); await db.calendarEvents.clear();
            await db.jadwalPelajaran.clear(); await db.arsipJadwal.clear(); await db.jadwalUjian.clear(); await db.jurnalMengajar.clear();
            await db.pendaftar.clear(); await db.raporRecords.clear();
            
            // New Modules Clear
            await db.payrollRecords.clear();
            await db.piketSchedules.clear();
            await db.produkKoperasi.clear();
            await db.transaksiKoperasi.clear();
            await db.riwayatStok.clear();
            await db.keuanganKoperasi.clear();
            await db.pendingOrders.clear();
            await db.pembayaranHutang.clear();
            await db.diskon.clear();
            await db.suppliers.clear();
            await db.warehouses.clear();
            await db.stockTransfers.clear();
            await db.arsipSurat.clear();
        });
        localStorage.setItem('eSantriSampleDataDeleted', 'true');
        localStorage.removeItem('esantri_psb_historical_archives');
        Object.keys(localStorage).forEach((k) => {
            if (k.startsWith('psb_signature_')) localStorage.removeItem(k);
        });
        triggerAutoSync(); 
    }, [triggerAutoSync]);

    const onResetToSampleData = useCallback(async () => {
        await (db as any).transaction('rw', db.settings, db.santri, db.santriBerkas, db.tagihan, db.pembayaran, db.saldoSantri, db.transaksiSaldo, db.transaksiKas, db.chartOfAccounts, db.auditLogs, db.absensi, db.tahfizh, db.kesehatanRecords, db.bkSessions, db.bukuTamu, db.buku, db.sirkulasi, db.inventaris, db.calendarEvents, db.jadwalPelajaran, db.arsipJadwal, db.jadwalUjian, db.jurnalMengajar, db.pendaftar, db.raporRecords, db.users, db.payrollRecords, db.piketSchedules, db.produkKoperasi, db.transaksiKoperasi, db.riwayatStok, db.keuanganKoperasi, db.pendingOrders, db.pembayaranHutang, db.diskon, db.suppliers, db.warehouses, db.stockTransfers, db.arsipSurat, async () => {
            // Bersihkan semua tabel
            await db.santriBerkas.clear();
            await db.santri.clear(); await db.tagihan.clear(); await db.pembayaran.clear(); 
            await db.saldoSantri.clear(); await db.transaksiSaldo.clear(); await db.transaksiKas.clear(); 
            await db.chartOfAccounts.clear();
            await db.auditLogs.clear(); await db.absensi.clear(); 
            await db.tahfizh.clear(); await db.kesehatanRecords.clear(); await db.bkSessions.clear(); await db.bukuTamu.clear();
            await db.buku.clear(); await db.sirkulasi.clear(); await db.inventaris.clear(); await db.calendarEvents.clear();
            await db.jadwalPelajaran.clear(); await db.arsipJadwal.clear(); await db.jadwalUjian.clear(); await db.jurnalMengajar.clear();
            await db.pendaftar.clear(); await db.raporRecords.clear();
            await db.payrollRecords.clear(); await db.piketSchedules.clear();
            await db.produkKoperasi.clear(); await db.transaksiKoperasi.clear();
            await db.riwayatStok.clear(); await db.keuanganKoperasi.clear();
            await db.pendingOrders.clear();
            await db.pembayaranHutang.clear(); await db.diskon.clear();
            await db.suppliers.clear(); await db.warehouses.clear(); await db.stockTransfers.clear();
            await db.arsipSurat.clear();
            await db.settings.clear();

            // Isi ulang dengan initial settings dan initial santri
            await db.settings.put(initialSettings);
            await db.santri.bulkAdd(initialSantri);
        });

        localStorage.removeItem('eSantriSampleDataDeleted');
        localStorage.removeItem('esantri_psb_historical_archives');
        Object.keys(localStorage).forEach((k) => {
            if (k.startsWith('psb_signature_')) localStorage.removeItem(k);
        });
        triggerAutoSync();
    }, [triggerAutoSync]);

    const value = useMemo<AppContextType>(() => ({
        // SettingsContext
        isLoading: sets.isLoading,
        settings: sets.settings,
        backupModal: sets.backupModal,
        downloadBackup: sets.downloadBackup,
        triggerBackupCheck: sets.triggerBackupCheck,
        closeBackupModal: sets.closeBackupModal,
        onSaveSettings: onSaveSettingsWithSync,
        onUpdateSettings: onSaveSettingsWithSync,

        // AuthContext
        currentUser: auth.currentUser,
        isAuthReady: auth.isAuthReady,
        login: auth.login,
        logout: auth.logout,

        // UIContext (stable actions + static placeholders so volatile UI never invalidates consumers)
        toasts: EMPTY_TOASTS,
        confirmation: STATIC_CONFIRMATION,
        alertModal: STATIC_ALERT,
        showToast: uiActions.showToast,
        removeToast: uiActions.removeToast,
        showAlert: uiActions.showAlert,
        hideAlert: uiActions.hideAlert,
        showConfirmation: uiActions.showConfirmation,
        hideConfirmation: uiActions.hideConfirmation,

        // SantriContext
        santriFilters: santriCtx.santriFilters,
        setSantriFilters: santriCtx.setSantriFilters,

        // Local
        suratTemplates,
        arsipSuratList,
        retainSuratData,
        syncStatus,
        pendingChanges,
        onSaveSuratTemplate,
        onDeleteSuratTemplate,
        onSaveArsipSurat,
        onDeleteArsipSurat,
        onDeleteSampleData,
        onResetToSampleData,
        isSampleDataDetected,
        triggerManualSync,
    }), [
        sets.isLoading,
        sets.settings,
        sets.backupModal,
        sets.downloadBackup,
        sets.triggerBackupCheck,
        sets.closeBackupModal,
        onSaveSettingsWithSync,
        auth.currentUser,
        auth.isAuthReady,
        auth.login,
        auth.logout,
        uiActions,
        santriCtx.santriFilters,
        santriCtx.setSantriFilters,
        suratTemplates,
        arsipSuratList,
        retainSuratData,
        syncStatus,
        pendingChanges,
        onSaveSuratTemplate,
        onDeleteSuratTemplate,
        onSaveArsipSurat,
        onDeleteArsipSurat,
        onDeleteSampleData,
        onResetToSampleData,
        isSampleDataDetected,
        triggerManualSync,
    ]);

    return (
        <AppContext.Provider value={value}>
            {children}
        </AppContext.Provider>
    );
};

export const useAppContext = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useAppContext must be used within an AppProvider');
  return context;
};

// Legacy alias
export const useSettingsContextLegacy = useAppContext;
