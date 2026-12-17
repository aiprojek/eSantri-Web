import { db, ESantriDatabase } from '../db';
import type { E2eeConfig, PondokSettings } from '../types';
import { recordServerTimeSample } from '../utils/clockSkewMonitor';
import { sanitizePendaftar } from '../utils/sanitizePendaftar';
import {
    deriveDeterministicPsbId,
    findMatchingPendaftarInPool,
    mergePendaftarRecordsPreservingProgress,
    reconcileDuplicatePendaftarInDb,
    withPsbCloudSubmissionId,
} from '../utils/psbIdentity';
import {
    mergeSettingsPreservingLocalSecrets,
    sanitizeSettingsForExternalSync,
} from '../utils/secretSanitizer';
import { mergeSyncedUserCredentials, sanitizeUserForExternalSync } from './authService';
import {
    E2EE_CHANGED_EVENT,
    ensureDeviceVaultHydrated,
    isDeviceUnlockedForConfig,
} from './e2eeService';
import {
    canRolePushTableAny,
    canRoleReadTable,
    canRoleWriteTable,
    clearFirebaseSyncNotices,
    FIREBASE_SYNC_TABLES,
    notifyFirebaseWriteBlocked,
    recordFirebaseSyncNotice,
    resetFirebaseSyncRoleState,
    setFirebaseSyncRoleState,
    type FirebaseEffectiveRole,
    type FirebaseWriteOp,
} from './firebaseRolePolicy';
import { autoReconcilePostSyncLedger } from './ledgerReconciliationService';
import { setAuditSyncMute } from './logService';
import { migrateUserPermissions } from './permissionMigrationService';
import { mergePortalConfig } from './portalGasService';
import type {
    RecordPullResult,
    RecordPushItemResult,
    RecordStoreAdapter,
    SyncRecordEnvelope,
} from './syncProviders/types';
import { unwrapSyncRecordEnvelope, wrapSyncRecordWithE2ee } from './syncRecordEnvelope';
import {
    applyDexieMods,
    canonicalComparableRecordJson,
    generateSyncSafeNumericId,
    getSyncTimeMs,
    isNumericKeySyncTable,
    isSettingsCloudConfigOnlyUpdate,
    mergeInventarisSubArrays,
    syncLockedE2eeMetaToLocalDb,
} from './syncRecordDomainUtils';
import {
    extractAuditLogEntries,
    isAuditLogBundle,
    packAuditLogBundles,
} from './auditLogBatchUtils';

export const RECORD_STORE_ACTIVE_POLL_MS = 5000;
export const RECORD_STORE_HIDDEN_POLL_MS = 45000;
export const RECORD_STORE_DEFAULT_PULL_LIMIT = 150;
export const RECORD_STORE_DEFAULT_PUSH_BATCH_SIZE = 25;

export const ESANTRI_RS_CURSOR_PREFIX = 'esantri_rs_cursor_v1';
export const ESANTRI_RS_PENDING_KEY = 'esantri_rs_pending_v1';
export const ESANTRI_RS_AUDIT_DUE_KEY = 'esantri_rs_audit_due_v1';
export const ESANTRI_RS_QUARANTINE_CHANGED_EVENT = 'esantri:rs-plaintext-quarantine-changed';
export const ESANTRI_RS_PENDING_CHANGED_EVENT = 'esantri:rs-pending-changed';

const LEDGER_AUDIT_TABLES = new Set(['saldoSantri', 'transaksiSaldo', 'produkKoperasi', 'riwayatStok']);

export interface QuarantinedRecordStoreDoc {
    key: string;
    providerId: string;
    tenantId: string;
    tableName: string;
    docId: string;
    rawData: any;
    lastModified: number;
    deleted: boolean;
    serverSeq: number;
    label: string;
    detectedAt: number;
}

export interface PendingRecordOp {
    tableName: string;
    docId: string;
    op: FirebaseWriteOp;
    lastModified: number;
}

interface PendingRecordBucket {
    items: Record<string, PendingRecordOp>;
}

export interface RecordStoreSyncOptions {
    tenantId?: string;
    role?: FirebaseEffectiveRole;
    database?: ESantriDatabase;
    storage?: Storage;
    now?: () => number;
    pullLimit?: number;
    batchSize?: number;
    auditLogBatchIntervalMs?: number;
    includeAuditLogs?: boolean;
    preferCloudSettings?: boolean;
}

export interface PullRecordStoreSummary {
    pulledCount: number;
    appliedCount: number;
    quarantinedCount: number;
    lockedCount: number;
    cursor: number;
    serverTime: number;
}

export interface PushRecordStoreSummary {
    pushedCount: number;
    acceptedCount: number;
    conflictCount: number;
    deniedCount: number;
    validationErrorCount: number;
    remainingPending: number;
}

// Per-database depth guard agar multi-device unit test dengan isolated DB tidak saling bentrok.
const applyingRemoteDepthMap = new WeakMap<ESantriDatabase, number>();

const beginRemoteApply = (database: ESantriDatabase) => {
    const next = (applyingRemoteDepthMap.get(database) || 0) + 1;
    applyingRemoteDepthMap.set(database, next);
    if (database === db) {
        setAuditSyncMute(true);
    }
};

const endRemoteApply = (database: ESantriDatabase) => {
    const next = Math.max(0, (applyingRemoteDepthMap.get(database) || 0) - 1);
    applyingRemoteDepthMap.set(database, next);
    if (database === db && next === 0) {
        setAuditSyncMute(false);
    }
};

const isApplyingRemote = (database: ESantriDatabase): boolean => {
    return (applyingRemoteDepthMap.get(database) || 0) > 0;
};

const resolveStorage = (storageOverride?: Storage): Storage | null => {
    if (storageOverride) return storageOverride;
    if (typeof localStorage !== 'undefined') return localStorage;
    return null;
};

const bucketKey = (providerId: string, tenantId: string): string =>
    `${providerId}:${tenantId || 'default'}`;

const cursorStorageKey = (providerId: string, tenantId: string): string =>
    `${ESANTRI_RS_CURSOR_PREFIX}:${bucketKey(providerId, tenantId)}`;

export const getRecordStoreCursor = (
    providerId: string,
    tenantId: string = 'default',
    storageOverride?: Storage
): number => {
    const storage = resolveStorage(storageOverride);
    if (!storage) return 0;
    try {
        const raw = storage.getItem(cursorStorageKey(providerId, tenantId));
        if (!raw) return 0;
        const n = Number(raw);
        return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
    } catch {
        return 0;
    }
};

export const setRecordStoreCursor = (
    providerId: string,
    tenantId: string = 'default',
    seq: number,
    storageOverride?: Storage
): void => {
    const storage = resolveStorage(storageOverride);
    if (!storage) return;
    try {
        const cleanSeq = Math.max(0, Math.floor(Number(seq) || 0));
        storage.setItem(cursorStorageKey(providerId, tenantId), String(cleanSeq));
    } catch {
        // ignore quota errors
    }
};

export const clearRecordStoreCursor = (
    providerId: string,
    tenantId: string = 'default',
    storageOverride?: Storage
): void => {
    const storage = resolveStorage(storageOverride);
    if (!storage) return;
    try {
        storage.removeItem(cursorStorageKey(providerId, tenantId));
    } catch {
        // ignore
    }
};

const readPendingMap = (storageOverride?: Storage): Record<string, PendingRecordBucket> => {
    const storage = resolveStorage(storageOverride);
    if (!storage) return {};
    try {
        const raw = storage.getItem(ESANTRI_RS_PENDING_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

const writePendingMap = (
    map: Record<string, PendingRecordBucket>,
    storageOverride?: Storage
): void => {
    const storage = resolveStorage(storageOverride);
    if (!storage) return;
    try {
        const cleanEntries = Object.entries(map).filter(
            ([, bucket]) => Object.keys(bucket?.items || {}).length > 0
        );
        if (cleanEntries.length === 0) {
            storage.removeItem(ESANTRI_RS_PENDING_KEY);
        } else {
            storage.setItem(ESANTRI_RS_PENDING_KEY, JSON.stringify(Object.fromEntries(cleanEntries)));
        }
    } catch {
        // ignore quota errors
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent(ESANTRI_RS_PENDING_CHANGED_EVENT));
    }
};

export const getPendingRecordOps = (
    providerId: string,
    tenantId: string = 'default',
    storageOverride?: Storage
): PendingRecordOp[] => {
    const map = readPendingMap(storageOverride);
    const bucket = map[bucketKey(providerId, tenantId)];
    if (!bucket?.items) return [];
    return Object.values(bucket.items).sort((a, b) => a.lastModified - b.lastModified);
};

export const getPendingRecordOpsCount = (
    providerId: string,
    tenantId: string = 'default',
    storageOverride?: Storage
): number => {
    const map = readPendingMap(storageOverride);
    const bucket = map[bucketKey(providerId, tenantId)];
    if (!bucket?.items) return 0;
    return Object.keys(bucket.items).length;
};

const readAuditDueMap = (storageOverride?: Storage): Record<string, number> => {
    const storage = resolveStorage(storageOverride);
    if (!storage) return {};
    try {
        const raw = storage.getItem(ESANTRI_RS_AUDIT_DUE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

const writeAuditDueMap = (map: Record<string, number>, storageOverride?: Storage): void => {
    const storage = resolveStorage(storageOverride);
    if (!storage) return;
    try {
        const clean = Object.entries(map).filter(([, ts]) => Number.isFinite(ts) && ts > 0);
        if (clean.length === 0) {
            storage.removeItem(ESANTRI_RS_AUDIT_DUE_KEY);
        } else {
            storage.setItem(ESANTRI_RS_AUDIT_DUE_KEY, JSON.stringify(Object.fromEntries(clean)));
        }
    } catch {
        // ignore
    }
};

export const getRecordStoreAuditDueAt = (
    providerId: string,
    tenantId: string = 'default',
    storageOverride?: Storage
): number | null => {
    const due = readAuditDueMap(storageOverride)[bucketKey(providerId, tenantId)];
    return Number.isFinite(due) && due > 0 ? due : null;
};

const ensureRecordStoreAuditDueAt = (
    providerId: string,
    tenantId: string,
    dueAtMs: number,
    storageOverride?: Storage
): number => {
    const map = readAuditDueMap(storageOverride);
    const key = bucketKey(providerId, tenantId);
    const existing = map[key];
    if (Number.isFinite(existing) && existing > 0) {
        return existing;
    }
    map[key] = dueAtMs;
    writeAuditDueMap(map, storageOverride);
    return dueAtMs;
};

const clearRecordStoreAuditDueAt = (
    providerId: string,
    tenantId: string,
    storageOverride?: Storage
): void => {
    const map = readAuditDueMap(storageOverride);
    const key = bucketKey(providerId, tenantId);
    if (map[key] !== undefined) {
        delete map[key];
        writeAuditDueMap(map, storageOverride);
    }
};

export const enqueuePendingRecordOp = (
    providerId: string,
    tenantId: string,
    opItem: PendingRecordOp,
    storageOverride?: Storage
): void => {
    if (!opItem.tableName || !opItem.docId) return;
    const map = readPendingMap(storageOverride);
    const bKey = bucketKey(providerId, tenantId);
    const bucket: PendingRecordBucket = map[bKey] || { items: {} };
    const itemKey = `${opItem.tableName}::${opItem.docId}`;
    const existing = bucket.items[itemKey];
    // Pertahankan op 'create' jika sebelumnya belum pernah terkirim sebagai create dan kini diperbarui
    const nextOp: FirebaseWriteOp =
        opItem.op === 'delete'
            ? 'delete'
            : existing?.op === 'create'
            ? 'create'
            : opItem.op;
    bucket.items[itemKey] = {
        ...opItem,
        op: nextOp,
    };
    map[bKey] = bucket;
    writePendingMap(map, storageOverride);
};

export const removePendingRecordOps = (
    providerId: string,
    tenantId: string,
    keysToRemove: Array<{ tableName: string; docId: string | number }>,
    storageOverride?: Storage
): void => {
    if (keysToRemove.length === 0) return;
    const map = readPendingMap(storageOverride);
    const bKey = bucketKey(providerId, tenantId);
    const bucket = map[bKey];
    if (!bucket?.items) return;
    for (const k of keysToRemove) {
        delete bucket.items[`${k.tableName}::${String(k.docId)}`];
    }
    map[bKey] = bucket;
    writePendingMap(map, storageOverride);
};

export const clearPendingRecordOps = (
    providerId: string,
    tenantId: string = 'default',
    storageOverride?: Storage
): void => {
    const map = readPendingMap(storageOverride);
    const bKey = bucketKey(providerId, tenantId);
    if (!map[bKey]) return;
    delete map[bKey];
    writePendingMap(map, storageOverride);
};

const pendingLookupMapFor = (
    providerId: string,
    tenantId: string,
    storageOverride?: Storage
): Map<string, PendingRecordOp> => {
    const res = new Map<string, PendingRecordOp>();
    for (const op of getPendingRecordOps(providerId, tenantId, storageOverride)) {
        res.set(`${op.tableName}::${op.docId}`, op);
    }
    return res;
};

// --- Plaintext Quarantine Map (saat E2EE Sync aktif) ---

const rsPlaintextQuarantineMap = new Map<string, QuarantinedRecordStoreDoc>();

const emitRsQuarantineChanged = () => {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent(ESANTRI_RS_QUARANTINE_CHANGED_EVENT));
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

const quarantineRsPlaintextDoc = (
    providerId: string,
    tenantId: string,
    rec: SyncRecordEnvelope,
    nowMs: number
) => {
    const docIdStr = String(rec.id);
    const key = `${providerId}::${tenantId}::${rec.table}::${docIdStr}`;
    rsPlaintextQuarantineMap.set(key, {
        key,
        providerId,
        tenantId,
        tableName: rec.table,
        docId: docIdStr,
        rawData: rec.data,
        lastModified: rec.lastModified,
        deleted: rec.deleted,
        serverSeq: rec.serverSeq,
        label: buildQuarantineLabel(rec.table, docIdStr, rec.data),
        detectedAt: nowMs,
    });
    emitRsQuarantineChanged();
};

const clearRsQuarantineIfPresent = (
    providerId: string,
    tenantId: string,
    tableName: string,
    docId: string
) => {
    const key = `${providerId}::${tenantId}::${tableName}::${docId}`;
    if (rsPlaintextQuarantineMap.delete(key)) {
        emitRsQuarantineChanged();
    }
};

export const getRecordStorePlaintextQuarantine = (
    providerId?: string,
    tenantId?: string
): QuarantinedRecordStoreDoc[] => {
    return Array.from(rsPlaintextQuarantineMap.values())
        .filter((entry) => (!providerId || entry.providerId === providerId) && (!tenantId || entry.tenantId === tenantId))
        .sort((a, b) => b.detectedAt - a.detectedAt);
};

export const clearRecordStorePlaintextQuarantine = (keys?: string[]): void => {
    if (!keys) {
        rsPlaintextQuarantineMap.clear();
    } else {
        keys.forEach((k) => rsPlaintextQuarantineMap.delete(k));
    }
    emitRsQuarantineChanged();
};

const getLocalE2eeConfig = async (database: ESantriDatabase): Promise<E2eeConfig | undefined> => {
    const rows = await database.settings.toArray();
    return rows[0]?.e2eeConfig;
};

const getLocalSyncE2eeConfig = async (database: ESantriDatabase): Promise<E2eeConfig | undefined> => {
    const cfg = await getLocalE2eeConfig(database);
    return cfg?.enabled && cfg?.modules?.sync ? cfg : undefined;
};

export const isRecordStoreUnauthorizedError = (error: unknown): boolean => {
    const status = Number((error as { status?: number })?.status || 0);
    const code = String((error as { code?: string })?.code || '');
    const msg = String((error as { message?: string })?.message || error || '');
    return status === 401 || code === 'UNAUTHORIZED' || /\b401\b|unauthorized|dicabut/i.test(msg);
};

export const prepareRecordEnvelopeForPush = async (
    tableName: string,
    docId: string | number,
    rawPayload: Record<string, any>,
    deleted: boolean,
    lastModified: number,
    database: ESantriDatabase = db
): Promise<Omit<SyncRecordEnvelope, 'serverSeq'>> => {
    const e2eeCfg = await getLocalSyncE2eeConfig(database);
    const safePayload =
        tableName === 'users'
            ? sanitizeUserForExternalSync(rawPayload, Boolean(e2eeCfg))
            : tableName === 'settings'
            ? sanitizeSettingsForExternalSync(rawPayload)
            : { ...rawPayload };

    const normalizedId =
        tableName === 'settings'
            ? 'main'
            : isNumericKeySyncTable(tableName) && !isNaN(Number(docId))
            ? Number(docId)
            : String(docId);

    const payloadWithMeta: Record<string, any> = {
        ...safePayload,
        lastModified,
        deleted: tableName === 'settings' ? false : Boolean(deleted),
    };
    if (tableName === 'saldoSantri') {
        payloadWithMeta.santriId = normalizedId;
    } else if (tableName !== 'settings') {
        payloadWithMeta.id = normalizedId;
    }

    if (e2eeCfg) {
        if (!isDeviceUnlockedForConfig(e2eeCfg)) {
            throw new Error(
                'E2EE_LOCKED: Perangkat ini masih terkunci. Buka kunci Master Password E2EE sebelum mengirim data.'
            );
        }
        const wrapped = await wrapSyncRecordWithE2ee(payloadWithMeta, e2eeCfg, {
            context: `rs-${tableName}`,
            docId: String(normalizedId),
            includePublicSettingsMeta: tableName === 'settings',
            includeDeletedFlag: true,
        });
        return {
            id: normalizedId,
            table: tableName,
            data: wrapped,
            lastModified,
            deleted: tableName === 'settings' ? false : Boolean(deleted),
        };
    }

    return {
        id: normalizedId,
        table: tableName,
        data: payloadWithMeta,
        lastModified,
        deleted: tableName === 'settings' ? false : Boolean(deleted),
    };
};

const applyRemoteEnvelopeToLocal = async (
    rec: SyncRecordEnvelope,
    options: {
        providerId: string;
        tenantId: string;
        database: ESantriDatabase;
        nowFn: () => number;
        rejectPlaintext: boolean;
        pendingMap: Map<string, PendingRecordOp>;
        preferCloudSettings?: boolean;
    }
): Promise<{
    outcome: 'applied' | 'skipped' | 'quarantined' | 'locked';
    e2eeMeta?: E2eeConfig;
}> => {
    const { providerId, tenantId, database, nowFn, rejectPlaintext, pendingMap, preferCloudSettings } = options;
    const tableName = rec.table;
    const docIdStr = String(rec.id);

    if (!(database as any)[tableName]) {
        return { outcome: 'skipped' };
    }

    const unwrapped = await unwrapSyncRecordEnvelope(rec.data, {
        expectedContext: `rs-${tableName}`,
        expectedDocId: docIdStr,
        rejectPlaintext,
    });

    if (!unwrapped.ok) {
        if (unwrapped.plaintextRejected) {
            quarantineRsPlaintextDoc(providerId, tenantId, rec, nowFn());
            return { outcome: 'quarantined' };
        }
        return { outcome: 'locked', e2eeMeta: unwrapped.e2eeConfig };
    }

    clearRsQuarantineIfPresent(providerId, tenantId, tableName, docIdStr);

    const pendingLocal = pendingMap.get(`${tableName}::${docIdStr}`);
    if (pendingLocal && pendingLocal.lastModified > rec.lastModified && !(tableName === 'settings' && preferCloudSettings)) {
        // Mutasi lokal lebih baru & masih antre untuk dikirim: jangan ditimpa.
        return { outcome: 'skipped' };
    }

    const docData = unwrapped.data && typeof unwrapped.data === 'object' ? { ...unwrapped.data } : {};
    if (tableName === 'users' && docData.isDefaultAdmin) {
        return { outcome: 'skipped' };
    }

    const cloudTime = getSyncTimeMs(rec.lastModified || docData.lastModified);

    if (tableName === 'settings') {
        const localRows = await database.settings.toArray();
        if (localRows.length > 0) {
            const localTime = getSyncTimeMs(localRows[0].lastModified);
            const { id: _cloudId, ...rest } = docData;
            const candidate = mergeSettingsPreservingLocalSecrets(
                { ...rest, lastModified: cloudTime || nowFn() },
                localRows[0],
                mergePortalConfig
            );
            const shouldApply =
                Boolean(preferCloudSettings) ||
                cloudTime > localTime ||
                (cloudTime === localTime &&
                    canonicalComparableRecordJson(candidate) > canonicalComparableRecordJson(localRows[0]));
            if (!shouldApply) {
                return { outcome: 'skipped' };
            }
            await database.settings.update(localRows[0].id!, candidate);
            return { outcome: 'applied' };
        } else {
            const { id: _cloudId, ...rest } = docData;
            await database.settings.add({ ...rest, lastModified: cloudTime || nowFn() } as PondokSettings);
            return { outcome: 'applied' };
        }
    }

    const table = (database as any)[tableName];
    if (tableName === 'auditLogs' && !rec.deleted && isAuditLogBundle(docData)) {
        const entries = extractAuditLogEntries(docData);
        if (entries.length === 0) {
            return { outcome: 'skipped' };
        }
        await table.bulkPut(entries);
        return { outcome: 'applied' };
    }

    const isNum = isNumericKeySyncTable(tableName);
    const rawId = docData.id ?? docData.santriId ?? rec.id;
    const targetId = isNum && rawId !== undefined && !isNaN(Number(rawId)) ? Number(rawId) : String(rawId);

    let localItem = await table.get(targetId);
    const isPendaftar = tableName === 'pendaftar';

    let normalizedBase: Record<string, any> = rec.deleted
        ? { ...(localItem || {}), ...docData, deleted: true, lastModified: cloudTime || nowFn() }
        : { ...docData, deleted: Boolean(docData.deleted), lastModified: cloudTime || nowFn() };

    if (isPendaftar && isNaN(Number(rec.id))) {
        normalizedBase.customData = withPsbCloudSubmissionId(normalizedBase.customData, rec.id);
    }

    if (isNum && typeof targetId === 'number' && !isNaN(targetId)) {
        if (tableName === 'saldoSantri') {
            normalizedBase.santriId = targetId;
        } else {
            normalizedBase.id = targetId;
        }
    } else if (tableName !== 'saldoSantri' && normalizedBase.id === undefined) {
        normalizedBase.id = targetId;
    }

    if (isPendaftar && !localItem && !rec.deleted) {
        const allLocalPendaftar = await table.toArray();
        const identityMatch = findMatchingPendaftarInPool(allLocalPendaftar, normalizedBase);
        if (identityMatch) {
            localItem = identityMatch;
            normalizedBase.id = identityMatch.id;
        } else if (typeof targetId !== 'number' || isNaN(targetId) || targetId <= 0) {
            normalizedBase.id = deriveDeterministicPsbId(
                normalizedBase,
                '',
                new Set(allLocalPendaftar.map((r: any) => r.id))
            );
        }
    }

    const localTime = localItem ? getSyncTimeMs(localItem.lastModified) : 0;

    if (tableName === 'users') {
        const migrated = migrateUserPermissions(normalizedBase as any).user;
        normalizedBase = mergeSyncedUserCredentials(migrated, localItem);
    } else if (tableName === 'inventaris' && localItem && !rec.deleted) {
        normalizedBase = mergeInventarisSubArrays(localItem, normalizedBase);
    } else if (isPendaftar) {
        normalizedBase = localItem && !rec.deleted
            ? mergePendaftarRecordsPreservingProgress(localItem, normalizedBase, {
                  sourceType: 'peer_sync',
                  existingTime: localTime,
                  incomingTime: cloudTime,
                  preserveTargetId: localItem.id,
              })
            : sanitizePendaftar(normalizedBase);
    }

    let shouldApply = false;
    if (!localItem) {
        shouldApply = true;
    } else if (isPendaftar && !rec.deleted && localItem.id !== targetId) {
        shouldApply =
            canonicalComparableRecordJson(normalizedBase) !== canonicalComparableRecordJson(localItem);
    } else if (cloudTime > localTime) {
        shouldApply = true;
    } else if (cloudTime === localTime) {
        const cloudCanon = canonicalComparableRecordJson(normalizedBase);
        const localCanon = canonicalComparableRecordJson(localItem);
        if (cloudCanon !== localCanon && cloudCanon > localCanon) {
            shouldApply = true;
        }
    }

    if (!shouldApply) {
        return { outcome: 'skipped' };
    }

    await table.put(normalizedBase);
    if (isPendaftar) {
        if (String(rec.id) !== String(normalizedBase.id) && isNaN(Number(rec.id))) {
            await table.delete(rec.id as any).catch(() => undefined);
        }
        await reconcileDuplicatePendaftarInDb(database).catch(() => 0);
    }
    return { outcome: 'applied' };
};

interface DecodedCandidateRecord {
    rec: SyncRecordEnvelope;
    docData: Record<string, any>;
    targetId: string | number;
    cloudTime: number;
}

const applyRemotePageToLocal = async (
    records: SyncRecordEnvelope[],
    options: {
        providerId: string;
        tenantId: string;
        role: FirebaseEffectiveRole;
        database: ESantriDatabase;
        nowFn: () => number;
        localE2ee: E2eeConfig | undefined;
        pendingMap: Map<string, PendingRecordOp>;
        preferCloudSettings?: boolean;
    }
): Promise<{
    appliedCount: number;
    quarantinedCount: number;
    lockedCount: number;
    discoveredLockedMeta?: E2eeConfig;
    touchedLedger: boolean;
}> => {
    const { providerId, tenantId, role, database, nowFn, localE2ee, pendingMap, preferCloudSettings } = options;
    let appliedCount = 0;
    let quarantinedCount = 0;
    let lockedCount = 0;
    let discoveredLockedMeta: E2eeConfig | undefined;
    let touchedLedger = false;

    const settingsRecs: SyncRecordEnvelope[] = [];
    const groupedByTable = new Map<string, DecodedCandidateRecord[]>();

    for (const rec of records) {
        if (!canRoleReadTable(role, rec.table)) {
            continue;
        }
        if (!(database as any)[rec.table]) {
            continue;
        }
        if (rec.table === 'settings') {
            settingsRecs.push(rec);
            continue;
        }

        const docIdStr = String(rec.id);
        const rejectPlaintext = Boolean(
            localE2ee?.enabled &&
                (localE2ee.modules?.sync || (rec.table === 'pendaftar' && localE2ee.modules?.psb))
        );

        const unwrapped = await unwrapSyncRecordEnvelope(rec.data, {
            expectedContext: `rs-${rec.table}`,
            expectedDocId: docIdStr,
            rejectPlaintext,
        });

        if (!unwrapped.ok) {
            if (unwrapped.plaintextRejected) {
                quarantineRsPlaintextDoc(providerId, tenantId, rec, nowFn());
                quarantinedCount += 1;
            } else {
                lockedCount += 1;
                if (unwrapped.e2eeConfig) {
                    discoveredLockedMeta = unwrapped.e2eeConfig;
                }
            }
            continue;
        }

        clearRsQuarantineIfPresent(providerId, tenantId, rec.table, docIdStr);

        const pendingLocal = pendingMap.get(`${rec.table}::${docIdStr}`);
        if (pendingLocal && pendingLocal.lastModified > rec.lastModified) {
            continue;
        }

        const docData = unwrapped.data && typeof unwrapped.data === 'object' ? { ...unwrapped.data } : {};
        if (rec.table === 'users' && docData.isDefaultAdmin && role !== 'owner') {
            continue;
        }

        if (rec.table === 'auditLogs' && !rec.deleted && isAuditLogBundle(docData)) {
            const bundleEntries = extractAuditLogEntries(docData);
            if (bundleEntries.length > 0) {
                const list = groupedByTable.get('auditLogs') || [];
                for (const auditEntry of bundleEntries) {
                    const entryId = String(auditEntry.id);
                    const entryTime = getSyncTimeMs(auditEntry.lastModified || rec.lastModified);
                    list.push({
                        rec,
                        docData: { ...auditEntry },
                        targetId: entryId,
                        cloudTime: entryTime,
                    });
                }
                groupedByTable.set('auditLogs', list);
            }
            continue;
        }

        const isNum = isNumericKeySyncTable(rec.table);
        const rawId = docData.id ?? docData.santriId ?? rec.id;
        const targetId =
            isNum && rawId !== undefined && !isNaN(Number(rawId)) ? Number(rawId) : String(rawId);
        const cloudTime = getSyncTimeMs(rec.lastModified || docData.lastModified);

        const list = groupedByTable.get(rec.table);
        const entry: DecodedCandidateRecord = { rec, docData, targetId, cloudTime };
        if (list) {
            list.push(entry);
        } else {
            groupedByTable.set(rec.table, [entry]);
        }
    }

    for (const [tableName, entries] of groupedByTable.entries()) {
        const table = (database as any)[tableName];
        const isNum = isNumericKeySyncTable(tableName);

        const uniqueIds: Array<string | number> = [];
        const seenIds = new Set<string | number>();
        for (const e of entries) {
            if (!seenIds.has(e.targetId)) {
                seenIds.add(e.targetId);
                uniqueIds.push(e.targetId);
            }
        }

        const isPendaftar = tableName === 'pendaftar';
        const allLocalPendaftar = isPendaftar ? await table.toArray() : [];
        const activePendaftarPool = isPendaftar ? allLocalPendaftar.filter((p: any) => !p.deleted) : [];
        const reservedPsbIds = isPendaftar ? new Set<number>(allLocalPendaftar.map((p: any) => p.id)) : undefined;

        const existingRows: any[] =
            typeof table.bulkGet === 'function'
                ? await table.bulkGet(uniqueIds)
                : await Promise.all(uniqueIds.map((id) => table.get(id)));

        const stagedMap = new Map<string | number, { item: any; dirty: boolean }>();
        uniqueIds.forEach((id, idx) => {
            const existing = existingRows[idx];
            if (existing !== undefined) {
                stagedMap.set(id, { item: existing, dirty: false });
            }
        });

        for (const { rec, docData, targetId, cloudTime } of entries) {
            let resolvedKey: string | number = targetId;
            let staged = stagedMap.get(resolvedKey);
            let localItem = staged?.item;

            let normalizedBase: Record<string, any> = rec.deleted
                ? { ...(localItem || {}), ...docData, deleted: true, lastModified: cloudTime || nowFn() }
                : { ...docData, deleted: Boolean(docData.deleted), lastModified: cloudTime || nowFn() };

            if (isPendaftar && isNaN(Number(rec.id))) {
                normalizedBase.customData = withPsbCloudSubmissionId(normalizedBase.customData, rec.id);
            }

            if (isNum && typeof resolvedKey === 'number' && !isNaN(resolvedKey)) {
                if (tableName === 'saldoSantri') {
                    normalizedBase.santriId = resolvedKey;
                } else {
                    normalizedBase.id = resolvedKey;
                }
            } else if (tableName !== 'saldoSantri' && normalizedBase.id === undefined) {
                normalizedBase.id = resolvedKey;
            }

            let matchedByIdentity = false;
            if (isPendaftar && !localItem && !rec.deleted) {
                const stagedAndActivePool = [
                    ...activePendaftarPool.filter((p: any) => !stagedMap.has(p.id)),
                    ...Array.from(stagedMap.values())
                        .map((s) => s.item)
                        .filter((p: any) => p && !p.deleted),
                ];
                const identityMatch = findMatchingPendaftarInPool(stagedAndActivePool, normalizedBase);
                if (identityMatch) {
                    matchedByIdentity = true;
                    resolvedKey = identityMatch.id;
                    staged = stagedMap.get(resolvedKey);
                    localItem = staged?.item || identityMatch;
                    if (!staged) {
                        stagedMap.set(resolvedKey, { item: identityMatch, dirty: false });
                    }
                    normalizedBase.id = identityMatch.id;
                } else if (typeof resolvedKey !== 'number' || isNaN(resolvedKey) || resolvedKey <= 0) {
                    const deterministicId = deriveDeterministicPsbId(normalizedBase, '', reservedPsbIds);
                    resolvedKey = deterministicId;
                    normalizedBase.id = deterministicId;
                    staged = stagedMap.get(resolvedKey);
                    localItem = staged?.item;
                }
            }

            const localTime = localItem ? getSyncTimeMs(localItem.lastModified) : 0;

            if (tableName === 'users') {
                const migrated = migrateUserPermissions(normalizedBase as any).user;
                normalizedBase = mergeSyncedUserCredentials(migrated, localItem);
            } else if (tableName === 'inventaris' && localItem && !rec.deleted) {
                normalizedBase = mergeInventarisSubArrays(localItem, normalizedBase);
            } else if (isPendaftar) {
                normalizedBase = localItem && !rec.deleted
                    ? mergePendaftarRecordsPreservingProgress(localItem, normalizedBase, {
                          sourceType: 'peer_sync',
                          existingTime: localTime,
                          incomingTime: cloudTime,
                          preserveTargetId: localItem.id,
                      })
                    : sanitizePendaftar(normalizedBase);
            }

            let shouldApply = false;
            if (!localItem) {
                shouldApply = true;
            } else if (isPendaftar && !rec.deleted && matchedByIdentity) {
                shouldApply =
                    canonicalComparableRecordJson(normalizedBase) !== canonicalComparableRecordJson(localItem);
            } else if (cloudTime > localTime) {
                shouldApply = true;
            } else if (cloudTime === localTime) {
                const cloudCanon = canonicalComparableRecordJson(normalizedBase);
                const localCanon = canonicalComparableRecordJson(localItem);
                if (cloudCanon !== localCanon && cloudCanon > localCanon) {
                    shouldApply = true;
                }
            }

            if (shouldApply) {
                stagedMap.set(resolvedKey, { item: normalizedBase, dirty: true });
                if (isPendaftar && !normalizedBase.deleted) {
                    const idx = activePendaftarPool.findIndex((p: any) => p.id === normalizedBase.id);
                    if (idx >= 0) activePendaftarPool[idx] = normalizedBase;
                    else activePendaftarPool.push(normalizedBase);
                }
                appliedCount += 1;
                if (LEDGER_AUDIT_TABLES.has(tableName)) {
                    touchedLedger = true;
                }
            }
        }

        const itemsToPut: any[] = [];
        for (const state of stagedMap.values()) {
            if (state.dirty) {
                itemsToPut.push(state.item);
            }
        }
        if (itemsToPut.length > 0) {
            await table.bulkPut(itemsToPut);
            if (isPendaftar) {
                await reconcileDuplicatePendaftarInDb(database).catch(() => 0);
            }
        }
    }

    for (const sRec of settingsRecs) {
        const rejectPlaintext = Boolean(localE2ee?.enabled && localE2ee.modules?.sync);
        const res = await applyRemoteEnvelopeToLocal(sRec, {
            providerId,
            tenantId,
            database,
            nowFn,
            rejectPlaintext,
            pendingMap,
            preferCloudSettings,
        });
        if (res.outcome === 'applied') {
            appliedCount += 1;
        } else if (res.outcome === 'quarantined') {
            quarantinedCount += 1;
        } else if (res.outcome === 'locked') {
            lockedCount += 1;
            if (res.e2eeMeta) {
                discoveredLockedMeta = res.e2eeMeta;
            }
        }
    }

    return {
        appliedCount,
        quarantinedCount,
        lockedCount,
        discoveredLockedMeta,
        touchedLedger,
    };
};

export const pullRecordStoreChanges = async (
    adapter: RecordStoreAdapter,
    options: RecordStoreSyncOptions = {}
): Promise<PullRecordStoreSummary> => {
    const database = options.database ?? db;
    const storage = options.storage;
    const nowFn = options.now ?? (() => Date.now());
    const tenantId = options.tenantId || 'default';
    const role: FirebaseEffectiveRole = options.role ?? 'owner';
    const pullLimit = options.pullLimit ?? RECORD_STORE_DEFAULT_PULL_LIMIT;

    await ensureDeviceVaultHydrated();

    let cursor = getRecordStoreCursor(adapter.providerId, tenantId, storage);
    let pulledCount = 0;
    let appliedCount = 0;
    let quarantinedCount = 0;
    let lockedCount = 0;
    let latestServerTime = 0;
    let discoveredLockedMeta: E2eeConfig | undefined;
    let touchedLedger = false;

    const pendingMap = pendingLookupMapFor(adapter.providerId, tenantId, storage);
    let pagesProcessed = 0;
    const MAX_PAGES = 10000;

    while (pagesProcessed < MAX_PAGES) {
        pagesProcessed += 1;
        let pullRes: RecordPullResult;
        try {
            pullRes = await adapter.pullChanges(cursor, pullLimit);
        } catch (err) {
            if (isRecordStoreUnauthorizedError(err)) {
                setFirebaseSyncRoleState({
                    active: true,
                    tenantId,
                    role,
                    readFailed: false,
                    isRevoked: true,
                    pushBlocked: true,
                    viewerReadOnly: false,
                    errorMessage: 'Kunci akses sinkronisasi Anda tidak valid atau telah dicabut (401 Unauthorized).',
                });
                recordFirebaseSyncNotice(
                    'role:revoked',
                    '*',
                    'Akses Anda ke penyedia sinkronisasi Cloud ini ditolak/dicabut (401 Unauthorized).',
                    'error'
                );
            }
            throw err;
        }

        if (pullRes.serverTime > 0) {
            latestServerTime = pullRes.serverTime;
            recordServerTimeSample(pullRes.serverTime, adapter.providerId, nowFn());
        }

        const records = Array.isArray(pullRes.records) ? pullRes.records : [];
        pulledCount += records.length;

        let pageLockedCount = 0;
        if (records.length > 0) {
            beginRemoteApply(database);
            try {
                const localE2ee = await getLocalE2eeConfig(database);
                const pageRes = await applyRemotePageToLocal(records, {
                    providerId: adapter.providerId,
                    tenantId,
                    role,
                    database,
                    nowFn,
                    localE2ee,
                    pendingMap,
                    preferCloudSettings: options.preferCloudSettings,
                });
                appliedCount += pageRes.appliedCount;
                quarantinedCount += pageRes.quarantinedCount;
                lockedCount += pageRes.lockedCount;
                pageLockedCount = pageRes.lockedCount;
                if (pageRes.discoveredLockedMeta) {
                    discoveredLockedMeta = pageRes.discoveredLockedMeta;
                }
                if (pageRes.touchedLedger) {
                    touchedLedger = true;
                }
            } finally {
                endRemoteApply(database);
            }
        }

        if (discoveredLockedMeta) {
            await syncLockedE2eeMetaToLocalDb(database, discoveredLockedMeta);
        }

        // Penting: jangan majukan kursor bila ada record halaman ini gagal didekripsi karena vault terkunci,
        // sehingga setelah perangkat dibuka kuncinya, halaman ini ditarik dan didekripsi ulang.
        if (pageLockedCount > 0) {
            break;
        }

        const nextSeq = Number(pullRes.nextCursor ?? cursor);
        const advanced = Number.isFinite(nextSeq) && nextSeq > cursor;
        if (advanced) {
            cursor = Math.floor(nextSeq);
            setRecordStoreCursor(adapter.providerId, tenantId, cursor, storage);
        }

        if (!pullRes.hasMore) {
            break;
        }
        // Proteksi anti-infinite loop bila server melaporkan hasMore tanpa memajukan cursor & tanpa record
        if (!advanced && records.length === 0) {
            break;
        }
    }

    if (touchedLedger) {
        await autoReconcilePostSyncLedger(database).catch(() => undefined);
    }

    if (lockedCount > 0) {
        throw new Error(
            `E2EE_LOCKED: Konfigurasi E2EE dimuat ke perangkat ini (${lockedCount} dokumen terenkripsi menunggu). Masukkan Master Password E2EE pada banner atas lalu sinkronkan ulang.`
        );
    }

    return {
        pulledCount,
        appliedCount,
        quarantinedCount,
        lockedCount,
        cursor,
        serverTime: latestServerTime,
    };
};

export const pushRecordStorePending = async (
    adapter: RecordStoreAdapter,
    options: RecordStoreSyncOptions = {}
): Promise<PushRecordStoreSummary> => {
    const database = options.database ?? db;
    const storage = options.storage;
    const nowFn = options.now ?? (() => Date.now());
    const tenantId = options.tenantId || 'default';
    const role: FirebaseEffectiveRole = options.role ?? 'owner';
    const batchSize = Math.max(1, options.batchSize ?? RECORD_STORE_DEFAULT_PUSH_BATCH_SIZE);
    const auditBatchIntervalMs = Math.max(0, options.auditLogBatchIntervalMs ?? 0);
    const includeAuditLogs = options.includeAuditLogs ?? true;

    const allPendingOps = getPendingRecordOps(adapter.providerId, tenantId, storage);
    const auditCreateOps = allPendingOps.filter(
        (o) => o.tableName === 'auditLogs' && o.op === 'create'
    );
    const regularOps = allPendingOps.filter(
        (o) => !(o.tableName === 'auditLogs' && o.op === 'create')
    );
    const opsToProcess = includeAuditLogs ? regularOps : regularOps;

    if (
        (includeAuditLogs ? allPendingOps.length : opsToProcess.length) === 0
    ) {
        return {
            pushedCount: 0,
            acceptedCount: 0,
            conflictCount: 0,
            deniedCount: 0,
            validationErrorCount: 0,
            remainingPending: allPendingOps.length,
        };
    }

    if (role === 'viewer') {
        return {
            pushedCount: 0,
            acceptedCount: 0,
            conflictCount: 0,
            deniedCount: 0,
            validationErrorCount: 0,
            remainingPending: allPendingOps.length,
        };
    }

    await ensureDeviceVaultHydrated();
    const syncE2eeCfg = await getLocalSyncE2eeConfig(database);
    if (syncE2eeCfg && !isDeviceUnlockedForConfig(syncE2eeCfg)) {
        throw new Error(
            'E2EE_LOCKED: Perangkat ini masih terkunci. Buka kunci Master Password E2EE sebelum mengunggah perubahan tertunda.'
        );
    }

    const envelopes: Array<{
        envelope: Omit<SyncRecordEnvelope, 'serverSeq'>;
        pending: PendingRecordOp;
        dropKeys?: Array<{ tableName: string; docId: string | number }>;
    }> = [];
    const immediateDrops: Array<{ tableName: string; docId: string | number }> = [];

    const activeRegularAndIndividualOps =
        includeAuditLogs && auditBatchIntervalMs === 0 ? allPendingOps : opsToProcess;

    for (const opItem of activeRegularAndIndividualOps) {
        const permOp: FirebaseWriteOp = opItem.op === 'delete' ? 'delete' : opItem.op;
        if (
            !canRoleWriteTable(role, opItem.tableName, permOp) &&
            !(permOp !== 'delete' && canRolePushTableAny(role, opItem.tableName))
        ) {
            recordFirebaseSyncNotice(
                `write:${opItem.tableName}:${permOp}`,
                opItem.tableName,
                `Perubahan lokal pada "${opItem.tableName}" tidak dikirim ke cloud karena role "${role}" hanya memiliki izin terbatas pada tabel tersebut.`,
                'info'
            );
            immediateDrops.push({ tableName: opItem.tableName, docId: opItem.docId });
            continue;
        }

        let rawPayload: any = null;
        if (opItem.tableName === 'settings') {
            const rows = await database.settings.toArray();
            if (rows.length > 0) {
                rawPayload = rows[0];
            }
        } else {
            const tbl = (database as any)[opItem.tableName];
            if (!tbl) {
                immediateDrops.push({ tableName: opItem.tableName, docId: opItem.docId });
                continue;
            }
            const isNum = isNumericKeySyncTable(opItem.tableName);
            const lookupKey = isNum && !isNaN(Number(opItem.docId)) ? Number(opItem.docId) : opItem.docId;
            rawPayload = await tbl.get(lookupKey);
        }

        const isDeleted = opItem.op === 'delete' || Boolean(rawPayload?.deleted);
        if (!rawPayload && opItem.op !== 'delete') {
            immediateDrops.push({ tableName: opItem.tableName, docId: opItem.docId });
            continue;
        }

        const effectivePayload = rawPayload || {
            ...(opItem.tableName === 'saldoSantri'
                ? { santriId: isNaN(Number(opItem.docId)) ? opItem.docId : Number(opItem.docId) }
                : { id: isNaN(Number(opItem.docId)) ? opItem.docId : Number(opItem.docId) }),
            deleted: true,
            lastModified: opItem.lastModified || nowFn(),
        };

        const env = await prepareRecordEnvelopeForPush(
            opItem.tableName,
            opItem.docId,
            effectivePayload,
            isDeleted,
            Number(effectivePayload.lastModified || opItem.lastModified || nowFn()),
            database
        );
        envelopes.push({
            envelope: env,
            pending: opItem,
            dropKeys: [{ tableName: opItem.tableName, docId: opItem.docId }],
        });
    }

    // Kemas antrean auditLogs dalam mode batch berkala menjadi 1 bundel per <=40 log (hemat row & request)
    if (includeAuditLogs && auditBatchIntervalMs > 0 && auditCreateOps.length > 0) {
        if (!canRoleWriteTable(role, 'auditLogs', 'create')) {
            recordFirebaseSyncNotice(
                'write:auditLogs:create',
                'auditLogs',
                `Log audit lokal tidak dikirim ke cloud karena role "${role}" tidak memiliki izin tulis di tabel ini.`,
                'info'
            );
            for (const opItem of auditCreateOps) {
                immediateDrops.push({ tableName: 'auditLogs', docId: opItem.docId });
            }
        } else {
            const auditIds = auditCreateOps.map((o) => o.docId);
            const fetchedLogs = await database.auditLogs.bulkGet(auditIds);
            const validLogs: any[] = [];
            auditIds.forEach((docId, idx) => {
                const row = fetchedLogs[idx];
                if (row && !(row as any).deleted) {
                    validLogs.push(row);
                } else {
                    immediateDrops.push({ tableName: 'auditLogs', docId });
                }
            });

            const bundles = packAuditLogBundles(validLogs, { nowMs: nowFn() });
            for (const { bundle, sourceIds } of bundles) {
                const env = await prepareRecordEnvelopeForPush(
                    'auditLogs',
                    bundle.id,
                    bundle,
                    false,
                    bundle.lastModified,
                    database
                );
                envelopes.push({
                    envelope: env,
                    pending: {
                        tableName: 'auditLogs',
                        docId: bundle.id,
                        op: 'create',
                        lastModified: bundle.lastModified,
                    },
                    dropKeys: sourceIds.map((id) => ({ tableName: 'auditLogs', docId: id })),
                });
            }
        }
    }

    if (immediateDrops.length > 0) {
        removePendingRecordOps(adapter.providerId, tenantId, immediateDrops, storage);
    }

    let acceptedCount = 0;
    let conflictCount = 0;
    let deniedCount = 0;
    let validationErrorCount = 0;
    let touchedLedger = false;

    for (let i = 0; i < envelopes.length; i += batchSize) {
        const chunk = envelopes.slice(i, i + batchSize);
        let results: RecordPushItemResult[];
        try {
            results = await adapter.pushBatch(chunk.map((c) => c.envelope));
        } catch (err) {
            if (isRecordStoreUnauthorizedError(err)) {
                setFirebaseSyncRoleState({
                    active: true,
                    tenantId,
                    role,
                    readFailed: false,
                    isRevoked: true,
                    pushBlocked: true,
                    viewerReadOnly: false,
                    errorMessage: 'Kunci akses sinkronisasi Anda tidak valid atau telah dicabut (401 Unauthorized).',
                });
                recordFirebaseSyncNotice(
                    'role:revoked',
                    '*',
                    'Akses Anda ke penyedia sinkronisasi Cloud ini ditolak/dicabut (401 Unauthorized).',
                    'error'
                );
            }
            throw err;
        }

        const toDrop: Array<{ tableName: string; docId: string | number }> = [];
        const resultMap = new Map<string, RecordPushItemResult>();
        for (const r of results) {
            resultMap.set(`${r.table}::${String(r.id)}`, r);
        }

        for (const item of chunk) {
            const k = `${item.envelope.table}::${String(item.envelope.id)}`;
            const res = resultMap.get(k);
            if (!res) continue;
            const dropTargets = item.dropKeys || [
                { tableName: item.pending.tableName, docId: item.pending.docId },
            ];

            if (res.status === 'accepted') {
                acceptedCount += 1;
                toDrop.push(...dropTargets);
                continue;
            }

            if (res.reason === 'version_conflict') {
                conflictCount += 1;
                if (res.currentRecord) {
                    const localE2ee = await getLocalE2eeConfig(database);
                    const rejectPlaintext = Boolean(
                        localE2ee?.enabled &&
                            (localE2ee.modules?.sync ||
                                (res.currentRecord.table === 'pendaftar' && localE2ee.modules?.psb))
                    );
                    const beforeMergeLocal =
                        res.currentRecord.table === 'inventaris'
                            ? await database.inventaris.get(Number(res.currentRecord.id)).catch(() => undefined)
                            : undefined;
                    beginRemoteApply(database);
                    try {
                        const applied = await applyRemoteEnvelopeToLocal(res.currentRecord, {
                            providerId: adapter.providerId,
                            tenantId,
                            database,
                            nowFn,
                            rejectPlaintext,
                            pendingMap: new Map(), // konflik LWW server harus dievaluasi terhadap state lokal terkini
                        });
                        if (applied.outcome === 'applied' && LEDGER_AUDIT_TABLES.has(res.currentRecord.table)) {
                            touchedLedger = true;
                        }
                    } finally {
                        endRemoteApply(database);
                    }

                    // Untuk inventaris: jika ada log riwayatServis/riwayatPeminjaman lokal yang digabung ke merged doc
                    // sehingga berbeda dari dokumen server, dorong ulang versi gabungan agar perangkat lain ikut menerima.
                    let requeuedMergedInventaris = false;
                    if (res.currentRecord.table === 'inventaris' && !res.currentRecord.deleted && beforeMergeLocal) {
                        const mergedLocal = await database.inventaris.get(Number(res.currentRecord.id)).catch(() => undefined);
                        const remoteCanon =
                            res.currentRecord.data &&
                            typeof res.currentRecord.data === 'object' &&
                            (res.currentRecord.data as any).__e2ee !== 1
                                ? canonicalComparableRecordJson(res.currentRecord.data)
                                : '';
                        if (
                            mergedLocal &&
                            (!remoteCanon || canonicalComparableRecordJson(mergedLocal) !== remoteCanon)
                        ) {
                            const nextTs = Math.max(nowFn(), res.currentRecord.lastModified + 1);
                            beginRemoteApply(database);
                            try {
                                await database.inventaris.update(mergedLocal.id, { lastModified: nextTs });
                            } finally {
                                endRemoteApply(database);
                            }
                            enqueuePendingRecordOp(
                                adapter.providerId,
                                tenantId,
                                {
                                    tableName: 'inventaris',
                                    docId: String(mergedLocal.id),
                                    op: 'update',
                                    lastModified: nextTs,
                                },
                                storage
                            );
                            requeuedMergedInventaris = true;
                        }
                    }

                    // Jika currentRecord di server >= timestamp item antrean saat itu dan tidak ada re-queue gabungan, keluarkan dari antrean.
                    if (!requeuedMergedInventaris && res.currentRecord.lastModified >= item.pending.lastModified) {
                        toDrop.push(...dropTargets);
                    }
                } else {
                    toDrop.push(...dropTargets);
                }
            } else if (res.reason === 'permission_denied') {
                deniedCount += 1;
                recordFirebaseSyncNotice(
                    `write:${item.pending.tableName}:${item.pending.op}`,
                    item.pending.tableName,
                    `Penulisan ke "${item.pending.tableName}" ditolak server untuk role "${role}" dan dikeluarkan dari antrean.`,
                    'warning'
                );
                toDrop.push(...dropTargets);
            } else if (res.reason === 'validation_error') {
                validationErrorCount += 1;
                recordFirebaseSyncNotice(
                    `validation:${item.pending.tableName}:${item.pending.docId}`,
                    item.pending.tableName,
                    `Data "${item.pending.tableName}/${item.pending.docId}" gagal validasi server (ukuran/format melebihi batas) dan dilewati.`,
                    'error'
                );
                toDrop.push(...dropTargets);
            }
        }

        if (toDrop.length > 0) {
            removePendingRecordOps(adapter.providerId, tenantId, toDrop, storage);
        }
    }

    if (includeAuditLogs) {
        const remainingAuditOps = getPendingRecordOps(adapter.providerId, tenantId, storage).filter(
            (o) => o.tableName === 'auditLogs' && o.op === 'create'
        );
        if (remainingAuditOps.length === 0) {
            clearRecordStoreAuditDueAt(adapter.providerId, tenantId, storage);
        }
    }

    if (touchedLedger) {
        await autoReconcilePostSyncLedger(database).catch(() => undefined);
    }

    return {
        pushedCount: envelopes.length,
        acceptedCount,
        conflictCount,
        deniedCount,
        validationErrorCount,
        remainingPending: getPendingRecordOpsCount(adapter.providerId, tenantId, storage),
    };
};

export const pushAllToRecordStore = async (
    adapter: RecordStoreAdapter,
    options: RecordStoreSyncOptions = {}
): Promise<PushRecordStoreSummary> => {
    const database = options.database ?? db;
    const storage = options.storage;
    const nowFn = options.now ?? (() => Date.now());
    const tenantId = options.tenantId || 'default';
    const role: FirebaseEffectiveRole = options.role ?? 'owner';
    const batchSize = Math.max(1, options.batchSize ?? RECORD_STORE_DEFAULT_PUSH_BATCH_SIZE);

    if (role === 'viewer') {
        throw new Error('Mode Viewer (Hanya Baca): tidak dapat mengunggah data ke Cloud.');
    }

    await ensureDeviceVaultHydrated();
    const syncE2eeCfg = await getLocalSyncE2eeConfig(database);
    if (syncE2eeCfg && !isDeviceUnlockedForConfig(syncE2eeCfg)) {
        throw new Error(
            'E2EE_LOCKED: Perangkat ini masih terkunci. Masukkan Master Password E2EE sebelum mengunggah semua data.'
        );
    }

    const allEnvelopes: Omit<SyncRecordEnvelope, 'serverSeq'>[] = [];

    for (const tableName of FIREBASE_SYNC_TABLES) {
        if (tableName === 'settings') {
            if (!canRoleWriteTable(role, 'settings', 'update')) {
                recordFirebaseSyncNotice(
                    'push:settings:skipped',
                    'settings',
                    'Pengaturan pondok ("settings") dilewati saat unggah penuh karena khusus owner/admin.',
                    'info'
                );
                continue;
            }
            const settingsRows = await database.settings.toArray();
            if (settingsRows.length > 0) {
                const env = await prepareRecordEnvelopeForPush(
                    'settings',
                    'main',
                    settingsRows[0],
                    false,
                    getSyncTimeMs(settingsRows[0].lastModified) || nowFn(),
                    database
                );
                allEnvelopes.push(env);
            }
            continue;
        }

        if (!canRolePushTableAny(role, tableName)) {
            recordFirebaseSyncNotice(
                `push:${tableName}:skipped`,
                tableName,
                `Tabel "${tableName}" dilewati saat upload penuh karena role "${role}" tidak memiliki izin tulis.`,
                'info'
            );
            continue;
        }

        const tbl = (database as any)[tableName];
        if (!tbl) continue;
        const rows = await tbl.toArray();
        if (tableName === 'auditLogs' && (options.auditLogBatchIntervalMs ?? 0) > 0) {
            const bundles = packAuditLogBundles(rows.filter((r: any) => !r?.deleted), { nowMs: nowFn() });
            for (const { bundle } of bundles) {
                const env = await prepareRecordEnvelopeForPush(
                    'auditLogs',
                    bundle.id,
                    bundle,
                    false,
                    bundle.lastModified,
                    database
                );
                allEnvelopes.push(env);
            }
            continue;
        }
        for (const item of rows) {
            const docId = item?.id ?? item?.santriId;
            if (docId === undefined || docId === null) continue;
            const env = await prepareRecordEnvelopeForPush(
                tableName,
                docId,
                item,
                Boolean(item.deleted),
                getSyncTimeMs(item.lastModified) || nowFn(),
                database
            );
            allEnvelopes.push(env);
        }
    }

    let acceptedCount = 0;
    let conflictCount = 0;
    let deniedCount = 0;
    let validationErrorCount = 0;

    for (let i = 0; i < allEnvelopes.length; i += batchSize) {
        const chunk = allEnvelopes.slice(i, i + batchSize);
        const results = await adapter.pushBatch(chunk);
        const resMap = new Map<string, RecordPushItemResult>();
        for (const r of results) {
            resMap.set(`${r.table}::${String(r.id)}`, r);
        }
        const acceptedKeys: Array<{ tableName: string; docId: string | number }> = [];
        for (const env of chunk) {
            const res = resMap.get(`${env.table}::${String(env.id)}`);
            if (!res) continue;
            if (res.status === 'accepted') {
                acceptedCount += 1;
                acceptedKeys.push({ tableName: env.table, docId: env.id });
            } else if (res.reason === 'version_conflict') {
                conflictCount += 1;
                if (res.currentRecord) {
                    const localE2ee = await getLocalE2eeConfig(database);
                    const rejectPlaintext = Boolean(
                        localE2ee?.enabled &&
                            (localE2ee.modules?.sync ||
                                (res.currentRecord.table === 'pendaftar' && localE2ee.modules?.psb))
                    );
                    beginRemoteApply(database);
                    try {
                        await applyRemoteEnvelopeToLocal(res.currentRecord, {
                            providerId: adapter.providerId,
                            tenantId,
                            database,
                            nowFn,
                            rejectPlaintext,
                            pendingMap: new Map(),
                        });
                    } finally {
                        endRemoteApply(database);
                    }
                }
            } else if (res.reason === 'permission_denied') {
                deniedCount += 1;
            } else if (res.reason === 'validation_error') {
                validationErrorCount += 1;
            }
        }
        if (acceptedKeys.length > 0) {
            removePendingRecordOps(adapter.providerId, tenantId, acceptedKeys, storage);
        }
    }

    const remainingAuditOps = getPendingRecordOps(adapter.providerId, tenantId, storage).filter(
        (o) => o.tableName === 'auditLogs' && o.op === 'create'
    );
    if (remainingAuditOps.length > 0 && (options.auditLogBatchIntervalMs ?? 0) > 0 && conflictCount === 0 && deniedCount === 0) {
        removePendingRecordOps(
            adapter.providerId,
            tenantId,
            remainingAuditOps.map((o) => ({ tableName: 'auditLogs', docId: o.docId })),
            storage
        );
        clearRecordStoreAuditDueAt(adapter.providerId, tenantId, storage);
    }

    return {
        pushedCount: allEnvelopes.length,
        acceptedCount,
        conflictCount,
        deniedCount,
        validationErrorCount,
        remainingPending: getPendingRecordOpsCount(adapter.providerId, tenantId, storage),
    };
};

export const syncNowRecordStore = async (
    adapter: RecordStoreAdapter,
    options: RecordStoreSyncOptions = {}
): Promise<{ pull: PullRecordStoreSummary; push: PushRecordStoreSummary }> => {
    const push = await pushRecordStorePending(adapter, options);
    const pull = await pullRecordStoreChanges(adapter, options);
    return { pull, push };
};

export const reencryptQuarantinedRecordStoreDocs = async (
    adapter: RecordStoreAdapter,
    options: RecordStoreSyncOptions & { keys?: string[] } = {}
): Promise<{ processedCount: number }> => {
    const database = options.database ?? db;
    const nowFn = options.now ?? (() => Date.now());
    const tenantId = options.tenantId || 'default';

    await ensureDeviceVaultHydrated();
    const cfg = await getLocalE2eeConfig(database);
    if (cfg?.enabled && !isDeviceUnlockedForConfig(cfg)) {
        throw new Error(
            'E2EE_LOCKED: Buka kunci Master Password E2EE terlebih dahulu sebelum menerima & mengenkripsi ulang dokumen.'
        );
    }

    const items = getRecordStorePlaintextQuarantine(adapter.providerId, tenantId).filter(
        (entry) => !options.keys || options.keys.includes(entry.key)
    );
    if (items.length === 0) return { processedCount: 0 };

    const envelopesToPush: Omit<SyncRecordEnvelope, 'serverSeq'>[] = [];
    const processedEntries: QuarantinedRecordStoreDoc[] = [];

    beginRemoteApply(database);
    try {
        for (const entry of items) {
            const { tableName, docId, rawData, deleted } = entry;
            const table = (database as any)[tableName];
            if (!table) continue;

            if (tableName === 'settings') {
                const localSettings = await database.settings.toArray();
                const merged = localSettings.length > 0
                    ? mergeSettingsPreservingLocalSecrets(
                          { ...(rawData || {}), e2eeConfig: localSettings[0].e2eeConfig },
                          localSettings[0],
                          mergePortalConfig
                      )
                    : { ...(rawData || {}) };
                merged.lastModified = Math.max(getSyncTimeMs(merged.lastModified), nowFn());
                if (localSettings.length > 0) {
                    await database.settings.update(localSettings[0].id!, merged);
                } else {
                    await database.settings.add(merged);
                }
                const env = await prepareRecordEnvelopeForPush(
                    'settings',
                    'main',
                    merged,
                    false,
                    merged.lastModified,
                    database
                );
                envelopesToPush.push(env);
                processedEntries.push(entry);
                continue;
            }

            const isNum = isNumericKeySyncTable(tableName);
            const rawId = rawData?.id ?? rawData?.santriId ?? docId;
            const targetId = isNum && rawId !== undefined && !isNaN(Number(rawId)) ? Number(rawId) : rawId;
            let normalized = { ...(rawData || {}), deleted: Boolean(deleted || rawData?.deleted) };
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
            normalized.lastModified = Math.max(getSyncTimeMs(normalized.lastModified), nowFn());
            await table.put(normalized);

            const env = await prepareRecordEnvelopeForPush(
                tableName,
                targetId,
                normalized,
                Boolean(normalized.deleted),
                normalized.lastModified,
                database
            );
            envelopesToPush.push(env);
            processedEntries.push(entry);
        }
    } finally {
        endRemoteApply(database);
    }

    if (envelopesToPush.length > 0) {
        const batchSize = Math.max(1, options.batchSize ?? RECORD_STORE_DEFAULT_PUSH_BATCH_SIZE);
        for (let i = 0; i < envelopesToPush.length; i += batchSize) {
            await adapter.pushBatch(envelopesToPush.slice(i, i + batchSize));
        }
    }

    for (const entry of processedEntries) {
        rsPlaintextQuarantineMap.delete(entry.key);
    }
    emitRsQuarantineChanged();

    return { processedCount: processedEntries.length };
};

// --- Active Runtime Session (Hooks + Adaptive Polling) ---

export interface ActiveRecordStoreRuntimeHandle {
    stop: () => void;
    syncNow: () => Promise<{ pull: PullRecordStoreSummary; push: PushRecordStoreSummary }>;
    flushAuditLogs: () => Promise<PushRecordStoreSummary | null>;
}

let activeSingletonHandle: ActiveRecordStoreRuntimeHandle | null = null;

export const flushActiveRecordStoreAuditLogs = async (): Promise<PushRecordStoreSummary | null> => {
    if (!activeSingletonHandle) return null;
    try {
        return await activeSingletonHandle.flushAuditLogs();
    } catch {
        return null;
    }
};

export interface StartRecordStoreSyncOptions extends RecordStoreSyncOptions {
    adapter: RecordStoreAdapter;
    activePollMs?: number;
    hiddenPollMs?: number;
    debouncePushMs?: number;
    auditLogBatchIntervalMs?: number;
    onSyncStatusChange?: (status: 'idle' | 'syncing' | 'success' | 'error') => void;
    onPendingCountChange?: (count: number) => void;
    onSyncComplete?: (meta: { pushed: number; pulled: number; nowIso: string }) => void;
    registerAsSingleton?: boolean;
}

export const stopRecordStoreSync = (): void => {
    if (activeSingletonHandle) {
        activeSingletonHandle.stop();
        activeSingletonHandle = null;
    }
};

export const startRecordStoreSync = (
    options: StartRecordStoreSyncOptions
): ActiveRecordStoreRuntimeHandle => {
    if (options.registerAsSingleton !== false) {
        stopRecordStoreSync();
        clearFirebaseSyncNotices();
    }

    const {
        adapter,
        database = db,
        storage,
        now = () => Date.now(),
        tenantId = 'default',
        role = 'owner',
        pullLimit = RECORD_STORE_DEFAULT_PULL_LIMIT,
        batchSize = RECORD_STORE_DEFAULT_PUSH_BATCH_SIZE,
        activePollMs = RECORD_STORE_ACTIVE_POLL_MS,
        hiddenPollMs = RECORD_STORE_HIDDEN_POLL_MS,
        debouncePushMs = 400,
        auditLogBatchIntervalMs = 0,
        onSyncStatusChange,
        onPendingCountChange,
        onSyncComplete,
    } = options;

    let stopped = false;
    let activeSyncPromise: Promise<{ pull: PullRecordStoreSummary; push: PushRecordStoreSummary }> | null = null;
    let pendingResyncRequested = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let pushDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    let auditFlushTimer: ReturnType<typeof setTimeout> | null = null;
    let subscribeUnsub: (() => void) | null = null;

    const isViewer = role === 'viewer';
    if (options.registerAsSingleton !== false) {
        setFirebaseSyncRoleState({
            active: true,
            tenantId,
            role,
            readFailed: false,
            isRevoked: false,
            pushBlocked: isViewer,
            viewerReadOnly: isViewer,
        });
    }

    const reportPending = () => {
        onPendingCountChange?.(getPendingRecordOpsCount(adapter.providerId, tenantId, storage));
    };

    const hasPendingAuditCreateOps = (): boolean => {
        return getPendingRecordOps(adapter.providerId, tenantId, storage).some(
            (o) => o.tableName === 'auditLogs' && o.op === 'create'
        );
    };

    const isAuditFlushDue = (): boolean => {
        if (auditLogBatchIntervalMs <= 0) return true;
        if (!hasPendingAuditCreateOps()) return false;
        const dueAt = getRecordStoreAuditDueAt(adapter.providerId, tenantId, storage);
        if (!dueAt) return false;
        return now() >= dueAt;
    };

    const makeEmptySyncResult = () => ({
        pull: {
            pulledCount: 0,
            appliedCount: 0,
            quarantinedCount: 0,
            lockedCount: 0,
            cursor: getRecordStoreCursor(adapter.providerId, tenantId, storage),
            serverTime: 0,
        },
        push: {
            pushedCount: 0,
            acceptedCount: 0,
            conflictCount: 0,
            deniedCount: 0,
            validationErrorCount: 0,
            remainingPending: getPendingRecordOpsCount(adapter.providerId, tenantId, storage),
        },
    });

    const runSyncCycle = async (cycleOpts?: {
        includeAuditLogs?: boolean;
    }): Promise<{
        pull: PullRecordStoreSummary;
        push: PushRecordStoreSummary;
    }> => {
        if (stopped) {
            return makeEmptySyncResult();
        }
        const includeAudit = cycleOpts?.includeAuditLogs ?? isAuditFlushDue();
        if (activeSyncPromise) {
            pendingResyncRequested = true;
            await activeSyncPromise.catch(() => undefined);
            if (stopped) {
                return makeEmptySyncResult();
            }
            if (activeSyncPromise) {
                return activeSyncPromise;
            }
            pendingResyncRequested = false;
        }

        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            reportPending();
            return makeEmptySyncResult();
        }

        let executePromise: Promise<{
            pull: PullRecordStoreSummary;
            push: PushRecordStoreSummary;
        }> | null = null;

        executePromise = (async () => {
            onSyncStatusChange?.('syncing');
            try {
                const syncOpts: RecordStoreSyncOptions = {
                    tenantId,
                    role,
                    database,
                    storage,
                    now,
                    pullLimit,
                    batchSize,
                    auditLogBatchIntervalMs,
                    includeAuditLogs: includeAudit,
                };
                const result = await syncNowRecordStore(adapter, syncOpts);
                reportPending();
                onSyncStatusChange?.('success');
                if (result.push.acceptedCount > 0 || result.pull.appliedCount > 0) {
                    onSyncComplete?.({
                        pushed: result.push.acceptedCount,
                        pulled: result.pull.appliedCount,
                        nowIso: new Date(now()).toISOString(),
                    });
                }
                return result;
            } catch (err) {
                const msg = String((err as Error)?.message || '');
                if (msg.includes('E2EE_LOCKED')) {
                    onSyncStatusChange?.('idle');
                } else if (isRecordStoreUnauthorizedError(err)) {
                    onSyncStatusChange?.('error');
                    stop(true);
                } else {
                    onSyncStatusChange?.('error');
                }
                throw err;
            } finally {
                if (activeSyncPromise === executePromise) {
                    activeSyncPromise = null;
                }
                if (pendingResyncRequested && !stopped) {
                    pendingResyncRequested = false;
                    scheduleNextPoll(100);
                }
            }
        })();

        activeSyncPromise = executePromise;
        return executePromise;
    };

    const scheduleNextPoll = (explicitDelayMs?: number) => {
        if (stopped) return;
        if (pollTimer) {
            clearTimeout(pollTimer);
            pollTimer = null;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return;
        }
        const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        const delay = explicitDelayMs ?? (isHidden ? hiddenPollMs : activePollMs);
        pollTimer = setTimeout(() => {
            void runSyncCycle({ includeAuditLogs: isAuditFlushDue() })
                .catch(() => undefined)
                .finally(() => {
                    if (!stopped) scheduleNextPoll();
                });
        }, delay);
    };

    const scheduleDebouncedPush = () => {
        if (stopped) return;
        if (pushDebounceTimer) clearTimeout(pushDebounceTimer);
        pushDebounceTimer = setTimeout(() => {
            pushDebounceTimer = null;
            void runSyncCycle({ includeAuditLogs: isAuditFlushDue() }).catch(() => undefined);
        }, debouncePushMs);
    };

    const scheduleAuditFlush = () => {
        if (stopped || auditLogBatchIntervalMs <= 0) return;
        const dueAt = ensureRecordStoreAuditDueAt(
            adapter.providerId,
            tenantId,
            now() + auditLogBatchIntervalMs,
            storage
        );
        if (auditFlushTimer) return;
        const delay = Math.max(50, dueAt - now());
        auditFlushTimer = setTimeout(() => {
            auditFlushTimer = null;
            if (stopped || !hasPendingAuditCreateOps()) return;
            void runSyncCycle({ includeAuditLogs: true }).catch(() => undefined);
        }, delay);
    };

    const flushAuditLogsNow = async (): Promise<PushRecordStoreSummary | null> => {
        if (stopped) return null;
        if (!hasPendingAuditCreateOps()) return null;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
        try {
            const res = await pushRecordStorePending(adapter, {
                tenantId,
                role,
                database,
                storage,
                now,
                batchSize,
                auditLogBatchIntervalMs,
                includeAuditLogs: true,
            });
            reportPending();
            return res;
        } catch {
            return null;
        }
    };

    // Pasang Dexie hooks pada seluruh 41 tabel yang disinkronkan
    type RegisteredHook = {
        tableName: string;
        creating: (primKey: any, obj: any) => any;
        updating: (mods: any, primKey: any, obj: any) => any;
        deleting: (primKey: any, obj: any) => any;
    };
    const hooks: RegisteredHook[] = [];

    for (const tableName of FIREBASE_SYNC_TABLES) {
        const table = (database as any)[tableName];
        if (!table?.hook) continue;
        const isNum = isNumericKeySyncTable(tableName);

        const guardViewer = (op: FirebaseWriteOp, mods?: any) => {
            if (isApplyingRemote(database)) return false;
            if (tableName === 'settings' && op === 'update' && isSettingsCloudConfigOnlyUpdate(mods)) {
                return false;
            }
            if (isViewer) {
                const reason =
                    'Mode Viewer (Hanya Baca): Anda hanya dapat melihat data; perubahan lokal diblokir dan tidak disinkronkan.';
                notifyFirebaseWriteBlocked(reason);
                throw new Error(`VIEWER_READ_ONLY: ${reason}`);
            }
            return true;
        };

        const creatingHook = function (this: any, primKey: any, obj: any) {
            if (isApplyingRemote(database)) return;
            guardViewer('create');

            if (!canRoleWriteTable(role, tableName, 'create')) {
                recordFirebaseSyncNotice(
                    `write:${tableName}:create`,
                    tableName,
                    `Penambahan lokal pada "${tableName}" tidak disinkronkan ke cloud karena role "${role}" tidak memiliki izin tulis di tabel ini.`,
                    'info'
                );
                return;
            }

            let assignedId = primKey ?? obj?.id ?? obj?.santriId;
            if (assignedId === undefined && isNum && tableName !== 'saldoSantri' && obj && typeof obj === 'object') {
                assignedId = generateSyncSafeNumericId();
                obj.id = assignedId;
            }

            const enqueueFromKey = (k: any) => {
                const resolved = tableName === 'settings' ? 'main' : k ?? obj?.id ?? obj?.santriId ?? assignedId;
                if (resolved === undefined || resolved === null) return;
                enqueuePendingRecordOp(
                    adapter.providerId,
                    tenantId,
                    {
                        tableName,
                        docId: String(resolved),
                        op: 'create',
                        lastModified: Number(obj?.lastModified || now()),
                    },
                    storage
                );
                reportPending();
                if (tableName === 'auditLogs' && auditLogBatchIntervalMs > 0) {
                    scheduleAuditFlush();
                } else {
                    scheduleDebouncedPush();
                }
            };

            if (assignedId !== undefined || tableName === 'settings') {
                enqueueFromKey(assignedId);
                if (primKey === undefined && tableName !== 'saldoSantri' && tableName !== 'settings') {
                    return assignedId;
                }
            } else if (this && typeof this === 'object') {
                const prevOnSuccess = this.onsuccess;
                this.onsuccess = function (key: any) {
                    if (typeof prevOnSuccess === 'function') {
                        prevOnSuccess.apply(this, arguments as any);
                    }
                    enqueueFromKey(key);
                };
            }
        };

        const updatingHook = (mods: any, primKey: any, obj: any) => {
            if (isApplyingRemote(database)) return;
            if (tableName === 'settings' && isSettingsCloudConfigOnlyUpdate(mods)) return;
            guardViewer('update', mods);

            if (!canRoleWriteTable(role, tableName, 'update')) {
                recordFirebaseSyncNotice(
                    `write:${tableName}:update`,
                    tableName,
                    `Pembaruan lokal pada "${tableName}" tidak disinkronkan ke cloud karena role "${role}" tidak memiliki izin ubah di tabel ini.`,
                    'info'
                );
                return;
            }

            const mergedObj = applyDexieMods(obj, mods);
            const resolvedId = tableName === 'settings' ? 'main' : mergedObj?.id ?? mergedObj?.santriId ?? primKey;
            if (resolvedId === undefined || resolvedId === null) return;

            const isSoftDelete = Boolean(mergedObj?.deleted && !obj?.deleted && tableName !== 'settings');
            enqueuePendingRecordOp(
                adapter.providerId,
                tenantId,
                {
                    tableName,
                    docId: String(resolvedId),
                    op: isSoftDelete ? 'delete' : 'update',
                    lastModified: Number(mergedObj?.lastModified || now()),
                },
                storage
            );
            reportPending();
            scheduleDebouncedPush();
        };

        const deletingHook = (primKey: any, obj: any) => {
            if (isApplyingRemote(database)) return;
            guardViewer('delete');

            if (tableName === 'settings') return;
            if (!canRoleWriteTable(role, tableName, 'delete')) {
                recordFirebaseSyncNotice(
                    `write:${tableName}:delete`,
                    tableName,
                    `Penghapusan lokal pada "${tableName}" tidak disinkronkan ke cloud karena role "${role}" tidak memiliki izin hapus di tabel ini.`,
                    'info'
                );
                return;
            }
            const resolvedId = obj?.id ?? obj?.santriId ?? primKey;
            if (resolvedId === undefined || resolvedId === null) return;

            enqueuePendingRecordOp(
                adapter.providerId,
                tenantId,
                {
                    tableName,
                    docId: String(resolvedId),
                    op: 'delete',
                    lastModified: now(),
                },
                storage
            );
            reportPending();
            scheduleDebouncedPush();
        };

        table.hook('creating', creatingHook);
        table.hook('updating', updatingHook);
        table.hook('deleting', deletingHook);

        hooks.push({
            tableName,
            creating: creatingHook,
            updating: updatingHook,
            deleting: deletingHook,
        });
    }

    const onOnline = () => {
        if (stopped) return;
        scheduleNextPoll(100);
    };
    const onOffline = () => {
        if (pollTimer) {
            clearTimeout(pollTimer);
            pollTimer = null;
        }
    };
    const onVisibilityChange = () => {
        if (stopped) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
            scheduleNextPoll(150);
        } else {
            if (auditLogBatchIntervalMs > 0 && hasPendingAuditCreateOps()) {
                void runSyncCycle({ includeAuditLogs: true }).catch(() => undefined);
            }
            scheduleNextPoll();
        }
    };
    const onPageHide = () => {
        if (stopped) return;
        if (auditLogBatchIntervalMs > 0 && hasPendingAuditCreateOps()) {
            void flushAuditLogsNow();
        }
    };
    const onE2eeChanged = () => {
        if (stopped) return;
        scheduleNextPoll(150);
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);
        window.addEventListener('pagehide', onPageHide);
        window.addEventListener(E2EE_CHANGED_EVENT, onE2eeChanged);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', onVisibilityChange);
    }

    if (typeof adapter.subscribe === 'function') {
        try {
            subscribeUnsub = adapter.subscribe(
                () => {
                    if (!stopped) scheduleNextPoll(50);
                },
                () => {
                    // polling fallback tetap berjalan
                }
            );
        } catch {
            subscribeUnsub = null;
        }
    }

    reportPending();
    if (auditLogBatchIntervalMs > 0 && hasPendingAuditCreateOps()) {
        if (isAuditFlushDue()) {
            scheduleNextPoll(50);
        } else {
            scheduleAuditFlush();
            scheduleNextPoll(50);
        }
    } else {
        scheduleNextPoll(50);
    }

    const stop = (preserveRoleState: boolean = false) => {
        if (stopped) return;
        stopped = true;
        if (pollTimer) {
            clearTimeout(pollTimer);
            pollTimer = null;
        }
        if (pushDebounceTimer) {
            clearTimeout(pushDebounceTimer);
            pushDebounceTimer = null;
        }
        if (auditFlushTimer) {
            clearTimeout(auditFlushTimer);
            auditFlushTimer = null;
        }
        if (subscribeUnsub) {
            try {
                subscribeUnsub();
            } catch {
                // ignore
            }
            subscribeUnsub = null;
        }
        for (const h of hooks) {
            const table = (database as any)[h.tableName];
            if (!table?.hook) continue;
            try {
                table.hook('creating').unsubscribe(h.creating);
                table.hook('updating').unsubscribe(h.updating);
                table.hook('deleting').unsubscribe(h.deleting);
            } catch {
                // ignore
            }
        }
        hooks.length = 0;

        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('online', onOnline);
            window.removeEventListener('offline', onOffline);
            window.removeEventListener('pagehide', onPageHide);
            window.removeEventListener(E2EE_CHANGED_EVENT, onE2eeChanged);
        }
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVisibilityChange);
        }
        if (options.registerAsSingleton !== false && !preserveRoleState) {
            resetFirebaseSyncRoleState();
        }
    };

    const handle: ActiveRecordStoreRuntimeHandle = {
        stop: () => stop(false),
        syncNow: () => runSyncCycle({ includeAuditLogs: true }),
        flushAuditLogs: flushAuditLogsNow,
    };

    if (options.registerAsSingleton !== false) {
        activeSingletonHandle = handle;
    }

    return handle;
};
