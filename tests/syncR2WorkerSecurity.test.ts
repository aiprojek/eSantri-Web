import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { initialSettings } from '../data/mock';
import {
    CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION,
    SYNC_R2_WORKER_SCRIPT,
} from '../services/syncCloudflareWorkerScripts';
import { R2WorkerFileStoreAdapter } from '../services/syncProviders/r2WorkerAdapter';
import { MasterVersionConflictError } from '../services/syncProviders/types';
import {
    downloadAndMergeMaster,
    listInboxFiles,
    processInboxFile,
    publishMasterData,
    uploadStaffChanges,
    getCloudStorageStats,
} from '../services/syncService';
import {
    setupE2eeConfig,
    lockDeviceVault,
    unlockWithPassword,
} from '../services/e2eeService';
import { decodePairingCode, encodePairingCodeV2 } from '../utils/pairingCodeCodec';
import {
    mergeSettingsPreservingLocalSecrets,
    redactSecretsForAudit,
    sanitizeSettingsForExternalSync,
    sanitizeSettingsForPlainBackup,
} from '../utils/secretSanitizer';
import {
    createVirtualSyncDevice,
    destroyVirtualSyncDevice,
    normalizeRecordForConvergenceCompare,
    VirtualSyncDevice,
} from './helpers/syncConvergenceHarness';
import type { PondokSettings, Santri } from '../types';

type WorkerModule = {
    fetch: (request: Request, env: any) => Promise<Response>;
};

function instantiateR2Worker(script: string): WorkerModule {
    const transformed = script.replace(/\bexport\s+default\s+/, 'return ');
    const factory = new Function(transformed);
    return factory() as WorkerModule;
}

interface MockR2Item {
    body: Uint8Array;
    etag: string;
    uploaded: Date;
    contentType?: string;
}

function makeMockR2Bucket(initialObjects?: Record<string, string | Uint8Array>) {
    const store = new Map<string, MockR2Item>();

    let etagCounter = 1;
    const generateEtag = () => `"etag-${etagCounter++}"`;

    if (initialObjects) {
        for (const [k, v] of Object.entries(initialObjects)) {
            const bytes = typeof v === 'string' ? new TextEncoder().encode(v) : v;
            store.set(k, {
                body: bytes,
                etag: generateEtag(),
                uploaded: new Date(),
                contentType: 'application/octet-stream',
            });
        }
    }

    return {
        store,
        async get(key: string) {
            const entry = store.get(key);
            if (!entry) return null;
            return {
                key,
                size: entry.body.byteLength,
                etag: entry.etag,
                httpEtag: entry.etag,
                uploaded: entry.uploaded,
                httpMetadata: { contentType: entry.contentType },
                get body() {
                    return new ReadableStream({
                        start(controller) {
                            controller.enqueue(entry.body);
                            controller.close();
                        },
                    });
                },
                async arrayBuffer() {
                    return entry.body.buffer;
                },
                async text() {
                    return new TextDecoder().decode(entry.body);
                },
            };
        },
        async head(key: string) {
            const entry = store.get(key);
            if (!entry) return null;
            return {
                key,
                size: entry.body.byteLength,
                etag: entry.etag,
                httpEtag: entry.etag,
                uploaded: entry.uploaded,
                httpMetadata: { contentType: entry.contentType },
            };
        },
        async put(
            key: string,
            value: any,
            options?: {
                httpMetadata?: { contentType?: string };
                onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string };
            }
        ) {
            const existing = store.get(key);

            // Emulasi kondisi R2 onlyIf secara atomik
            if (options?.onlyIf) {
                const { etagMatches, etagDoesNotMatch } = options.onlyIf;
                if (etagMatches !== undefined) {
                    if (!existing) return null;
                    if (etagMatches !== '*') {
                        const cleanExpected = etagMatches.replace(/"/g, '').trim();
                        const cleanActual = existing.etag.replace(/"/g, '').trim();
                        if (cleanExpected !== cleanActual) return null;
                    }
                }
                if (etagDoesNotMatch === '*' && existing) {
                    return null;
                }
            }

            let bytes: Uint8Array;
            if (value instanceof Uint8Array) {
                bytes = value;
            } else if (value instanceof ArrayBuffer) {
                bytes = new Uint8Array(value);
            } else if (typeof value === 'string') {
                bytes = new TextEncoder().encode(value);
            } else {
                bytes = new Uint8Array(await new Response(value).arrayBuffer());
            }

            const item: MockR2Item = {
                body: bytes,
                etag: generateEtag(),
                uploaded: new Date(),
                contentType: options?.httpMetadata?.contentType || 'application/octet-stream',
            };
            store.set(key, item);
            return {
                key,
                size: bytes.byteLength,
                etag: item.etag,
                httpEtag: item.etag,
                uploaded: item.uploaded,
            };
        },
        async delete(key: string) {
            store.delete(key);
        },
        async list(options?: { prefix?: string; cursor?: string; limit?: number }) {
            const prefix = options?.prefix || '';
            const matching: Array<{ key: string; size: number; etag: string; httpEtag: string; uploaded: Date }> = [];
            for (const [k, v] of store.entries()) {
                if (k.startsWith(prefix)) {
                    matching.push({
                        key: k,
                        size: v.body.byteLength,
                        etag: v.etag,
                        httpEtag: v.etag,
                        uploaded: v.uploaded,
                    });
                }
            }
            return {
                objects: matching,
                truncated: false,
                cursor: undefined,
            };
        },
    };
}

const createMemoryStorage = (): Storage => {
    const store = new Map<string, string>();
    return {
        get length() {
            return store.size;
        },
        clear() {
            store.clear();
        },
        getItem(key: string) {
            return store.has(key) ? store.get(key)! : null;
        },
        key(index: number) {
            return Array.from(store.keys())[index] ?? null;
        },
        removeItem(key: string) {
            store.delete(key);
        },
        setItem(key: string, value: string) {
            store.set(String(key), String(value));
        },
    };
};

const installBrowserShims = () => {
    if (!globalThis.crypto?.subtle) {
        Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    }
    const ls = createMemoryStorage();
    const ss = createMemoryStorage();
    (globalThis as any).localStorage = ls;
    (globalThis as any).sessionStorage = ss;
    (globalThis as any).CustomEvent = class CustomEventShim {
        type: string;
        detail: any;
        constructor(type: string, init?: { detail?: any }) {
            this.type = type;
            this.detail = init?.detail;
        }
    };
    (globalThis as any).window = {
        crypto: webcrypto,
        localStorage: ls,
        sessionStorage: ss,
        indexedDB: globalThis.indexedDB,
        dispatchEvent: () => true,
    };
};

describe('Fase R: Cloudflare R2 (Hub & Spoke) lewat Worker', () => {
    const ADMIN_KEY = 'secret-admin-key-32chars-minimum-length-xyz';
    const STAFF_KEY = 'secret-staff-key-32chars-minimum-length-abc';
    const worker = instantiateR2Worker(SYNC_R2_WORKER_SCRIPT);

    let devices: VirtualSyncDevice[] = [];

    beforeAll(() => {
        installBrowserShims();
    });

    beforeEach(() => {
        installBrowserShims();
        lockDeviceVault();
        devices = [];
    });

    afterEach(async () => {
        for (const d of devices) {
            await destroyVirtualSyncDevice(d);
        }
    });

    const makeEnv = (
        bucket = makeMockR2Bucket(),
        adminKey = ADMIN_KEY,
        staffKey = STAFF_KEY,
        extra: Record<string, any> = {}
    ) => ({
        BUCKET: bucket,
        ADMIN_KEY: adminKey,
        STAFF_KEY: staffKey,
        ...extra,
    });

    const spawnR2Device = async (
        name: string,
        username: string,
        roleMode: 'admin' | 'staff'
    ): Promise<VirtualSyncDevice> => {
        const dev = await createVirtualSyncDevice({
            name,
            username,
            provider: 'cloudflare_r2',
            r2WorkerUrl: 'https://worker.test',
            r2StaffKey: STAFF_KEY,
            r2AdminKey: roleMode === 'admin' ? ADMIN_KEY : undefined,
        });
        devices.push(dev);
        await dev.database.settings.put({
            ...initialSettings,
            id: 1,
            namaPonpes: 'Pesantren R2 Uji',
            lastModified: dev.clockMs,
            cloudSyncConfig: dev.config,
        });
        return dev;
    };

    describe('R1: Skrip Worker R2 — Autentikasi, Dua Kunci, Batas Ukuran & Rate Limit', () => {
        it('GET /version hanya mengembalikan service + scriptVersion tanpa membocorkan kunci/status sensitif', async () => {
            const env = makeEnv();
            const res = await worker.fetch(new Request('https://worker.test/version'), env);
            expect(res.status).toBe(200);
            const json = (await res.json()) as any;
            expect(json).toEqual({
                success: true,
                service: 'esantri-r2-sync',
                scriptVersion: CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION,
            });
        });

        it('Permintaan tanpa kunci atau kunci salah menerima 401 UNAUTHORIZED seragam', async () => {
            const env = makeEnv();

            const res1 = await worker.fetch(new Request('https://worker.test/obj/eSantri_Cloud/master_data.json'), env);
            expect(res1.status).toBe(401);
            const json1 = (await res1.json()) as any;

            const res2 = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    headers: { 'X-Staff-Key': 'kunci-ngawur' },
                }),
                env
            );
            expect(res2.status).toBe(401);
            const json2 = (await res2.json()) as any;

            expect(json1).toEqual(json2);
            expect(json1.errorCode).toBe('UNAUTHORIZED');
        });

        it('Fail-closed: Jika ADMIN_KEY === STAFF_KEY, worker menolak dengan 500 MISCONFIGURED_WORKER', async () => {
            const env = makeEnv(makeMockR2Bucket(), 'kunci-sama', 'kunci-sama');
            const res = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    headers: { 'X-Admin-Key': 'kunci-sama' },
                }),
                env
            );
            expect(res.status).toBe(500);
            const json = (await res.json()) as any;
            expect(json.errorCode).toBe('MISCONFIGURED_WORKER');
        });

        it('Penolakan Path Traversal (.. / backslash / null byte / double slash) dengan status 400 / 404', async () => {
            const env = makeEnv();
            const badEncodedPaths = [
                'https://worker.test/obj/..%2Fsecret.json',
                'https://worker.test/obj/inbox%2F..%2Fmaster',
                'https://worker.test/obj/eSantri_Cloud//master',
                'https://worker.test/obj/eSantri_Cloud%5Csecret.json',
                'https://worker.test/obj/eSantri_Cloud%00master.json',
            ];

            for (const path of badEncodedPaths) {
                const res = await worker.fetch(
                    new Request(path, {
                        headers: { 'X-Admin-Key': ADMIN_KEY },
                    }),
                    env
                );
                expect(res.status).toBe(400);
            }

            const normalizedOut = await worker.fetch(
                new Request('https://worker.test/obj/../secret.json', {
                    headers: { 'X-Admin-Key': ADMIN_KEY },
                }),
                env
            );
            expect([400, 404]).toContain(normalizedOut.status);
        });

        it('Ukuran melebihi batas (konfigurabel MAX_INBOX_OBJECT_BYTES / MAX_OBJECT_BYTES) ditolak 413', async () => {
            const env = makeEnv(makeMockR2Bucket(), ADMIN_KEY, STAFF_KEY, {
                MAX_INBOX_OBJECT_BYTES: '64',
                MAX_OBJECT_BYTES: '128',
            });

            const oversizeStaffRes = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/inbox_staff/1000_kasir.json', {
                    method: 'PUT',
                    headers: { 'X-Staff-Key': STAFF_KEY },
                    body: 'x'.repeat(100),
                }),
                env
            );
            expect(oversizeStaffRes.status).toBe(413);
            expect(((await oversizeStaffRes.json()) as any).errorCode).toBe('PAYLOAD_TOO_LARGE');

            const oversizeAdminRes = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    method: 'PUT',
                    headers: { 'X-Admin-Key': ADMIN_KEY },
                    body: 'y'.repeat(200),
                }),
                env
            );
            expect(oversizeAdminRes.status).toBe(413);
        });

        it('RATE_LIMITER opsional memblokir dengan HTTP 429 RATE_LIMITED saat kuota terlewati', async () => {
            const env = makeEnv(makeMockR2Bucket(), ADMIN_KEY, STAFF_KEY, {
                RATE_LIMITER: {
                    limit: async () => ({ success: false }),
                },
            });

            const res = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    headers: { 'X-Staff-Key': STAFF_KEY, 'CF-Connecting-IP': '1.2.3.4' },
                }),
                env
            );
            expect(res.status).toBe(429);
            expect(((await res.json()) as any).errorCode).toBe('RATE_LIMITED');
        });
    });

    describe('R1 & R2: Hak Akses Staff vs Admin & Kondisi Atomik R2 onlyIf', () => {
        it('Staff: BISA PUT ke inbox_staff/<file>.json & GET master, namun DITOLAK PUT master / PUT nama acak / GET inbox / LIST / DELETE / STATS', async () => {
            const bucket = makeMockR2Bucket({
                'eSantri_Cloud/master_data.json': JSON.stringify({ version: 1, data: 'master' }),
                'eSantri_Cloud/inbox_staff/old_inbox.json': JSON.stringify({ note: 'inbox lama' }),
            });
            const env = makeEnv(bucket);

            // 1. Staff BISA mengunggah perubahan ke inbox_staff
            const putInboxRes = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/inbox_staff/12345_kasir.json', {
                    method: 'PUT',
                    headers: {
                        'X-Staff-Key': STAFF_KEY,
                        'Content-Type': 'application/octet-stream',
                    },
                    body: JSON.stringify({ sender: 'kasir', total: 1 }),
                }),
                env
            );
            expect(putInboxRes.status).toBe(200);

            // 2. Staff DITOLAK mengunggah file dengan ekstensi tidak valid
            const putWeirdExtRes = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/inbox_staff/malicious.html', {
                    method: 'PUT',
                    headers: { 'X-Staff-Key': STAFF_KEY },
                    body: '<script>evil</script>',
                }),
                env
            );
            expect(putWeirdExtRes.status).toBe(403);

            // 3. Staff BISA mengunduh file master
            const getMasterRes = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    method: 'GET',
                    headers: { 'X-Staff-Key': STAFF_KEY },
                }),
                env
            );
            expect(getMasterRes.status).toBe(200);

            // 4. Staff DITOLAK saat mencoba PUT ke master_data.json (403 FORBIDDEN)
            const putMasterRes = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    method: 'PUT',
                    headers: { 'X-Staff-Key': STAFF_KEY },
                    body: JSON.stringify({ hacked: true }),
                }),
                env
            );
            expect(putMasterRes.status).toBe(403);

            // 5. Staff DITOLAK saat mencoba GET file inbox (403 FORBIDDEN)
            const getInboxRes = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/inbox_staff/old_inbox.json', {
                    method: 'GET',
                    headers: { 'X-Staff-Key': STAFF_KEY },
                }),
                env
            );
            expect(getInboxRes.status).toBe(403);

            // 6. Staff DITOLAK LIST / DELETE / STATS
            expect((await worker.fetch(new Request('https://worker.test/list?prefix=eSantri_Cloud', { headers: { 'X-Staff-Key': STAFF_KEY } }), env)).status).toBe(403);
            expect((await worker.fetch(new Request('https://worker.test/stats', { headers: { 'X-Staff-Key': STAFF_KEY } }), env)).status).toBe(403);
            expect((await worker.fetch(new Request('https://worker.test/obj/eSantri_Cloud/inbox_staff/old_inbox.json', { method: 'DELETE', headers: { 'X-Staff-Key': STAFF_KEY } }), env)).status).toBe(403);
        });

        it('Admin: Memiliki akses penuh (PUT master, LIST inbox, DELETE inbox, GET stats)', async () => {
            const bucket = makeMockR2Bucket();
            const env = makeEnv(bucket);

            const putRes = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    method: 'PUT',
                    headers: { 'X-Admin-Key': ADMIN_KEY },
                    body: JSON.stringify({ admin: true }),
                }),
                env
            );
            expect(putRes.status).toBe(200);

            const listRes = await worker.fetch(
                new Request('https://worker.test/list?prefix=eSantri_Cloud', {
                    headers: { 'X-Admin-Key': ADMIN_KEY },
                }),
                env
            );
            expect(listRes.status).toBe(200);
            expect(((await listRes.json()) as any).objects).toHaveLength(1);

            const statsRes = await worker.fetch(
                new Request('https://worker.test/stats', {
                    headers: { 'X-Admin-Key': ADMIN_KEY },
                }),
                env
            );
            expect(statsRes.status).toBe(200);
            expect(((await statsRes.json()) as any).count).toBe(1);

            const delRes = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    method: 'DELETE',
                    headers: { 'X-Admin-Key': ADMIN_KEY },
                }),
                env
            );
            expect(delRes.status).toBe(200);
            expect(bucket.store.size).toBe(0);
        });

        it('Optimistic Concurrency Control: PUT dengan If-Match menolak perubahan (412) jika ETag master berubah via R2 onlyIf', async () => {
            const bucket = makeMockR2Bucket();
            const env = makeEnv(bucket);

            const put1 = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    method: 'PUT',
                    headers: { 'X-Admin-Key': ADMIN_KEY },
                    body: 'master v1',
                }),
                env
            );
            const { etag: initialEtag } = (await put1.json()) as any;

            await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    method: 'PUT',
                    headers: { 'X-Admin-Key': ADMIN_KEY },
                    body: 'master v2 (oleh admin lain)',
                }),
                env
            );

            const putStale = await worker.fetch(
                new Request('https://worker.test/obj/eSantri_Cloud/master_data.json', {
                    method: 'PUT',
                    headers: {
                        'X-Admin-Key': ADMIN_KEY,
                        'If-Match': initialEtag,
                    },
                    body: 'master stale v3',
                }),
                env
            );
            expect(putStale.status).toBe(412);
            const errJson = (await putStale.json()) as any;
            expect(errJson.errorCode).toBe('PRECONDITION_FAILED');
        });
    });

    describe('R2 & R5: R2WorkerFileStoreAdapter + Konvergensi Multi-Perangkat & E2EE', () => {
        const makeMockFetch = (env: any) => async (input: RequestInfo | URL, init?: RequestInit) => {
            const req = input instanceof Request ? input : new Request(input, init);
            return await worker.fetch(req, env);
        };

        it('Adapter CRUD dasar (putFile -> getFile -> listFiles -> deleteFile -> stats -> If-Match 412)', async () => {
            const env = makeEnv();
            const adapter = new R2WorkerFileStoreAdapter(
                { workerUrl: 'https://worker.test', adminKey: ADMIN_KEY, staffKey: STAFF_KEY },
                makeMockFetch(env) as any
            );

            const payload = new TextEncoder().encode(JSON.stringify({ greeting: 'Halo eSantri R2' }));
            const put1 = await adapter.putFile('/eSantri_Cloud/master_data.json', payload, { overwrite: true });
            expect(put1.etag).toBeDefined();

            const fetched = await adapter.getFile('/eSantri_Cloud/master_data.json');
            expect(new TextDecoder().decode(fetched!.bytes)).toContain('Halo eSantri R2');

            const stats = await adapter.getStorageStats();
            expect(stats?.used).toBeGreaterThan(0);

            const list = await adapter.listFiles('/eSantri_Cloud');
            expect(list).toHaveLength(1);

            await expect(
                adapter.putFile('/eSantri_Cloud/master_data.json', payload, {
                    overwrite: true,
                    ifMatch: '"etag-usang"',
                })
            ).rejects.toThrow(MasterVersionConflictError);

            await adapter.deleteFile('/eSantri_Cloud/master_data.json');
            expect(await adapter.exists('/eSantri_Cloud/master_data.json')).toBe(false);
        });

        it('Konvergensi Hub & Spoke penuh dengan R2WorkerFileStoreAdapter: Admin + 2 Staff (Staff HANYA pegang Staff Key) + E2EE + 412 Conflict', async () => {
            const bucket = makeMockR2Bucket();
            const env = makeEnv(bucket);
            const mockFetch = makeMockFetch(env);

            const admin = await spawnR2Device('r2_admin', 'admin', 'admin');
            const staffA = await spawnR2Device('r2_staffA', 'kasir_a', 'staff');
            const staffB = await spawnR2Device('r2_staffB', 'kasir_b', 'staff');

            const adminAdapter = new R2WorkerFileStoreAdapter(admin.config, mockFetch as any);
            const staffAAdapter = new R2WorkerFileStoreAdapter(staffA.config, mockFetch as any);
            const staffBAdapter = new R2WorkerFileStoreAdapter(staffB.config, mockFetch as any);

            // Aktifkan E2EE modul Sync di Admin
            const { config: e2eeCfg } = await setupE2eeConfig('RahasiaPondokR2#2026');
            e2eeCfg.modules.sync = true;
            await unlockWithPassword(e2eeCfg, 'RahasiaPondokR2#2026');
            await admin.database.settings.update(1, { e2eeConfig: e2eeCfg });

            const baseSantri: Santri = {
                id: 101,
                nis: '2026101',
                namaLengkap: 'Ahmad R2',
                jenisKelamin: 'L',
                status: 'Aktif',
                rombelId: 1,
                lastModified: admin.clockMs,
                deleted: false,
            } as any;
            await admin.database.santri.put(baseSantri);

            // 1. Admin publish master terenkripsi ke Cloudflare R2 Worker
            const pub1 = await publishMasterData(admin.config, admin.getDeps(adminAdapter));
            expect(pub1.masterVersionTag).toBeDefined();
            admin.config.masterVersionTag = pub1.masterVersionTag;
            admin.config.masterVersionTimestamp = pub1.timestamp;

            // Pastikan data di dalam R2 Bucket benar-benar terenkripsi (Zero-Knowledge)
            const rawMasterInBucket = bucket.store.get('eSantri_Cloud/master_data.json');
            const rawText = new TextDecoder().decode(rawMasterInBucket!.body);
            expect(rawText).not.toContain('Ahmad R2');

            // 2. Staff A terkunci (belum unlock vault) harus DITOLAK saat download master
            lockDeviceVault();
            await expect(
                downloadAndMergeMaster(staffA.config, undefined, staffA.getDeps(staffAAdapter))
            ).rejects.toThrow(/E2EE_LOCKED/);

            // 3. Staff A & Staff B membuka kunci E2EE, lalu tarik Master (memakai Staff Key saja!)
            await unlockWithPassword(e2eeCfg, 'RahasiaPondokR2#2026');
            const dA = await downloadAndMergeMaster(staffA.config, undefined, staffA.getDeps(staffAAdapter));
            const dB = await downloadAndMergeMaster(staffB.config, undefined, staffB.getDeps(staffBAdapter));
            staffA.config.lastPushAt = dA.effectiveWatermark;
            staffB.config.lastPushAt = dB.effectiveWatermark;
            expect((await staffA.database.santri.get(101))?.namaLengkap).toBe('Ahmad R2');

            // 4. Staff A & B mencatat santri baru offline dan mengunggah ke inbox R2 Worker
            staffA.advanceClock(10_000);
            await staffA.database.santri.put({
                ...baseSantri,
                id: 102,
                nis: '2026102',
                namaLengkap: 'Zaid R2 Staff A',
                lastModified: staffA.clockMs,
            });
            staffB.advanceClock(15_000);
            await staffB.database.santri.put({
                ...baseSantri,
                id: 103,
                nis: '2026103',
                namaLengkap: 'Umar R2 Staff B',
                lastModified: staffB.clockMs,
            });

            await uploadStaffChanges(staffA.config, staffA.username, false, staffA.getDeps(staffAAdapter));
            await uploadStaffChanges(staffB.config, staffB.username, false, staffB.getDeps(staffBAdapter));

            // Verifikasi Staff B TIDAK bisa membaca daftar inbox lewat Worker
            await expect(listInboxFiles(staffB.config, staffB.getDeps(staffBAdapter))).rejects.toThrow(/Admin/i);

            // 5. Admin memeriksa statistik penyimpanan & inbox dari Worker R2, lalu memproses semua inbox
            const stats = await getCloudStorageStats(admin.config, admin.getDeps(adminAdapter));
            expect(stats?.used).toBeGreaterThan(0);

            const inboxFiles = await listInboxFiles(admin.config, admin.getDeps(adminAdapter));
            expect(inboxFiles).toHaveLength(2);
            for (const f of inboxFiles) {
                const res = await processInboxFile(admin.config, f, undefined, undefined, admin.getDeps(adminAdapter));
                expect(res.success).toBe(true);
            }

            // 6. Simulasi Admin 2 mendahului publish master, lalu Admin 1 publish dengan masterVersionTag usang -> harus ditolak 412!
            const staleTag = admin.config.masterVersionTag;
            await publishMasterData(
                { ...admin.config, masterVersionTag: staleTag },
                admin.getDeps(adminAdapter)
            );
            await expect(
                publishMasterData(
                    { ...admin.config, masterVersionTag: staleTag },
                    admin.getDeps(adminAdapter)
                )
            ).rejects.toThrow(/Master di cloud berubah, tarik dan proses inbox dulu/i);

            // Verifikasi data gabungan lengkap pada Admin & Staff setelah pull ulang
            await downloadAndMergeMaster(staffA.config, undefined, staffA.getDeps(staffAAdapter));
            const allAdmin = (await admin.database.santri.toArray()).map((s) =>
                normalizeRecordForConvergenceCompare('santri', s)
            );
            const allStaffA = (await staffA.database.santri.toArray()).map((s) =>
                normalizeRecordForConvergenceCompare('santri', s)
            );
            expect(allAdmin).toHaveLength(3);
            expect(allStaffA).toEqual(allAdmin);
        });
    });

    describe('R3 & R4: Sanitasi Kunci Rahasia R2 & Pairing Code Terenkripsi v2', () => {
        const dummySettings: PondokSettings = {
            id: 1,
            namaPonpes: 'Pesantren Uji R2',
            cloudSyncConfig: {
                provider: 'cloudflare_r2',
                syncModel: 'hub_spoke',
                r2WorkerUrl: 'https://r2-worker.esantri.sch.id',
                r2StaffKey: 'staff-secret-key-12345',
                r2AdminKey: 'admin-secret-key-67890',
                r2AccessKeyId: 'legacy-key-id',
                r2SecretAccessKey: 'legacy-secret-key',
            },
        } as any;

        it('Kode pairing v2 untuk R2 hanya membawa r2WorkerUrl + r2StaffKey dan TIDAK pernah membawa r2AdminKey', async () => {
            const payload = {
                p: 'cloudflare_r2',
                u: dummySettings.cloudSyncConfig.r2WorkerUrl,
                s: dummySettings.cloudSyncConfig.r2StaffKey,
            };
            const code = await encodePairingCodeV2(payload, 'PassR2#Aman');
            expect(code.startsWith('ESANTRI-CLOUD2-')).toBe(true);
            expect(code).not.toContain('admin-secret-key');

            const decoded = await decodePairingCode<typeof payload>(code, 'PassR2#Aman');
            expect(decoded.version).toBe(2);
            expect(decoded.payload.p).toBe('cloudflare_r2');
            expect(decoded.payload.u).toBe('https://r2-worker.esantri.sch.id');
            expect(decoded.payload.s).toBe('staff-secret-key-12345');
            expect((decoded.payload as any).r2AdminKey).toBeUndefined();
        });

        it('sanitizeSettingsForPlainBackup menghapus r2StaffKey dan r2AdminKey dari backup JSON biasa', () => {
            const plain = sanitizeSettingsForPlainBackup(dummySettings);
            expect(plain.cloudSyncConfig?.r2StaffKey).toBeUndefined();
            expect(plain.cloudSyncConfig?.r2AdminKey).toBeUndefined();
            expect(plain.cloudSyncConfig?.r2AccessKeyId).toBeUndefined();
            expect(plain.cloudSyncConfig?.r2SecretAccessKey).toBeUndefined();
            expect(plain.cloudSyncConfig?.r2WorkerUrl).toBe('https://r2-worker.esantri.sch.id');
        });

        it('sanitizeSettingsForExternalSync menghapus seluruh cloudSyncConfig sehingga tidak bocor ke cloud lain', () => {
            const external = sanitizeSettingsForExternalSync(dummySettings);
            expect(external.cloudSyncConfig).toBeUndefined();
        });

        it('redactSecretsForAudit menyamarkan r2StaffKey dan r2AdminKey dengan [REDACTED]', () => {
            const redacted = redactSecretsForAudit(dummySettings.cloudSyncConfig);
            expect(redacted.r2StaffKey).toBe('[REDACTED]');
            expect(redacted.r2AdminKey).toBe('[REDACTED]');
            expect(redacted.r2WorkerUrl).toBe('https://r2-worker.esantri.sch.id');
        });

        it('mergeSettingsPreservingLocalSecrets mempertahankan r2StaffKey dan r2AdminKey lokal jika incoming kosong', () => {
            const local: PondokSettings = {
                ...dummySettings,
                cloudSyncConfig: {
                    ...dummySettings.cloudSyncConfig,
                    r2StaffKey: 'local-staff-key',
                    r2AdminKey: 'local-admin-key',
                },
            };

            const incomingFromCloud: PondokSettings = {
                ...dummySettings,
                namaPonpes: 'Nama Ponpes Baru dari Admin Lain',
                cloudSyncConfig: {
                    provider: 'cloudflare_r2',
                    r2WorkerUrl: 'https://r2-worker.esantri.sch.id',
                },
            };

            const merged = mergeSettingsPreservingLocalSecrets(incomingFromCloud, local);
            expect(merged.namaPonpes).toBe('Nama Ponpes Baru dari Admin Lain');
            expect(merged.cloudSyncConfig?.r2StaffKey).toBe('local-staff-key');
            expect(merged.cloudSyncConfig?.r2AdminKey).toBe('local-admin-key');
        });
    });
});
