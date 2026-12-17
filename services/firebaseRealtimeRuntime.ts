import { db } from '../db';
import { E2eeConfig, PondokSettings } from '../types';
import { migrateUserPermissions } from './permissionMigrationService';
import { setAuditSyncMute } from './logService';
import { encodePortalKey, mergePortalConfig } from './portalGasService';
import { isFirebaseClientConfigReady } from '../firebaseApp';
import { computePublicKeyFingerprint, E2EE_CHANGED_EVENT, ensureDeviceVaultHydrated, isDeviceUnlockedForConfig, tryParseE2eeEnvelope } from './e2eeService';
import { unwrapSyncRecordEnvelope, wrapSyncRecordWithE2ee } from './syncRecordEnvelope';
import { autoReconcilePostSyncLedger, runPostSyncLedgerAudit } from './ledgerReconciliationService';
import { sanitizePendaftar } from '../utils/sanitizePendaftar';
import {
    deriveDeterministicPsbId,
    findMatchingPendaftarInPool,
    mergePendaftarRecordsPreservingProgress,
    reconcileDuplicatePendaftarInDb,
    withPsbCloudSubmissionId,
} from '../utils/psbIdentity';
import { mergeSyncedUserCredentials, sanitizeUserForExternalSync } from './authService';
import {
    extractAuditLogEntries,
    isAuditLogBundle,
    packAuditLogBundles,
    resolveAuditLogSyncIntervalMs,
} from './auditLogBatchUtils';
import {
    mergeSettingsPreservingLocalSecrets,
    sanitizePortalConfigForPublic,
    sanitizePsbConfigForPortalWali,
    sanitizeSettingsForExternalSync,
} from '../utils/secretSanitizer';
import {
    isValidTenantMemberRole,
    normalizeTenantMemberRole,
    resolveCurrentMemberRoleDetails,
    type ResolvedMemberRoleDetails,
} from './firebasePairingRuntime';
import {
    canRolePushTableAny,
    canRoleReadTable,
    canRoleWriteTable,
    clearFirebaseSyncNotices,
    isFirebasePushBlocked,
    notifyFirebaseWriteBlocked,
    recordFirebaseSyncNotice,
    resetFirebaseSyncRoleState,
    setFirebaseSyncRoleState,
    type FirebaseEffectiveRole,
    type FirebaseWriteOp,
} from './firebaseRolePolicy';
import * as fbExports from '../firebase';
import {
  auth,
  db as fdb,
  collection,
  doc,
  setDoc,
  onSnapshot,
  query,
  OperationType,
  handleFirestoreError,
  writeBatch,
  getDocs,
  deleteDoc
} from '../firebase';

const AUDIT_LOGS_SYNC_LIMIT = 500;

const safeClone = <T>(val: T): T => {
    if (val === null || val === undefined || typeof val !== 'object') return val;
    if (typeof structuredClone === 'function') {
        try {
            return structuredClone(val);
        } catch {
            // Fallback for objects containing non-cloneable members
        }
    }
    return JSON.parse(JSON.stringify(val));
};

const buildBoundedCollectionTarget = (path: string, tableName: string) => {
    const colRef = collection(fdb, path);
    if (tableName !== 'auditLogs') {
        return query(colRef);
    }
    const orderByFn = (fbExports as Record<string, any>).orderBy;
    const limitFn = (fbExports as Record<string, any>).limit;
    if (typeof orderByFn === 'function' && typeof limitFn === 'function') {
        return query(colRef, orderByFn('created_at', 'desc'), limitFn(AUDIT_LOGS_SYNC_LIMIT));
    }
    return query(colRef);
};

const TABLES_TO_SYNC = [
    'santri', 'tagihan', 'pembayaran', 'saldoSantri', 'transaksiSaldo', 'transaksiKas', 'chartOfAccounts',
    'payrollRecords', 'produkKoperasi', 'transaksiKoperasi', 'riwayatStok', 'keuanganKoperasi',
    'suratTemplates', 'arsipSurat', 'pendaftar', 'raporRecords', 'absensi', 'jurnalMengajar',
    'tahfizh', 'buku', 'sirkulasi', 'obat', 'kesehatanRecords', 'bkSessions', 'bukuTamu',
    'inventaris', 'calendarEvents', 'jadwalPelajaran', 'arsipJadwal', 'jadwalUjian', 'piketSchedules', 'users',
    'auditLogs', 'pendingOrders', 'diskon', 'suppliers', 'pembayaranHutang',
    'warehouses', 'stockTransfers', 'digitalAssets', 'settings'
];

let unsubscribers: (() => void)[] = [];
let isSyncingFromCloud = false;
let cloudSyncDepth = 0;
type HookRegistryItem = {
    tableName: string;
    creating: (primKey: any, obj: any) => void;
    updating: (mods: any, primKey: any, obj: any) => void;
    deleting: (primKey: any) => void;
};
let registeredHooks: HookRegistryItem[] = [];

let currentSyncSession = 0;
let activeRoleDetails: ResolvedMemberRoleDetails | null = null;
let activeSyncTenantId: string | null = null;
let realtimeLedgerAuditTimer: ReturnType<typeof setTimeout> | null = null;
let activeAuditIntervalMs = 15 * 60_000;
let fbAuditFlushTimer: ReturnType<typeof setTimeout> | null = null;
let isFlushingFbAudit = false;

const LEDGER_AUDIT_TABLES = new Set(['saldoSantri', 'transaksiSaldo', 'produkKoperasi', 'riwayatStok']);

const scheduleRealtimeLedgerAudit = () => {
    if (realtimeLedgerAuditTimer) clearTimeout(realtimeLedgerAuditTimer);
    realtimeLedgerAuditTimer = setTimeout(() => {
        realtimeLedgerAuditTimer = null;
        void autoReconcilePostSyncLedger(db).catch(() => undefined);
    }, 600);
};

export const ESANTRI_FB_RUNTIME_ROLE_CHANGED_EVENT = 'esantri:fb-runtime-role-changed';
export const ESANTRI_FB_AUDIT_PENDING_CHANGED_EVENT = 'esantri:fb-audit-pending-changed';

const isSettingsCloudConfigOnlyUpdate = (mods: any): boolean => {
    if (!mods || typeof mods !== 'object') return false;
    const modKeys = Object.keys(mods);
    return modKeys.length > 0 && modKeys.every((key) => key === 'cloudSyncConfig' || key.startsWith('cloudSyncConfig.'));
};

const getEffectiveRoleDetails = async (tenantId: string): Promise<ResolvedMemberRoleDetails> => {
    if (
        activeRoleDetails &&
        activeSyncTenantId === tenantId &&
        !activeRoleDetails.readFailed &&
        !activeRoleDetails.isRevoked
    ) {
        return activeRoleDetails;
    }
    return resolveCurrentMemberRoleDetails(tenantId);
};

let runtimeIdCounter = Math.floor(Math.random() * 500);
const runtimeDeviceSalt = Math.floor(Math.random() * 500);
const generateSyncSafeNumericId = (): number => {
    runtimeIdCounter = (runtimeIdCounter + 1) % 1000;
    return Date.now() * 1000 + ((runtimeIdCounter + runtimeDeviceSalt) % 1000);
};

const isNumericKeyTable = (tableName: string) => !['auditLogs', 'syncHistory', 'digitalAssets', 'settings'].includes(tableName);

const sanitizeForFirestore = (val: any): any => {
    if (val === undefined) return null;
    if (val === null || typeof val !== 'object') return val;
    if (val instanceof Date) return val.toISOString();
    if (Array.isArray(val)) {
        return val.map((item) => sanitizeForFirestore(item));
    }
    const result: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
        if (v !== undefined) {
            result[k] = sanitizeForFirestore(v);
        }
    }
    return result;
};

const getLocalE2eeConfig = async (): Promise<E2eeConfig | undefined> => {
    const rows = await db.settings.toArray();
    return rows[0]?.e2eeConfig;
};

const getLocalSyncE2eeConfig = async (): Promise<E2eeConfig | undefined> => {
    const cfg = await getLocalE2eeConfig();
    return cfg?.enabled && cfg?.modules?.sync ? cfg : undefined;
};

export const ESANTRI_FB_QUARANTINE_CHANGED_EVENT = 'esantri:fb-plaintext-quarantine-changed';

export interface QuarantinedFirebaseDoc {
    key: string;
    tableName: string;
    docId: string;
    rawData: any;
    label: string;
    detectedAt: number;
}

const fbPlaintextQuarantineMap = new Map<string, QuarantinedFirebaseDoc>();

const emitFbQuarantineChanged = () => {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(ESANTRI_FB_QUARANTINE_CHANGED_EVENT));
    }
};

const buildQuarantineLabel = (tableName: string, docId: string, rawData: any): string => {
    const candidate =
        rawData?.namaLengkap ||
        rawData?.username ||
        rawData?.nama ||
        rawData?.judul ||
        rawData?.keterangan ||
        docId;
    return `${tableName}/${docId}: ${String(candidate).slice(0, 60)}`;
};

const quarantinePlaintextDoc = (tableName: string, docId: string, rawData: any) => {
    const key = `${tableName}::${docId}`;
    fbPlaintextQuarantineMap.set(key, {
        key,
        tableName,
        docId,
        rawData,
        label: buildQuarantineLabel(tableName, docId, rawData),
        detectedAt: Date.now(),
    });
    emitFbQuarantineChanged();
};

const clearQuarantineKeyIfPresent = (tableName: string, docId: string) => {
    const key = `${tableName}::${docId}`;
    if (fbPlaintextQuarantineMap.delete(key)) {
        emitFbQuarantineChanged();
    }
};

export const getFirebasePlaintextQuarantine = (): QuarantinedFirebaseDoc[] => {
    return Array.from(fbPlaintextQuarantineMap.values()).sort((a, b) => b.detectedAt - a.detectedAt);
};

export const clearFirebasePlaintextQuarantine = (keys?: string[]): void => {
    if (!keys) {
        fbPlaintextQuarantineMap.clear();
    } else {
        keys.forEach((k) => fbPlaintextQuarantineMap.delete(k));
    }
    emitFbQuarantineChanged();
};

const ESANTRI_FB_E2EE_PENDING_KEY = 'esantri_fb_e2ee_pending_v1';

interface PendingFbQueueBucket {
    upserts: Record<string, { tableName: string; docId: string }>;
    deletes: Record<string, { tableName: string; docId: string }>;
}

const readPendingFbQueueMap = (): Record<string, PendingFbQueueBucket> => {
    try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ESANTRI_FB_E2EE_PENDING_KEY) : null;
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

const writePendingFbQueueMap = (map: Record<string, PendingFbQueueBucket>) => {
    try {
        if (typeof localStorage === 'undefined') return;
        const cleanEntries = Object.entries(map).filter(([, bucket]) =>
            Object.keys(bucket?.upserts || {}).length > 0 || Object.keys(bucket?.deletes || {}).length > 0
        );
        if (cleanEntries.length === 0) {
            localStorage.removeItem(ESANTRI_FB_E2EE_PENDING_KEY);
        } else {
            localStorage.setItem(ESANTRI_FB_E2EE_PENDING_KEY, JSON.stringify(Object.fromEntries(cleanEntries)));
        }
    } catch {
        // ignore quota errors
    }
};

const hasPendingFbOps = (tenantId: string): boolean => {
    const bucket = readPendingFbQueueMap()[tenantId];
    if (!bucket) return false;
    return Object.keys(bucket.upserts || {}).length > 0 || Object.keys(bucket.deletes || {}).length > 0;
};

const isPendingDeleteFbOp = (tenantId: string, tableName: string, docId: string): boolean => {
    const bucket = readPendingFbQueueMap()[tenantId];
    if (!bucket?.deletes) return false;
    return Boolean(bucket.deletes[`${tableName}::${docId}`]);
};

const enqueuePendingFbOp = (tenantId: string, op: 'upsert' | 'delete', tableName: string, docId: string) => {
    if (!tenantId || !tableName || !docId) return;
    const map = readPendingFbQueueMap();
    const bucket: PendingFbQueueBucket = map[tenantId] || { upserts: {}, deletes: {} };
    const key = `${tableName}::${docId}`;
    if (op === 'delete') {
        delete bucket.upserts[key];
        bucket.deletes[key] = { tableName, docId };
    } else {
        delete bucket.deletes[key];
        bucket.upserts[key] = { tableName, docId };
    }
    map[tenantId] = bucket;
    writePendingFbQueueMap(map);
};

const ESANTRI_FB_AUDIT_BATCH_KEY = 'esantri_fb_audit_batch_v1';

interface PendingFbAuditBucket {
    docIds: Record<string, true>;
    firstQueuedAt: number;
}

const emitFbAuditPendingChanged = () => {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(ESANTRI_FB_AUDIT_PENDING_CHANGED_EVENT));
    }
};

const readPendingFbAuditMap = (): Record<string, PendingFbAuditBucket> => {
    try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ESANTRI_FB_AUDIT_BATCH_KEY) : null;
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

const writePendingFbAuditMap = (map: Record<string, PendingFbAuditBucket>) => {
    try {
        if (typeof localStorage === 'undefined') return;
        const cleanEntries = Object.entries(map).filter(
            ([, bucket]) => bucket && Object.keys(bucket.docIds || {}).length > 0
        );
        if (cleanEntries.length === 0) {
            localStorage.removeItem(ESANTRI_FB_AUDIT_BATCH_KEY);
        } else {
            localStorage.setItem(ESANTRI_FB_AUDIT_BATCH_KEY, JSON.stringify(Object.fromEntries(cleanEntries)));
        }
    } catch {
        // ignore quota errors
    } finally {
        emitFbAuditPendingChanged();
    }
};

export const getFirebasePendingAuditCount = (tenantId?: string): number => {
    const map = readPendingFbAuditMap();
    if (tenantId) {
        return Object.keys(map[tenantId]?.docIds || {}).length;
    }
    return Object.values(map).reduce((sum, bucket) => sum + Object.keys(bucket?.docIds || {}).length, 0);
};

const enqueuePendingFbAuditLog = (tenantId: string, docId: string) => {
    if (!tenantId || !docId) return;
    const map = readPendingFbAuditMap();
    const existing = map[tenantId];
    const bucket: PendingFbAuditBucket = existing
        ? {
              docIds: { ...(existing.docIds || {}), [docId]: true },
              firstQueuedAt: Number.isFinite(existing.firstQueuedAt) && existing.firstQueuedAt > 0
                  ? existing.firstQueuedAt
                  : Date.now(),
          }
        : {
              docIds: { [docId]: true },
              firstQueuedAt: Date.now(),
          };
    map[tenantId] = bucket;
    writePendingFbAuditMap(map);
};

const removePendingFbAuditIds = (tenantId: string, idsToRemove: string[]) => {
    if (!tenantId || idsToRemove.length === 0) return;
    const map = readPendingFbAuditMap();
    const bucket = map[tenantId];
    if (!bucket?.docIds) return;
    const nextIds = { ...bucket.docIds };
    for (const id of idsToRemove) {
        delete nextIds[id];
    }
    if (Object.keys(nextIds).length === 0) {
        delete map[tenantId];
    } else {
        map[tenantId] = {
            docIds: nextIds,
            firstQueuedAt: bucket.firstQueuedAt || Date.now(),
        };
    }
    writePendingFbAuditMap(map);
};

const clearFbAuditTimer = () => {
    if (fbAuditFlushTimer) {
        clearTimeout(fbAuditFlushTimer);
        fbAuditFlushTimer = null;
    }
};

const scheduleFbAuditTimer = (tenantId: string) => {
    clearFbAuditTimer();
    if (activeAuditIntervalMs <= 0 || !activeSyncTenantId || activeSyncTenantId !== tenantId) {
        return;
    }
    const bucket = readPendingFbAuditMap()[tenantId];
    const pendingCount = Object.keys(bucket?.docIds || {}).length;
    if (pendingCount === 0) return;
    const firstAt = bucket?.firstQueuedAt || Date.now();
    const dueAt = firstAt + activeAuditIntervalMs;
    const delay = Math.max(50, dueAt - Date.now());
    fbAuditFlushTimer = setTimeout(() => {
        fbAuditFlushTimer = null;
        void flushPendingFirebaseAuditBatch(tenantId).catch(() => undefined);
    }, delay);
};

const refreshFirebaseAuditIntervalFromSettings = async (tenantId: string): Promise<void> => {
    try {
        const rows = await db.settings.toArray();
        activeAuditIntervalMs = resolveAuditLogSyncIntervalMs(rows[0]?.cloudSyncConfig);
        if (activeSyncTenantId !== tenantId) return;
        const count = getFirebasePendingAuditCount(tenantId);
        if (count === 0) {
            clearFbAuditTimer();
            return;
        }
        if (activeAuditIntervalMs <= 0) {
            clearFbAuditTimer();
            await flushPendingFirebaseAuditBatch(tenantId).catch(() => undefined);
        } else {
            scheduleFbAuditTimer(tenantId);
        }
    } catch {
        // ignore transient settings read failures
    }
};

export const flushPendingFirebaseAuditBatch = async (
    tenantId: string,
    roleDetailsOverride?: ResolvedMemberRoleDetails
): Promise<{ flushedCount: number; bundleCount: number }> => {
    if (!tenantId || isFlushingFbAudit) {
        return { flushedCount: 0, bundleCount: 0 };
    }
    const map = readPendingFbAuditMap();
    const bucket = map[tenantId];
    const queuedIds = Object.keys(bucket?.docIds || {});
    if (queuedIds.length === 0) {
        return { flushedCount: 0, bundleCount: 0 };
    }

    const roleDetails = roleDetailsOverride || (await getEffectiveRoleDetails(tenantId));
    if (
        roleDetails.readFailed ||
        roleDetails.isRevoked ||
        isFirebasePushBlocked() ||
        !canRoleWriteTable(roleDetails.role, 'auditLogs', 'create')
    ) {
        return { flushedCount: 0, bundleCount: 0 };
    }

    await ensureDeviceVaultHydrated();
    const e2eeCfg = await getLocalSyncE2eeConfig();
    if (e2eeCfg && !isDeviceUnlockedForConfig(e2eeCfg)) {
        return { flushedCount: 0, bundleCount: 0 };
    }

    isFlushingFbAudit = true;
    clearFbAuditTimer();
    let flushedCount = 0;
    let bundleCount = 0;
    try {
        const rows = await db.auditLogs.bulkGet(queuedIds);
        const foundLogs: any[] = [];
        const missingIds: string[] = [];
        queuedIds.forEach((id, idx) => {
            const row = rows[idx];
            if (row && row.id) {
                foundLogs.push(row);
            } else {
                missingIds.push(id);
            }
        });
        if (missingIds.length > 0) {
            removePendingFbAuditIds(tenantId, missingIds);
        }
        if (foundLogs.length === 0) {
            return { flushedCount: 0, bundleCount: 0 };
        }

        const bundles = packAuditLogBundles(foundLogs);
        for (const { bundle, sourceIds } of bundles) {
            const docPath = `tenants/${tenantId}/auditLogs`;
            try {
                const prepared = await prepareFirestoreDocForPush('auditLogs', bundle, bundle.id);
                await setDoc(doc(fdb, docPath, bundle.id), prepared, { merge: false });
                removePendingFbAuditIds(tenantId, sourceIds);
                flushedCount += sourceIds.length;
                bundleCount += 1;
            } catch (err) {
                if ((err as Error)?.message?.includes('E2EE_LOCKED')) {
                    break;
                }
                if (isFirestorePermissionDenied(err)) {
                    recordFirebaseSyncNotice(
                        'write:auditLogs:bundle-denied',
                        'auditLogs',
                        `Pengiriman batch log audit ditolak aturan Firestore (permission-denied) untuk role "${roleDetails.role}".`,
                        'warning'
                    );
                    removePendingFbAuditIds(tenantId, sourceIds);
                    continue;
                }
                console.warn('Gagal mengirim batch log audit ke Firebase (akan dicoba ulang):', err);
            }
        }
        return { flushedCount, bundleCount };
    } finally {
        isFlushingFbAudit = false;
        if (activeSyncTenantId === tenantId && getFirebasePendingAuditCount(tenantId) > 0 && activeAuditIntervalMs > 0) {
            scheduleFbAuditTimer(tenantId);
        }
    }
};

export const flushActiveFirebaseAuditLogs = async (): Promise<void> => {
    if (!isFirebaseClientConfigReady) return;
    if (activeSyncTenantId) {
        await flushPendingFirebaseAuditBatch(activeSyncTenantId).catch(() => undefined);
        return;
    }
    const tenantIds = Object.keys(readPendingFbAuditMap());
    for (const tid of tenantIds) {
        await flushPendingFirebaseAuditBatch(tid).catch(() => undefined);
    }
};

const flushPendingFbE2eeQueue = async (
    tenantId: string,
    roleDetailsOverride?: ResolvedMemberRoleDetails
): Promise<void> => {
    const map = readPendingFbQueueMap();
    const bucket = map[tenantId];
    if (!bucket) return;

    const roleDetails = roleDetailsOverride || (await getEffectiveRoleDetails(tenantId));
    if (roleDetails.readFailed || roleDetails.isRevoked || roleDetails.role === 'viewer') {
        return;
    }

    await ensureDeviceVaultHydrated();
    const e2eeCfg = await getLocalSyncE2eeConfig();
    if (e2eeCfg && !isDeviceUnlockedForConfig(e2eeCfg)) return;

    const remainingUpserts: Record<string, { tableName: string; docId: string }> = {};
    const remainingDeletes: Record<string, { tableName: string; docId: string }> = {};

    for (const [key, item] of Object.entries(bucket.deletes || {})) {
        if (!canRoleWriteTable(roleDetails.role, item.tableName, 'delete')) {
            recordFirebaseSyncNotice(
                `write:${item.tableName}:delete`,
                item.tableName,
                `Penghapusan pada "${item.tableName}" dilewati karena role "${roleDetails.role}" tidak memiliki izin hapus di Firestore.`,
                'info'
            );
            continue;
        }
        try {
            await deleteDoc(doc(fdb, `tenants/${tenantId}/${item.tableName}/${item.docId}`));
        } catch (err) {
            if (isFirestorePermissionDenied(err)) {
                recordFirebaseSyncNotice(
                    `write:${item.tableName}:delete`,
                    item.tableName,
                    `Penghapusan pada "${item.tableName}" ditolak aturan Firestore (permission-denied) dan dikeluarkan dari antrean.`,
                    'warning'
                );
                continue;
            }
            remainingDeletes[key] = item;
        }
    }

    for (const [key, item] of Object.entries(bucket.upserts || {})) {
        const canCreateOrUpdate =
            canRoleWriteTable(roleDetails.role, item.tableName, 'create') ||
            canRoleWriteTable(roleDetails.role, item.tableName, 'update');
        if (!canCreateOrUpdate) {
            recordFirebaseSyncNotice(
                `write:${item.tableName}:upsert`,
                item.tableName,
                `Perubahan lokal pada "${item.tableName}" tidak dikirim ke cloud karena role "${roleDetails.role}" hanya baca pada tabel tersebut.`,
                'info'
            );
            continue;
        }
        try {
            let localDoc: any = null;
            if (item.tableName === 'settings') {
                const rows = await db.settings.toArray();
                localDoc = rows[0] ? sanitizeSettingsForExternalSync(rows[0]) : null;
            } else {
                const isNum = isNumericKeyTable(item.tableName);
                const lookupKey = isNum && !isNaN(Number(item.docId)) ? Number(item.docId) : item.docId;
                localDoc = await (db as any)[item.tableName]?.get(lookupKey);
            }
            if (!localDoc) continue;
            const prepared = await prepareFirestoreDocForPush(item.tableName, {
                ...localDoc,
                lastModified: localDoc.lastModified || Date.now(),
            }, item.docId);
            await setDoc(doc(fdb, `tenants/${tenantId}/${item.tableName}`, item.docId), prepared, { merge: false });
            if (item.tableName === 'settings') {
                const fullSettingsRows = await db.settings.toArray();
                if (fullSettingsRows[0]) {
                    await syncPublicPortalConfig(tenantId, fullSettingsRows[0] as PondokSettings);
                }
            }
        } catch (err) {
            if (isFirestorePermissionDenied(err)) {
                recordFirebaseSyncNotice(
                    `write:${item.tableName}:upsert`,
                    item.tableName,
                    `Sinkronisasi "${item.tableName}" ditolak aturan Firestore (permission-denied) dan dikeluarkan dari antrean agar tidak mengulang terus-menerus.`,
                    'warning'
                );
                continue;
            }
            remainingUpserts[key] = item;
        }
    }

    map[tenantId] = { upserts: remainingUpserts, deletes: remainingDeletes };
    writePendingFbQueueMap(map);
};

const prepareFirestoreDocForPush = async (tableName: string, payload: any, docId?: string): Promise<any> => {
    const e2eeCfg = await getLocalSyncE2eeConfig();
    const safePayload = tableName === 'users'
        ? sanitizeUserForExternalSync(payload, Boolean(e2eeCfg))
        : tableName === 'settings'
        ? sanitizeSettingsForExternalSync(payload)
        : payload;
    if (!e2eeCfg) {
        return sanitizeForFirestore(safePayload);
    }

    const resolvedDocId = docId || (tableName === 'settings' ? 'main' : (payload?.id ?? payload?.santriId)?.toString());
    const wrapped = await wrapSyncRecordWithE2ee(safePayload, e2eeCfg, {
        context: `fs-${tableName}`,
        docId: resolvedDocId ? String(resolvedDocId) : undefined,
        includePublicSettingsMeta: tableName === 'settings',
    });
    return sanitizeForFirestore(wrapped);
};

export type FirestoreUnwrapResult =
    | { ok: true; data: any }
    | { ok: false; locked: true; plaintextRejected?: false; e2eeConfig?: E2eeConfig }
    | { ok: false; locked?: false; plaintextRejected: true; rawData: any };

export const unwrapFirestoreDocFromCloud = async (
    rawData: any,
    aadCheck?: { expectedContext?: string; expectedDocId?: string; rejectPlaintext?: boolean }
): Promise<FirestoreUnwrapResult> => {
    // Dekripsi hybrid biodata PSB publik (__e2ee_bio di dalam customData) bila berasal dari Portal PSB Firebase
    if (rawData && typeof rawData.customData === 'string' && rawData.customData.includes('__e2ee_bio')) {
        try {
            const parsedCustom = JSON.parse(rawData.customData);
            const env = tryParseE2eeEnvelope(parsedCustom?.__e2ee_bio);
            if (env) {
                const unwrappedBio = await unwrapSyncRecordEnvelope(env, { expectedContext: 'psb' });
                if (!unwrappedBio.ok) {
                    return { ok: false, locked: true };
                }
                const bio = unwrappedBio.data as Record<string, any>;
                const { __e2ee_bio: _removed, ...restCustom } = parsedCustom;
                const mergedCustom: Record<string, any> = { ...restCustom };
                const topKeys = new Set(Object.keys(rawData));
                for (const [bk, bv] of Object.entries(bio || {})) {
                    if (!topKeys.has(bk) && mergedCustom[bk] === undefined && bk !== 'namaLengkap' && bk !== 'nomorRegistrasi') {
                        mergedCustom[bk] = bv;
                    }
                }
                return {
                    ok: true,
                    data: {
                        ...rawData,
                        ...bio,
                        customData: JSON.stringify(mergedCustom),
                    },
                };
            }
        } catch {
            // Biarkan lanjut ke unwrap standar di bawah jika JSON tidak valid
        }
    }

    return await unwrapSyncRecordEnvelope(rawData, aadCheck);
};

const syncLockedE2eeMetaToLocal = async (meta?: E2eeConfig) => {
    if (!meta || !meta.enabled) return;
    const local = await db.settings.toArray();
    if (local.length > 0) {
        const localCfg = local[0].e2eeConfig;
        if (localCfg && localCfg.enabled === false && localCfg.keyId === meta.keyId) {
            const remoteTs = Date.parse(meta.updatedAt || '') || 0;
            const localTs = Date.parse(localCfg.disabledAt || localCfg.updatedAt || '') || 0;
            if (remoteTs <= localTs) {
                return;
            }
        }
        if (!localCfg?.enabled || localCfg.keyId !== meta.keyId) {
            await db.settings.update(local[0].id!, { e2eeConfig: meta });
        }
    } else {
        await db.settings.add({ e2eeConfig: meta } as any);
    }
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(E2EE_CHANGED_EVENT));
    }
};

const applyDexieMods = (baseObj: any, mods: Record<string, any>) => {
    const cloned = baseObj ? safeClone(baseObj) : {};
    if (!mods || typeof mods !== 'object') return cloned;
    for (const [keyPath, value] of Object.entries(mods)) {
        if (!keyPath.includes('.')) {
            if (value === undefined) {
                delete cloned[keyPath];
            } else {
                cloned[keyPath] = value;
            }
        } else {
            const parts = keyPath.split('.');
            let cur = cloned;
            for (let i = 0; i < parts.length - 1; i++) {
                const p = parts[i];
                if (cur[p] === undefined || cur[p] === null || typeof cur[p] !== 'object') {
                    cur[p] = {};
                }
                cur = cur[p];
            }
            const lastKey = parts[parts.length - 1];
            if (value === undefined) {
                delete cur[lastKey];
            } else {
                cur[lastKey] = value;
            }
        }
    }
    return cloned;
};

const beginCloudSync = () => {
    cloudSyncDepth += 1;
    isSyncingFromCloud = cloudSyncDepth > 0;
    setAuditSyncMute(isSyncingFromCloud);
};

const endCloudSync = () => {
    cloudSyncDepth = Math.max(0, cloudSyncDepth - 1);
    isSyncingFromCloud = cloudSyncDepth > 0;
    setAuditSyncMute(isSyncingFromCloud);
};

export const buildPublicPortalPayload = (settings: PondokSettings, psbE2eeFingerprint?: string) => {
    const rawPortal = settings.portalConfig;
    const sanitizedPortal =
        sanitizePortalConfigForPublic(rawPortal, {
            encryptedKey: rawPortal?.gasEndpoint
                ? encodePortalKey(
                      rawPortal.gasEndpoint,
                      rawPortal.portalId || 'default-portal',
                      rawPortal.gasPublicKey || rawPortal.gasApiKey || ''
                  )
                : '',
        }) || {};
    const effectiveFp = psbE2eeFingerprint || settings.e2eeConfig?.publicKeyFingerprint || '';
    const psbE2ee =
        settings.e2eeConfig?.enabled &&
        settings.e2eeConfig?.modules?.psb &&
        settings.e2eeConfig?.publicKeySpki &&
        settings.e2eeConfig?.keyId
            ? {
                enabled: true,
                keyId: settings.e2eeConfig.keyId,
                publicKeySpki: settings.e2eeConfig.publicKeySpki,
                ...(effectiveFp ? { fingerprint: effectiveFp } : {}),
            }
            : null;
    return {
        namaPonpes: settings.namaPonpes,
        logoPonpesUrl: settings.logoPonpesUrl || '',
        telepon: settings.telepon || '',
        email: settings.email || '',
        website: settings.website || '',
        portalConfig: sanitizedPortal,
        psbConfig: sanitizePsbConfigForPortalWali(settings.psbConfig) || {
            tahunAjaranAktif: settings.psbConfig?.tahunAjaranAktif || '',
        },
        psbE2ee,
        updatedAt: Date.now(),
    };
};

const isFirestorePermissionDenied = (error: unknown): boolean => {
    const code = String((error as { code?: string })?.code || '');
    const msg = String((error as { message?: string })?.message || error || '');
    return code === 'permission-denied' || /permission[-_ ]denied|missing or insufficient permissions|insufficient permissions/i.test(msg);
};

const syncPublicPortalConfig = async (tenantId: string, settings: PondokSettings) => {
    const currentUid = auth?.currentUser?.uid;
    if (currentUid && currentUid !== tenantId) {
        console.info(`Lewati pembaruan root publicPortals/${tenantId}: hanya pemilik tenant yang diizinkan memperbarui profil utama Portal Wali.`);
        return;
    }

    try {
        let fp = settings.e2eeConfig?.publicKeyFingerprint || '';
        if (!fp && settings.e2eeConfig?.enabled && settings.e2eeConfig?.modules?.psb && settings.e2eeConfig?.publicKeySpki) {
            fp = await computePublicKeyFingerprint(settings.e2eeConfig.publicKeySpki).catch(() => '');
        }
        await setDoc(doc(fdb, 'publicPortals', tenantId), buildPublicPortalPayload(settings, fp), { merge: true });
    } catch (error) {
        if (isFirestorePermissionDenied(error)) {
            console.warn(`Pembaruan root publicPortals/${tenantId} ditolak aturan Firestore (khusus pemilik tenant); sinkronisasi data internal tetap berjalan.`);
            return;
        }
        handleFirestoreError(error, OperationType.WRITE, `publicPortals/${tenantId}`);
    }
};

const getTime = (val: unknown) => {
    if (!val) return 0;
    if (typeof val === 'number') return val;
    const t = new Date(val as string | number | Date).getTime();
    return Number.isNaN(t) ? 0 : t;
};

export const startFirebaseSync = (tenantId: string) => {
    stopFirebaseSync();

    if (!isFirebaseClientConfigReady) {
        return;
    }

    const sessionToken = ++currentSyncSession;
    clearFirebaseSyncNotices();

    const activeTenantIdPromise = db.settings
        .toArray()
        .then((settings) => settings[0]?.cloudSyncConfig?.firebasePairedTenantId?.trim() || tenantId);

    void activeTenantIdPromise.then(async (actualId) => {
        try {
            if (sessionToken !== currentSyncSession) return;
            await ensureDeviceVaultHydrated();
            if (sessionToken !== currentSyncSession) return;

            const roleDetails = await resolveCurrentMemberRoleDetails(actualId);
            if (sessionToken !== currentSyncSession) return;

            activeRoleDetails = roleDetails;
            activeSyncTenantId = actualId;

        const initialSettingsRows = await db.settings.toArray().catch(() => []);
        if (sessionToken !== currentSyncSession) return;
        activeAuditIntervalMs = resolveAuditLogSyncIntervalMs(initialSettingsRows[0]?.cloudSyncConfig);

        const isViewer = roleDetails.role === 'viewer' && !roleDetails.readFailed && !roleDetails.isRevoked;
        const pushBlocked = roleDetails.readFailed || roleDetails.isRevoked || roleDetails.role === 'viewer';

        setFirebaseSyncRoleState({
            active: true,
            tenantId: actualId,
            role: roleDetails.role,
            readFailed: roleDetails.readFailed,
            isRevoked: roleDetails.isRevoked,
            pushBlocked,
            viewerReadOnly: isViewer,
            errorMessage: roleDetails.errorMessage,
        });

        if (roleDetails.isRevoked) {
            recordFirebaseSyncNotice(
                'role:revoked',
                '*',
                roleDetails.errorMessage || 'Akses Anda ke tenant Firebase ini telah dicabut.',
                'error'
            );
            return;
        }

        if (roleDetails.readFailed) {
            recordFirebaseSyncNotice(
                'role:read-failed',
                '*',
                roleDetails.errorMessage || 'Gagal membaca role anggota. Mode baca-saja konservatif diaktifkan.',
                'error'
            );
        }

        let hadLockedDocs = false;

        if (typeof window !== 'undefined') {
            const onE2eeUnlock = async () => {
                if (sessionToken !== currentSyncSession) return;
                const needsFlush = !pushBlocked && hasPendingFbOps(actualId);
                const auditBucket = readPendingFbAuditMap()[actualId];
                const hasDueAudit =
                    !pushBlocked &&
                    Boolean(auditBucket && Object.keys(auditBucket.docIds || {}).length > 0) &&
                    (activeAuditIntervalMs <= 0 || Date.now() - (auditBucket?.firstQueuedAt || 0) >= activeAuditIntervalMs);
                if (!hadLockedDocs && !needsFlush && !hasDueAudit) return;
                const rows = await db.settings.toArray();
                const activeCfg = rows[0]?.e2eeConfig;
                if (!activeCfg?.enabled || isDeviceUnlockedForConfig(activeCfg)) {
                    hadLockedDocs = false;
                    if (!pushBlocked) {
                        await flushPendingFbE2eeQueue(actualId, roleDetails).catch(() => {});
                        if (hasDueAudit) {
                            await flushPendingFirebaseAuditBatch(actualId, roleDetails).catch(() => {});
                        }
                    }
                    await downloadAllFromFirebase(actualId).catch(() => {});
                }
            };
            window.addEventListener(E2EE_CHANGED_EVENT, onE2eeUnlock);
            unsubscribers.push(() => window.removeEventListener(E2EE_CHANGED_EVENT, onE2eeUnlock));

            const handlePageHide = () => {
                if (sessionToken !== currentSyncSession || pushBlocked) return;
                if (getFirebasePendingAuditCount(actualId) > 0) {
                    void flushPendingFirebaseAuditBatch(actualId, roleDetails).catch(() => {});
                }
            };
            const handleVisibilityChange = () => {
                if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
                    handlePageHide();
                }
            };
            if (typeof document !== 'undefined') {
                document.addEventListener('visibilitychange', handleVisibilityChange);
                unsubscribers.push(() => document.removeEventListener('visibilitychange', handleVisibilityChange));
            }
            window.addEventListener('pagehide', handlePageHide);
            unsubscribers.push(() => window.removeEventListener('pagehide', handlePageHide));
        }

        if (!pushBlocked && hasPendingFbOps(actualId)) {
            await flushPendingFbE2eeQueue(actualId, roleDetails).catch(() => {});
            if (sessionToken !== currentSyncSession) return;
        }

        if (!pushBlocked && getFirebasePendingAuditCount(actualId) > 0) {
            const auditBucket = readPendingFbAuditMap()[actualId];
            if (activeAuditIntervalMs <= 0 || Date.now() - (auditBucket?.firstQueuedAt || 0) >= activeAuditIntervalMs) {
                await flushPendingFirebaseAuditBatch(actualId, roleDetails).catch(() => {});
                if (sessionToken !== currentSyncSession) return;
            } else {
                scheduleFbAuditTimer(actualId);
            }
        }

        // Pantau perubahan role / pencabutan akses secara runtime pada memberLinks/{uid}
        const currentUid = auth?.currentUser?.uid;
        if (!roleDetails.isOwner && currentUid) {
            const memberLinkDocRef = doc(fdb, `tenants/${actualId}/metadata/memberLinks`, currentUid);
            let hadMemberLinkDoc = roleDetails.isMember && !roleDetails.isLegacyDefaultRole;
            const roleWatchUnsub = onSnapshot(
                memberLinkDocRef as never,
                (memberSnap: any) => {
                    if (sessionToken !== currentSyncSession) return;
                    const exists = Boolean(memberSnap?.exists?.());
                    if (!exists) {
                        if (hadMemberLinkDoc) {
                            recordFirebaseSyncNotice(
                                'role:revoked-runtime',
                                '*',
                                'Akses anggota Anda pada tenant ini baru saja dicabut. Sinkronisasi dihentikan.',
                                'error'
                            );
                            stopFirebaseSync();
                            setFirebaseSyncRoleState({
                                active: true,
                                tenantId: actualId,
                                role: 'viewer',
                                readFailed: false,
                                isRevoked: true,
                                pushBlocked: true,
                                viewerReadOnly: false,
                                errorMessage: 'Akses anggota Anda ke tenant ini telah dicabut oleh pemilik.',
                            });
                            if (typeof window !== 'undefined') {
                                window.dispatchEvent(new CustomEvent(ESANTRI_FB_RUNTIME_ROLE_CHANGED_EVENT));
                            }
                        }
                        return;
                    }
                    hadMemberLinkDoc = true;
                    const data = memberSnap.data?.() || {};
                    const nextRole: FirebaseEffectiveRole = isValidTenantMemberRole(data.role)
                        ? normalizeTenantMemberRole(data.role)
                        : 'admin';
                    if (nextRole !== roleDetails.role) {
                        recordFirebaseSyncNotice(
                            `role:changed:${nextRole}`,
                            '*',
                            `Role akses Firebase Anda diperbarui menjadi "${nextRole}". Sinkronisasi disesuaikan ulang.`,
                            nextRole === 'viewer' ? 'warning' : 'info'
                        );
                        if (typeof window !== 'undefined') {
                            window.dispatchEvent(
                                new CustomEvent(ESANTRI_FB_RUNTIME_ROLE_CHANGED_EVENT, {
                                    detail: { previousRole: roleDetails.role, nextRole },
                                })
                            );
                        }
                        startFirebaseSync(tenantId);
                    }
                },
                (err: unknown) => {
                    if (isFirestorePermissionDenied(err)) {
                        roleWatchUnsub();
                    }
                }
            );
            unsubscribers.push(roleWatchUnsub);
        }

        // B5: Hanya pasang onSnapshot pada tabel yang boleh dibaca oleh role saat ini
        TABLES_TO_SYNC.forEach((tableName) => {
            if (!canRoleReadTable(roleDetails.role, tableName)) {
                return;
            }

            const path = `tenants/${actualId}/${tableName}`;
            const isSettings = tableName === 'settings';
            const target = isSettings ? doc(fdb, path, 'main') : buildBoundedCollectionTarget(path, tableName);

            let tableUnsub: (() => void) | null = null;
            const unsub = onSnapshot(
                target as never,
                async (snap: any) => {
                    if (sessionToken !== currentSyncSession) return;
                    beginCloudSync();
                    let pendingPendaftarCloudCleanup: Array<{ docId: string; survivorId: number }> = [];
                    let ranPendaftarReconcile = false;
                    try {
                        const isNum = isNumericKeyTable(tableName);
                        const isPendaftarTable = tableName === 'pendaftar';
                        const localPendaftarRows = isPendaftarTable ? await db.pendaftar.toArray() : [];
                        const pendaftarWorkingPool = isPendaftarTable ? [...localPendaftarRows] : [];
                        const reservedPsbIds = isPendaftarTable
                            ? new Set<number>(localPendaftarRows.map((p) => p.id).filter((id) => typeof id === 'number'))
                            : new Set<number>();
                        const stagedPendaftarMap = new Map<number, { item: any; dirty: boolean }>();
                        if (isPendaftarTable) {
                            for (const p of localPendaftarRows) {
                                if (typeof p.id === 'number') {
                                    stagedPendaftarMap.set(p.id, { item: p, dirty: false });
                                }
                            }
                        }

                        const processDoc = async (rawDocData: any, docId: string) => {
                            if (isPendingDeleteFbOp(actualId, tableName, docId)) {
                                return null;
                            }
                            const e2eeCfg = await getLocalE2eeConfig();
                            const rejectPlaintext = Boolean(
                                e2eeCfg?.enabled &&
                                (e2eeCfg?.modules?.sync || (tableName === 'pendaftar' && e2eeCfg?.modules?.psb))
                            );
                            const unwrapped = await unwrapFirestoreDocFromCloud(rawDocData, {
                                expectedContext: `fs-${tableName}`,
                                expectedDocId: docId,
                                rejectPlaintext,
                            });
                            if (!unwrapped.ok) {
                                if (unwrapped.plaintextRejected) {
                                    quarantinePlaintextDoc(tableName, docId, unwrapped.rawData);
                                    console.warn(`Dokumen Firestore plaintext (${tableName}/${docId}) ditolak karena E2EE aktif.`);
                                    return null;
                                }
                                hadLockedDocs = true;
                                if (unwrapped.e2eeConfig) {
                                    await syncLockedE2eeMetaToLocal(unwrapped.e2eeConfig);
                                }
                                return null;
                            }
                            clearQuarantineKeyIfPresent(tableName, docId);
                            const docData = unwrapped.data;
                            if (tableName === 'users' && docData.isDefaultAdmin) return null;

                            const rawId = docData.id ?? docData.santriId ?? docId;
                            const targetId = isNum && rawId !== undefined && !isNaN(Number(rawId)) ? Math.floor(Number(rawId)) : rawId;
                            const cloudTime = getTime(docData.lastModified);

                            const normalizedDocBase: any = { ...docData };
                            if (isPendaftarTable && isNaN(Number(docId))) {
                                normalizedDocBase.customData = withPsbCloudSubmissionId(normalizedDocBase.customData, docId);
                            }
                            if (isNum && typeof targetId === 'number' && !isNaN(targetId)) {
                                if (tableName === 'saldoSantri') {
                                    normalizedDocBase.santriId = targetId;
                                } else {
                                    normalizedDocBase.id = targetId;
                                }
                            }

                            if (isPendaftarTable) {
                                const numericTargetId = typeof targetId === 'number' && !isNaN(targetId) && targetId > 0 ? targetId : undefined;
                                let localMatch = numericTargetId !== undefined ? stagedPendaftarMap.get(numericTargetId)?.item : undefined;
                                if (!localMatch && !normalizedDocBase.deleted) {
                                    localMatch = findMatchingPendaftarInPool(pendaftarWorkingPool, normalizedDocBase);
                                }

                                if (!localMatch) {
                                    const assignedId = numericTargetId ?? deriveDeterministicPsbId(normalizedDocBase, '', reservedPsbIds);
                                    const sanitized = sanitizePendaftar({ ...normalizedDocBase, id: assignedId });
                                    stagedPendaftarMap.set(sanitized.id, { item: sanitized, dirty: true });
                                    if (!sanitized.deleted) {
                                        pendaftarWorkingPool.push(sanitized);
                                    }
                                    if (String(docId) !== String(sanitized.id)) {
                                        pendingPendaftarCloudCleanup.push({ docId: String(docId), survivorId: sanitized.id });
                                    }
                                    return sanitized;
                                }

                                const localTime = getTime(localMatch.lastModified);
                                if (normalizedDocBase.deleted && cloudTime >= localTime && numericTargetId === localMatch.id) {
                                    const tombstone = sanitizePendaftar({ ...localMatch, ...normalizedDocBase, id: localMatch.id, deleted: true });
                                    stagedPendaftarMap.set(tombstone.id, { item: tombstone, dirty: true });
                                    const wIdx = pendaftarWorkingPool.findIndex((p) => p.id === tombstone.id);
                                    if (wIdx >= 0) pendaftarWorkingPool[wIdx] = tombstone;
                                    return tombstone;
                                }

                                if (!normalizedDocBase.deleted) {
                                    const merged = mergePendaftarRecordsPreservingProgress(localMatch, normalizedDocBase, {
                                        sourceType: 'peer_sync',
                                        existingTime: localTime,
                                        incomingTime: cloudTime,
                                        preserveTargetId: localMatch.id,
                                    });
                                    if (String(docId) !== String(localMatch.id)) {
                                        pendingPendaftarCloudCleanup.push({ docId: String(docId), survivorId: localMatch.id });
                                    }
                                    const { lastModified: _m1, ...mergedBody } = merged;
                                    const { lastModified: _m2, ...localBody } = localMatch;
                                    if (cloudTime > localTime || JSON.stringify(mergedBody) !== JSON.stringify(localBody)) {
                                        stagedPendaftarMap.set(merged.id, { item: merged, dirty: true });
                                        const wIdx = pendaftarWorkingPool.findIndex((p) => p.id === merged.id);
                                        if (wIdx >= 0) pendaftarWorkingPool[wIdx] = merged;
                                        else pendaftarWorkingPool.push(merged);
                                        return merged;
                                    }
                                }
                                return null;
                            }

                            const localItem = await (db as any)[tableName].get(
                                isSettings ? (await (db as any)[tableName].toArray())[0]?.id : targetId
                            );
                            const localTime = localItem ? getTime(localItem.lastModified) : 0;
                            const normalizedDoc = tableName === 'users'
                                ? mergeSyncedUserCredentials(normalizedDocBase, localItem)
                                : normalizedDocBase;

                            if (!localItem || cloudTime > localTime) {
                                if (tableName === 'inventaris' && localItem) {
                                    const servisA = Array.isArray(localItem.riwayatServis) ? localItem.riwayatServis : [];
                                    const servisB = Array.isArray(normalizedDoc.riwayatServis) ? normalizedDoc.riwayatServis : [];
                                    if (servisA.length > 0 || servisB.length > 0) {
                                        const sMap = new Map<string, any>();
                                        servisA.forEach((s: any) => { if (s?.id) sMap.set(s.id, s); });
                                        servisB.forEach((s: any) => { if (s?.id) sMap.set(s.id, s); });
                                        normalizedDoc.riwayatServis = Array.from(sMap.values()).sort((a, b) =>
                                            String(a.tanggal || '').localeCompare(String(b.tanggal || ''))
                                        );
                                    }
                                    const pinjamA = Array.isArray(localItem.riwayatPeminjaman) ? localItem.riwayatPeminjaman : [];
                                    const pinjamB = Array.isArray(normalizedDoc.riwayatPeminjaman) ? normalizedDoc.riwayatPeminjaman : [];
                                    if (pinjamA.length > 0 || pinjamB.length > 0) {
                                        const pMap = new Map<string, any>();
                                        pinjamA.forEach((p: any) => { if (p?.id) pMap.set(p.id, p); });
                                        pinjamB.forEach((p: any) => {
                                            if (!p?.id) return;
                                            const prev = pMap.get(p.id);
                                            if (prev && prev.status === 'Dikembalikan' && p.status !== 'Dikembalikan') return;
                                            pMap.set(p.id, p);
                                        });
                                        const mergedLoans = Array.from(pMap.values()).sort((a, b) =>
                                            String(a.tanggalPinjam || '').localeCompare(String(b.tanggalPinjam || ''))
                                        );
                                        normalizedDoc.riwayatPeminjaman = mergedLoans;
                                        normalizedDoc.statusPinjam = mergedLoans.some((l: any) => l.status === 'Dipinjam') ? 'Dipinjam' : 'Tersedia';
                                    }
                                }
                                return normalizedDoc;
                            }

                            if (cloudTime === localTime) {
                                const { lastModified: _cloudTime, ...cloudData } = normalizedDoc;
                                const { lastModified: _localTime, ...localData } = localItem;
                                if (JSON.stringify(cloudData) !== JSON.stringify(localData)) {
                                    return normalizedDoc;
                                }
                            }

                            return null;
                        };

                        if (isSettings) {
                            if (snap.exists()) {
                                const data = snap.data();
                                const result = await processDoc(data, 'main');
                                if (result) {
                                    const local = await db.settings.toArray();
                                    if (local.length > 0) {
                                        const { id, ...rest } = result;
                                        const mergedSettings = mergeSettingsPreservingLocalSecrets(rest, local[0], mergePortalConfig);
                                        await db.settings.update(local[0].id!, mergedSettings);
                                    } else {
                                        await db.settings.add(result);
                                    }
                                    void refreshFirebaseAuditIntervalFromSettings(actualId);
                                }
                            }
                        } else {
                            const batch: any[] = [];
                            const idsToDelete: any[] = [];

                            for (const change of snap.docChanges()) {
                                const data = change.doc.data();
                                if (change.type === 'added' || change.type === 'modified') {
                                    const result = await processDoc(data, change.doc.id);
                                    if (result && !isPendaftarTable) {
                                        if (tableName === 'auditLogs' && isAuditLogBundle(result)) {
                                            const entries = extractAuditLogEntries(result);
                                            if (entries.length > 0) {
                                                const entryIds = entries.map((e) => e.id).filter(Boolean);
                                                const existingRows = entryIds.length > 0
                                                    ? await db.auditLogs.bulkGet(entryIds)
                                                    : [];
                                                const existingMap = new Map<string, any>();
                                                existingRows.forEach((row) => {
                                                    if (row?.id) existingMap.set(row.id, row);
                                                });
                                                for (const entry of entries) {
                                                    const localEntry = existingMap.get(entry.id);
                                                    if (!localEntry || getTime(entry.lastModified) > getTime(localEntry.lastModified)) {
                                                        batch.push(entry);
                                                    }
                                                }
                                            }
                                        } else {
                                            batch.push(result);
                                        }
                                    }
                                } else if (change.type === 'removed') {
                                    const rawDelId = data?.id ?? data?.santriId ?? change.doc.id;
                                    const delTargetId = isNum && rawDelId !== undefined && !isNaN(Number(rawDelId)) ? Number(rawDelId) : rawDelId;
                                    idsToDelete.push(delTargetId);
                                }
                            }

                            if (isPendaftarTable) {
                                for (const entry of stagedPendaftarMap.values()) {
                                    if (entry.dirty) {
                                        batch.push(entry.item);
                                    }
                                }
                            }

                            if (batch.length > 0) await (db as any)[tableName].bulkPut(batch);
                            if (idsToDelete.length > 0) await (db as any)[tableName].bulkDelete(idsToDelete);
                            if (isPendaftarTable) {
                                const reconciledCount = await reconcileDuplicatePendaftarInDb(db).catch(() => 0);
                                ranPendaftarReconcile = reconciledCount > 0;
                            }
                            if ((batch.length > 0 || idsToDelete.length > 0) && LEDGER_AUDIT_TABLES.has(tableName)) {
                                scheduleRealtimeLedgerAudit();
                            }
                        }
                    } finally {
                        endCloudSync();
                    }

                    if (
                        tableName === 'pendaftar' &&
                        (pendingPendaftarCloudCleanup.length > 0 || ranPendaftarReconcile) &&
                        !pushBlocked &&
                        !roleDetails.readFailed &&
                        !roleDetails.isRevoked &&
                        canRoleWriteTable(roleDetails.role, 'pendaftar', 'update')
                    ) {
                        void (async () => {
                            try {
                                const e2eeCfg = await getLocalSyncE2eeConfig();
                                if (e2eeCfg && !isDeviceUnlockedForConfig(e2eeCfg)) return;
                                const canDelPendaftar = canRoleWriteTable(roleDetails.role, 'pendaftar', 'delete');
                                const pushedSurvivors = new Set<number>();
                                for (const { survivorId } of pendingPendaftarCloudCleanup) {
                                    if (pushedSurvivors.has(survivorId)) continue;
                                    const survivorRow = await db.pendaftar.get(survivorId);
                                    if (!survivorRow || survivorRow.deleted) continue;
                                    const payload = { ...survivorRow, lastModified: survivorRow.lastModified || Date.now() };
                                    const prepared = await prepareFirestoreDocForPush('pendaftar', payload, String(survivorId));
                                    await setDoc(doc(fdb, path, String(survivorId)), prepared, { merge: false });
                                    pushedSurvivors.add(survivorId);
                                }
                                if (canDelPendaftar) {
                                    for (const { docId, survivorId } of pendingPendaftarCloudCleanup) {
                                        if (!docId || docId === String(survivorId)) continue;
                                        if (!pushedSurvivors.has(survivorId)) continue;
                                        await deleteDoc(doc(fdb, path, docId)).catch(() => undefined);
                                    }
                                }
                            } catch {
                                // Abaikan error non-fatal pembersihan dokumen kembar cloud
                            }
                        })();
                    }
                },
                (error: unknown) => {
                    // B4: Tangani permission-denied per tabel secara non-fatal dan hentikan listener tabel tersebut agar tidak retry tak berujung.
                    if (isFirestorePermissionDenied(error)) {
                        recordFirebaseSyncNotice(
                            `read:${tableName}`,
                            tableName,
                            `Sinkronisasi baca tabel "${tableName}" dilewati (izin role "${roleDetails.role}" / aturan Firestore membatasi akses).`,
                            'warning'
                        );
                        if (tableUnsub) {
                            try {
                                tableUnsub();
                            } catch {
                                // ignore
                            }
                        }
                        return;
                    }
                    console.warn(`Listener Firestore tabel "${tableName}" mengalami gangguan:`, error);
                }
            );
            tableUnsub = unsub;
            unsubscribers.push(unsub);
        });

        // Hook Dexie untuk guard viewer/readFailed & sinkronisasi tulis sesuai role
        TABLES_TO_SYNC.forEach((tableName) => {
            const table = (db as any)[tableName];
            const isNum = isNumericKeyTable(tableName);

            const guardViewerOrBlocked = (op: FirebaseWriteOp, mods?: any) => {
                if (isSyncingFromCloud) return false;
                if (tableName === 'settings' && op === 'update' && isSettingsCloudConfigOnlyUpdate(mods)) {
                    return false;
                }
                if (isViewer || roleDetails.readFailed) {
                    const reason = roleDetails.readFailed
                        ? roleDetails.errorMessage || 'Role anggota belum dapat diverifikasi. Perubahan lokal ditahan sementara.'
                        : 'Mode Viewer (Hanya Baca): Anda hanya dapat melihat data; perubahan lokal diblokir dan tidak disinkronkan.';
                    notifyFirebaseWriteBlocked(reason);
                    throw new Error(`VIEWER_READ_ONLY: ${reason}`);
                }
                return true;
            };

            const creatingHook = function (this: any, primKey: any, obj: any) {
                if (isSyncingFromCloud) return;
                guardViewerOrBlocked('create');
                if (!canRoleWriteTable(roleDetails.role, tableName, 'create')) {
                    recordFirebaseSyncNotice(
                        `write:${tableName}:create`,
                        tableName,
                        `Penambahan lokal pada "${tableName}" tidak disinkronkan ke cloud karena role "${roleDetails.role}" tidak memiliki izin tulis di tabel ini.`,
                        'info'
                    );
                    return;
                }
                let assignedId = primKey ?? obj?.id ?? obj?.santriId;
                if (assignedId === undefined && isNum && tableName !== 'saldoSantri' && obj && typeof obj === 'object') {
                    assignedId = generateSyncSafeNumericId();
                    obj.id = assignedId;
                }
                const formatAndSend = (key: any) => {
                    const finalKey = key ?? obj?.id ?? obj?.santriId ?? assignedId;
                    const normalizedKey = isNum && finalKey !== undefined && !isNaN(Number(finalKey)) ? Number(finalKey) : finalKey;
                    const payload = {
                        ...obj,
                        ...(normalizedKey !== undefined && tableName !== 'saldoSantri' ? { id: normalizedKey } : {}),
                        ...(tableName === 'saldoSantri' && normalizedKey !== undefined ? { santriId: normalizedKey } : {})
                    };
                    if (tableName === 'settings') {
                        setTimeout(() => void refreshFirebaseAuditIntervalFromSettings(actualId), 0);
                    }
                    if (tableName === 'auditLogs' && activeAuditIntervalMs > 0) {
                        const auditId = payload.id ? String(payload.id) : '';
                        if (auditId) {
                            enqueuePendingFbAuditLog(actualId, auditId);
                            scheduleFbAuditTimer(actualId);
                            return;
                        }
                    }
                    void syncLocalToFirebase(actualId, tableName, payload, 'create');
                };

                if (assignedId !== undefined) {
                    formatAndSend(assignedId);
                    if (primKey === undefined && tableName !== 'saldoSantri') {
                        return assignedId;
                    }
                } else if (this) {
                    const prevOnSuccess = this.onsuccess;
                    this.onsuccess = function (key: any) {
                        if (typeof prevOnSuccess === 'function') {
                            prevOnSuccess.apply(this, arguments as any);
                        }
                        formatAndSend(key);
                    };
                } else {
                    formatAndSend(undefined);
                }
            };
            const updatingHook = (mods: any, primKey: any, obj: any) => {
                if (isSyncingFromCloud) return;
                if (tableName === 'settings') {
                    setTimeout(() => void refreshFirebaseAuditIntervalFromSettings(actualId), 0);
                }
                if (tableName === 'settings' && isSettingsCloudConfigOnlyUpdate(mods)) return;
                guardViewerOrBlocked('update', mods);
                if (!canRoleWriteTable(roleDetails.role, tableName, 'update')) {
                    recordFirebaseSyncNotice(
                        `write:${tableName}:update`,
                        tableName,
                        `Pembaruan lokal pada "${tableName}" tidak disinkronkan ke cloud karena role "${roleDetails.role}" tidak memiliki izin ubah di tabel ini.`,
                        'info'
                    );
                    return;
                }
                const targetId = obj?.id ?? obj?.santriId ?? primKey;
                const normalizedId = isNum && targetId !== undefined && !isNaN(Number(targetId)) ? Number(targetId) : targetId;
                const mergedObj = applyDexieMods(obj, mods);
                const payload = {
                    ...mergedObj,
                    ...(normalizedId !== undefined && tableName !== 'saldoSantri' ? { id: normalizedId } : {}),
                    ...(tableName === 'saldoSantri' && normalizedKeyForSaldo(tableName, normalizedId)),
                };
                void syncLocalToFirebase(actualId, tableName, payload, 'update');
            };
            const deletingHook = (primKey: any) => {
                if (isSyncingFromCloud) return;
                guardViewerOrBlocked('delete');
                if (!canRoleWriteTable(roleDetails.role, tableName, 'delete')) {
                    recordFirebaseSyncNotice(
                        `write:${tableName}:delete`,
                        tableName,
                        `Penghapusan lokal pada "${tableName}" tidak disinkronkan ke cloud karena role "${roleDetails.role}" tidak memiliki izin hapus di tabel ini.`,
                        'info'
                    );
                    return;
                }
                const docId = tableName === 'settings' ? 'main' : primKey.toString();
                void deleteFromFirebase(actualId, tableName, docId);
            };

            table.hook('creating', creatingHook);
            table.hook('updating', updatingHook);
            table.hook('deleting', deletingHook);

            registeredHooks.push({
                tableName,
                creating: creatingHook,
                updating: updatingHook,
                deleting: deletingHook,
            });
        });
        } catch (err) {
            console.error('START_FB_SYNC_FAILED:', err);
        }
    });
};

const normalizedKeyForSaldo = (tableName: string, normalizedId: any) =>
    tableName === 'saldoSantri' && normalizedId !== undefined ? { santriId: normalizedId } : {};

export const downloadAllFromFirebase = async (tenantId: string) => {
    await ensureDeviceVaultHydrated();
    const roleDetails = await getEffectiveRoleDetails(tenantId);
    if (roleDetails.isRevoked) {
        throw new Error(roleDetails.errorMessage || 'Akses Anda ke tenant Firebase ini telah dicabut.');
    }

    beginCloudSync();
    let lockedSkipCount = 0;
    let discoveredLockedMeta: E2eeConfig | undefined;
    try {
        const localE2eeCfg = await getLocalE2eeConfig();
        const shouldRejectPlaintext = (tName: string) => Boolean(
            localE2eeCfg?.enabled &&
            (localE2eeCfg?.modules?.sync || (tName === 'pendaftar' && localE2eeCfg?.modules?.psb))
        );

        for (const tableName of TABLES_TO_SYNC) {
            if (!canRoleReadTable(roleDetails.role, tableName)) {
                continue;
            }
            const path = `tenants/${tenantId}/${tableName}`;
            let snapshot: any;
            try {
                const readTarget = tableName === 'auditLogs'
                    ? buildBoundedCollectionTarget(path, tableName)
                    : collection(fdb, path);
                snapshot = await getDocs(readTarget as never);
            } catch (tableErr) {
                if (isFirestorePermissionDenied(tableErr)) {
                    recordFirebaseSyncNotice(
                        `read:${tableName}`,
                        tableName,
                        `Unduhan tabel "${tableName}" dilewati karena akses baca dibatasi untuk role "${roleDetails.role}".`,
                        'warning'
                    );
                    continue;
                }
                throw tableErr;
            }
            const items = snapshot.docs.map((item: any) => ({ ...item.data(), _docId: item.id }) as any);

            if (items.length === 0) {
                continue;
            }

            const rejectPlaintext = shouldRejectPlaintext(tableName);

            if (tableName === 'users') {
                const localUsers = await db.users.toArray();
                const decryptedUsers: any[] = [];
                for (const item of items) {
                    const { _docId, ...rest } = item;
                    const unwrapped = await unwrapFirestoreDocFromCloud(rest, {
                        expectedContext: 'fs-users',
                        expectedDocId: String(_docId),
                        rejectPlaintext,
                    });
                    if (unwrapped.ok) {
                        clearQuarantineKeyIfPresent('users', String(_docId));
                        decryptedUsers.push(unwrapped.data);
                    } else if (unwrapped.plaintextRejected) {
                        quarantinePlaintextDoc('users', String(_docId), unwrapped.rawData);
                    } else {
                        lockedSkipCount++;
                        if (unwrapped.e2eeConfig) discoveredLockedMeta = unwrapped.e2eeConfig;
                    }
                }
                const localUserById = new Map(localUsers.map((u) => [u.id, u]));
                const localUserByUsername = new Map(localUsers.map((u) => [String(u.username || '').toLowerCase(), u]));
                const filteredItems = decryptedUsers.filter(
                    (user) => !user.isDefaultAdmin || roleDetails.role === 'owner' || !localUsers.some((localUser) => localUser.isDefaultAdmin)
                );
                const normalizedUsers = filteredItems.map((user) => {
                    const migrated = migrateUserPermissions(user as any).user;
                    const localMatch =
                        localUserById.get(migrated.id) ||
                        localUserByUsername.get(String(migrated.username || '').toLowerCase());
                    return mergeSyncedUserCredentials(migrated, localMatch);
                });
                if (normalizedUsers.length > 0) {
                    await db.users.bulkPut(normalizedUsers);
                }
            } else if (tableName === 'settings') {
                const localSettings = await db.settings.toArray();
                const { _docId, ...rawSetting } = items[0];
                const docKey = String(_docId || 'main');
                const unwrapped = await unwrapFirestoreDocFromCloud(rawSetting, {
                    expectedContext: 'fs-settings',
                    expectedDocId: docKey,
                    rejectPlaintext,
                });
                if (!unwrapped.ok) {
                    if (unwrapped.plaintextRejected) {
                        quarantinePlaintextDoc('settings', docKey, unwrapped.rawData);
                        continue;
                    }
                    lockedSkipCount++;
                    if (unwrapped.e2eeConfig) {
                        discoveredLockedMeta = unwrapped.e2eeConfig;
                        await syncLockedE2eeMetaToLocal(unwrapped.e2eeConfig);
                    }
                    continue;
                }
                clearQuarantineKeyIfPresent('settings', docKey);
                const cleanSetting = unwrapped.data;
                if (localSettings.length > 0) {
                    const incomingSettings = mergeSettingsPreservingLocalSecrets(
                        { ...cleanSetting },
                        localSettings[0],
                        mergePortalConfig
                    );
                    await db.settings.update(localSettings[0].id!, incomingSettings);
                } else {
                    await db.settings.add(cleanSetting);
                }
            } else {
                const isNum = isNumericKeyTable(tableName);
                const normalizedItems: any[] = [];
                const isPendaftarTable = tableName === 'pendaftar';
                const existingPendaftar = isPendaftarTable ? await db.pendaftar.toArray() : [];
                const pendaftarById = new Map(existingPendaftar.map((p) => [p.id, p]));
                const workingPendaftarPool = [...existingPendaftar];
                const reservedPsbIds = new Set(existingPendaftar.map((p) => p.id));
                const normalizedPendaftarMap = new Map<number, any>();

                for (const rawItem of items) {
                    const { _docId, ...rest } = rawItem;
                    const unwrapped = await unwrapFirestoreDocFromCloud(rest, {
                        expectedContext: `fs-${tableName}`,
                        expectedDocId: String(_docId),
                        rejectPlaintext,
                    });
                    if (!unwrapped.ok) {
                        if (unwrapped.plaintextRejected) {
                            quarantinePlaintextDoc(tableName, String(_docId), unwrapped.rawData);
                            continue;
                        }
                        lockedSkipCount++;
                        if (unwrapped.e2eeConfig) discoveredLockedMeta = unwrapped.e2eeConfig;
                        continue;
                    }
                    clearQuarantineKeyIfPresent(tableName, String(_docId));
                    const item = unwrapped.data;
                    if (tableName === 'auditLogs' && isAuditLogBundle(item)) {
                        const entries = extractAuditLogEntries(item);
                        for (const entry of entries) {
                            normalizedItems.push(entry);
                        }
                        continue;
                    }
                    const rawId = item.id ?? item.santriId ?? _docId;
                    let normItem: any;
                    if (isNum && rawId !== undefined && !isNaN(Number(rawId))) {
                        if (tableName === 'saldoSantri') {
                            normItem = { ...item, santriId: Number(rawId) };
                        } else {
                            normItem = { ...item, id: Number(rawId) };
                        }
                    } else if (rawId !== undefined && item.id === undefined && tableName !== 'saldoSantri') {
                        normItem = { ...item, id: rawId };
                    } else {
                        normItem = item;
                    }

                    if (isPendaftarTable) {
                        if (_docId && isNaN(Number(_docId))) {
                            normItem = {
                                ...normItem,
                                customData: withPsbCloudSubmissionId(normItem.customData, _docId),
                            };
                        }
                        const numericId = normItem.id !== undefined && !isNaN(Number(normItem.id)) ? Math.floor(Number(normItem.id)) : undefined;
                        const localById = numericId !== undefined ? pendaftarById.get(numericId) : undefined;
                        const match = localById || (!normItem.deleted ? findMatchingPendaftarInPool(workingPendaftarPool, normItem) : undefined);

                        if (match) {
                            if (localById && normItem.deleted && getTime(normItem.lastModified) >= getTime(localById.lastModified)) {
                                const tombstone = sanitizePendaftar({ ...localById, ...normItem, id: localById.id, deleted: true });
                                normalizedPendaftarMap.set(tombstone.id, tombstone);
                                pendaftarById.set(tombstone.id, tombstone);
                            } else if (!normItem.deleted) {
                                const merged = mergePendaftarRecordsPreservingProgress(match, normItem, {
                                    sourceType: 'peer_sync',
                                    existingTime: getTime(match.lastModified),
                                    incomingTime: getTime(normItem.lastModified),
                                    preserveTargetId: match.id,
                                });
                                normalizedPendaftarMap.set(merged.id, merged);
                                pendaftarById.set(merged.id, merged);
                                const wIdx = workingPendaftarPool.findIndex((w) => w.id === merged.id);
                                if (wIdx >= 0) workingPendaftarPool[wIdx] = merged;
                                else workingPendaftarPool.push(merged);
                            }
                        } else {
                            const assignedId = numericId && numericId > 0
                                ? numericId
                                : deriveDeterministicPsbId(normItem, '', reservedPsbIds);
                            const sanitized = sanitizePendaftar({ ...normItem, id: assignedId });
                            normalizedPendaftarMap.set(sanitized.id, sanitized);
                            pendaftarById.set(sanitized.id, sanitized);
                            workingPendaftarPool.push(sanitized);
                        }
                    } else {
                        normalizedItems.push(normItem);
                    }
                }
                const itemsToPut = isPendaftarTable ? Array.from(normalizedPendaftarMap.values()) : normalizedItems;
                if (itemsToPut.length > 0) {
                    await (db as any)[tableName].bulkPut(itemsToPut);
                }
                if (isPendaftarTable) {
                    await reconcileDuplicatePendaftarInDb(db);
                }
            }
        }

        if (discoveredLockedMeta) {
            await syncLockedE2eeMetaToLocal(discoveredLockedMeta);
        }
        if (lockedSkipCount > 0) {
            throw new Error(
                `E2EE_LOCKED: Konfigurasi E2EE dimuat ke perangkat ini (${lockedSkipCount} dokumen terenkripsi menunggu). Masukkan Master Password E2EE pada banner atas lalu sinkronkan ulang Firebase.`
            );
        }
        await autoReconcilePostSyncLedger(db).catch(() => undefined);
    } catch (error) {
        if (!(error as Error)?.message?.includes('E2EE_LOCKED')) {
            console.error('Error downloading all from Firebase:', error);
        }
        throw error;
    } finally {
        endCloudSync();
    }
};

export const stopFirebaseSync = () => {
    currentSyncSession += 1;
    clearFbAuditTimer();
    isFlushingFbAudit = false;
    activeAuditIntervalMs = 0;
    if (realtimeLedgerAuditTimer) {
        clearTimeout(realtimeLedgerAuditTimer);
        realtimeLedgerAuditTimer = null;
    }
    unsubscribers.forEach((unsub) => {
        try {
            unsub();
        } catch {
            // ignore
        }
    });
    unsubscribers = [];
    registeredHooks.forEach((item) => {
        const table = (db as any)[item.tableName];
        table.hook('creating').unsubscribe(item.creating);
        table.hook('updating').unsubscribe(item.updating);
        table.hook('deleting').unsubscribe(item.deleting);
    });
    registeredHooks = [];
    activeRoleDetails = null;
    activeSyncTenantId = null;
    cloudSyncDepth = 0;
    isSyncingFromCloud = false;
    resetFirebaseSyncRoleState();
};

export const syncLocalToFirebase = async (
    tenantId: string,
    tableName: string,
    data: any,
    op: 'create' | 'update' = 'create'
) => {
    const path = `tenants/${tenantId}/${tableName}`;
    let docId = 'main';

    if (tableName !== 'settings') {
        docId = data.id?.toString() || data.santriId?.toString() || data.nis?.toString();
        if (!docId) {
            console.warn(`Attempting to sync ${tableName} without valid ID`, data);
            return;
        }
    }

    const roleDetails = await getEffectiveRoleDetails(tenantId);
    if (roleDetails.readFailed || roleDetails.isRevoked || isFirebasePushBlocked()) {
        recordFirebaseSyncNotice(
            `write:${tableName}:blocked`,
            tableName,
            roleDetails.errorMessage || `Sinkronisasi tulis "${tableName}" ditahan sementara karena verifikasi role belum aktif.`,
            'warning'
        );
        return;
    }
    if (!canRoleWriteTable(roleDetails.role, tableName, op)) {
        recordFirebaseSyncNotice(
            `write:${tableName}:${op}`,
            tableName,
            `Operasi ${op} pada "${tableName}" tidak dikirim ke Firestore karena role "${roleDetails.role}" tidak memiliki izin tersebut.`,
            'info'
        );
        return;
    }

    await ensureDeviceVaultHydrated();
    const e2eeCfg = await getLocalSyncE2eeConfig();
    if (e2eeCfg && !isDeviceUnlockedForConfig(e2eeCfg)) {
        enqueuePendingFbOp(tenantId, 'upsert', tableName, docId);
        console.warn(`Sync Firebase untuk ${tableName}/${docId} diantrekan: perangkat E2EE masih terkunci.`);
        return;
    }

    try {
        const rawData = tableName === 'settings'
            ? sanitizeSettingsForExternalSync(data)
            : { ...data };
        const payloadWithTs = {
            ...rawData,
            lastModified: data.lastModified || Date.now(),
        };
        const prepared = await prepareFirestoreDocForPush(tableName, payloadWithTs, docId);
        await setDoc(doc(fdb, path, docId), prepared, { merge: false });

        if (tableName === 'settings') {
            await syncPublicPortalConfig(tenantId, data as PondokSettings);
        }
    } catch (error) {
        if ((error as Error)?.message?.includes('E2EE_LOCKED')) {
            enqueuePendingFbOp(tenantId, 'upsert', tableName, docId);
            console.warn(`Sync Firebase untuk ${tableName}/${docId} diantrekan sementara karena E2EE terkunci.`);
            return;
        }
        if (isFirestorePermissionDenied(error)) {
            recordFirebaseSyncNotice(
                `write:${tableName}:denied`,
                tableName,
                `Penulisan ke "${tableName}" ditolak Firestore (permission-denied) untuk role "${roleDetails.role}". Perubahan lokal dipertahankan tanpa mengulang terus-menerus.`,
                'warning'
            );
            return;
        }
        handleFirestoreError(error, OperationType.WRITE, `${path}/${docId}`);
    }
};

export const deleteFromFirebase = async (tenantId: string, tableName: string, docId: string) => {
    const roleDetails = await getEffectiveRoleDetails(tenantId);
    if (roleDetails.readFailed || roleDetails.isRevoked || isFirebasePushBlocked()) {
        return;
    }
    if (!canRoleWriteTable(roleDetails.role, tableName, 'delete')) {
        recordFirebaseSyncNotice(
            `write:${tableName}:delete`,
            tableName,
            `Penghapusan "${tableName}" tidak dikirim ke Firestore karena role "${roleDetails.role}" tidak diizinkan menghapus di tabel ini.`,
            'info'
        );
        return;
    }

    await ensureDeviceVaultHydrated();
    const e2eeCfg = await getLocalSyncE2eeConfig();
    if (e2eeCfg && !isDeviceUnlockedForConfig(e2eeCfg)) {
        enqueuePendingFbOp(tenantId, 'delete', tableName, docId);
        console.warn(`Hapus Firebase untuk ${tableName}/${docId} diantrekan: perangkat E2EE masih terkunci.`);
        return;
    }
    const path = `tenants/${tenantId}/${tableName}/${docId}`;
    try {
        await deleteDoc(doc(fdb, path));
    } catch (error) {
        if (isFirestorePermissionDenied(error)) {
            recordFirebaseSyncNotice(
                `write:${tableName}:delete-denied`,
                tableName,
                `Penghapusan "${tableName}" ditolak Firestore (permission-denied) untuk role "${roleDetails.role}".`,
                'warning'
            );
            return;
        }
        handleFirestoreError(error, OperationType.DELETE, path);
    }
};

export const pushAllToFirebase = async (tenantId: string) => {
    const roleDetails = await getEffectiveRoleDetails(tenantId);
    if (roleDetails.readFailed || roleDetails.isRevoked || roleDetails.role === 'viewer') {
        throw new Error(
            roleDetails.errorMessage ||
            `Role Anda ("${roleDetails.role}") hanya memiliki akses baca atau belum terverifikasi, sehingga unggah massal ke Firebase tidak diizinkan.`
        );
    }

    await ensureDeviceVaultHydrated();
    const e2eeCfg = await getLocalSyncE2eeConfig();
    if (e2eeCfg && !isDeviceUnlockedForConfig(e2eeCfg)) {
        throw new Error(
            'E2EE_LOCKED: Perangkat ini masih terkunci. Masukkan Master Password E2EE pada banner atas sebelum mengunggah data ke Firebase.'
        );
    }

    const settingsRowsForAudit = await db.settings.toArray().catch(() => []);
    const pushAuditIntervalMs = resolveAuditLogSyncIntervalMs(settingsRowsForAudit[0]?.cloudSyncConfig);

    for (const tableName of TABLES_TO_SYNC) {
        if (tableName === 'settings') continue; // Handled explicitly below as 'main'
        if (!canRolePushTableAny(roleDetails.role, tableName)) {
            recordFirebaseSyncNotice(
                `push:${tableName}:skipped`,
                tableName,
                `Tabel "${tableName}" dilewati saat upload karena role "${roleDetails.role}" tidak memiliki izin tulis.`,
                'info'
            );
            continue;
        }
        const rawItems = await (db as any)[tableName].toArray();
        const isBundledAuditPush = tableName === 'auditLogs' && pushAuditIntervalMs > 0 && rawItems.length > 0;
        const packedBundles = isBundledAuditPush ? packAuditLogBundles(rawItems) : [];
        const items = isBundledAuditPush ? packedBundles.map((p) => p.bundle) : rawItems;
        const sourceIdsByBundleId = new Map<string, string[]>(
            packedBundles.map((p) => [p.bundle.id, p.sourceIds])
        );

        for (let i = 0; i < items.length; i += 500) {
            const chunk = items.slice(i, i + 500);
            const subBatch = writeBatch(fdb);

            for (const item of chunk) {
                const docId = item.id?.toString() || item.santriId?.toString();
                if (docId) {
                    const ref = doc(fdb, `tenants/${tenantId}/${tableName}`, docId);
                    const prepared = await prepareFirestoreDocForPush(tableName, item, docId);
                    subBatch.set(ref, prepared);
                }
            }

            try {
                await subBatch.commit();
                if (isBundledAuditPush) {
                    const clearedIds = chunk.flatMap((bundle: any) =>
                        sourceIdsByBundleId.get(String(bundle?.id || '')) || []
                    );
                    if (clearedIds.length > 0) {
                        removePendingFbAuditIds(tenantId, clearedIds);
                    }
                }
            } catch (batchErr) {
                if (isFirestorePermissionDenied(batchErr)) {
                    recordFirebaseSyncNotice(
                        `push:${tableName}:denied`,
                        tableName,
                        `Upload batch tabel "${tableName}" ditolak Firestore (permission-denied) untuk role "${roleDetails.role}".`,
                        'warning'
                    );
                    break;
                }
                throw batchErr;
            }
        }
        if (tableName === 'auditLogs' && !isBundledAuditPush && rawItems.length > 0) {
            removePendingFbAuditIds(
                tenantId,
                rawItems.map((row: any) => String(row?.id || '')).filter(Boolean)
            );
        }
    }

    if (canRoleWriteTable(roleDetails.role, 'settings', 'update')) {
        const settings = await db.settings.toArray();
        if (settings.length > 0) {
            const cleanSettings = sanitizeSettingsForExternalSync(settings[0]);
            const preparedSettings = await prepareFirestoreDocForPush('settings', {
                ...cleanSettings,
                lastModified: Date.now(),
            }, 'main');
            try {
                await setDoc(doc(fdb, `tenants/${tenantId}/settings`, 'main'), preparedSettings, { merge: false });
                await syncPublicPortalConfig(tenantId, settings[0] as PondokSettings);
            } catch (settingsErr) {
                if (!isFirestorePermissionDenied(settingsErr)) {
                    throw settingsErr;
                }
                recordFirebaseSyncNotice(
                    'push:settings:denied',
                    'settings',
                    `Pembaruan pengaturan di Firestore ditolak untuk role "${roleDetails.role}".`,
                    'warning'
                );
            }
        }
    } else {
        recordFirebaseSyncNotice(
            'push:settings:skipped',
            'settings',
            `Pengaturan pondok ("settings") dilewati saat upload karena khusus owner/admin.`,
            'info'
        );
    }
};

export const syncPsbWithFirebaseHub = async (tenantId: string) => {
    const roleDetails = await getEffectiveRoleDetails(tenantId);
    if (roleDetails.isRevoked) {
        throw new Error(roleDetails.errorMessage || 'Akses Anda ke tenant Firebase ini telah dicabut.');
    }

    beginCloudSync();
    let pulledCount = 0;
    let pushedCount = 0;
    let lockedSkipCount = 0;
    let plaintextRejectedCount = 0;
    let discoveredLockedMeta: E2eeConfig | undefined;

    try {
        await ensureDeviceVaultHydrated();
        const localE2eeCfg = await getLocalE2eeConfig();
        const rejectPlaintext = Boolean(localE2eeCfg?.enabled && (localE2eeCfg?.modules?.sync || localE2eeCfg?.modules?.psb));
        const path = `tenants/${tenantId}/pendaftar`;
        const snapshot = await getDocs(collection(fdb, path));
        const cloudItems: any[] = [];
        for (const d of snapshot.docs) {
            const rawData = d.data() as any;
            const unwrapped = await unwrapFirestoreDocFromCloud(rawData, {
                expectedContext: 'fs-pendaftar',
                expectedDocId: d.id,
                rejectPlaintext,
            });
            if (!unwrapped.ok) {
                if (unwrapped.plaintextRejected) {
                    plaintextRejectedCount++;
                    quarantinePlaintextDoc('pendaftar', d.id, unwrapped.rawData);
                    continue;
                }
                lockedSkipCount++;
                if (unwrapped.e2eeConfig) discoveredLockedMeta = unwrapped.e2eeConfig;
                continue;
            }
            clearQuarantineKeyIfPresent('pendaftar', d.id);
            const data = unwrapped.data;
            const rawId = data.id ?? d.id;
            const parsedId = Number(rawId);
            cloudItems.push({
                ...data,
                _docId: d.id,
                id: !isNaN(parsedId) ? parsedId : rawId,
            });
        }
        if (discoveredLockedMeta) {
            await syncLockedE2eeMetaToLocal(discoveredLockedMeta);
        }
        if (lockedSkipCount > 0) {
            throw new Error(
                `E2EE_LOCKED: Terdapat ${lockedSkipCount} data pendaftar PSB terenkripsi. Buka kunci E2EE perangkat terlebih dahulu sebelum melakukan sinkronisasi.`
            );
        }

        let localItems = await db.pendaftar.toArray();
        const localMap = new Map(localItems.map((item) => [item.id, item]));
        const workingPool = [...localItems];
        const reservedIds = new Set(localItems.map((item) => item.id));
        const cloudByDocId = new Map(cloudItems.map((item) => [String(item._docId || item.id), item]));
        const orphanCloudDocsToClean: Array<{ docId: string; survivorId: number }> = [];

        // 1. Pull & Merge from Cloud to Local (LWW + Identity Reconciliation)
        for (const cloudItem of cloudItems) {
            if (!cloudItem.id && !cloudItem._docId) continue;
            const cloudDocId = String(cloudItem._docId || cloudItem.id || '').trim();
            const { _docId: _ignoredDocId, ...cleanCloudBase } = cloudItem;
            const numericId = !isNaN(Number(cleanCloudBase.id)) ? Math.floor(Number(cleanCloudBase.id)) : undefined;
            const cloudCandidate = isNaN(Number(cloudDocId))
                ? { ...cleanCloudBase, customData: withPsbCloudSubmissionId(cleanCloudBase.customData, cloudDocId) }
                : cleanCloudBase;

            const localById = numericId !== undefined ? localMap.get(numericId) : undefined;
            const localMatch = localById || (!cloudCandidate.deleted ? findMatchingPendaftarInPool(workingPool, cloudCandidate) : undefined);
            const cloudTime = getTime(cloudCandidate.lastModified);

            if (!localMatch) {
                const newId = numericId && numericId > 0
                    ? numericId
                    : deriveDeterministicPsbId(cloudCandidate, '', reservedIds);
                const sanitized = sanitizePendaftar({ ...cloudCandidate, id: newId });
                await db.pendaftar.put(sanitized);
                localMap.set(sanitized.id, sanitized);
                workingPool.push(sanitized);
                if (cloudDocId && cloudDocId !== String(sanitized.id)) {
                    orphanCloudDocsToClean.push({ docId: cloudDocId, survivorId: sanitized.id });
                }
                pulledCount++;
            } else {
                const localTime = getTime(localMatch.lastModified);
                if (cloudDocId && cloudDocId !== String(localMatch.id) && !cloudCandidate.deleted) {
                    orphanCloudDocsToClean.push({ docId: cloudDocId, survivorId: localMatch.id });
                }
                if (localById && cloudCandidate.deleted && cloudTime > localTime) {
                    const tombstone = sanitizePendaftar({ ...localMatch, ...cloudCandidate, id: localMatch.id, deleted: true });
                    await db.pendaftar.put(tombstone);
                    localMap.set(tombstone.id, tombstone);
                    pulledCount++;
                } else if (!cloudCandidate.deleted) {
                    const merged = mergePendaftarRecordsPreservingProgress(localMatch, cloudCandidate, {
                        sourceType: 'peer_sync',
                        existingTime: localTime,
                        incomingTime: cloudTime,
                        preserveTargetId: localMatch.id,
                    });
                    const { lastModified: _m1, ...mergedBody } = merged;
                    const { lastModified: _m2, ...localBody } = localMatch;
                    if (JSON.stringify(mergedBody) !== JSON.stringify(localBody) || (cloudTime > localTime && merged.id === localMatch.id)) {
                        await db.pendaftar.put(merged);
                        localMap.set(merged.id, merged);
                        const idx = workingPool.findIndex((w) => w.id === merged.id);
                        if (idx >= 0) workingPool[idx] = merged;
                        pulledCount++;
                    }
                }
            }
        }

        await reconcileDuplicatePendaftarInDb(db);
        localItems = await db.pendaftar.toArray();

        // 2. Push any Local Items that are newer or missing in Cloud (jika role diizinkan tulis)
        const canPushPendaftar =
            !roleDetails.readFailed &&
            canRoleWriteTable(roleDetails.role, 'pendaftar', 'create') &&
            canRoleWriteTable(roleDetails.role, 'pendaftar', 'update');

        const orphanSurvivorIds = new Set(orphanCloudDocsToClean.map((o) => o.survivorId));
        const pendingPushes = canPushPendaftar
            ? localItems.filter((localItem) => {
                  if (!localItem.id) return false;
                  const cloudItem = cloudByDocId.get(String(localItem.id));
                  const localTime = getTime(localItem.lastModified);
                  const cloudTime = cloudItem ? getTime(cloudItem.lastModified) : 0;
                  return !cloudItem || localTime > cloudTime || orphanSurvivorIds.has(localItem.id);
              })
            : [];

        const pushedIds = new Set<number>();
        if (pendingPushes.length > 0) {
            const e2eeCfg = await getLocalSyncE2eeConfig();
            if (e2eeCfg && !isDeviceUnlockedForConfig(e2eeCfg)) {
                throw new Error(
                    'E2EE_LOCKED: Perangkat ini masih terkunci. Masukkan Master Password E2EE sebelum mengunggah pendaftar PSB ke Firebase.'
                );
            }
            for (const localItem of pendingPushes) {
                const payload = {
                    ...localItem,
                    lastModified: localItem.lastModified || Date.now(),
                };
                const docId = localItem.id!.toString();
                const prepared = await prepareFirestoreDocForPush('pendaftar', payload, docId);
                await setDoc(doc(fdb, path, docId), prepared, { merge: false });
                pushedIds.add(localItem.id);
                pushedCount++;
            }
        }

        if (
            canPushPendaftar &&
            orphanCloudDocsToClean.length > 0 &&
            canRoleWriteTable(roleDetails.role, 'pendaftar', 'delete')
        ) {
            for (const { docId, survivorId } of orphanCloudDocsToClean) {
                if (!docId || docId === String(survivorId)) continue;
                if (!pushedIds.has(survivorId) && !cloudByDocId.has(String(survivorId))) continue;
                await deleteDoc(doc(fdb, path, docId)).catch(() => undefined);
            }
        }

        const total = await db.pendaftar.count();
        return { pulledCount, pushedCount, total, plaintextRejectedCount };
    } catch (error) {
        if (!(error as Error)?.message?.includes('E2EE_LOCKED')) {
            console.error('Error syncing PSB with Firebase Hub:', error);
        }
        throw error;
    } finally {
        endCloudSync();
    }
};

export const reencryptQuarantinedFirebaseDocs = async (
    tenantId: string,
    keys?: string[]
): Promise<{ processedCount: number }> => {
    await ensureDeviceVaultHydrated();
    const cfg = await getLocalE2eeConfig();
    if (cfg?.enabled && !isDeviceUnlockedForConfig(cfg)) {
        throw new Error('E2EE_LOCKED: Buka kunci Master Password E2EE terlebih dahulu sebelum menerima & mengenkripsi ulang dokumen.');
    }
    const items = getFirebasePlaintextQuarantine().filter((item) => !keys || keys.includes(item.key));
    if (items.length === 0) return { processedCount: 0 };

    beginCloudSync();
    let processedCount = 0;
    try {
        for (const entry of items) {
            const { tableName, docId, rawData } = entry;
            const isNum = isNumericKeyTable(tableName);
            const rawId = rawData?.id ?? rawData?.santriId ?? docId;
            const targetId = isNum && rawId !== undefined && !isNaN(Number(rawId)) ? Number(rawId) : rawId;

            if (tableName === 'settings') {
                const localSettings = await db.settings.toArray();
                if (localSettings.length > 0) {
                    const merged = mergeSettingsPreservingLocalSecrets(
                        { ...rawData, e2eeConfig: localSettings[0].e2eeConfig },
                        localSettings[0],
                        mergePortalConfig
                    );
                    merged.lastModified = Date.now();
                    await db.settings.update(localSettings[0].id!, merged);
                    const prepared = await prepareFirestoreDocForPush('settings', sanitizeSettingsForExternalSync(merged), 'main');
                    await setDoc(doc(fdb, `tenants/${tenantId}/settings`, 'main'), prepared, { merge: false });
                }
            } else {
                const table = (db as any)[tableName];
                if (!table) continue;
                let normalized = { ...rawData };
                if (isNum && targetId !== undefined) {
                    if (tableName === 'saldoSantri') normalized.santriId = targetId;
                    else normalized.id = targetId;
                }
                if (tableName === 'users') {
                    const localUser = await table.get(targetId);
                    normalized = mergeSyncedUserCredentials(migrateUserPermissions(normalized).user, localUser);
                } else if (tableName === 'pendaftar') {
                    normalized = sanitizePendaftar(normalized);
                }
                normalized.lastModified = Math.max(getTime(normalized.lastModified), Date.now());
                await table.put(normalized);

                const prepared = await prepareFirestoreDocForPush(tableName, normalized, docId);
                await setDoc(doc(fdb, `tenants/${tenantId}/${tableName}`, docId), prepared, { merge: false });
            }

            fbPlaintextQuarantineMap.delete(entry.key);
            processedCount++;
        }
    } finally {
        endCloudSync();
        emitFbQuarantineChanged();
    }

    return { processedCount };
};


