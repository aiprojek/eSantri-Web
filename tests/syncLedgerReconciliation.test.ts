import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import {
    autoReconcilePostSyncLedger,
    computeSaldoFromLedger,
    detectKoperasiStokDiscrepancies,
    detectPostSyncSaldoDiscrepancies,
    evaluateSaldoHistory,
    repairSaldoFromLedger,
} from '../services/ledgerReconciliationService';
import { repairStokFromLedger } from '../services/stokRepairService';
import { runFullHealthCheck } from '../services/healthCheckService';
import type { ProdukKoperasi, RiwayatStok, SaldoSantri, TransaksiSaldo } from '../types';
import {
    createVirtualSyncDevice,
    destroyVirtualSyncDevice,
    VirtualSyncDevice,
} from './helpers/syncConvergenceHarness';

describe('Fase 0 Bagian 3 & 4: Rekonsiliasi Ledger Saldo/Stok & Masa Tenggang Tombstone 30 Hari', () => {
    let devices: VirtualSyncDevice[] = [];

    beforeEach(async () => {
        devices = [];
        await db.santri.clear();
        await db.saldoSantri.clear();
        await db.transaksiSaldo.clear();
        await db.digitalAssets.clear();
        await db.produkKoperasi.clear();
        await db.riwayatStok.clear();
        await db.auditLogs.clear();
        await db.settings.clear();
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        for (const d of devices) {
            await destroyVirtualSyncDevice(d);
        }
    });

    const newDb = async (label: string) => {
        const d = await createVirtualSyncDevice({ name: label, username: 'admin' });
        devices.push(d);
        return d.database;
    };

    describe('evaluateSaldoHistory & repairSaldoFromLedger', () => {
        it('menghitung saldo bersih & menangani baseline saldo awal impor secara akurat', () => {
            const baseTx: TransaksiSaldo[] = [
                {
                    id: 1,
                    santriId: 10,
                    jenis: 'Deposit',
                    jumlah: 100_000,
                    tanggal: '2026-05-01T08:00:00.000Z',
                    keterangan: 'Topup 1',
                    saldoSetelah: 250_000, // berarti baseline awal impor B0 = 150_000
                    lastModified: 1000,
                    deleted: false,
                },
                {
                    id: 2,
                    santriId: 10,
                    jenis: 'Penarikan',
                    jumlah: 40_000,
                    tanggal: '2026-05-02T08:00:00.000Z',
                    keterangan: 'Jajan',
                    saldoSetelah: 210_000,
                    lastModified: 2000,
                    deleted: false,
                },
            ];

            const saldoRec: SaldoSantri = { santriId: 10, saldo: 210_000, lastModified: 2000, deleted: false };
            const clean = evaluateSaldoHistory(10, saldoRec, baseTx);
            expect(clean.status).toBe('clean');
            expect(clean.baselineSaldo).toBe(150_000);
            expect(clean.expectedSaldo).toBe(210_000);
            expect(clean.repairable).toBe(false);
        });

        it('mendeteksi cabang konkuren offline (kehilangan salah satu mutasi karena LWW) dan memperbaiki dengan audit log', async () => {
            const testDb = await newDb('saldo_fork');
            await testDb.santri.put({ id: 7, nis: '777', namaLengkap: 'Hasan', nama: 'Hasan' } as any);

            // Kedua perangkat berangkat dari saldo valid 100.000:
            // Perangkat A menarik 25.000 -> saldoSetelah 75.000
            // Perangkat B menyetor 50.000 -> saldoSetelah 150.000 (dan menimpa saldoSantri = 150.000 via LWW)
            // Hasil yang seharusnya: 100.000 - 25.000 + 50.000 = 125.000 (selisih -25.000)
            await testDb.saldoSantri.put({ santriId: 7, saldo: 150_000, lastModified: 3000, deleted: false });
            await testDb.transaksiSaldo.bulkPut([
                {
                    id: 1,
                    santriId: 7,
                    jenis: 'Deposit',
                    jumlah: 100_000,
                    tanggal: '2026-05-01T08:00:00.000Z',
                    keterangan: 'Saldo Awal',
                    saldoSetelah: 100_000,
                    lastModified: 1000,
                    deleted: false,
                },
                {
                    id: 2,
                    santriId: 7,
                    jenis: 'Penarikan',
                    jumlah: 25_000,
                    tanggal: '2026-05-02T09:00:00.000Z',
                    keterangan: 'Kantin offline',
                    saldoSetelah: 75_000,
                    lastModified: 2000,
                    deleted: false,
                },
                {
                    id: 3,
                    santriId: 7,
                    jenis: 'Deposit',
                    jumlah: 50_000,
                    tanggal: '2026-05-02T09:05:00.000Z',
                    keterangan: 'Kiriman wali offline',
                    saldoSetelah: 150_000,
                    lastModified: 3000,
                    deleted: false,
                },
            ]);

            const single = await computeSaldoFromLedger(7, testDb);
            expect(single.status).toBe('mismatch');
            expect(single.expectedSaldo).toBe(125_000);
            expect(single.recordedSaldo).toBe(150_000);
            expect(single.delta).toBe(-25_000);
            expect(single.repairable).toBe(true);

            const auditBefore = await detectPostSyncSaldoDiscrepancies(testDb);
            expect(auditBefore.mismatches).toHaveLength(1);
            expect(auditBefore.unreconcilable).toHaveLength(0);

            const repairRes = await repairSaldoFromLedger([7], 'Admin Keuangan', testDb);
            expect(repairRes.repairedIds).toEqual([7]);
            expect(repairRes.skippedIds).toEqual([]);

            const fixed = await testDb.saldoSantri.get(7);
            expect(fixed?.saldo).toBe(125_000);

            const logs = await testDb.auditLogs.toArray();
            expect(logs).toHaveLength(1);
            expect(logs[0].table_name).toBe('saldoSantri');
            expect(logs[0].old_data).toEqual(expect.objectContaining({ saldo: 150_000 }));
            expect(logs[0].new_data).toEqual(expect.objectContaining({ saldo: 125_000, repairedFromLedger: true }));

            const auditAfter = await detectPostSyncSaldoDiscrepancies(testDb);
            expect(auditAfter.mismatches).toHaveLength(0);
        });

        it('menandai rantai terputus atau saldo non-nol tanpa transaksi sebagai cannot_reconcile & TIDAK pernah auto-repair', async () => {
            const testDb = await newDb('saldo_broken');
            // Kasus 1: saldo awal ada tanpa transaksi sama sekali
            await testDb.saldoSantri.put({ santriId: 88, saldo: 300_000, lastModified: 1000, deleted: false });

            // Kasus 2: rantai transaksi putus (tx #2 pra-saldo 90.000 padahal tx #1 saldoSetelah 50.000)
            await testDb.saldoSantri.put({ santriId: 89, saldo: 110_000, lastModified: 2000, deleted: false });
            await testDb.transaksiSaldo.bulkPut([
                {
                    id: 11,
                    santriId: 89,
                    jenis: 'Deposit',
                    jumlah: 50_000,
                    tanggal: '2026-05-01T08:00:00.000Z',
                    keterangan: 'Topup 1',
                    saldoSetelah: 50_000,
                    lastModified: 1000,
                    deleted: false,
                },
                {
                    id: 12,
                    santriId: 89,
                    jenis: 'Deposit',
                    jumlah: 20_000,
                    tanggal: '2026-05-02T08:00:00.000Z',
                    keterangan: 'Topup loncat',
                    saldoSetelah: 110_000, // pra = 90.000 (tidak pernah ada state 90.000)
                    lastModified: 2000,
                    deleted: false,
                },
            ]);

            const report = await detectPostSyncSaldoDiscrepancies(testDb);
            expect(report.mismatches).toHaveLength(0);
            expect(report.unreconcilable.map((r) => r.santriId)).toEqual([88, 89]);
            expect(report.unreconcilable.every((r) => r.repairable === false)).toBe(true);

            // Upaya paksa memanggil repairSaldoFromLedger harus melewatkan keduanya
            const repairRes = await repairSaldoFromLedger([88, 89], 'Admin', testDb);
            expect(repairRes.repairedIds).toEqual([]);
            expect(repairRes.skippedIds).toEqual([88, 89]);
            expect((await testDb.saldoSantri.get(88))?.saldo).toBe(300_000);
            expect((await testDb.saldoSantri.get(89))?.saldo).toBe(110_000);
        });
    });

    describe('detectKoperasiStokDiscrepancies', () => {
        it('mendeteksi selisih stok total, selisih varian, dan mengabaikan Transfer gudang terhadap total stok', async () => {
            const testDb = await newDb('stok_audit');

            const products: ProdukKoperasi[] = [
                {
                    id: 1,
                    barcode: 'BRG-01',
                    nama: 'Sarung Tenun',
                    kategori: 'Sandang',
                    stok: 15, // seharusnya 12 (20 - 5 penjualan - 3 penjualan; transfer 4 tidak ubah total)
                    satuan: 'pcs',
                    hargaBeli: 40000,
                    hargaJual: 55000,
                    lastModified: 3000,
                    deleted: false,
                },
                {
                    id: 2,
                    barcode: 'BRG-02',
                    nama: 'Kopyah',
                    kategori: 'Sandang',
                    stok: 10,
                    satuan: 'pcs',
                    hargaBeli: 20000,
                    hargaJual: 30000,
                    hasVarian: true,
                    varian: [
                        { nama: 'No 6', stok: 4 },
                        { nama: 'No 7', stok: 4 }, // jumlah varian 8 != stok produk 10
                    ],
                    lastModified: 3000,
                    deleted: false,
                },
            ];

            const history: RiwayatStok[] = [
                {
                    id: 1,
                    produkId: 1,
                    tanggal: '2026-05-01T08:00:00.000Z',
                    tipe: 'Masuk',
                    jumlah: 20,
                    stokAwal: 0,
                    stokAkhir: 20,
                    keterangan: 'Pembelian awal',
                    operator: 'admin',
                    lastModified: 1000,
                    deleted: false,
                },
                {
                    id: 2,
                    produkId: 1,
                    tanggal: '2026-05-02T09:00:00.000Z',
                    tipe: 'Penjualan',
                    jumlah: 5,
                    stokAwal: 20,
                    stokAkhir: 15,
                    keterangan: 'POS 1',
                    operator: 'kasir',
                    lastModified: 2000,
                    deleted: false,
                },
                {
                    id: 3,
                    produkId: 1,
                    tanggal: '2026-05-02T09:01:00.000Z',
                    tipe: 'Penjualan',
                    jumlah: 3,
                    stokAwal: 20,
                    stokAkhir: 17,
                    keterangan: 'POS 2 konkuren',
                    operator: 'kasir',
                    lastModified: 2500,
                    deleted: false,
                },
                {
                    id: 4,
                    produkId: 1,
                    tanggal: '2026-05-03T10:00:00.000Z',
                    tipe: 'Transfer',
                    jumlah: 4,
                    stokAwal: 15,
                    stokAkhir: 15,
                    keterangan: 'Pindah rak',
                    operator: 'admin',
                    lastModified: 3000,
                    deleted: false,
                },
            ];

            await testDb.produkKoperasi.bulkPut(products);
            await testDb.riwayatStok.bulkPut(history);

            const res = await detectKoperasiStokDiscrepancies(testDb);
            expect(res.checkedCount).toBe(2);
            expect(res.discrepancies).toHaveLength(2);

            const sarung = res.discrepancies.find((d) => d.produkId === 1)!;
            expect(sarung.status).toBe('mismatch');
            expect(sarung.recordedStok).toBe(15);
            expect(sarung.expectedStok).toBe(12);

            const kopyah = res.discrepancies.find((d) => d.produkId === 2)!;
            expect(kopyah.variantIssues.length).toBeGreaterThan(0);
            expect(kopyah.variantIssues[0].expectedStok).toBe(8);
        });

        it('Butir A: autoReconcilePostSyncLedger TIDAK mengubah stok otomatis; perbaikan hanya lewat repairStokFromLedger dengan audit log', async () => {
            const testDb = await newDb('stok_confirm_repair');

            // 1. Produk tunggal mismatch (stok dicatat 20, riwayat menyatakan 12)
            // 2. Produk varian ganda (varian > 1) -> tidak boleh diperbaiki
            // 3. Produk riwayat tidak konsisten / rantai putus (negatif / cannot reconcile)
            const products: ProdukKoperasi[] = [
                {
                    id: 10,
                    barcode: 'BRG-10',
                    nama: 'Minyak Goreng',
                    kategori: 'Sembako',
                    stok: 20,
                    satuan: 'botol',
                    hargaBeli: 14000,
                    hargaJual: 16000,
                    lastModified: 3000,
                    deleted: false,
                },
                {
                    id: 20,
                    barcode: 'BRG-20',
                    nama: 'Baju Koko Multi Varian',
                    kategori: 'Sandang',
                    stok: 15,
                    satuan: 'pcs',
                    hargaBeli: 50000,
                    hargaJual: 75000,
                    hasVarian: true,
                    varian: [
                        { nama: 'M', stok: 5 },
                        { nama: 'L', stok: 5 },
                    ], // varian total 10 != stok 15
                    lastModified: 3000,
                    deleted: false,
                },
            ];

            const history: RiwayatStok[] = [
                {
                    id: 101,
                    produkId: 10,
                    tanggal: '2026-05-01T08:00:00.000Z',
                    tipe: 'Masuk',
                    jumlah: 15,
                    stokAwal: 0,
                    stokAkhir: 15,
                    keterangan: 'Kulakan awal',
                    operator: 'admin',
                    lastModified: 1000,
                    deleted: false,
                },
                {
                    id: 102,
                    produkId: 10,
                    tanggal: '2026-05-02T09:00:00.000Z',
                    tipe: 'Penjualan',
                    jumlah: 3,
                    stokAwal: 15,
                    stokAkhir: 12,
                    keterangan: 'Kasir',
                    operator: 'kasir',
                    lastModified: 2000,
                    deleted: false,
                },
            ];

            await testDb.produkKoperasi.bulkPut(products);
            await testDb.riwayatStok.bulkPut(history);

            // A1: Jalankan autoReconcilePostSyncLedger -> STOK TIDAK BERUBAH otomatis
            await autoReconcilePostSyncLedger(testDb, 'System Auto-Sync');
            const p10Before = await testDb.produkKoperasi.get(10);
            expect(p10Before?.stok).toBe(20); // Tetap 20, tidak tertimpa diam-diam!

            const auditBefore = await testDb.auditLogs.toArray();
            expect(auditBefore.filter((a) => a.table_name === 'produkKoperasi')).toHaveLength(0);

            // A2 & A3: Perbaikan stok HANYA lewat repairStokFromLedger dengan konfirmasi
            // Coba perbaiki ID 10 (konsisten) dan ID 20 (varian ganda)
            const repairResult = await repairStokFromLedger([10, 20], 'Admin Koperasi', testDb);
            expect(repairResult.repairedIds).toEqual([10]);
            expect(repairResult.skippedIds).toEqual([20]); // Varian ganda ditolak/dilewati

            const p10After = await testDb.produkKoperasi.get(10);
            expect(p10After?.stok).toBe(12); // Berhasil diperbaiki ke 12

            const p20After = await testDb.produkKoperasi.get(20);
            expect(p20After?.stok).toBe(15); // Tidak disentuh

            // Memeriksa audit log tercatat rapi
            const auditLogs = await testDb.auditLogs.toArray();
            const stokLogs = auditLogs.filter((a) => a.table_name === 'produkKoperasi');
            expect(stokLogs).toHaveLength(1);
            expect(stokLogs[0].changed_by).toBe('Admin Koperasi');
            expect(stokLogs[0].old_data).toEqual(expect.objectContaining({ stok: 20 }));
            expect(stokLogs[0].new_data).toEqual(expect.objectContaining({ stok: 12, repairedFromRiwayatStok: true }));
        });
    });

    describe('healthCheckService Masa Tenggang Tombstone 30 Hari (Bagian 4.2)', () => {
        it('melindungi tombstone berumur < 30 hari dan hanya mengosongkan permanen tombstone >= 30 hari', async () => {
            const now = Date.now();
            const fiveDaysAgo = now - 5 * 24 * 60 * 60 * 1000;
            const fortyDaysAgo = now - 40 * 24 * 60 * 60 * 1000;

            await db.santri.bulkPut([
                { id: 1, nis: '1', namaLengkap: 'Baru Dihapus', deleted: true, lastModified: fiveDaysAgo } as any,
                { id: 2, nis: '2', namaLengkap: 'Lama Dihapus', deleted: true, lastModified: fortyDaysAgo } as any,
            ]);
            await db.digitalAssets.bulkPut([
                {
                    id: 'ttd_recent',
                    type: 'ttd',
                    namaPemilik: 'Baru',
                    jabatan: 'Mudir',
                    base64Image: 'data:image/png;base64,AA==',
                    deleted: true,
                    lastModified: fiveDaysAgo,
                },
                {
                    id: 'ttd_old',
                    type: 'ttd',
                    namaPemilik: 'Lama',
                    jabatan: 'Mudir',
                    base64Image: 'data:image/png;base64,AA==',
                    deleted: true,
                    lastModified: fortyDaysAgo,
                },
            ]);

            const checks = await runFullHealthCheck();
            const trashCheck = checks.find((c) => c.category === 'Optimasi & Sampah Database');
            expect(trashCheck).toBeDefined();
            expect(trashCheck?.status).toBe('ok');
            expect(trashCheck?.message).toMatch(/2 Tombstone Terhapus/i);
            expect(trashCheck?.details).toMatch(/2 tombstone < 30 hari tetap dilindungi/i);
            expect(typeof trashCheck?.action).toBe('function');

            // Jalankan aksi pembersihan
            await trashCheck!.action!();

            // Tombstone baru (< 30 hari) WAJIB masih ada
            expect(await db.santri.get(1)).toBeDefined();
            expect(await db.digitalAssets.get('ttd_recent')).toBeDefined();

            // Tombstone tua (> 30 hari) sudah dibersihkan permanen
            expect(await db.santri.get(2)).toBeUndefined();
            expect(await db.digitalAssets.get('ttd_old')).toBeUndefined();
        });
    });
});
