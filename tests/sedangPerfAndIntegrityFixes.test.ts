import 'fake-indexeddb/auto';
import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { TransaksiKas } from '../types';
import { resolveSantriWaPhone } from '../utils/formatters';
import { buildSantriByJenjangBreakdown } from '../utils/dashboardStats';
import { calculateKasSaldoUpTo, recalculateKasSaldoChronological } from '../services/kasLedgerService';
import { getDashboardAnalytics } from '../services/analyticsService';

const readRepoFile = (relPath: string): string =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

describe('Perbaikan Sedang — Kinerja Map/Batch, Saldo Kas Kronologis & Hygiene Listener', () => {
    beforeEach(async () => {
        await db.transaksiKas.clear();
        await db.kesehatanRecords.clear();
        await db.tahfizh.clear();
        await db.santri.clear();
    });

    it('Sedang 1: buildSantriByJenjangBreakdown mengelompokkan jenjang/kelas/rombel dalam satu lintasan Map O(N)', () => {
        const settingsMock = {
            jenjang: [
                { id: 1, nama: 'MTs', kode: 'MTS' },
                { id: 2, nama: 'MA', kode: 'MA' },
            ],
            kelas: [
                { id: 10, jenjangId: 1, nama: 'Kelas 7' },
                { id: 20, jenjangId: 2, nama: 'Kelas 10' },
            ],
            rombel: [
                { id: 100, kelasId: 10, nama: '7A' },
                { id: 101, kelasId: 10, nama: '7B' },
                { id: 200, kelasId: 20, nama: '10A' },
            ],
        } as any;

        const statusData = [
            { name: 'Aktif' as const, count: 0, percentage: 0, color: 'text-teal-500' },
            { name: 'Lulus' as const, count: 0, percentage: 0, color: 'text-blue-500' },
        ];

        const santriList = [
            { id: 1, jenjangId: 1, kelasId: 10, rombelId: 100, jenisKelamin: 'Laki-laki', status: 'Aktif' },
            { id: 2, jenjangId: 1, kelasId: 10, rombelId: 100, jenisKelamin: 'Perempuan', status: 'Aktif' },
            { id: 3, jenjangId: '1', kelasId: '10', rombelId: '101', jenisKelamin: 'Perempuan', status: 'Lulus' },
            { id: 4, jenjangId: 2, kelasId: 20, rombelId: 200, jenisKelamin: 'Laki-laki', status: 'Aktif' },
        ] as any[];

        const result = buildSantriByJenjangBreakdown(settingsMock, santriList, statusData);
        expect(result).toHaveLength(2);

        const mts = result[0];
        expect(mts.total).toBe(3);
        expect(mts.putra).toBe(1);
        expect(mts.putri).toBe(2);
        expect(mts.statuses.find((s) => s.name === 'Aktif')?.count).toBe(2);
        expect(mts.statuses.find((s) => s.name === 'Lulus')?.count).toBe(1);
        expect(mts.kelasBreakdown[0].rombels.find((r) => r.id === 100)).toEqual({
            id: 100,
            nama: '7A',
            total: 2,
            putra: 1,
            putri: 1,
        });
        expect(mts.kelasBreakdown[0].rombels.find((r) => r.id === 101)?.total).toBe(1);

        const ma = result[1];
        expect(ma.total).toBe(1);
        expect(ma.putra).toBe(1);
        expect(ma.putri).toBe(0);
    });

    it('Sedang 2: recalculateKasSaldoChronological memperbaiki saldoSetelah pada sisipan backdated, edit & hapus', async () => {
        await db.transaksiKas.bulkPut([
            {
                id: 1,
                tanggal: '2026-06-01T08:00:00.000Z',
                jenis: 'Pemasukan',
                kategori: 'Infaq',
                deskripsi: 'Awal',
                jumlah: 100000,
                saldoSetelah: 100000,
                penanggungJawab: 'A',
                deleted: false,
                lastModified: 1000,
            },
            {
                id: 2,
                tanggal: '2026-06-05T08:00:00.000Z',
                jenis: 'Pengeluaran',
                kategori: 'Belanja',
                deskripsi: 'Tanggal 5',
                jumlah: 20000,
                saldoSetelah: 80000,
                penanggungJawab: 'A',
                deleted: false,
                lastModified: 1000,
            },
            {
                id: 99,
                tanggal: '2026-06-02T08:00:00.000Z',
                jenis: 'Pengeluaran',
                kategori: 'Batal',
                deskripsi: 'Soft Deleted',
                jumlah: 500000,
                saldoSetelah: -400000,
                penanggungJawab: 'A',
                deleted: true,
                lastModified: 1000,
            },
        ] as TransaksiKas[]);

        // Sisipkan transaksi backdated di tanggal 3 Juni
        await db.transaksiKas.put({
            id: 3,
            tanggal: '2026-06-03T08:00:00.000Z',
            jenis: 'Pemasukan',
            kategori: 'SPP',
            deskripsi: 'Backdated tgl 3',
            jumlah: 50000,
            saldoSetelah: 0, // sengaja stale sebelum rekalkulasi
            penanggungJawab: 'B',
            deleted: false,
            lastModified: 2000,
        } as TransaksiKas);

        const changedCount = await recalculateKasSaldoChronological(db.transaksiKas, 3000);
        expect(changedCount).toBe(2); // row id=3 (0->150000) dan row id=2 (80000->130000); row id=1 & deleted id=99 tidak tersentuh

        const row1 = await db.transaksiKas.get(1);
        const row3 = await db.transaksiKas.get(3);
        const row2 = await db.transaksiKas.get(2);
        const deletedRow = await db.transaksiKas.get(99);

        expect(row1?.saldoSetelah).toBe(100000);
        expect(row1?.lastModified).toBe(1000); // tidak ditulis ulang
        expect(row3?.saldoSetelah).toBe(150000);
        expect(row2?.saldoSetelah).toBe(130000);
        expect(deletedRow?.saldoSetelah).toBe(-400000);

        const cutoffBalance = await calculateKasSaldoUpTo(db.transaksiKas, '2026-06-03T23:59:59.000Z');
        expect(cutoffBalance).toBe(150000);
    });

    it('Sedang 3: resolveSantriWaPhone menangani field telepon modern maupun noHp legacy', () => {
        expect(resolveSantriWaPhone({ teleponWali: ' 0812345 ', noHpAyah: '08999' })).toBe('0812345');
        expect(resolveSantriWaPhone({ teleponWali: '  ', noHpWali: '0811111' })).toBe('0811111');
        expect(resolveSantriWaPhone({ noHpAyah: '0822222', teleponIbu: '0833333' })).toBe('0822222');
        expect(resolveSantriWaPhone({ noHp: '0855555' })).toBe('0855555');
        expect(resolveSantriWaPhone(null)).toBe('');
    });

    it('Sedang 4: getDashboardAnalytics menghitung cashflow 6 bulan dalam single-range query & menghormati opsi privasi', async () => {
        const nowIso = new Date().toISOString();
        await db.transaksiKas.bulkPut([
            {
                id: 1,
                tanggal: nowIso,
                jenis: 'Pemasukan',
                kategori: 'SPP',
                deskripsi: 'Masuk',
                jumlah: 300000,
                saldoSetelah: 300000,
                penanggungJawab: 'Admin',
                deleted: false,
                lastModified: Date.now(),
            },
            {
                id: 2,
                tanggal: nowIso,
                jenis: 'Pengeluaran',
                kategori: 'Dapur',
                deskripsi: 'Keluar',
                jumlah: 75000,
                saldoSetelah: 225000,
                penanggungJawab: 'Admin',
                deleted: false,
                lastModified: Date.now(),
            },
            {
                id: 3,
                tanggal: nowIso,
                jenis: 'Pemasukan',
                kategori: 'Hapus',
                deskripsi: 'Soft deleted',
                jumlah: 999999,
                saldoSetelah: 0,
                penanggungJawab: 'Admin',
                deleted: true,
                lastModified: Date.now(),
            },
        ] as TransaksiKas[]);

        const withCashflow = await getDashboardAnalytics({ includeCashflow: true });
        expect(withCashflow.cashflow).toHaveLength(6);
        const latestMonth = withCashflow.cashflow[5];
        expect(latestMonth.income).toBe(300000);
        expect(latestMonth.expense).toBe(75000);

        const withoutCashflow = await getDashboardAnalytics({ includeCashflow: false });
        expect(withoutCashflow.cashflow).toEqual([]);
    });

    it('Sedang 5: Guard statis untuk listener cleanup SW, hooks filter, dan batch FinanceContext', () => {
        const appSrc = readRepoFile('App.tsx');
        expect(appSrc).toContain("document.removeEventListener('visibilitychange', onVisibilityChange);");
        expect(appSrc).toContain("window.removeEventListener('focus', onWindowFocus);");
        expect(appSrc).toContain('if (intervalId) clearInterval(intervalId);');

        const filterSrc = readRepoFile('hooks/useSantriFilter.ts');
        const optionsFn = filterSrc.slice(filterSrc.indexOf('getAvailableOptions'));
        expect(optionsFn).not.toContain('useMemo(');

        const financeCtxSrc = readRepoFile('contexts/FinanceContext.tsx');
        expect(financeCtxSrc).toContain('db.tagihan.bulkGet(data.tagihanIds)');
        expect(financeCtxSrc).toContain('db.pembayaran.bulkGet(pembayaranIds)');
        expect(financeCtxSrc).toContain('recalculateKasSaldoChronological(db.transaksiKas');
    });
});
