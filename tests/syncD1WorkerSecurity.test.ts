import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { initialSettings } from '../data/mock';
import { exportSyncRoleMatrix, FIREBASE_SYNC_TABLES, SYNC_EFFECTIVE_ROLES } from '../services/firebaseRolePolicy';
import {
    CURRENT_SYNC_D1_WORKER_SCRIPT_VERSION,
    SYNC_D1_WORKER_SCRIPT,
} from '../services/syncD1WorkerScripts';
import { D1RecordStoreAdapter, D1WorkerHttpError } from '../services/syncProviders/d1Adapter';
import { decodePairingCode, encodePairingCodeV2 } from '../utils/pairingCodeCodec';
import {
    mergeSettingsPreservingLocalSecrets,
    redactSecretsForAudit,
    sanitizeSettingsForExternalSync,
    sanitizeSettingsForPlainBackup,
} from '../utils/secretSanitizer';
import {
    AUTH_STORAGE_KEY,
    readStoredSession,
    resolveD1SessionUser,
    writeStoredSession,
} from '../contexts/AuthContext';
import { buildRemoteRoleUser, formatRemoteRoleUsername } from '../services/firebaseRoleUser';
import type { CloudSyncConfig, PondokSettings } from '../types';
import {
    createD1WorkerFetch,
    createSqliteD1Database,
    D1DatabaseEmulator,
    D1WorkerModule,
    hasNodeSqlite,
    instantiateD1Worker,
} from './helpers/d1WorkerHarness';

const OWNER_KEY = 'owner-super-secret-key-at-least-24-chars-long-001';
const BASE_URL = 'https://d1-sync.test.workers.dev';

describe.skipIf(!hasNodeSqlite)('Fase D: Keamanan Cloudflare D1 Worker, Matriks Role, Kurson & Kebocoran Kunci', () => {
    let dbEmu: D1DatabaseEmulator;
    let worker: D1WorkerModule;
    let env: any;
    let workerFetch: typeof fetch;

    beforeAll(() => {
        if (!globalThis.crypto?.subtle) {
            Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
        }
    });

    beforeEach(() => {
        dbEmu = createSqliteD1Database(true);
        worker = instantiateD1Worker(SYNC_D1_WORKER_SCRIPT);
        env = {
            DB: dbEmu,
            OWNER_KEY,
        };
        workerFetch = createD1WorkerFetch(worker, env);
    });

    afterEach(() => {
        dbEmu.close();
    });

    it('ROLE_MATRIX tertanam di D1 Worker 100% identik dengan exportSyncRoleMatrix() pada 41 tabel × 4 role × 4 op', () => {
        const match = SYNC_D1_WORKER_SCRIPT.match(/const\s+ROLE_MATRIX\s*=\s*(\{[\s\S]*?\});\s*\n/);
        expect(match).not.toBeNull();
        const workerMatrix = JSON.parse(match![1]);
        const canonical = exportSyncRoleMatrix();

        expect(Object.keys(workerMatrix).sort()).toEqual([...SYNC_EFFECTIVE_ROLES].sort());
        for (const role of SYNC_EFFECTIVE_ROLES) {
            expect(Object.keys(workerMatrix[role]).sort()).toEqual([...FIREBASE_SYNC_TABLES].sort());
            for (const table of FIREBASE_SYNC_TABLES) {
                expect(workerMatrix[role][table]).toEqual(canonical.roles[role][table]);
            }
        }
        expect(workerMatrix).toEqual(canonical.roles);
    });

    it('Fail-closed saat DB atau OWNER_KEY tidak terkonfigurasi serta respons seragam 401 UNAUTHORIZED', async () => {
        // /version tetap bisa diakses tanpa auth dan melaporkan SCRIPT_VERSION saat ini
        const verRes = await worker.fetch(new Request(`${BASE_URL}/version`), env);
        expect(verRes.status).toBe(200);
        const verBody = await verRes.json();
        expect(verBody).toMatchObject({
            success: true,
            service: 'esantri-d1-sync',
            scriptVersion: CURRENT_SYNC_D1_WORKER_SCRIPT_VERSION,
        });

        // 500 DB_NOT_BOUND
        const noDbRes = await worker.fetch(
            new Request(`${BASE_URL}/whoami`, { headers: { 'X-Owner-Key': OWNER_KEY } }),
            { OWNER_KEY }
        );
        expect(noDbRes.status).toBe(500);
        expect((await noDbRes.json()).errorCode).toBe('DB_NOT_BOUND');

        // 500 MISCONFIGURED_WORKER bila OWNER_KEY terlalu pendek / kosong
        const shortOwnerRes = await worker.fetch(
            new Request(`${BASE_URL}/whoami`, { headers: { 'X-Owner-Key': 'short' } }),
            { DB: dbEmu, OWNER_KEY: 'short' }
        );
        expect(shortOwnerRes.status).toBe(500);
        expect((await shortOwnerRes.json()).errorCode).toBe('MISCONFIGURED_WORKER');

        // 401 seragam untuk: tanpa kunci, owner key salah, member key salah
        const noKeyRes = await worker.fetch(new Request(`${BASE_URL}/whoami`), env);
        const badKeyRes = await worker.fetch(
            new Request(`${BASE_URL}/whoami`, { headers: { 'X-Owner-Key': 'wrong-key-99999999999999999' } }),
            env
        );
        const badMemberRes = await worker.fetch(
            new Request(`${BASE_URL}/whoami`, { headers: { 'X-Member-Key': 'esd1_unknown_token' } }),
            env
        );

        expect(noKeyRes.status).toBe(401);
        expect(badKeyRes.status).toBe(401);
        expect(badMemberRes.status).toBe(401);

        const bodyA = await noKeyRes.json();
        const bodyB = await badKeyRes.json();
        const bodyC = await badMemberRes.json();
        expect(bodyA).toEqual(bodyB);
        expect(bodyB).toEqual(bodyC);
        expect(bodyA).toEqual({
            success: false,
            errorCode: 'UNAUTHORIZED',
            error: 'Unauthorized',
        });
    });

    it('Manajemen Member Key: hash SHA-256 tersimpan, non-owner dilarang (403), cross-tenant dilarang (403), dan revoke langsung 401', async () => {
        const ownerAdapter = new D1RecordStoreAdapter({
            workerUrl: BASE_URL,
            ownerKey: OWNER_KEY,
            tenantId: 'ponpes-a',
            fetchFn: workerFetch,
        });

        const ownerWho = await ownerAdapter.whoami();
        expect(ownerWho.isOwner).toBe(true);
        expect(ownerWho.role).toBe('owner');

        // Buat member staff
        const created = await ownerAdapter.createMember('staff', 'Kasir Putra');
        expect(created.memberKey.startsWith('esd1_')).toBe(true);
        expect(created.member.role).toBe('staff');
        expect(created.member.tenantId).toBe('ponpes-a');

        // Pastikan kunci plaintext TIDAK PERNAH disimpan di tabel members
        const rawMembers = dbEmu.sqlite.prepare('SELECT member_id, key_hash, role, label FROM members').all() as any[];
        expect(rawMembers.length).toBe(1);
        expect(rawMembers[0].key_hash).not.toContain(created.memberKey);
        expect(rawMembers[0].key_hash).toMatch(/^[a-f0-9]{64}$/);

        const staffAdapter = new D1RecordStoreAdapter({
            workerUrl: BASE_URL,
            memberKey: created.memberKey,
            tenantId: 'ponpes-a',
            fetchFn: workerFetch,
        });
        const staffWho = await staffAdapter.whoami();
        expect(staffWho.isOwner).toBe(false);
        expect(staffWho.role).toBe('staff');
        expect(staffWho.label).toBe('Kasir Putra');

        // Non-owner dilarang memanggil /members endpoints -> 403 FORBIDDEN
        const memberListRes = await workerFetch(`${BASE_URL}/members?tenant=ponpes-a`, {
            headers: { 'X-Member-Key': created.memberKey },
        });
        expect(memberListRes.status).toBe(403);

        const memberCreateRes = await workerFetch(`${BASE_URL}/members`, {
            method: 'POST',
            headers: { 'X-Member-Key': created.memberKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({ tenant: 'ponpes-a', role: 'admin', label: 'Escalation' }),
        });
        expect(memberCreateRes.status).toBe(403);

        // Cross-tenant dilarang -> 403 FORBIDDEN
        const crossTenantRes = await workerFetch(`${BASE_URL}/changes?tenant=ponpes-lain&since=0`, {
            headers: { 'X-Member-Key': created.memberKey },
        });
        expect(crossTenantRes.status).toBe(403);

        // Owner ubah role menjadi viewer
        await ownerAdapter.updateMemberRole(created.member.memberId, 'viewer');
        expect((await staffAdapter.whoami()).role).toBe('viewer');

        // Owner cabut kunci -> permintaan berikutnya harus menerima 401 seragam
        await ownerAdapter.revokeMember(created.member.memberId);
        await expect(staffAdapter.whoami()).rejects.toMatchObject({
            status: 401,
            code: 'UNAUTHORIZED',
        });
    });

    it('RATE_LIMITER 429, batas ukuran body 413, dan batas batch 400 BATCH_TOO_LARGE ditegakkan', async () => {
        // 429 RATE_LIMITED
        const rateEnv = {
            ...env,
            RATE_LIMITER: {
                limit: async () => ({ success: false }),
            },
        };
        const res429 = await worker.fetch(
            new Request(`${BASE_URL}/whoami`, { headers: { 'X-Owner-Key': OWNER_KEY } }),
            rateEnv
        );
        expect(res429.status).toBe(429);

        // 413 Payload Too Large (via MAX_BODY_BYTES kecil)
        const smallBodyEnv = {
            ...env,
            MAX_BODY_BYTES: '100',
        };
        const res413 = await worker.fetch(
            new Request(`${BASE_URL}/batch`, {
                method: 'POST',
                headers: { 'X-Owner-Key': OWNER_KEY, 'Content-Type': 'application/json' },
                body: JSON.stringify({ tenant: 'default', records: [{ table: 'santri', id: 1, data: 'x'.repeat(200), lastModified: 1, deleted: false }] }),
            }),
            smallBodyEnv
        );
        expect(res413.status).toBe(413);

        // 400 BATCH_TOO_LARGE
        const smallBatchEnv = {
            ...env,
            MAX_BATCH_RECORDS: '2',
        };
        const resBatch = await worker.fetch(
            new Request(`${BASE_URL}/batch`, {
                method: 'POST',
                headers: { 'X-Owner-Key': OWNER_KEY, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    tenant: 'default',
                    records: [
                        { table: 'santri', id: 1, data: { id: 1 }, lastModified: 1, deleted: false },
                        { table: 'santri', id: 2, data: { id: 2 }, lastModified: 1, deleted: false },
                        { table: 'santri', id: 3, data: { id: 3 }, lastModified: 1, deleted: false },
                    ],
                }),
            }),
            smallBatchEnv
        );
        expect(resBatch.status).toBe(400);
        expect((await resBatch.json()).errorCode).toBe('BATCH_TOO_LARGE');
    });

    it('Penegakan Role di server + pagination kursor tanpa macet saat ada tabel tersembunyi (users/auditLogs)', async () => {
        const ownerAdapter = new D1RecordStoreAdapter({
            workerUrl: BASE_URL,
            ownerKey: OWNER_KEY,
            tenantId: 'default',
            fetchFn: workerFetch,
        });
        const staffCreated = await ownerAdapter.createMember('staff', 'Kasir 1');
        const viewerCreated = await ownerAdapter.createMember('viewer', 'Pengawas');

        const staffAdapter = new D1RecordStoreAdapter({
            workerUrl: BASE_URL,
            memberKey: staffCreated.memberKey,
            tenantId: 'default',
            fetchFn: workerFetch,
        });
        const viewerAdapter = new D1RecordStoreAdapter({
            workerUrl: BASE_URL,
            memberKey: viewerCreated.memberKey,
            tenantId: 'default',
            fetchFn: workerFetch,
        });

        // Owner menulis: 1 santri (seq 1), 3 users (seq 2..4 yang tidak boleh dibaca staff/viewer), 1 pembayaran (seq 5)
        await ownerAdapter.pushBatch([
            { table: 'santri', id: 1, data: { id: 1, nama: 'Zaid' }, lastModified: 1000, deleted: false },
            { table: 'users', id: 10, data: { id: 10, username: 'u1' }, lastModified: 1000, deleted: false },
            { table: 'users', id: 11, data: { id: 11, username: 'u2' }, lastModified: 1000, deleted: false },
            { table: 'users', id: 12, data: { id: 12, username: 'u3' }, lastModified: 1000, deleted: false },
            { table: 'pembayaran', id: 20, data: { id: 20, jumlah: 50000 }, lastModified: 1000, deleted: false },
        ]);

        // Staff menarik dengan limit=2 -> halaman pertama cuma dapat santri(seq 1) dan users(seq 2) terfilter,
        // namun nextCursor HARUS tetap maju ke >= 2 agar tidak terjebak infinite loop!
        const pulledTables: string[] = [];
        let cursor: string | number | null = 0;
        let guard = 0;
        while (guard < 10) {
            guard += 1;
            const page = await staffAdapter.pullChanges(cursor, 2);
            for (const r of page.records) {
                pulledTables.push(`${r.table}:${r.id}`);
                expect(r.table).not.toBe('users');
            }
            expect(Number(page.nextCursor)).toBeGreaterThanOrEqual(Number(cursor));
            cursor = page.nextCursor;
            if (!page.hasMore) break;
        }
        expect(guard).toBeLessThan(10);
        expect(pulledTables).toEqual(['santri:1', 'pembayaran:20']);

        // Staff mencoba tulis settings, users, chartOfAccounts, suppliers, atau delete keuanganKoperasi -> ditolak server!
        // Plus unknown table (`__proto__` / `hackTable`) -> permission_denied
        await ownerAdapter.pushBatch([
            { table: 'keuanganKoperasi', id: 50, data: { id: 50, total: 1000 }, lastModified: 1000, deleted: false },
        ]);

        const staffForbidden = await staffAdapter.pushBatch([
            { table: 'settings', id: 'main', data: { namaPonpes: 'Hijack' }, lastModified: 2000, deleted: false },
            { table: 'users', id: 99, data: { id: 99, role: 'admin' }, lastModified: 2000, deleted: false },
            { table: 'chartOfAccounts', id: 1, data: { id: 1, nama: 'X' }, lastModified: 2000, deleted: false },
            { table: 'suppliers', id: 1, data: { id: 1, nama: 'X' }, lastModified: 2000, deleted: false },
            { table: 'keuanganKoperasi', id: 50, data: { id: 50, deleted: true }, lastModified: 2000, deleted: true },
            { table: '__proto__', id: 1, data: { x: 1 }, lastModified: 2000, deleted: false },
            { table: 'auditLogs', id: 'log-1', data: { id: 'log-1', aksi: 'INSERT' }, lastModified: 2000, deleted: false },
        ]);

        expect(staffForbidden.map((r) => [r.table, r.status, r.status === 'rejected' ? r.reason : undefined])).toEqual([
            ['settings', 'rejected', 'permission_denied'],
            ['users', 'rejected', 'permission_denied'],
            ['chartOfAccounts', 'rejected', 'permission_denied'],
            ['suppliers', 'rejected', 'permission_denied'],
            ['keuanganKoperasi', 'rejected', 'permission_denied'],
            ['__proto__', 'rejected', 'permission_denied'],
            ['auditLogs', 'accepted', undefined],
        ]);

        // auditLogs append-only untuk staff: update & delete pada id yang sudah ada wajib ditolak
        const auditMutate = await staffAdapter.pushBatch([
            { table: 'auditLogs', id: 'log-1', data: { id: 'log-1', aksi: 'TAMPERED' }, lastModified: 3000, deleted: false },
            { table: 'auditLogs', id: 'log-1', data: { id: 'log-1', deleted: true }, lastModified: 3000, deleted: true },
        ]);
        expect(auditMutate.every((r) => r.status === 'rejected' && r.reason === 'permission_denied')).toBe(true);

        // Viewer ditolak pada semua penulisan
        const viewerWrite = await viewerAdapter.pushBatch([
            { table: 'santri', id: 500, data: { id: 500 }, lastModified: 2000, deleted: false },
        ]);
        expect(viewerWrite[0]).toMatchObject({ status: 'rejected', reason: 'permission_denied' });
    });

    it('Chunking batch 130 record mematuhi batas <=100 parameter D1 SQLite, LWW conflict mengembalikan currentRecord, & serverSeq monotonik', async () => {
        const ownerAdapter = new D1RecordStoreAdapter({
            workerUrl: BASE_URL,
            ownerKey: OWNER_KEY,
            tenantId: 'default',
            maxBatchRecords: 25,
            fetchFn: workerFetch,
        });

        // 130 santri -> adapter memecah menjadi batch 25 -> Worker pre-read <= 80 params (di bawah batas 100 param D1!)
        const batch = Array.from({ length: 130 }, (_, idx) => ({
            table: 'santri',
            id: idx + 1,
            data: { id: idx + 1, namaLengkap: `Santri ${idx + 1}`, lastModified: 5000 },
            lastModified: 5000,
            deleted: false,
        }));

        const pushRes = await ownerAdapter.pushBatch(batch);
        expect(pushRes.length).toBe(130);
        expect(pushRes.every((r) => r.status === 'accepted')).toBe(true);

        // Server seq harus monotonik 1..130 tanpa gap
        const seqs = pushRes.map((r) => (r.status === 'accepted' ? r.serverSeq : -1));
        expect(seqs[0]).toBe(1);
        expect(seqs[129]).toBe(130);

        // Pull paginated seluruh 130 record
        const pulled: number[] = [];
        let cursor: string | number | null = 0;
        let hasMore = true;
        while (hasMore) {
            const page = await ownerAdapter.pullChanges(cursor, 40);
            for (const rec of page.records) {
                pulled.push(Number(rec.id));
            }
            cursor = page.nextCursor;
            hasMore = page.hasMore;
        }
        expect(pulled.length).toBe(130);

        // Uji LWW conflict: kirim timestamp lebih lama untuk id=10 -> ditolak version_conflict dengan currentRecord
        const stalePush = await ownerAdapter.pushBatch([
            {
                table: 'santri',
                id: 10,
                data: { id: 10, namaLengkap: 'Versi Lama', lastModified: 4000 },
                lastModified: 4000,
                deleted: false,
            },
        ]);
        const firstStale = stalePush[0];
        expect(firstStale.status).toBe('rejected');
        if (firstStale.status !== 'rejected') throw new Error('Expected rejected');
        expect(firstStale.reason).toBe('version_conflict');
        expect(firstStale.currentRecord?.data).toMatchObject({ namaLengkap: 'Santri 10' });
    });

    it('Keamanan kunci D1: Pairing v2 tidak pernah membawa d1OwnerKey & secretSanitizer menutup semua kebocoran', async () => {
        const ownerKey = 'SENTINEL_D1_OWNER_KEY_XYZ_123';
        const memberKey = 'SENTINEL_D1_MEMBER_KEY_ABC_456';
        const legacyToken = 'SENTINEL_D1_LEGACY_TOKEN_789';

        const richSettings: PondokSettings = {
            ...initialSettings,
            id: 1,
            namaPonpes: 'Ponpes Aman D1',
            cloudSyncConfig: {
                provider: 'cloudflare_d1',
                syncModel: 'realtime',
                d1WorkerUrl: 'https://d1.ponpes.workers.dev',
                d1OwnerKey: ownerKey,
                d1MemberKey: memberKey,
                d1ApiToken: legacyToken,
                d1TenantId: 'ponpes-aman',
                d1MemberRole: 'staff',
                d1MemberLabel: 'Kasir',
            },
        };

        // 1. Pairing v2 hanya membawa d1WorkerUrl + d1MemberKey + d1TenantId, TIDAK PERNAH d1OwnerKey
        const pairingPayload = {
            p: 'cloudflare_d1',
            u: richSettings.cloudSyncConfig.d1WorkerUrl,
            k: richSettings.cloudSyncConfig.d1MemberKey,
            t: richSettings.cloudSyncConfig.d1TenantId,
            r: 'staff',
            l: 'Kasir',
        };
        const code = await encodePairingCodeV2(pairingPayload, 'Rahasia-1234', { iterations: 200000 });
        const decoded = await decodePairingCode<any>(code, 'Rahasia-1234');
        expect(decoded.payload.p).toBe('cloudflare_d1');
        expect(decoded.payload.k).toBe(memberKey);
        expect(JSON.stringify(decoded.payload)).not.toContain(ownerKey);

        // 2. Sinkron eksternal menyingkirkan seluruh cloudSyncConfig
        const ext = sanitizeSettingsForExternalSync(richSettings);
        expect((ext as any).cloudSyncConfig).toBeUndefined();
        expect(JSON.stringify(ext)).not.toContain(ownerKey);
        expect(JSON.stringify(ext)).not.toContain(memberKey);

        // 3. Cadangan JSON polos menghapus d1OwnerKey, d1MemberKey, dan d1ApiToken
        const plainBackup = sanitizeSettingsForPlainBackup(richSettings);
        const plainJson = JSON.stringify(plainBackup);
        expect(plainBackup.cloudSyncConfig?.d1WorkerUrl).toBe('https://d1.ponpes.workers.dev');
        expect(plainBackup.cloudSyncConfig?.d1OwnerKey).toBeUndefined();
        expect(plainBackup.cloudSyncConfig?.d1MemberKey).toBeUndefined();
        expect(plainBackup.cloudSyncConfig?.d1ApiToken).toBeUndefined();
        expect(plainJson).not.toContain(ownerKey);
        expect(plainJson).not.toContain(memberKey);
        expect(plainJson).not.toContain(legacyToken);

        // 4. Redaksi auditLogs
        const redacted = redactSecretsForAudit(richSettings);
        const redactedJson = JSON.stringify(redacted);
        expect(redactedJson).not.toContain(ownerKey);
        expect(redactedJson).not.toContain(memberKey);
        expect(redactedJson).not.toContain(legacyToken);
        expect(redacted.cloudSyncConfig.d1OwnerKey).toBe('[REDACTED]');
        expect(redacted.cloudSyncConfig.d1MemberKey).toBe('[REDACTED]');

        // 5. Merge settings mempertahankan kunci D1 lokal saat incoming kosong/plain
        const merged = mergeSettingsPreservingLocalSecrets(plainBackup, richSettings);
        expect(merged.cloudSyncConfig?.d1OwnerKey).toBe(ownerKey);
        expect(merged.cloudSyncConfig?.d1MemberKey).toBe(memberKey);
        expect(merged.cloudSyncConfig?.d1ApiToken).toBe(legacyToken);
    });

    it('D5: Login staff/viewer D1 tanpa tabel users (remote_role), verifikasi whoami, update role, & cabut akses 401', async () => {
        const memStore = new Map<string, string>();
        const origLs = (globalThis as any).localStorage;
        (globalThis as any).localStorage = {
            getItem: (k: string) => memStore.get(k) ?? null,
            setItem: (k: string, v: string) => memStore.set(k, String(v)),
            removeItem: (k: string) => memStore.delete(k),
            clear: () => memStore.clear(),
        };

        try {
            const ownerAdapter = new D1RecordStoreAdapter({
                workerUrl: BASE_URL,
                ownerKey: OWNER_KEY,
                tenantId: 'ponpes-d5',
                fetchFn: workerFetch,
            });
            const created = await ownerAdapter.createMember('staff', 'Kasir D5');
            const d1Config: CloudSyncConfig = {
                provider: 'cloudflare_d1',
                syncModel: 'realtime',
                d1WorkerUrl: BASE_URL,
                d1MemberKey: created.memberKey,
                d1TenantId: 'ponpes-d5',
                d1MemberRole: 'staff',
                d1MemberLabel: 'Kasir D5',
            };

            const staffAdapter = D1RecordStoreAdapter.fromCloudConfig(d1Config, workerFetch);
            const whoStaff = await staffAdapter.whoami();

            const roleUser = buildRemoteRoleUser({
                uid: `d1:${whoStaff.tenantId}:${whoStaff.memberId}`,
                displayName: whoStaff.label,
                role: whoStaff.role,
                username: formatRemoteRoleUsername('cloudflare_d1', whoStaff.label, whoStaff.memberId),
                lastLogin: '2026-06-05T10:00:00.000Z',
            });
            expect(roleUser.id).toBeLessThan(0);
            expect(roleUser.username).toBe('kasir_d5');
            expect(roleUser.permissions.santri).toBe('write');
            expect(roleUser.permissions.pengaturan).toBe('none');

            writeStoredSession(roleUser, {
                authSource: 'remote_role',
                remoteProvider: 'cloudflare_d1',
                remoteMemberId: whoStaff.memberId,
                remoteTenantId: whoStaff.tenantId,
                firebaseRole: whoStaff.role,
            });

            // Pastikan tidak ada d1MemberKey / OWNER_KEY bocor di localStorage Auth Session
            const rawSession = memStore.get(AUTH_STORAGE_KEY) || '';
            expect(rawSession).not.toContain(created.memberKey);
            expect(rawSession).not.toContain(OWNER_KEY);

            const stored = readStoredSession()!;
            expect(stored.authSource).toBe('remote_role');
            expect(stored.remoteProvider).toBe('cloudflare_d1');
            expect(stored.remoteMemberId).toBe(whoStaff.memberId);

            // Boot saat verifikasi masih berjalan harus menunggu (tidak loloskan sesi sebelum server cek)
            const waitOutcome = resolveD1SessionUser({
                storedSession: stored,
                cloudSyncConfig: d1Config,
                verifyState: { key: 'k1', status: 'verifying' },
                currentScopeKey: 'k1',
                runtimeRevoked: false,
                isBootReady: false,
            });
            expect(waitOutcome.action).toBe('wait');

            // Offline sementara mempertahankan sesi terverifikasi sebelumnya
            const offlineOutcome = resolveD1SessionUser({
                storedSession: stored,
                cloudSyncConfig: d1Config,
                verifyState: { key: 'k1', status: 'error' },
                currentScopeKey: 'k1',
                runtimeRevoked: false,
                isBootReady: true,
            });
            expect(offlineOutcome.action).toBe('allow');
            if (offlineOutcome.action === 'allow') {
                expect(offlineOutcome.resolvedRole).toBe('staff');
            }

            // Owner ubah role menjadi viewer di D1 -> boot berikutnya otomatis turun jadi viewer read-only
            await ownerAdapter.updateMemberRole(created.member.memberId, 'viewer');
            const whoViewer = await staffAdapter.whoami();
            const viewerOutcome = resolveD1SessionUser({
                storedSession: stored,
                cloudSyncConfig: d1Config,
                verifyState: { key: 'k1', status: 'verified', who: whoViewer },
                currentScopeKey: 'k1',
                runtimeRevoked: false,
                isBootReady: false,
            });
            expect(viewerOutcome.action).toBe('allow');
            if (viewerOutcome.action === 'allow') {
                expect(viewerOutcome.resolvedRole).toBe('viewer');
                expect(viewerOutcome.user.permissions.santri).toBe('read');
                expect(viewerOutcome.shouldUpdateSession).toBe(true);
            }

            // Sesi lintas memberId (session fixation attempt) wajib ditolak
            const mismatchOutcome = resolveD1SessionUser({
                storedSession: { ...stored, remoteMemberId: 'mem_lain' },
                cloudSyncConfig: d1Config,
                verifyState: { key: 'k1', status: 'verified', who: whoViewer },
                currentScopeKey: 'k1',
                runtimeRevoked: false,
                isBootReady: false,
            });
            expect(mismatchOutcome.action).toBe('invalidate');

            // Owner cabut kunci -> whoami() 401 & sesi langsung dibatalkan
            await ownerAdapter.revokeMember(created.member.memberId);
            let verifyStatusAfterRevoke: 'revoked' | 'error' = 'error';
            try {
                await staffAdapter.whoami();
            } catch (err) {
                if (err instanceof D1WorkerHttpError && err.status === 401) {
                    verifyStatusAfterRevoke = 'revoked';
                }
            }
            expect(verifyStatusAfterRevoke).toBe('revoked');

            const revokedOutcome = resolveD1SessionUser({
                storedSession: stored,
                cloudSyncConfig: d1Config,
                verifyState: { key: 'k1', status: verifyStatusAfterRevoke },
                currentScopeKey: 'k1',
                runtimeRevoked: false,
                isBootReady: false,
            });
            expect(revokedOutcome.action).toBe('invalidate');

            // Pencabutan runtime via event sinkronisasi juga langsung membatalkan sesi
            const runtimeRevokedOutcome = resolveD1SessionUser({
                storedSession: stored,
                cloudSyncConfig: d1Config,
                verifyState: { key: 'k1', status: 'verified', who: whoViewer },
                currentScopeKey: 'k1',
                runtimeRevoked: true,
                isBootReady: true,
            });
            expect(runtimeRevokedOutcome.action).toBe('invalidate');
        } finally {
            (globalThis as any).localStorage = origLs;
        }
    });
});
