export type FirebaseEffectiveRole = 'owner' | 'admin' | 'staff' | 'viewer';
export type FirebaseWriteOp = 'create' | 'update' | 'delete';

export interface CollectionRolePermission {
    read: boolean;
    create: boolean;
    update: boolean;
    delete: boolean;
}

export const FIREBASE_SYNC_TABLES = [
    'santri', 'tagihan', 'pembayaran', 'saldoSantri', 'transaksiSaldo', 'transaksiKas', 'chartOfAccounts',
    'payrollRecords', 'produkKoperasi', 'transaksiKoperasi', 'riwayatStok', 'keuanganKoperasi',
    'suratTemplates', 'arsipSurat', 'pendaftar', 'raporRecords', 'absensi', 'jurnalMengajar',
    'tahfizh', 'buku', 'sirkulasi', 'obat', 'kesehatanRecords', 'bkSessions', 'bukuTamu',
    'inventaris', 'calendarEvents', 'jadwalPelajaran', 'arsipJadwal', 'jadwalUjian', 'piketSchedules', 'users',
    'auditLogs', 'pendingOrders', 'diskon', 'suppliers', 'pembayaranHutang',
    'warehouses', 'stockTransfers', 'digitalAssets', 'settings',
] as const;

export type FirebaseSyncTableName = (typeof FIREBASE_SYNC_TABLES)[number];

/**
 * Koleksi yang diblokir total (baca & tulis) bagi staff, kecuali `auditLogs` yang boleh `create` (append-only).
 */
export const STAFF_HIDDEN_READ_TABLES: ReadonlySet<string> = new Set([
    'users',
    'auditLogs',
    'payrollRecords',
]);

/**
 * Koleksi yang boleh dibaca oleh staff namun TIDAK boleh ditulis oleh staff.
 */
export const STAFF_READ_ONLY_TABLES: ReadonlySet<string> = new Set([
    'settings',
    'chartOfAccounts',
    'suppliers',
]);

/**
 * Koleksi yang boleh dibaca dan `create`/`update` oleh staff, namun `delete` dibatasi untuk `owner`/`admin`.
 */
export const STAFF_CREATE_UPDATE_ONLY_TABLES: ReadonlySet<string> = new Set([
    'keuanganKoperasi',
]);

/**
 * Koleksi operasional harian yang boleh read + create + update + delete oleh staff.
 */
export const STAFF_FULL_OPERATIONAL_TABLES: ReadonlySet<string> = new Set([
    'santri',
    'pendaftar',
    'digitalAssets',
    'tagihan',
    'pembayaran',
    'saldoSantri',
    'transaksiSaldo',
    'transaksiKas',
    'produkKoperasi',
    'transaksiKoperasi',
    'riwayatStok',
    'pendingOrders',
    'diskon',
    'pembayaranHutang',
    'warehouses',
    'stockTransfers',
    'raporRecords',
    'absensi',
    'jurnalMengajar',
    'tahfizh',
    'calendarEvents',
    'jadwalPelajaran',
    'arsipJadwal',
    'jadwalUjian',
    'piketSchedules',
    'buku',
    'sirkulasi',
    'obat',
    'kesehatanRecords',
    'bkSessions',
    'bukuTamu',
    'inventaris',
    'suratTemplates',
    'arsipSurat',
]);

/**
 * Koleksi sensitif yang diblokir baca bagi viewer (tetap baca-saja untuk seluruh koleksi operasional & settings).
 */
export const VIEWER_HIDDEN_READ_TABLES: ReadonlySet<string> = new Set([
    'users',
    'auditLogs',
]);

export const getRolePermissionsForTable = (
    role: FirebaseEffectiveRole,
    tableName: string
): CollectionRolePermission => {
    if (!FIREBASE_SYNC_TABLES.includes(tableName as FirebaseSyncTableName)) {
        return { read: false, create: false, update: false, delete: false };
    }

    if (role === 'owner') {
        return { read: true, create: true, update: true, delete: true };
    }

    if (role === 'admin') {
        if (tableName === 'auditLogs') {
            return { read: true, create: true, update: false, delete: false };
        }
        return { read: true, create: true, update: true, delete: true };
    }

    if (role === 'staff') {
        if (tableName === 'auditLogs') {
            return { read: false, create: true, update: false, delete: false };
        }
        if (STAFF_HIDDEN_READ_TABLES.has(tableName)) {
            return { read: false, create: false, update: false, delete: false };
        }
        if (STAFF_READ_ONLY_TABLES.has(tableName)) {
            return { read: true, create: false, update: false, delete: false };
        }
        if (STAFF_CREATE_UPDATE_ONLY_TABLES.has(tableName)) {
            return { read: true, create: true, update: true, delete: false };
        }
        if (STAFF_FULL_OPERATIONAL_TABLES.has(tableName)) {
            return { read: true, create: true, update: true, delete: true };
        }
        return { read: false, create: false, update: false, delete: false };
    }

    // viewer
    const canViewerRead = !VIEWER_HIDDEN_READ_TABLES.has(tableName);
    return { read: canViewerRead, create: false, update: false, delete: false };
};

export const canRoleReadTable = (role: FirebaseEffectiveRole, tableName: string): boolean => {
    return getRolePermissionsForTable(role, tableName).read;
};

export const canRoleWriteTable = (
    role: FirebaseEffectiveRole,
    tableName: string,
    op: FirebaseWriteOp
): boolean => {
    const perm = getRolePermissionsForTable(role, tableName);
    if (op === 'create') return perm.create;
    if (op === 'update') return perm.update;
    return perm.delete;
};

export const canRolePushTableAny = (role: FirebaseEffectiveRole, tableName: string): boolean => {
    const perm = getRolePermissionsForTable(role, tableName);
    return perm.create || perm.update || perm.delete;
};

export const SYNC_EFFECTIVE_ROLES: readonly FirebaseEffectiveRole[] = [
    'owner',
    'admin',
    'staff',
    'viewer',
] as const;

export interface SyncRoleMatrixSnapshot {
    tables: readonly FirebaseSyncTableName[];
    roles: Record<FirebaseEffectiveRole, Record<string, CollectionRolePermission>>;
}

/**
 * Mengekspor matriks izin lengkap (Role × Tabel × Operasi) sebagai sumber kebenaran tunggal
 * untuk runtime klien dan skrip backend eksternal (mis. Cloudflare D1 Worker / Supabase SQL).
 */
export const exportSyncRoleMatrix = (): SyncRoleMatrixSnapshot => {
    const roles = {} as Record<FirebaseEffectiveRole, Record<string, CollectionRolePermission>>;
    for (const role of SYNC_EFFECTIVE_ROLES) {
        const tablePerms: Record<string, CollectionRolePermission> = {};
        for (const table of FIREBASE_SYNC_TABLES) {
            tablePerms[table] = getRolePermissionsForTable(role, table);
        }
        roles[role] = tablePerms;
    }
    return {
        tables: FIREBASE_SYNC_TABLES,
        roles,
    };
};

// --- Runtime Role Guard & Per-Table Non-Fatal Sync Notice Store ---

export const ESANTRI_FB_ROLE_STATE_EVENT = 'esantri:fb-role-state-changed';
export const ESANTRI_FB_WRITE_BLOCKED_EVENT = 'esantri:fb-write-blocked';
export const ESANTRI_FB_SYNC_NOTICE_EVENT = 'esantri:fb-sync-notice';

export interface FirebaseRuntimeRoleState {
    active: boolean;
    tenantId: string | null;
    role: FirebaseEffectiveRole | null;
    readFailed: boolean;
    isRevoked: boolean;
    pushBlocked: boolean;
    viewerReadOnly: boolean;
    errorMessage?: string;
}

export interface FirebaseSyncNotice {
    key: string;
    tableName: string;
    message: string;
    severity: 'warning' | 'error' | 'info';
    timestamp: number;
}

const DEFAULT_ROLE_STATE: FirebaseRuntimeRoleState = {
    active: false,
    tenantId: null,
    role: null,
    readFailed: false,
    isRevoked: false,
    pushBlocked: false,
    viewerReadOnly: false,
};

let currentRoleState: FirebaseRuntimeRoleState = { ...DEFAULT_ROLE_STATE };
const syncNoticeMap = new Map<string, FirebaseSyncNotice>();
let lastWriteBlockedNotifyAt = 0;

export const getFirebaseSyncRoleState = (): FirebaseRuntimeRoleState => ({ ...currentRoleState });

export const setFirebaseSyncRoleState = (next: FirebaseRuntimeRoleState): void => {
    currentRoleState = { ...next };
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(ESANTRI_FB_ROLE_STATE_EVENT, { detail: currentRoleState }));
    }
};

export const resetFirebaseSyncRoleState = (): void => {
    currentRoleState = { ...DEFAULT_ROLE_STATE };
    syncNoticeMap.clear();
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(ESANTRI_FB_ROLE_STATE_EVENT, { detail: currentRoleState }));
        window.dispatchEvent(new CustomEvent(ESANTRI_FB_SYNC_NOTICE_EVENT));
    }
};

export const isFirebaseViewerReadOnlyActive = (): boolean => {
    return currentRoleState.active && currentRoleState.viewerReadOnly;
};

export const isFirebasePushBlocked = (): boolean => {
    return currentRoleState.active && currentRoleState.pushBlocked;
};

export const notifyFirebaseWriteBlocked = (reason?: string): void => {
    const now = Date.now();
    if (now - lastWriteBlockedNotifyAt < 1200) return;
    lastWriteBlockedNotifyAt = now;
    if (typeof window !== 'undefined') {
        window.dispatchEvent(
            new CustomEvent(ESANTRI_FB_WRITE_BLOCKED_EVENT, {
                detail: {
                    message:
                        reason ||
                        'Mode Viewer (Hanya Baca): Anda hanya dapat melihat data; perubahan lokal diblokir dan tidak disinkronkan.',
                },
            })
        );
    }
};

export const recordFirebaseSyncNotice = (
    key: string,
    tableName: string,
    message: string,
    severity: 'warning' | 'error' | 'info' = 'warning'
): boolean => {
    if (syncNoticeMap.has(key)) {
        return false;
    }
    syncNoticeMap.set(key, {
        key,
        tableName,
        message,
        severity,
        timestamp: Date.now(),
    });
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(ESANTRI_FB_SYNC_NOTICE_EVENT, { detail: syncNoticeMap.get(key) }));
    }
    return true;
};

export const getFirebaseSyncNotices = (): FirebaseSyncNotice[] => {
    return Array.from(syncNoticeMap.values()).sort((a, b) => b.timestamp - a.timestamp);
};

export const clearFirebaseSyncNotices = (): void => {
    if (syncNoticeMap.size === 0) return;
    syncNoticeMap.clear();
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(ESANTRI_FB_SYNC_NOTICE_EVENT));
    }
};
