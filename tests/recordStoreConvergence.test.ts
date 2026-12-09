import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { initialSettings } from '../data/mock';
import {
    lockDeviceVault,
    setupE2eeConfig,
    unlockWithPassword,
} from '../services/e2eeService';
import {
    clearFirebaseSyncNotices,
    ESANTRI_FB_WRITE_BLOCKED_EVENT,
    getFirebaseSyncNotices,
    resetFirebaseSyncRoleState,
} from '../services/firebaseRolePolicy';
import { SYNC_D1_WORKER_SCRIPT } from '../services/syncD1WorkerScripts';
import { D1RecordStoreAdapter } from '../services/syncProviders/d1Adapter';
import {
    clearRecordStorePlaintextQuarantine,
    getPendingRecordOpsCount,
    getRecordStoreCursor,
    getRecordStorePlaintextQuarantine,
    pullRecordStoreChanges,
    pushRecordStorePending,
    reencryptQuarantinedRecordStoreDocs,
    startRecordStoreSync,
    syncNowRecordStore,
} from '../services/recordStoreSync';
import { resetClockSkewStatus } from '../utils/clockSkewMonitor';
import {
    createD1WorkerFetch,
    createSqliteD1Database,
    D1DatabaseEmulator,
    hasNodeSqlite,
    instantiateD1Worker,
} from './helpers/d1WorkerHarness';
import {
    createVirtualSyncDevice,
    destroyVirtualSyncDevice,
    normalizeRecordForConvergenceCompare,
    VirtualSyncDevice,
} from './helpers/syncConvergenceHarness';
import type { Santri, SaldoSantri, TransaksiSaldo, Inventaris } from '../types';

const OWNER_KEY = 'owner-convergence-secret-key-at-least-24-chars-01';
const WORKER_URL = 'https://d1-conv.test.workers.dev';

const createMemoryStorage = (): Storage => {
    const map = new Map<string, string>();
    return {
        get length() {
            return map.size;
        },
        clear() {
            map.clear();
        },
        getItem(key: string) {
            return map.has(key) ? map.get(key)! : null;
        },
        key(index: number) {
            return Array.from(map.keys())[index] ?? null;
        },
        removeItem(key: string) {
            map.delete(key);
        },
        setItem(key: string, value: string) {
            map.set(key, String(value));
        },
    };
};

const installBrowserEnv = () => {
    if (!globalThis.crypto?.subtle) {
        Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    }
    const ls = createMemoryStorage();
    const ss = createMemoryStorage();
    const emitter = new EventTarget();
    (globalThis as any).localStorage = ls;
    (globalThis as any).sessionStorage = ss;
    if (typeof (globalThis as any).CustomEvent === 'undefined') {
        (globalThis as any).CustomEvent = class CustomEventShim extends Event {
            detail: any;
            constructor(type: string, init?: { detail?: any }) {
                super(type);
                this.detail = init?.detail;
            }
        };
    }
    (globalThis as any).window = {
        crypto: webcrypto,
        localStorage: ls,
        sessionStorage: ss,
        indexedDB: globalThis.indexedDB,
        addEventListener: emitter.addEventListener.bind(emitter),
        removeEventListener: emitter.removeEventListener.bind(emitter),
        dispatchEvent: emitter.dispatchEvent.bind(emitter),
    };
};

describe.skipIf(!hasNodeSqlite)('Fase D: Konvergensi Multi-Perangkat Mesin Record-Store (Cloudflare D1)', () => {
    let dbEmu: D1DatabaseEmulator;
    let workerFetch: typeof fetch;
    let devices: VirtualSyncDevice[] = [];
    let stopHandles: Array<() => void> = [];

    beforeAll(() => {
        installBrowserEnv();
    });

    beforeEach(() => {
        installBrowserEnv();
        lockDeviceVault();
        resetClockSkewStatus();
        resetFirebaseSyncRoleState();
        clearFirebaseSyncNotices();
        clearRecordStorePlaintextQuarantine();

        dbEmu = createSqliteD1Database(true);
        const worker = instantiateD1Worker(SYNC_D1_WORKER_SCRIPT);
        workerFetch = createD1WorkerFetch(worker, { DB: dbEmu, OWNER_KEY });
        devices = [];
        stopHandles = [];
    });

    afterEach(async () => {
        for (const stop of stopHandles) {
            try {
                stop();
            } catch {}
        }
        vi.restoreAllMocks();
        for (const d of devices) {
            await destroyVirtualSyncDevice(d);
        }
        dbEmu.close();
    });

    const newDev = async (name: string, username: string) => {
        const d = await createVirtualSyncDevice({ name, username });
        devices.push(d);
        await d.database.settings.put({
            ...initialSettings,
            id: 1,
            namaPonpes: 'Ponpes Konvergensi D1',
            lastModified: d.clockMs,
            cloudSyncConfig: d.config,
        });
        return d;
    };

    const makeTestSantri = (overrides: Partial<Santri> & { id: number; namaLengkap: string }): Santri => ({
        nis: String(overrides.id),
        jenisKelamin: 'Laki-laki',
        tempatLahir: 'Bandung',
        tanggalLahir: '2010-01-01',
        kewarganegaraan: 'WNI',
        alamat: { detail: 'Jl. Pesantren No. 1' },
        namaAyah: 'Ahmad Senior',
        namaIbu: 'Fatimah',
        jenjangId: 1,
        kelasId: 1,
        rombelId: 1,
        tanggalMasuk: '2026-01-01',
        status: 'Aktif',
        jenisSantri: 'Mondok - Baru',
        deleted: false,
        ...overrides,
    });

    const dumpComparable = async (device: VirtualSyncDevice, tableNames: string[]) => {
        const out: Record<string, any[]> = {};
        for (const tbl of tableNames) {
            const rows = await (device.database as any)[tbl].toArray();
            rows.sort((a: any, b: any) => String(a.id ?? a.santriId).localeCompare(String(b.id ?? b.santriId)));
            out[tbl] = rows.map((r: any) => normalizeRecordForConvergenceCompare(tbl, r));
        }
        return out;
    };

    it('3 perangkat (Owner + Staff A + Staff B) berkonvergensi identik termasuk LWW, inventaris sub-array, & urutan sync acak', async () => {
        const ownerDev = await newDev('owner', 'admin_pusat');
        const staffADev = await newDev('staff_a', 'kasir_a');
        const staffBDev = await newDev('staff_b', 'kasir_b');

        const ownerStorage = createMemoryStorage();
        const staffAStorage = createMemoryStorage();
        const staffBStorage = createMemoryStorage();

        const ownerAdapter = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, ownerKey: OWNER_KEY, tenantId: 't1', fetchFn: workerFetch });
        const mA = await ownerAdapter.createMember('staff', 'Kasir A');
        const mB = await ownerAdapter.createMember('staff', 'Kasir B');
        const staffAAdapter = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, memberKey: mA.memberKey, tenantId: 't1', fetchFn: workerFetch });
        const staffBAdapter = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, memberKey: mB.memberKey, tenantId: 't1', fetchFn: workerFetch });

        const hOwner = startRecordStoreSync({
            adapter: ownerAdapter,
            tenantId: 't1',
            role: 'owner',
            database: ownerDev.database,
            storage: ownerStorage,
            now: () => ownerDev.clockMs,
            activePollMs: 60000,
            debouncePushMs: 60000,
            registerAsSingleton: false,
        });
        const hStaffA = startRecordStoreSync({
            adapter: staffAAdapter,
            tenantId: 't1',
            role: 'staff',
            database: staffADev.database,
            storage: staffAStorage,
            now: () => staffADev.clockMs,
            activePollMs: 60000,
            debouncePushMs: 60000,
            registerAsSingleton: false,
        });
        const hStaffB = startRecordStoreSync({
            adapter: staffBAdapter,
            tenantId: 't1',
            role: 'staff',
            database: staffBDev.database,
            storage: staffBStorage,
            now: () => staffBDev.clockMs,
            activePollMs: 60000,
            debouncePushMs: 60000,
            registerAsSingleton: false,
        });
        stopHandles.push(hOwner.stop, hStaffA.stop, hStaffB.stop);

        // Owner buat data awal santri & inventaris
        ownerDev.advanceClock(1000);
        await ownerDev.database.santri.put(
            makeTestSantri({
                id: 101,
                nis: '2026101',
                namaLengkap: 'Ahmad Awal',
                lastModified: ownerDev.clockMs,
            })
        );

        await ownerDev.database.inventaris.put({
            id: 501,
            nama: 'Proyektor Aula',
            kode: 'INV-01',
            jenis: 'Bergerak',
            kategori: 'Elektronik',
            jumlah: 2,
            kondisi: 'Baik',
            lokasi: 'Aula',
            tanggalPerolehan: '2026-06-01',
            sumber: 'Beli Sendiri',
            hargaPerolehan: 5000000,
            statusPinjam: 'Tersedia',
            deleted: false,
            lastModified: ownerDev.clockMs,
            riwayatServis: [
                { id: 'm1', tanggal: '2026-06-01', jenis: 'Pemeliharaan', deskripsi: 'Cek awal', biaya: 0 } as any,
            ],
            riwayatPeminjaman: [],
        } as unknown as Inventaris);

        await hOwner.syncNow();
        await hStaffA.syncNow();
        await hStaffB.syncNow();

        // Staff A edit santri 101 lebih dulu (t = +2000), Staff B edit santri 101 belakangan (t = +5000) -> Staff B menang LWW
        staffADev.setClock(ownerDev.clockMs + 2000);
        await staffADev.database.santri.update(101, {
            namaLengkap: 'Ahmad Edit Staff A',
            lastModified: staffADev.clockMs,
        });

        staffBDev.setClock(ownerDev.clockMs + 5000);
        await staffBDev.database.santri.update(101, {
            namaLengkap: 'Ahmad Edit Staff B Menang',
            lastModified: staffBDev.clockMs,
        });

        // Staff A tambah servis inventaris m2, Staff B tambah peminjaman p1
        await staffADev.database.inventaris.update(501, {
            riwayatServis: [
                { id: 'm1', tanggal: '2026-06-01', jenis: 'Pemeliharaan', deskripsi: 'Cek awal', biaya: 0 } as any,
                { id: 'm2', tanggal: '2026-06-02', jenis: 'Perbaikan', deskripsi: 'Ganti lampu', biaya: 150000 } as any,
            ],
            lastModified: staffADev.clockMs,
        } as any);
        await staffBDev.database.inventaris.update(501, {
            riwayatPeminjaman: [
                { id: 'p1', peminjam: 'Ust. Ali', tanggalPinjam: '2026-06-03', status: 'Dikembalikan' } as any,
            ],
            lastModified: staffBDev.clockMs,
        } as any);

        // Staff A & Staff B masing-masing membuat pembayaran berbeda
        await staffADev.database.pembayaran.put({
            id: 7001,
            santriId: 101,
            tagihanIds: [1],
            jumlah: 250000,
            tanggalBayar: '2026-06-02',
            metodePembayaran: 'Tunai',
            lastModified: staffADev.clockMs,
            deleted: false,
        } as any);
        await staffBDev.database.pembayaran.put({
            id: 7002,
            santriId: 101,
            tagihanIds: [2],
            jumlah: 300000,
            tanggalBayar: '2026-06-02',
            metodePembayaran: 'Transfer',
            lastModified: staffBDev.clockMs,
            deleted: false,
        } as any);

        // Urutan sync bervariasi lalu pass konvergensi untuk memastikan seluruh sub-array dan LWW rata di 3 perangkat
        await hStaffB.syncNow();
        await hStaffA.syncNow();
        await hStaffA.syncNow(); // push hasil merge sub-array inventaris yang ter-requeue saat version_conflict
        await hOwner.syncNow();
        await hStaffB.syncNow();
        await hStaffA.syncNow();

        const tables = ['santri', 'pembayaran', 'inventaris'];
        const dumpOwner = await dumpComparable(ownerDev, tables);
        const dumpA = await dumpComparable(staffADev, tables);
        const dumpB = await dumpComparable(staffBDev, tables);

        expect(dumpA).toEqual(dumpOwner);
        expect(dumpB).toEqual(dumpOwner);
        expect(dumpOwner.santri[0].namaLengkap).toBe('Ahmad Edit Staff B Menang');
        expect(dumpOwner.pembayaran.length).toBe(2);
        expect(dumpOwner.inventaris[0].riwayatServis.length).toBe(2);
        expect(dumpOwner.inventaris[0].riwayatPeminjaman.length).toBe(1);
    });

    it('Antrean offline tahan banting saat jaringan mati lalu ter-flush & tombstone (deleted=true) tidak bangkit kembali', async () => {
        const dev1 = await newDev('dev1', 'admin');
        const dev2 = await newDev('dev2', 'staff_pos');
        const s1 = createMemoryStorage();
        const s2 = createMemoryStorage();

        let networkDown = false;
        const flakyFetch: typeof fetch = async (input, init) => {
            if (networkDown) {
                throw new Error('Network offline');
            }
            return workerFetch(input, init);
        };

        const a1 = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, ownerKey: OWNER_KEY, tenantId: 'off', fetchFn: flakyFetch });
        const m2 = await a1.createMember('admin', 'Kasir 2');
        const a2 = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, memberKey: m2.memberKey, tenantId: 'off', fetchFn: workerFetch });

        const h1 = startRecordStoreSync({
            adapter: a1,
            tenantId: 'off',
            role: 'owner',
            database: dev1.database,
            storage: s1,
            now: () => dev1.clockMs,
            activePollMs: 60000,
            debouncePushMs: 60000,
            registerAsSingleton: false,
        });
        const h2 = startRecordStoreSync({
            adapter: a2,
            tenantId: 'off',
            role: 'admin',
            database: dev2.database,
            storage: s2,
            now: () => dev2.clockMs,
            activePollMs: 60000,
            debouncePushMs: 60000,
            registerAsSingleton: false,
        });
        stopHandles.push(h1.stop, h2.stop);

        // Buat record saat online lalu sinkronkan ke dev2
        await dev1.database.santri.put(
            makeTestSantri({
                id: 90,
                nis: '90',
                namaLengkap: 'Santri Offline',
                lastModified: dev1.clockMs,
            })
        );
        await h1.syncNow();
        await h2.syncNow();
        expect(await dev2.database.santri.get(90)).toBeTruthy();

        // Putus jaringan, mutasi & soft-delete terjadi di dev1 -> harus masuk antrean durable
        networkDown = true;
        dev1.advanceClock(2000);
        await dev1.database.santri.put(
            makeTestSantri({
                id: 91,
                nis: '91',
                namaLengkap: 'Santri Baru Offline',
                lastModified: dev1.clockMs,
            })
        );
        await dev1.database.santri.update(90, { deleted: true, lastModified: dev1.clockMs });

        expect(getPendingRecordOpsCount('cloudflare_d1', 'off', s1)).toBe(2);
        await expect(h1.syncNow()).rejects.toThrow(/Network offline/);
        expect(getPendingRecordOpsCount('cloudflare_d1', 'off', s1)).toBe(2);

        // Jaringan pulih -> antrean terkirim & tombstone tersinkron tanpa SQL DELETE
        networkDown = false;
        await h1.syncNow();
        expect(getPendingRecordOpsCount('cloudflare_d1', 'off', s1)).toBe(0);

        // Pastikan baris di D1 tetap ada dengan deleted=1 (tombstone)
        const d1Tombstone = dbEmu.sqlite
            .prepare("SELECT deleted FROM records WHERE tenant_id = 'off' AND tbl = 'santri' AND rec_id = '90'")
            .get() as any;
        expect(d1Tombstone?.deleted).toBe(1);

        await h2.syncNow();
        expect((await dev2.database.santri.get(90))?.deleted).toBe(true);
        expect((await dev2.database.santri.get(91))?.namaLengkap).toBe('Santri Baru Offline');

        // Simulasi dev1 melakukan upsert ulang dari snapshot stale tidak membangkitkan kembali yang sudah deleted kecuali timestamp lebih baru
        dev2.advanceClock(500);
        await syncNowRecordStore(a2, { tenantId: 'off', role: 'admin', database: dev2.database, storage: s2, now: () => dev2.clockMs });
        expect((await dev2.database.santri.get(90))?.deleted).toBe(true);
    });

    it('Viewer diblokir secara lokal & staff tabel read-only (settings/chartOfAccounts) memunculkan notice non-fatal', async () => {
        const viewerDev = await newDev('viewer_dev', 'pengawas');
        const staffDev = await newDev('staff_ro', 'staf');
        const vStorage = createMemoryStorage();
        const stStorage = createMemoryStorage();

        const ownerAdapter = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, ownerKey: OWNER_KEY, tenantId: 't_role', fetchFn: workerFetch });
        const mViewer = await ownerAdapter.createMember('viewer', 'Pengawas');
        const mStaff = await ownerAdapter.createMember('staff', 'Kasir');

        const viewerAdapter = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, memberKey: mViewer.memberKey, tenantId: 't_role', fetchFn: workerFetch });
        const staffAdapter = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, memberKey: mStaff.memberKey, tenantId: 't_role', fetchFn: workerFetch });

        const blockedEvents: string[] = [];
        const onBlocked = (ev: Event) => {
            blockedEvents.push(String((ev as CustomEvent)?.detail?.message || ''));
        };
        window.addEventListener(ESANTRI_FB_WRITE_BLOCKED_EVENT, onBlocked);

        const hViewer = startRecordStoreSync({
            adapter: viewerAdapter,
            tenantId: 't_role',
            role: 'viewer',
            database: viewerDev.database,
            storage: vStorage,
            now: () => viewerDev.clockMs,
            activePollMs: 60000,
            debouncePushMs: 60000,
        });
        stopHandles.push(hViewer.stop);

        // Viewer mencoba menulis -> dilempar VIEWER_READ_ONLY + event notice
        await expect(
            viewerDev.database.santri.put(
                makeTestSantri({
                    id: 1,
                    nis: '1',
                    namaLengkap: 'Harus Diblokir',
                    lastModified: viewerDev.clockMs,
                })
            )
        ).rejects.toThrow(/VIEWER_READ_ONLY/);
        expect(blockedEvents.length).toBeGreaterThanOrEqual(1);

        hViewer.stop();
        window.removeEventListener(ESANTRI_FB_WRITE_BLOCKED_EVENT, onBlocked);

        // Sekarang uji staff pada tabel read-only (`settings` & `chartOfAccounts`)
        const hStaff = startRecordStoreSync({
            adapter: staffAdapter,
            tenantId: 't_role',
            role: 'staff',
            database: staffDev.database,
            storage: stStorage,
            now: () => staffDev.clockMs,
            activePollMs: 60000,
            debouncePushMs: 60000,
        });
        stopHandles.push(hStaff.stop);

        await staffDev.database.chartOfAccounts.put({
            id: 1,
            kode: '101',
            nama: 'Kas Lokal',
            tipe: 'Aset',
            saldoNormal: 'Debit',
            isSystem: false,
            lastModified: staffDev.clockMs,
            deleted: false,
        } as any);

        // Tidak masuk antrean sync karena read-only bagi staff, dan muncul notice
        expect(getPendingRecordOpsCount('cloudflare_d1', 't_role', stStorage)).toBe(0);
        const notices = getFirebaseSyncNotices();
        expect(notices.some((n) => n.tableName === 'chartOfAccounts')).toBe(true);
    });

    it('E2EE_LOCKED menolak sinkron & menjaga antrean/kursor; plaintext dikarantina lalu disembuhkan dengan reencryptQuarantinedRecordStoreDocs', async () => {
        const ownerDev = await newDev('e2ee_owner', 'admin');
        const staffDev = await newDev('e2ee_staff', 'kasir');
        const sOwner = createMemoryStorage();
        const sStaff = createMemoryStorage();

        const ownerAdapter = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, ownerKey: OWNER_KEY, tenantId: 'e2ee', fetchFn: workerFetch });
        const mStaff = await ownerAdapter.createMember('admin', 'Admin 2');
        const staffAdapter = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, memberKey: mStaff.memberKey, tenantId: 'e2ee', fetchFn: workerFetch });

        // Aktifkan E2EE modul sync di kedua perangkat dengan Master Password yang sama
        const { config: e2eeCfg } = await setupE2eeConfig('Pass-Ponpes-Aman-2026!', {
            sync: true,
            rapor: false,
            psb: false,
            portal: false,
        });
        await ownerDev.database.settings.update(1, { e2eeConfig: e2eeCfg, lastModified: ownerDev.clockMs });
        await staffDev.database.settings.update(1, { e2eeConfig: e2eeCfg, lastModified: staffDev.clockMs });

        // Pastikan Owner unlocked, start runtime sync, tulis santri terenkripsi -> dorong ke D1
        await unlockWithPassword(e2eeCfg, 'Pass-Ponpes-Aman-2026!');
        const hOwner = startRecordStoreSync({
            adapter: ownerAdapter,
            tenantId: 'e2ee',
            role: 'owner',
            database: ownerDev.database,
            storage: sOwner,
            now: () => ownerDev.clockMs,
            activePollMs: 60000,
            debouncePushMs: 60000,
            registerAsSingleton: false,
        });
        stopHandles.push(hOwner.stop);

        await ownerDev.database.santri.put(
            makeTestSantri({
                id: 300,
                nis: '300',
                namaLengkap: 'Santri Rahasia E2EE',
                lastModified: ownerDev.clockMs,
            })
        );
        await hOwner.syncNow();

        // Verifikasi server D1 hanya melihat amplop ciphertext, BUKAN plaintext "Santri Rahasia E2EE"
        const rawRow = dbEmu.sqlite
            .prepare("SELECT data FROM records WHERE tenant_id = 'e2ee' AND tbl = 'santri' AND rec_id = '300'")
            .get() as any;
        expect(rawRow?.data).toBeTruthy();
        expect(rawRow.data).not.toContain('Santri Rahasia E2EE');
        expect(JSON.parse(rawRow.data)).toHaveProperty('__e2ee', 1);

        // Kunci perangkat staff -> pull & push HARUS menolak E2EE_LOCKED dan TIDAK memajukan cursor atau menghapus antrean
        lockDeviceVault();
        await expect(
            pullRecordStoreChanges(staffAdapter, { tenantId: 'e2ee', role: 'admin', database: staffDev.database, storage: sStaff })
        ).rejects.toThrow(/E2EE_LOCKED/);
        expect(getRecordStoreCursor('cloudflare_d1', 'e2ee', sStaff)).toBe(0);

        await staffDev.database.santri.put(
            makeTestSantri({
                id: 302,
                nis: '302',
                namaLengkap: 'Draft Saat Terkunci',
                lastModified: staffDev.clockMs,
            })
        );
        const { enqueuePendingRecordOp } = await import('../services/recordStoreSync');
        enqueuePendingRecordOp(
            'cloudflare_d1',
            'e2ee',
            { tableName: 'santri', docId: '302', op: 'create', lastModified: staffDev.clockMs },
            sStaff
        );
        expect(getPendingRecordOpsCount('cloudflare_d1', 'e2ee', sStaff)).toBe(1);

        await expect(
            pushRecordStorePending(staffAdapter, { tenantId: 'e2ee', role: 'admin', database: staffDev.database, storage: sStaff })
        ).rejects.toThrow(/E2EE_LOCKED/);
        expect(getPendingRecordOpsCount('cloudflare_d1', 'e2ee', sStaff)).toBe(1);

        // Buka kunci -> tarik berhasil
        await unlockWithPassword(e2eeCfg, 'Pass-Ponpes-Aman-2026!');
        const pullOk = await pullRecordStoreChanges(staffAdapter, { tenantId: 'e2ee', role: 'admin', database: staffDev.database, storage: sStaff });
        expect(pullOk.appliedCount).toBeGreaterThanOrEqual(1);
        expect(getRecordStoreCursor('cloudflare_d1', 'e2ee', sStaff)).toBeGreaterThanOrEqual(1);
        expect((await staffDev.database.santri.get(300))?.namaLengkap).toBe('Santri Rahasia E2EE');

        // Suntikkan dokumen plaintext ke D1 (simulasi perangkat lama tanpa E2EE)
        await ownerAdapter.pushBatch([
            {
                table: 'santri',
                id: 301,
                data: {
                    id: 301,
                    nis: '301',
                    namaLengkap: 'Plaintext Tertinggal',
                    nama: 'Plaintext Tertinggal',
                    status: 'Aktif',
                    jenjangId: 1,
                    kelasId: 1,
                    rombelId: 1,
                    lastModified: ownerDev.clockMs + 1000,
                    deleted: false,
                },
                lastModified: ownerDev.clockMs + 1000,
                deleted: false,
            },
        ]);

        // Staff menarik -> plaintext HARUS ditolak/dikarantina, TIDAK masuk DB lokal, TIDAK dihapus di D1
        const qPull = await pullRecordStoreChanges(staffAdapter, {
            tenantId: 'e2ee',
            role: 'admin',
            database: staffDev.database,
            storage: sStaff,
        });
        expect(qPull.quarantinedCount).toBe(1);
        expect(await staffDev.database.santri.get(301)).toBeUndefined();
        expect(getRecordStorePlaintextQuarantine('cloudflare_d1', 'e2ee').length).toBe(1);

        // Terima & enkripsi ulang -> masuk DB lokal DAN menimpa ciphertext di D1
        const healRes = await reencryptQuarantinedRecordStoreDocs(staffAdapter, {
            tenantId: 'e2ee',
            database: staffDev.database,
            now: () => staffDev.clockMs + 2000,
        });
        expect(healRes.processedCount).toBe(1);
        expect(getRecordStorePlaintextQuarantine('cloudflare_d1', 'e2ee').length).toBe(0);
        expect((await staffDev.database.santri.get(301))?.namaLengkap).toBe('Plaintext Tertinggal');

        const healedRow = dbEmu.sqlite
            .prepare("SELECT data FROM records WHERE tenant_id = 'e2ee' AND tbl = 'santri' AND rec_id = '301'")
            .get() as any;
        expect(healedRow.data).not.toContain('Plaintext Tertinggal');
        expect(JSON.parse(healedRow.data)).toHaveProperty('__e2ee', 1);
    });

    it('Mutasi konkuren saldoSantri & transaksiSaldo otomatis direkonsiliasi pasca-sinkronisasi', async () => {
        const devA = await newDev('kasir_saldo_a', 'kasir_a');
        const devB = await newDev('kasir_saldo_b', 'kasir_b');
        const sA = createMemoryStorage();
        const sB = createMemoryStorage();

        const ownerAdapter = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, ownerKey: OWNER_KEY, tenantId: 'ledger', fetchFn: workerFetch });
        const mB = await ownerAdapter.createMember('admin', 'Kasir B');
        const adapterB = new D1RecordStoreAdapter({ workerUrl: WORKER_URL, memberKey: mB.memberKey, tenantId: 'ledger', fetchFn: workerFetch });

        // Kondisi awal: Santri #1 punya saldo awal 100.000 + transaksi Deposit 100.000
        await devA.database.santri.put(
            makeTestSantri({
                id: 1,
                nis: '1',
                namaLengkap: 'Fulan Ledger',
                lastModified: devA.clockMs,
            })
        );
        await devA.database.transaksiSaldo.put({
            id: 1001,
            santriId: 1,
            tanggal: '2026-06-01T08:00:00.000Z',
            jenis: 'Deposit',
            jumlah: 100000,
            keterangan: 'Setoran awal',
            saldoSetelah: 100000,
            lastModified: devA.clockMs,
            deleted: false,
        } as TransaksiSaldo);
        await devA.database.saldoSantri.put({
            santriId: 1,
            saldo: 100000,
            lastModified: devA.clockMs,
        } as SaldoSantri);

        const hA = startRecordStoreSync({
            adapter: ownerAdapter,
            tenantId: 'ledger',
            role: 'owner',
            database: devA.database,
            storage: sA,
            now: () => devA.clockMs,
            activePollMs: 60000,
            debouncePushMs: 60000,
            registerAsSingleton: false,
        });
        const hB = startRecordStoreSync({
            adapter: adapterB,
            tenantId: 'ledger',
            role: 'admin',
            database: devB.database,
            storage: sB,
            now: () => devB.clockMs,
            activePollMs: 60000,
            debouncePushMs: 60000,
            registerAsSingleton: false,
        });
        stopHandles.push(hA.stop, hB.stop);

        await hA.syncNow();
        await hB.syncNow();

        // Kasir A catat Deposit +50.000 (saldo jadi 150.000) pada t+1000
        devA.advanceClock(1000);
        await devA.database.transaksiSaldo.put({
            id: 1002,
            santriId: 1,
            tanggal: '2026-06-01T09:00:00.000Z',
            jenis: 'Deposit',
            jumlah: 50000,
            keterangan: 'Kiriman ortu',
            saldoSetelah: 150000,
            lastModified: devA.clockMs,
            deleted: false,
        } as TransaksiSaldo);
        await devA.database.saldoSantri.put({
            santriId: 1,
            saldo: 150000,
            lastModified: devA.clockMs,
        } as SaldoSantri);

        // Kasir B secara konkuren catat Penarikan -20.000 dari saldo lama (tulis saldo 80.000!) pada t+2000
        devB.setClock(devA.clockMs + 1000);
        await devB.database.transaksiSaldo.put({
            id: 1003,
            santriId: 1,
            tanggal: '2026-06-01T09:05:00.000Z',
            jenis: 'Penarikan',
            jumlah: 20000,
            keterangan: 'Jajan koperasi',
            saldoSetelah: 80000,
            lastModified: devB.clockMs,
            deleted: false,
        } as TransaksiSaldo);
        await devB.database.saldoSantri.put({
            santriId: 1,
            saldo: 80000,
            lastModified: devB.clockMs,
        } as SaldoSantri);

        await hA.syncNow();
        await hB.syncNow();
        await hA.syncNow();

        // Kedua transaksi (1002 Deposit 50k + 1003 Penarikan 20k) + awal 100k => saldo akhir benar HARUS 130.000!
        const finalSaldoA = await devA.database.saldoSantri.get(1);
        const finalSaldoB = await devB.database.saldoSantri.get(1);
        expect(finalSaldoA?.saldo).toBe(130000);
        expect(finalSaldoB?.saldo).toBe(130000);
    });
});
