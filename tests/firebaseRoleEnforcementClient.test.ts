import 'fake-indexeddb/auto';
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { initialSettings } from '../data/mock';
import {
    canRoleReadTable,
    canRoleWriteTable,
    FIREBASE_SYNC_TABLES,
    getFirebaseSyncNotices,
    isFirebasePushBlocked,
    isFirebaseViewerReadOnlyActive,
} from '../services/firebaseRolePolicy';
import {
    mergeSettingsPreservingLocalSecrets,
    sanitizeSettingsForExternalSync,
} from '../utils/secretSanitizer';

const mockState = vi.hoisted(() => ({
    currentUser: { uid: 'owner-uid-1' } as { uid: string } | null,
    docs: new Map<string, any>(),
    failMemberLinkRead: false,
    onSnapshotPaths: [] as string[],
    onSnapshotErrorCallbacks: new Map<string, (err: unknown) => void>(),
    unsubSpies: new Map<string, ReturnType<typeof vi.fn>>(),
    getDocsPaths: [] as string[],
    setDocCalls: [] as Array<{ path: string; data: any }>,
    deleteDocCalls: [] as string[],
    batchCommits: [] as Array<Array<{ type: string; path: string }>>,
    throwPermDeniedOnSetPaths: new Set<string>(),
    throwPermDeniedOnGetDocsPaths: new Set<string>(),
}));

const makeDocRef = (p: string) => ({
    path: p,
    id: p.split('/').pop() || '',
});

const makePermDeniedError = () => {
    const err: any = new Error('Missing or insufficient permissions.');
    err.code = 'permission-denied';
    return err;
};

vi.mock('../firebaseApp', () => ({
    isFirebaseClientConfigReady: true,
    activeFirebaseConfig: {
        apiKey: 'AIzaSyTest',
        authDomain: 'test.firebaseapp.com',
        projectId: 'test-proj',
        appId: '1:123:web:abc',
    },
    firebaseConfig: { projectId: 'test-proj' },
    app: { name: '[DEFAULT]' },
}));

vi.mock('../firebaseAuth', () => ({
    get auth() {
        return {
            get currentUser() {
                return mockState.currentUser;
            },
        };
    },
}));

vi.mock('../firebaseLite', () => ({
    liteDb: { __mock: 'liteDb' },
    OperationType: {
        CREATE: 'create',
        UPDATE: 'update',
        DELETE: 'delete',
        LIST: 'list',
        GET: 'get',
        WRITE: 'write',
    },
    handleFirestoreError: vi.fn((err: unknown) => {
        throw err instanceof Error ? err : new Error(String(err));
    }),
    doc: vi.fn((_db: any, ...segments: string[]) => makeDocRef(segments.join('/'))),
    collection: vi.fn((_db: any, ...segments: string[]) => ({
        path: segments.join('/'),
    })),
    query: vi.fn((colRef: { path: string }) => ({ path: colRef.path })),
    where: vi.fn((field: string, op: string, value: any) => ({ field, op, value })),
    getDoc: vi.fn(async (ref: { path: string }) => {
        if (mockState.failMemberLinkRead && ref.path.includes('/metadata/memberLinks/')) {
            throw new Error('Network unavailable');
        }
        const data = mockState.docs.get(ref.path);
        return {
            exists: () => data !== undefined,
            data: () => data,
            id: ref.path.split('/').pop() || '',
            ref,
        };
    }),
    getDocs: vi.fn(async () => ({ docs: [] })),
    setDoc: vi.fn(async (ref: { path: string }, data: any) => {
        mockState.docs.set(ref.path, data);
    }),
    updateDoc: vi.fn(async (ref: { path: string }, data: any) => {
        const prev = mockState.docs.get(ref.path) || {};
        mockState.docs.set(ref.path, { ...prev, ...data });
    }),
    deleteDoc: vi.fn(async (ref: { path: string }) => {
        mockState.docs.delete(ref.path);
    }),
    writeBatch: vi.fn(() => ({
        set: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        commit: vi.fn(async () => {}),
    })),
    serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
    isFirebaseClientConfigReady: true,
}));

vi.mock('../firebase', () => ({
    get auth() {
        return {
            get currentUser() {
                return mockState.currentUser;
            },
        };
    },
    db: { __mock: 'fullDb' },
    OperationType: {
        CREATE: 'create',
        UPDATE: 'update',
        DELETE: 'delete',
        LIST: 'list',
        GET: 'get',
        WRITE: 'write',
    },
    handleFirestoreError: vi.fn((err: unknown) => {
        throw err instanceof Error ? err : new Error(String(err));
    }),
    collection: vi.fn((_db: any, ...segments: string[]) => ({
        path: segments.join('/'),
    })),
    doc: vi.fn((_db: any, ...segments: string[]) => makeDocRef(segments.join('/'))),
    query: vi.fn((ref: { path: string }) => ref),
    onSnapshot: vi.fn((target: { path: string }, _onNext: any, onError?: (err: unknown) => void) => {
        mockState.onSnapshotPaths.push(target.path);
        if (onError) {
            mockState.onSnapshotErrorCallbacks.set(target.path, onError);
        }
        const unsub = vi.fn();
        mockState.unsubSpies.set(target.path, unsub);
        return unsub;
    }),
    getDocs: vi.fn(async (ref: { path: string }) => {
        mockState.getDocsPaths.push(ref.path);
        if (mockState.throwPermDeniedOnGetDocsPaths.has(ref.path)) {
            throw makePermDeniedError();
        }
        return { docs: [] };
    }),
    setDoc: vi.fn(async (ref: { path: string }, data: any) => {
        if (mockState.throwPermDeniedOnSetPaths.has(ref.path)) {
            throw makePermDeniedError();
        }
        mockState.setDocCalls.push({ path: ref.path, data });
        mockState.docs.set(ref.path, data);
    }),
    deleteDoc: vi.fn(async (ref: { path: string }) => {
        mockState.deleteDocCalls.push(ref.path);
        mockState.docs.delete(ref.path);
    }),
    writeBatch: vi.fn(() => {
        const ops: Array<{ type: string; path: string }> = [];
        return {
            set: vi.fn((ref: { path: string }) => ops.push({ type: 'set', path: ref.path })),
            delete: vi.fn((ref: { path: string }) => ops.push({ type: 'delete', path: ref.path })),
            commit: vi.fn(async () => {
                for (const op of ops) {
                    if (mockState.throwPermDeniedOnSetPaths.has(op.path)) {
                        throw makePermDeniedError();
                    }
                }
                mockState.batchCommits.push(ops);
            }),
        };
    }),
}));

const installMemoryLocalStorage = () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, String(v)); },
        removeItem: (k: string) => { store.delete(k); },
        clear: () => { store.clear(); },
    });
    return store;
};

describe('Bagian B — Penegakan Role Klien Firebase (B1–B7)', () => {
    beforeEach(async () => {
        mockState.currentUser = { uid: 'owner-uid-1' };
        mockState.docs.clear();
        mockState.failMemberLinkRead = false;
        mockState.onSnapshotPaths = [];
        mockState.onSnapshotErrorCallbacks.clear();
        mockState.unsubSpies.clear();
        mockState.getDocsPaths = [];
        mockState.setDocCalls = [];
        mockState.deleteDocCalls = [];
        mockState.batchCommits = [];
        mockState.throwPermDeniedOnSetPaths.clear();
        mockState.throwPermDeniedOnGetDocsPaths.clear();
        installMemoryLocalStorage();
        await db.settings.clear();
        await db.santri.clear();
        await db.auditLogs.clear();
    });

    afterEach(async () => {
        const { stopFirebaseSync } = await import('../services/firebaseRealtimeRuntime');
        stopFirebaseSync();
        vi.unstubAllGlobals();
        vi.clearAllMocks();
    });

    it('B2: matriks firebaseRolePolicy sinkron penuh dengan TABLES_TO_SYNC (41 tabel)', () => {
        const rtSrc = fs.readFileSync(path.resolve(process.cwd(), 'services/firebaseRealtimeRuntime.ts'), 'utf8');
        const match = rtSrc.match(/const TABLES_TO_SYNC\s*=\s*\[([\s\S]*?)\];/);
        expect(match).toBeTruthy();
        const parsed = Array.from(match![1].matchAll(/'([a-zA-Z0-9_]+)'/g)).map((m) => m[1]);
        expect(parsed).toEqual([...FIREBASE_SYNC_TABLES]);

        // Cek matriks kunci B2(i)-(iv)
        expect(canRoleReadTable('staff', 'users')).toBe(false);
        expect(canRoleReadTable('viewer', 'users')).toBe(false);
        expect(canRoleReadTable('admin', 'users')).toBe(true);

        expect(canRoleReadTable('staff', 'settings')).toBe(true);
        expect(canRoleWriteTable('staff', 'settings', 'update')).toBe(false);
        expect(canRoleWriteTable('admin', 'settings', 'update')).toBe(true);

        expect(canRoleReadTable('staff', 'auditLogs')).toBe(false);
        expect(canRoleWriteTable('staff', 'auditLogs', 'create')).toBe(true);
        expect(canRoleWriteTable('staff', 'auditLogs', 'update')).toBe(false);
        expect(canRoleWriteTable('viewer', 'auditLogs', 'create')).toBe(false);

        expect(canRoleWriteTable('staff', 'keuanganKoperasi', 'create')).toBe(true);
        expect(canRoleWriteTable('staff', 'keuanganKoperasi', 'update')).toBe(true);
        expect(canRoleWriteTable('staff', 'keuanganKoperasi', 'delete')).toBe(false);
        expect(canRoleWriteTable('staff', 'pembayaran', 'create')).toBe(true);
        expect(canRoleWriteTable('staff', 'transaksiKas', 'create')).toBe(true);
    });

    it('B1 & B6: resolveCurrentMemberRole & updateTenantMemberRole menangani owner, staff, viewer, legacy fallback, revoked, dan error konservatif', async () => {
        const {
            resolveCurrentMemberRole,
            resolveCurrentMemberRoleDetails,
            updateTenantMemberRole,
        } = await import('../services/firebasePairingRuntime');

        // 1. Owner
        mockState.currentUser = { uid: 'owner-uid-1' };
        expect(await resolveCurrentMemberRole('owner-uid-1')).toBe('owner');
        expect(await resolveCurrentMemberRole(undefined)).toBe('owner');

        // 2. Member dengan role staff & viewer
        mockState.currentUser = { uid: 'staff-uid' };
        mockState.docs.set('tenants/owner-uid-1/metadata/memberLinks/staff-uid', {
            uid: 'staff-uid',
            inviteId: 'inv-s',
            role: 'staff',
            joinedAt: '2026-01-01T00:00:00.000Z',
        });
        expect(await resolveCurrentMemberRole('owner-uid-1')).toBe('staff');

        // 3. Owner mengubah role staff -> viewer melalui updateTenantMemberRole
        mockState.currentUser = { uid: 'owner-uid-1' };
        const updated = await updateTenantMemberRole('staff-uid', 'viewer', 'owner-uid-1');
        expect(updated.role).toBe('viewer');
        mockState.currentUser = { uid: 'staff-uid' };
        expect(await resolveCurrentMemberRole('owner-uid-1')).toBe('viewer');

        // Non-owner dilarang ubah role
        await expect(updateTenantMemberRole('staff-uid', 'admin', 'owner-uid-1')).rejects.toThrow(/Hanya pemilik tenant/i);

        // 4. Member legacy tanpa field role -> admin
        mockState.currentUser = { uid: 'legacy-uid' };
        mockState.docs.set('tenants/owner-uid-1/metadata/memberLinks/legacy-uid', {
            uid: 'legacy-uid',
            inviteId: 'inv-old',
        });
        const legacyDetails = await resolveCurrentMemberRoleDetails('owner-uid-1');
        expect(legacyDetails.role).toBe('admin');
        expect(legacyDetails.isLegacyDefaultRole).toBe(true);

        // 5. Member hanya di metadata/members legacy -> admin
        mockState.currentUser = { uid: 'legacy-list-uid' };
        mockState.docs.set('tenants/owner-uid-1/metadata/members', { uids: ['legacy-list-uid'] });
        expect(await resolveCurrentMemberRole('owner-uid-1')).toBe('admin');

        // 6. Member dicabut (tidak ada di memberLinks maupun metadata/members) -> viewer + isRevoked
        mockState.currentUser = { uid: 'revoked-uid' };
        const revoked = await resolveCurrentMemberRoleDetails('owner-uid-1');
        expect(revoked.role).toBe('viewer');
        expect(revoked.isRevoked).toBe(true);

        // 7. Error baca memberLinks -> konservatif viewer + readFailed (BUKAN silent-default admin)
        mockState.currentUser = { uid: 'staff-uid' };
        mockState.failMemberLinkRead = true;
        const failed = await resolveCurrentMemberRoleDetails('owner-uid-1');
        expect(failed.role).toBe('viewer');
        expect(failed.readFailed).toBe(true);
    });

    it('B3, B5, B7: viewer tidak bisa tulis lokal maupun push ke Firebase, serta tidak menyadap users/auditLogs', async () => {
        const { startFirebaseSync, pushAllToFirebase } = await import('../services/firebaseRealtimeRuntime');

        mockState.currentUser = { uid: 'viewer-uid' };
        mockState.docs.set('tenants/owner-uid-1/metadata/memberLinks/viewer-uid', {
            uid: 'viewer-uid',
            inviteId: 'inv-v',
            role: 'viewer',
        });
        await db.settings.put({
            ...initialSettings,
            id: 1,
            cloudSyncConfig: {
                ...initialSettings.cloudSyncConfig,
                provider: 'firebase',
                firebasePairedTenantId: 'owner-uid-1',
            },
        });

        startFirebaseSync('viewer-uid');
        await new Promise((r) => setTimeout(r, 40));

        expect(isFirebaseViewerReadOnlyActive()).toBe(true);
        expect(isFirebasePushBlocked()).toBe(true);

        // B5: listener users & auditLogs tidak dipasang untuk viewer
        expect(mockState.onSnapshotPaths).not.toContain('tenants/owner-uid-1/users');
        expect(mockState.onSnapshotPaths).not.toContain('tenants/owner-uid-1/auditLogs');
        expect(mockState.onSnapshotPaths).toContain('tenants/owner-uid-1/santri');
        expect(mockState.onSnapshotPaths).toContain('tenants/owner-uid-1/settings/main');

        // B3(a): mutasi lokal pada db.santri ditolak guard viewer dan tidak tersimpan ke IndexedDB maupun Firestore
        await expect(
            db.santri.put({
                id: 991,
                nis: '991',
                namaLengkap: 'Uji Viewer',
                jenisKelamin: 'Laki-laki',
                tempatLahir: 'Solo',
                tanggalLahir: '2012-01-01',
                kewarganegaraan: 'WNI',
                alamat: { detail: 'Jl. Uji' },
                namaAyah: 'Ayah',
                namaIbu: 'Ibu',
                jenjangId: 1,
                kelasId: 1,
                rombelId: 1,
                tanggalMasuk: '2026-01-01',
                jenisSantri: 'Mukim',
                status: 'Aktif',
            } as any)
        ).rejects.toThrow(/VIEWER_READ_ONLY/i);

        expect(await db.santri.get(991)).toBeUndefined();
        expect(mockState.setDocCalls).toHaveLength(0);

        // pushAllToFirebase ditolak untuk viewer
        await expect(pushAllToFirebase('owner-uid-1')).rejects.toThrow(/hanya memiliki akses baca/i);
    });

    it('B4, B5, B7: staff melewati listener & push terlarang, serta permission-denied ditangani non-fatal tanpa retry berulang', async () => {
        const {
            startFirebaseSync,
            downloadAllFromFirebase,
            syncLocalToFirebase,
        } = await import('../services/firebaseRealtimeRuntime');

        mockState.currentUser = { uid: 'staff-uid' };
        mockState.docs.set('tenants/owner-uid-1/metadata/memberLinks/staff-uid', {
            uid: 'staff-uid',
            inviteId: 'inv-s',
            role: 'staff',
        });
        await db.settings.put({
            ...initialSettings,
            id: 1,
            cloudSyncConfig: {
                ...initialSettings.cloudSyncConfig,
                provider: 'firebase',
                firebasePairedTenantId: 'owner-uid-1',
            },
        });

        startFirebaseSync('staff-uid');
        await new Promise((r) => setTimeout(r, 40));

        // B5: staff tidak memasang listener pada users, auditLogs, payrollRecords
        expect(mockState.onSnapshotPaths).not.toContain('tenants/owner-uid-1/users');
        expect(mockState.onSnapshotPaths).not.toContain('tenants/owner-uid-1/auditLogs');
        expect(mockState.onSnapshotPaths).not.toContain('tenants/owner-uid-1/payrollRecords');
        expect(mockState.onSnapshotPaths).toContain('tenants/owner-uid-1/settings/main');
        expect(mockState.onSnapshotPaths).toContain('tenants/owner-uid-1/santri');

        // B4: simulasi permission-denied pada onSnapshot santri -> non-fatal, unsubscribe listener tabel tsb, notice tercatat sekali
        const santriPath = 'tenants/owner-uid-1/santri';
        const errCb = mockState.onSnapshotErrorCallbacks.get(santriPath);
        expect(errCb).toBeDefined();
        errCb!(makePermDeniedError());
        expect(mockState.unsubSpies.get(santriPath)).toHaveBeenCalledTimes(1);
        expect(getFirebaseSyncNotices().some((n) => n.tableName === 'santri')).toBe(true);

        // Staff mencoba push settings -> dilewati tanpa menulis ke Firestore
        await syncLocalToFirebase('owner-uid-1', 'settings', { ...initialSettings, namaPonpes: 'Diubah Staff' }, 'update');
        expect(mockState.setDocCalls.some((c) => c.path.includes('/settings/'))).toBe(false);

        // Staff push santri namun server balas permission-denied -> tidak melempar fatal & tidak masuk retry queue
        mockState.throwPermDeniedOnSetPaths.add('tenants/owner-uid-1/santri/101');
        await expect(
            syncLocalToFirebase('owner-uid-1', 'santri', { id: 101, namaLengkap: 'Santri Staff' }, 'create')
        ).resolves.toBeUndefined();
        expect(localStorage.getItem('esantri_fb_e2ee_pending_v1')).toBeNull();

        // downloadAllFromFirebase melewati users, auditLogs, payrollRecords; dan jika tabel lain permission-denied tetap non-fatal
        mockState.throwPermDeniedOnGetDocsPaths.add('tenants/owner-uid-1/pendaftar');
        await expect(downloadAllFromFirebase('owner-uid-1')).resolves.toBeUndefined();
        expect(mockState.getDocsPaths).not.toContain('tenants/owner-uid-1/users');
        expect(mockState.getDocsPaths).not.toContain('tenants/owner-uid-1/auditLogs');
        expect(mockState.getDocsPaths).not.toContain('tenants/owner-uid-1/payrollRecords');
    });

    it('B2(ii): sanitizeSettingsForExternalSync menghapus aiConfig API keys & mergeSettingsPreservingLocalSecrets mempertahankannya', () => {
        const localSettings = {
            ...initialSettings,
            aiConfig: {
                ...initialSettings.aiConfig,
                openaiApiKey: 'sk-secret-openai-test',
                geminiApiKey: 'AIzaSecretGeminiTest',
                openrouterApiKey: 'sk-or-secret-test',
            },
        };

        const sanitized = sanitizeSettingsForExternalSync(localSettings);
        expect(sanitized.aiConfig?.openaiApiKey).toBeUndefined();
        expect(sanitized.aiConfig?.geminiApiKey).toBeUndefined();
        expect(sanitized.aiConfig?.openrouterApiKey).toBeUndefined();

        const merged = mergeSettingsPreservingLocalSecrets(sanitized, localSettings);
        expect(merged.aiConfig?.openaiApiKey).toBe('sk-secret-openai-test');
        expect(merged.aiConfig?.geminiApiKey).toBe('AIzaSecretGeminiTest');
        expect(merged.aiConfig?.openrouterApiKey).toBe('sk-or-secret-test');
    });
});
