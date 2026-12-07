import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialSettings } from '../data/mock';
import {
    lockDeviceVault,
    setupE2eeConfig,
    unlockWithPassword,
} from '../services/e2eeService';
import {
    detectPostSyncSaldoDiscrepancies,
    repairSaldoFromLedger,
} from '../services/ledgerReconciliationService';
import {
    downloadAndMergeMaster,
    HUB_SPOKE_MASTER_TABLES,
    listInboxFiles,
    processInboxFile,
    publishMasterData,
    uploadStaffChanges,
} from '../services/syncService';
import {
    createVirtualSyncDevice,
    destroyVirtualSyncDevice,
    InMemoryFileStoreAdapter,
    normalizeRecordForConvergenceCompare,
    VirtualSyncDevice,
} from './helpers/syncConvergenceHarness';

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

const installBrowserEnv = () => {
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

describe('Fase 0 Bagian 5: Pengujian Konvergensi Multi-Perangkat Offline (Hub & Spoke)', () => {
    let devices: VirtualSyncDevice[] = [];

    beforeAll(() => {
        installBrowserEnv();
    });

    beforeEach(() => {
        installBrowserEnv();
        lockDeviceVault();
        devices = [];
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        for (const d of devices) {
            await destroyVirtualSyncDevice(d);
        }
    });

    const spawnDevice = async (name: string, username: string) => {
        const d = await createVirtualSyncDevice({ name, username });
        devices.push(d);
        await d.database.settings.put({
            ...initialSettings,
            id: 1,
            namaPonpes: 'Ponpes Konvergensi',
            lastModified: d.clockMs,
            cloudSyncConfig: d.config,
        });
        return d;
    };

    const dumpComparableDb = async (device: VirtualSyncDevice) => {
        const out: Record<string, any[]> = {};
        for (const t of HUB_SPOKE_MASTER_TABLES) {
            if (t === 'auditLogs' || t === 'settings') continue;
            const rows = await (device.database as any)[t].toArray();
            out[t] = rows
                .map((r: any) => normalizeRecordForConvergenceCompare(t, r))
                .sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
        }
        return out;
    };

    it('Admin + 2 Staff berkonvergensi identik untuk edit terpisah & penghapusan tombstone digitalAssets', async () => {
        const admin = await spawnDevice('admin', 'admin');
        const staffKeu = await spawnDevice('staff_keu', 'bendahara');
        const staffAka = await spawnDevice('staff_aka', 'ustadz');
        const store = new InMemoryFileStoreAdapter({ serverNowFn: () => admin.clockMs });

        // Admin inisialisasi data & digitalAssets awal
        await admin.database.santri.put({
            id: 1,
            nis: '001',
            namaLengkap: 'Santri Pertama',
            nama: 'Santri Pertama',
            status: 'Aktif',
            jenjangId: 1,
            kelasId: 1,
            rombelId: 1,
            lastModified: admin.clockMs,
            deleted: false,
        } as any);
        await admin.database.digitalAssets.bulkPut([
            {
                id: 'ttd_kepala',
                type: 'ttd',
                namaPemilik: 'TTD Kepala',
                jabatan: 'Pimpinan Pondok',
                base64Image: 'data:image/png;base64,AAA=',
                deleted: false,
                lastModified: admin.clockMs,
            },
            {
                id: 'stempel_lama',
                type: 'stempel',
                namaPemilik: 'Stempel Lama',
                jabatan: 'Pondok',
                base64Image: 'data:image/png;base64,BBB=',
                deleted: false,
                lastModified: admin.clockMs,
            },
        ]);

        await publishMasterData(admin.config, admin.getDeps(store));

        // Kedua staff menarik master awal
        const dlKeu1 = await downloadAndMergeMaster(staffKeu.config, undefined, staffKeu.getDeps(store));
        const dlAka1 = await downloadAndMergeMaster(staffAka.config, undefined, staffAka.getDeps(store));
        staffKeu.config.lastSync = dlKeu1.effectiveWatermark;
        staffKeu.config.lastPushAt = dlKeu1.effectiveWatermark;
        staffAka.config.lastSync = dlAka1.effectiveWatermark;
        staffAka.config.lastPushAt = dlAka1.effectiveWatermark;

        // Kedua staff offline: Staff Keu menambah pembayaran & menghapus stempel_lama via tombstone; Staff Aka menambah absensi
        staffKeu.setClock(admin.clockMs + 10_000);
        await staffKeu.database.tagihan.put({
            id: 101,
            santriId: 1,
            biayaId: 1,
            namaBiaya: 'SPP Mei',
            tahun: 2026,
            bulan: 'Mei',
            nominal: 250000,
            status: 'Lunas',
            lastModified: staffKeu.clockMs,
            deleted: false,
        } as any);
        await staffKeu.database.digitalAssets.put({
            id: 'stempel_lama',
            type: 'stempel',
            namaPemilik: 'Stempel Lama',
            jabatan: 'Pondok',
            base64Image: 'data:image/png;base64,BBB=',
            deleted: true,
            lastModified: staffKeu.clockMs,
        });

        staffAka.setClock(admin.clockMs + 15_000);
        await staffAka.database.absensi.put({
            id: 201,
            santriId: 1,
            rombelId: 1,
            tanggal: '2026-06-01',
            status: 'Hadir',
            lastModified: staffAka.clockMs,
            deleted: false,
        } as any);

        // Staff mengunggah perubahan ke inbox masing-masing
        await uploadStaffChanges(staffKeu.config, staffKeu.username, false, staffKeu.getDeps(store));
        await uploadStaffChanges(staffAka.config, staffAka.username, false, staffAka.getDeps(store));

        // Admin memproses seluruh inbox lalu menerbitkan Master terbaru
        admin.advanceClock(20_000);
        const inbox = await listInboxFiles(admin.config, admin.getDeps(store));
        expect(inbox).toHaveLength(2);
        for (const f of inbox) {
            const pRes = await processInboxFile(admin.config, f, undefined, undefined, admin.getDeps(store));
            expect(pRes.success).toBe(true);
        }
        await publishMasterData(admin.config, admin.getDeps(store));

        // Kedua staff menarik Master terbaru -> kondisi ketiga DB harus konvergen identik!
        staffKeu.advanceClock(25_000);
        staffAka.advanceClock(25_000);
        await downloadAndMergeMaster(staffKeu.config, undefined, staffKeu.getDeps(store));
        await downloadAndMergeMaster(staffAka.config, undefined, staffAka.getDeps(store));

        const adminState = await dumpComparableDb(admin);
        const keuState = await dumpComparableDb(staffKeu);
        const akaState = await dumpComparableDb(staffAka);

        expect(keuState).toEqual(adminState);
        expect(akaState).toEqual(adminState);

        // Tombstone stempel_lama menyebar dan tetap deleted=true di semua perangkat
        expect((await staffAka.database.digitalAssets.get('stempel_lama'))?.deleted).toBe(true);
        expect((await admin.database.digitalAssets.get('stempel_lama'))?.deleted).toBe(true);
        expect((await staffKeu.database.digitalAssets.get('stempel_lama'))?.deleted).toBe(true);
    });

    it('mempertahankan edit lokal staff yang belum diunggah saat menarik Master lebih baru & menyelesaikan konflik admin', async () => {
        const admin = await spawnDevice('admin_conf', 'admin');
        const staff1 = await spawnDevice('staff1_conf', 'staff_1');
        const staff2 = await spawnDevice('staff2_conf', 'staff_2');
        const store = new InMemoryFileStoreAdapter({ serverNowFn: () => admin.clockMs });

        await admin.database.santri.put({
            id: 5,
            nis: '005',
            namaLengkap: 'Awal',
            nama: 'Awal',
            lastModified: admin.clockMs,
            deleted: false,
        } as any);
        await publishMasterData(admin.config, admin.getDeps(store));

        const d1 = await downloadAndMergeMaster(staff1.config, undefined, staff1.getDeps(store));
        const d2 = await downloadAndMergeMaster(staff2.config, undefined, staff2.getDeps(store));
        staff1.config.lastPushAt = d1.effectiveWatermark;
        staff2.config.lastPushAt = d2.effectiveWatermark;

        // Staff 1 mengubah Santri #5 pada t+5s (akan menjadi pemenang yang lebih lama tapi masih belum diketahui Staff 2)
        // Admin menerbitkan perubahan lain pada Santri #9 pada t+30s -> Master timestamp lebih baru dari edit Staff 1!
        staff1.setClock(admin.clockMs + 5_000);
        await staff1.database.santri.put({
            id: 5,
            nis: '005',
            namaLengkap: 'Edit Offline Belum Push',
            nama: 'Edit Offline Belum Push',
            lastModified: staff1.clockMs,
            deleted: false,
        } as any);

        // Staff 2 juga mengubah Santri #5 pada t+20s dan mempush duluan ke Admin
        staff2.setClock(admin.clockMs + 20_000);
        await staff2.database.santri.put({
            id: 5,
            nis: '005',
            namaLengkap: 'Edit Staff 2',
            nama: 'Edit Staff 2',
            lastModified: staff2.clockMs,
            deleted: false,
        } as any);
        await uploadStaffChanges(staff2.config, staff2.username, false, staff2.getDeps(store));

        admin.setClock(admin.clockMs + 25_000);
        const inbox1 = await listInboxFiles(admin.config, admin.getDeps(store));
        await processInboxFile(admin.config, inbox1[0], undefined, undefined, admin.getDeps(store));
        await publishMasterData(admin.config, admin.getDeps(store));

        // Staff 1 membuat catatan baru lokal Santri #99 pada t+10s lalu menarik Master t+25s -> #99 tidak boleh terhapus/terlewat antrean push
        staff1.setClock(admin.clockMs + 10_000);
        await staff1.database.santri.put({
            id: 99,
            nis: '099',
            namaLengkap: 'Lokal Belum Push',
            nama: 'Lokal Belum Push',
            lastModified: staff1.clockMs,
            deleted: false,
        } as any);

        const dlRes = await downloadAndMergeMaster(staff1.config, undefined, staff1.getDeps(store));
        expect(dlRes.preservedLocalChanges).toBeGreaterThanOrEqual(1);
        expect((await staff1.database.santri.get(99))?.namaLengkap).toBe('Lokal Belum Push');
        // #99 lastModified dinaikkan di atas effectiveWatermark agar ikut uploadStaffChanges berikutnya
        expect((await staff1.database.santri.get(99))!.lastModified!).toBeGreaterThan(
            Date.parse(dlRes.effectiveWatermark!)
        );

        // Konflik inbox: jika admin memproses file dengan timestamp lama vs perubahan admin yg lebih baru -> muncul ConflictItem
        await uploadStaffChanges(staff1.config, staff1.username, false, staff1.getDeps(store));
        const inboxAll = await listInboxFiles(admin.config, admin.getDeps(store));
        const staff1File = inboxAll.find((f) => f.name.includes('staff_1'))!;
        const procConflict = await processInboxFile(admin.config, staff1File, undefined, undefined, admin.getDeps(store));
        expect(procConflict.success).toBe(true);
        expect((await admin.database.santri.get(99))?.namaLengkap).toBe('Lokal Belum Push');
    });

    it('siklus penuh Hub & Spoke dengan E2EE Sync aktif menolak perangkat tanpa kunci & berhasil setelah unlock', async () => {
        const { config: e2eeCfg } = await setupE2eeConfig('PassphraseE2eePondok2026!');
        e2eeCfg.modules.sync = true;
        await unlockWithPassword(e2eeCfg, 'PassphraseE2eePondok2026!');

        const admin = await spawnDevice('admin_e2ee', 'admin');
        const staff = await spawnDevice('staff_e2ee', 'staff');
        const store = new InMemoryFileStoreAdapter({ serverNowFn: () => admin.clockMs });

        await admin.database.settings.update(1, { e2eeConfig: e2eeCfg });
        await staff.database.settings.update(1, { e2eeConfig: e2eeCfg });
        await admin.database.santri.put({
            id: 12,
            nis: '012',
            namaLengkap: 'Santri Terenkripsi',
            nama: 'Santri Terenkripsi',
            lastModified: admin.clockMs,
            deleted: false,
        } as any);

        await publishMasterData(admin.config, admin.getDeps(store));

        // Pastikan master di cloud berbentuk amplop E2EE (tidak membocorkan teks santri)
        const remoteFile = await store.getFile('/eSantri_Cloud/master_data.json');
        const remoteText = new TextDecoder().decode(remoteFile!.bytes);
        expect(remoteText).toContain('"__e2ee":1');
        expect(remoteText).not.toContain('Santri Terenkripsi');

        // Kunci perangkat -> staff gagal tarik
        lockDeviceVault();
        await expect(downloadAndMergeMaster(staff.config, undefined, staff.getDeps(store))).rejects.toThrow(/E2EE_LOCKED/i);

        // Buka kunci -> staff berhasil tarik & dekripsi
        await unlockWithPassword(e2eeCfg, 'PassphraseE2eePondok2026!');
        const okRes = await downloadAndMergeMaster(staff.config, undefined, staff.getDeps(store));
        expect(okRes.status).toBe('merged');
        expect((await staff.database.santri.get(12))?.namaLengkap).toBe('Santri Terenkripsi');
    });

    it(
        'mutasi konkuren saldoSantri terselesaikan secara otomatis berkat Bagian 3.4 (Event-Sourced Auto-Reconcile)',
        async () => {
            const admin = await spawnDevice('admin_lww_resolved', 'admin');
            const staffA = await spawnDevice('staffA_lww', 'kasir_a');
            const staffB = await spawnDevice('staffB_lww', 'kasir_b');
            const store = new InMemoryFileStoreAdapter({ serverNowFn: () => admin.clockMs });

            await admin.database.saldoSantri.put({
                santriId: 1,
                saldo: 100_000,
                lastModified: admin.clockMs,
                deleted: false,
            });
            await admin.database.transaksiSaldo.put({
                id: 1,
                santriId: 1,
                jenis: 'Deposit',
                jumlah: 100_000,
                tanggal: '2026-06-01T08:00:00.000Z',
                keterangan: 'Modal awal',
                saldoSetelah: 100_000,
                lastModified: admin.clockMs,
                deleted: false,
            });
            await publishMasterData(admin.config, admin.getDeps(store));

            const dA = await downloadAndMergeMaster(staffA.config, undefined, staffA.getDeps(store));
            const dB = await downloadAndMergeMaster(staffB.config, undefined, staffB.getDeps(store));
            staffA.config.lastPushAt = dA.effectiveWatermark;
            staffB.config.lastPushAt = dB.effectiveWatermark;

            // Offline paralel: Staff A +50.000 (saldo 150.000), Staff B -20.000 (saldo 80.000) -> seharusnya 130.000
            staffA.setClock(admin.clockMs + 10_000);
            await staffA.database.saldoSantri.put({
                santriId: 1,
                saldo: 150_000,
                lastModified: staffA.clockMs,
                deleted: false,
            });
            await staffA.database.transaksiSaldo.put({
                id: 2,
                santriId: 1,
                jenis: 'Deposit',
                jumlah: 50_000,
                tanggal: '2026-06-01T09:00:00.000Z',
                keterangan: 'Topup A',
                saldoSetelah: 150_000,
                lastModified: staffA.clockMs,
                deleted: false,
            });

            staffB.setClock(admin.clockMs + 20_000);
            await staffB.database.saldoSantri.put({
                santriId: 1,
                saldo: 80_000,
                lastModified: staffB.clockMs,
                deleted: false,
            });
            await staffB.database.transaksiSaldo.put({
                id: 3,
                santriId: 1,
                jenis: 'Penarikan',
                jumlah: 20_000,
                tanggal: '2026-06-01T09:01:00.000Z',
                keterangan: 'Tarik B',
                saldoSetelah: 80_000,
                lastModified: staffB.clockMs,
                deleted: false,
            });

            await uploadStaffChanges(staffA.config, staffA.username, false, staffA.getDeps(store));
            await uploadStaffChanges(staffB.config, staffB.username, false, staffB.getDeps(store));

            const inbox = await listInboxFiles(admin.config, admin.getDeps(store));
            for (const f of inbox) {
                await processInboxFile(admin.config, f, undefined, undefined, admin.getDeps(store));
            }

            // Tanpa Bagian 3.4, LWW menimpa saldoSantri.saldo menjadi 80.000, bukan 130.000!
            const finalSaldo = await admin.database.saldoSantri.get(1);
            expect(finalSaldo?.saldo).toBe(130_000);
        }
    );

    it('detektor pasca-sinkronisasi Fase 0 menangkap kehilangan mutasi LWW di atas & repairSaldoFromLedger memulihkannya ke 130.000', async () => {
        const admin = await spawnDevice('admin_lww_detect', 'admin');
        const staffA = await spawnDevice('staffA_detect', 'kasir_a');
        const staffB = await spawnDevice('staffB_detect', 'kasir_b');
        const store = new InMemoryFileStoreAdapter({ serverNowFn: () => admin.clockMs });

        await admin.database.saldoSantri.put({ santriId: 1, saldo: 100_000, lastModified: admin.clockMs, deleted: false });
        await admin.database.transaksiSaldo.put({
            id: 1,
            santriId: 1,
            jenis: 'Deposit',
            jumlah: 100_000,
            tanggal: '2026-06-01T08:00:00.000Z',
            keterangan: 'Modal awal',
            saldoSetelah: 100_000,
            lastModified: admin.clockMs,
            deleted: false,
        });
        await publishMasterData(admin.config, admin.getDeps(store));

        const dA = await downloadAndMergeMaster(staffA.config, undefined, staffA.getDeps(store));
        const dB = await downloadAndMergeMaster(staffB.config, undefined, staffB.getDeps(store));
        staffA.config.lastPushAt = dA.effectiveWatermark;
        staffB.config.lastPushAt = dB.effectiveWatermark;

        staffA.setClock(admin.clockMs + 10_000);
        await staffA.database.saldoSantri.put({ santriId: 1, saldo: 150_000, lastModified: staffA.clockMs, deleted: false });
        await staffA.database.transaksiSaldo.put({
            id: 2,
            santriId: 1,
            jenis: 'Deposit',
            jumlah: 50_000,
            tanggal: '2026-06-01T09:00:00.000Z',
            keterangan: 'Topup A',
            saldoSetelah: 150_000,
            lastModified: staffA.clockMs,
            deleted: false,
        });

        staffB.setClock(admin.clockMs + 20_000);
        await staffB.database.saldoSantri.put({ santriId: 1, saldo: 80_000, lastModified: staffB.clockMs, deleted: false });
        await staffB.database.transaksiSaldo.put({
            id: 3,
            santriId: 1,
            jenis: 'Penarikan',
            jumlah: 20_000,
            tanggal: '2026-06-01T09:01:00.000Z',
            keterangan: 'Tarik B',
            saldoSetelah: 80_000,
            lastModified: staffB.clockMs,
            deleted: false,
        });

        await uploadStaffChanges(staffA.config, staffA.username, false, staffA.getDeps(store));
        await uploadStaffChanges(staffB.config, staffB.username, false, staffB.getDeps(store));

        const inbox = await listInboxFiles(admin.config, admin.getDeps(store));
        for (const f of inbox) {
            await processInboxFile(admin.config, f, undefined, { skipAutoReconcile: true }, admin.getDeps(store));
        }

        const detected = await detectPostSyncSaldoDiscrepancies(admin.database);
        expect(detected.mismatches).toHaveLength(1);
        expect(detected.mismatches[0].recordedSaldo).toBe(80_000);
        expect(detected.mismatches[0].expectedSaldo).toBe(130_000);
        expect(detected.mismatches[0].delta).toBe(50_000);

        await repairSaldoFromLedger([1], 'Admin Utama', admin.database);
        expect((await admin.database.saldoSantri.get(1))?.saldo).toBe(130_000);
    });
});
