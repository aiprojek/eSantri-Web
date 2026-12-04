import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PondokSettings } from '../types';

const mockState = vi.hoisted(() => ({
    currentUser: { uid: 'owner-uid-1' } as { uid: string } | null,
    docs: new Map<string, any>(),
    inviteQueryDocs: [] as Array<{ id: string; path: string; data: any }>,
    memberLinkDocs: [] as Array<{ id: string; path: string; data: any }>,
    portalEntryDocs: [] as Array<{ id: string; path: string; data: any }>,
    batchCommits: [] as Array<Array<{ type: 'set' | 'update' | 'delete'; path: string; data?: any }>>,
    throwPermissionDeniedOnPublicPortalRoot: false,
}));

const makeDocRef = (path: string) => ({
    path,
    id: path.split('/').pop() || '',
});

const mockBatchFactory = () => {
    const ops: Array<{ type: 'set' | 'update' | 'delete'; path: string; data?: any }> = [];
    return {
        set: vi.fn((ref: { path: string }, data: any) => {
            ops.push({ type: 'set', path: ref.path, data });
        }),
        update: vi.fn((ref: { path: string }, data: any) => {
            ops.push({ type: 'update', path: ref.path, data });
        }),
        delete: vi.fn((ref: { path: string }) => {
            ops.push({ type: 'delete', path: ref.path });
        }),
        commit: vi.fn(async () => {
            mockState.batchCommits.push([...ops]);
            for (const op of ops) {
                if (op.type === 'set') {
                    mockState.docs.set(op.path, op.data);
                } else if (op.type === 'update') {
                    const prev = mockState.docs.get(op.path) || {};
                    mockState.docs.set(op.path, { ...prev, ...op.data });
                } else if (op.type === 'delete') {
                    mockState.docs.delete(op.path);
                }
            }
        }),
    };
};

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
    query: vi.fn((colRef: { path: string }, ...constraints: any[]) => ({
        path: colRef.path,
        constraints,
    })),
    where: vi.fn((field: string, op: string, value: any) => ({ field, op, value })),
    getDoc: vi.fn(async (ref: { path: string }) => {
        const data = mockState.docs.get(ref.path);
        return {
            exists: () => data !== undefined,
            data: () => data,
            id: ref.path.split('/').pop() || '',
            ref,
        };
    }),
    getDocs: vi.fn(async (qOrCol: { path: string }) => {
        if (qOrCol.path === 'tenantInvites') {
            return {
                docs: mockState.inviteQueryDocs.map((item) => ({
                    id: item.id,
                    ref: makeDocRef(item.path),
                    data: () => item.data,
                })),
            };
        }
        if (qOrCol.path.endsWith('/metadata/memberLinks')) {
            return {
                docs: mockState.memberLinkDocs.map((item) => ({
                    id: item.id,
                    ref: makeDocRef(item.path),
                    data: () => item.data,
                })),
            };
        }
        return { docs: [] };
    }),
    setDoc: vi.fn(async (ref: { path: string }, data: any, opts?: { merge?: boolean }) => {
        const prev = opts?.merge ? (mockState.docs.get(ref.path) || {}) : {};
        mockState.docs.set(ref.path, { ...prev, ...data });
    }),
    updateDoc: vi.fn(async (ref: { path: string }, data: any) => {
        const prev = mockState.docs.get(ref.path) || {};
        mockState.docs.set(ref.path, { ...prev, ...data });
    }),
    deleteDoc: vi.fn(async (ref: { path: string }) => {
        mockState.docs.delete(ref.path);
    }),
    writeBatch: vi.fn(() => mockBatchFactory()),
    serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
}));

vi.mock('../firebaseApp', () => ({
    isFirebaseClientConfigReady: true,
    firebaseConfig: { projectId: 'test-project' },
    app: { name: '[DEFAULT]' },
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
    collection: vi.fn((_db: any, ...segments: string[]) => ({ path: segments.join('/') })),
    doc: vi.fn((_db: any, ...segments: string[]) => makeDocRef(segments.join('/'))),
    getDocs: vi.fn(async () => ({
        forEach: (cb: (docSnap: { id: string; data: () => any }) => void) => {
            for (const item of mockState.portalEntryDocs) {
                cb({ id: item.id, data: () => item.data });
            }
        },
    })),
    setDoc: vi.fn(async (ref: { path: string }, data: any, opts?: { merge?: boolean }) => {
        if (ref.path.startsWith('publicPortals/') && !ref.path.includes('/entries/') && mockState.throwPermissionDeniedOnPublicPortalRoot) {
            const err: any = new Error('Missing or insufficient permissions.');
            err.code = 'permission-denied';
            throw err;
        }
        const prev = opts?.merge ? (mockState.docs.get(ref.path) || {}) : {};
        mockState.docs.set(ref.path, { ...prev, ...data });
    }),
    writeBatch: vi.fn(() => mockBatchFactory()),
    isFirebaseClientConfigReady: true,
}));

vi.mock('../db', () => ({
    db: {
        santri: {
            toArray: vi.fn(async () => [
                {
                    id: 1,
                    nis: '2026001',
                    namaLengkap: 'Ahmad Uji',
                    jenisKelamin: 'Laki-laki',
                    tanggalLahir: '2012-01-02',
                    jenjangId: 0,
                    kelasId: 0,
                    rombelId: 0,
                    status: 'Aktif',
                },
            ]),
        },
        absensi: { toArray: vi.fn(async () => []) },
        tagihan: { toArray: vi.fn(async () => []) },
        pembayaran: { toArray: vi.fn(async () => []) },
        mutasiTabungan: { toArray: vi.fn(async () => []) },
        saldoSantri: { toArray: vi.fn(async () => []) },
        transaksiSaldo: { toArray: vi.fn(async () => []) },
        tahfizh: { toArray: vi.fn(async () => []) },
        kesehatanRecords: { toArray: vi.fn(async () => []) },
        buku: { toArray: vi.fn(async () => []) },
        sirkulasi: { toArray: vi.fn(async () => []) },
        raporRecords: { toArray: vi.fn(async () => []) },
        pegawai: { toArray: vi.fn(async () => []) },
        kalender: { toArray: vi.fn(async () => []) },
    },
}));

describe('Bagian 2.4 & 3 — Unit Test Pairing Cleanup, Role Invite/Fallback, Cabut Akses, & Portal Member Sync', () => {
    beforeEach(() => {
        mockState.currentUser = { uid: 'owner-uid-1' };
        mockState.docs.clear();
        mockState.inviteQueryDocs = [];
        mockState.memberLinkDocs = [];
        mockState.portalEntryDocs = [];
        mockState.batchCommits = [];
        mockState.throwPermissionDeniedOnPublicPortalRoot = false;
        vi.clearAllMocks();
    });

    it('2.4 cleanupTenantInvites: menghapus undangan terpakai & kedaluwarsa, mempertahankan undangan aktif, dan no-op untuk non-pemilik', async () => {
        const { cleanupTenantInvites, INVITE_CLEANUP_BATCH_LIMIT } = await import('../services/firebasePairingRuntime');
        const now = 1_700_000_000_000;

        mockState.inviteQueryDocs = [
            {
                id: 'inv-used',
                path: 'tenantInvites/inv-used',
                data: { ownerUid: 'owner-uid-1', usedBy: 'member-2', expiresAt: new Date(now + 3600_000) },
            },
            {
                id: 'inv-expired',
                path: 'tenantInvites/inv-expired',
                data: { ownerUid: 'owner-uid-1', expiresAt: new Date(now - 10_000) },
            },
            {
                id: 'inv-active',
                path: 'tenantInvites/inv-active',
                data: { ownerUid: 'owner-uid-1', expiresAt: new Date(now + 3600_000) },
            },
        ];

        // Non-pemilik (paired ke tenant lain) tidak boleh menghapus apa pun
        const nonOwnerRes = await cleanupTenantInvites({ pairedTenantId: 'other-owner-uid', now });
        expect(nonOwnerRes).toEqual({ deletedCount: 0, skippedActiveCount: 0 });
        expect(mockState.batchCommits).toHaveLength(0);

        // User belum login tidak boleh menghapus apa pun
        mockState.currentUser = null;
        const unauthRes = await cleanupTenantInvites({ now });
        expect(unauthRes).toEqual({ deletedCount: 0, skippedActiveCount: 0 });
        expect(mockState.batchCommits).toHaveLength(0);

        // Pemilik membersihkan: used & expired terhapus, active tidak disentuh
        mockState.currentUser = { uid: 'owner-uid-1' };
        const ownerRes = await cleanupTenantInvites({ pairedTenantId: 'owner-uid-1', now });
        expect(ownerRes).toEqual({ deletedCount: 2, skippedActiveCount: 1 });
        expect(mockState.batchCommits).toHaveLength(1);
        expect(mockState.batchCommits[0].map((op) => op.path)).toEqual([
            'tenantInvites/inv-used',
            'tenantInvites/inv-expired',
        ]);
        expect(INVITE_CLEANUP_BATCH_LIMIT).toBe(450);
    });

    it('2.1 cleanupTenantInvites: memecah batch maksimal 450 operasi saat undangan menumpuk banyak', async () => {
        const { cleanupTenantInvites } = await import('../services/firebasePairingRuntime');
        const now = 1_700_000_000_000;

        mockState.inviteQueryDocs = Array.from({ length: 452 }, (_, i) => ({
            id: `inv-exp-${i}`,
            path: `tenantInvites/inv-exp-${i}`,
            data: { ownerUid: 'owner-uid-1', expiresAt: new Date(now - 1000) },
        }));

        const res = await cleanupTenantInvites({ now });
        expect(res).toEqual({ deletedCount: 452, skippedActiveCount: 0 });
        expect(mockState.batchCommits).toHaveLength(2);
        expect(mockState.batchCommits[0]).toHaveLength(450);
        expect(mockState.batchCommits[1]).toHaveLength(2);
    });

    it('3b createTenantInvite & joinTenant: mewariskan role dari undangan dan fallback ke admin untuk undangan lama tanpa role', async () => {
        const { createTenantInvite, joinTenant } = await import('../services/firebasePairingRuntime');

        // 1. Buat undangan staff dari pemilik
        mockState.currentUser = { uid: 'owner-uid-1' };
        const staffInviteId = await createTenantInvite('staff');
        const createdInvite = mockState.docs.get(`tenantInvites/${staffInviteId}`);
        expect(createdInvite.role).toBe('staff');
        expect(createdInvite.tenantId).toBe('owner-uid-1');

        // 2. Anggota bergabung memakai undangan staff -> memberLinks menyimpan role: 'staff'
        mockState.currentUser = { uid: 'member-staff-uid' };
        const joinedTenantId = await joinTenant(staffInviteId);
        expect(joinedTenantId).toBe('owner-uid-1');
        const staffLink = mockState.docs.get('tenants/owner-uid-1/metadata/memberLinks/member-staff-uid');
        expect(staffLink.role).toBe('staff');
        expect(staffLink.inviteId).toBe(staffInviteId);

        // 3. Undangan legacy tanpa field `role` -> fallback ke 'admin'
        const legacyInviteId = 'a'.repeat(32);
        mockState.docs.set(`tenantInvites/${legacyInviteId}`, {
            tenantId: 'owner-uid-1',
            ownerUid: 'owner-uid-1',
            expiresAt: new Date(Date.now() + 600_000),
        });
        mockState.currentUser = { uid: 'member-legacy-uid' };
        await joinTenant(legacyInviteId);
        const legacyLink = mockState.docs.get('tenants/owner-uid-1/metadata/memberLinks/member-legacy-uid');
        expect(legacyLink.role).toBe('admin');
    });

    it('3a.3 listTenantMembers & revokeTenantMemberAccess: menampilkan role (fallback admin) dan mencabut akses anggota termasuk legacy uids', async () => {
        const { listTenantMembers, revokeTenantMemberAccess } = await import('../services/firebasePairingRuntime');

        mockState.currentUser = { uid: 'owner-uid-1' };
        mockState.memberLinkDocs = [
            {
                id: 'member-viewer',
                path: 'tenants/owner-uid-1/metadata/memberLinks/member-viewer',
                data: { uid: 'member-viewer', inviteId: 'inv-1', role: 'viewer', joinedAt: '2026-01-01T00:00:00.000Z' },
            },
            {
                id: 'member-legacy',
                path: 'tenants/owner-uid-1/metadata/memberLinks/member-legacy',
                data: { uid: 'member-legacy', inviteId: 'inv-0', joinedAt: '2025-12-01T00:00:00.000Z' },
            },
        ];
        mockState.docs.set('tenants/owner-uid-1/metadata/memberLinks/member-viewer', mockState.memberLinkDocs[0].data);
        mockState.docs.set('tenants/owner-uid-1/metadata/members', { uids: ['member-viewer', 'member-other'] });

        const members = await listTenantMembers('owner-uid-1');
        expect(members.find((m) => m.uid === 'member-viewer')?.role).toBe('viewer');
        expect(members.find((m) => m.uid === 'member-viewer')?.isLegacyDefaultRole).toBe(false);
        expect(members.find((m) => m.uid === 'member-legacy')?.role).toBe('admin');
        expect(members.find((m) => m.uid === 'member-legacy')?.isLegacyDefaultRole).toBe(true);

        // Pemilik mencabut member-viewer -> memberLinks terhapus & uid dikeluarkan dari metadata/members legacy
        await revokeTenantMemberAccess('member-viewer', 'owner-uid-1');
        expect(mockState.docs.get('tenants/owner-uid-1/metadata/memberLinks/member-viewer')).toBeUndefined();
        expect(mockState.docs.get('tenants/owner-uid-1/metadata/members')).toEqual({ uids: ['member-other'] });

        // Non-pemilik tidak boleh mencabut akses anggota
        mockState.currentUser = { uid: 'member-legacy' };
        await expect(revokeTenantMemberAccess('member-other', 'owner-uid-1')).rejects.toThrow(/Hanya pemilik tenant/i);
    });

    it('3a.2 syncPortalToFirebase: anggota non-pemilik melewati penulisan dokumen induk publicPortals dan tetap mensinkronkan entries tanpa crash', async () => {
        const { syncPortalToFirebase } = await import('../services/portalGasService');

        mockState.currentUser = { uid: 'member-uid-9' };
        mockState.docs.set('tenants/owner-uid-1/metadata/memberLinks/member-uid-9', {
            uid: 'member-uid-9',
            inviteId: 'inv-active',
            role: 'admin',
            joinedAt: '2026-01-01T00:00:00.000Z',
        });
        // Simulasikan rules Firestore menolak penulisan root publicPortals/{tenantId} oleh non-pemilik
        mockState.throwPermissionDeniedOnPublicPortalRoot = true;

        const settings = {
            namaPonpes: 'Pondok Uji',
            jenjang: [],
            kelas: [],
            rombel: [],
            mataPelajaran: [],
            portalConfig: {
                enabled: true,
                portalId: 'pondok-uji',
            },
            cloudSyncConfig: {
                firebasePairedTenantId: 'owner-uid-1',
            },
        } as unknown as PondokSettings;

        const result = await syncPortalToFirebase(settings);
        expect(result.syncedCount).toBe(1);
        expect(result.rootProfileSkippedForMember).toBe(true);
        expect(result.warningMessage).toContain('profil utama portal (publicPortals root) hanya dapat diperbarui oleh pemilik tenant');
        // Dokumen root publicPortals/owner-uid-1 tidak ditulis oleh anggota
        expect(mockState.docs.has('publicPortals/owner-uid-1')).toBe(false);
        // Subkoleksi entries tetap ditulis
        const writtenEntryPaths = Array.from(mockState.docs.keys()).filter((k) =>
            k.startsWith('publicPortals/owner-uid-1/entries/')
        );
        expect(writtenEntryPaths).toHaveLength(1);
    });
});
