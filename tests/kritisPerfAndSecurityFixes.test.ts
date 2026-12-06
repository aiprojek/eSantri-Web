import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { initialSettings } from '../data/mock';
import { buildFirebaseRoleUser, computeDeterministicNegativeUserId } from '../services/firebaseRoleUser';
import { AUTH_STORAGE_KEY, readStoredSession, writeStoredSession } from '../contexts/AuthContext';
import { getPendingChangesCount } from '../services/syncService';
import { pruneOldAuditLogs, setupGlobalAuditHooks, setAuditSyncMute } from '../services/logService';
import { runFullHealthCheck } from '../services/healthCheckService';

const installMemoryLocalStorage = () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
            store.set(k, String(v));
        },
        removeItem: (k: string) => {
            store.delete(k);
        },
        clear: () => {
            store.clear();
        },
    });
    return store;
};

describe('Perbaikan Kritis — Auth Session, Sync Polling, Audit Logs & Health Check', () => {
    beforeEach(async () => {
        installMemoryLocalStorage();
        setAuditSyncMute(false);
        await db.settings.clear();
        await db.santri.clear();
        await db.saldoSantri.clear();
        await db.tagihan.clear();
        await db.pembayaran.clear();
        await db.transaksiSaldo.clear();
        await db.absensi.clear();
        await db.tahfizh.clear();
        await db.kesehatanRecords.clear();
        await db.bkSessions.clear();
        await db.sirkulasi.clear();
        await db.piketSchedules.clear();
        await db.calendarEvents.clear();
        await db.raporRecords.clear();
        await db.inventaris.clear();
        await db.auditLogs.clear();
    });

    afterEach(() => {
        setAuditSyncMute(false);
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('Kritis 1.1: sesi firebase_role staff/viewer tersimpan & terbaca deterministik tanpa auto-logout', () => {
        const staffUid = 'fb-staff-uid-123';
        const staffUser = buildFirebaseRoleUser({
            uid: staffUid,
            email: 'staff@pondok.id',
            displayName: 'Ustadz Staff',
            role: 'staff',
            lastLogin: '2026-06-01T10:00:00.000Z',
        });

        expect(staffUser.id).toBe(computeDeterministicNegativeUserId(staffUid));
        expect(staffUser.id).toBeLessThan(0);
        expect(staffUser.role).toBe('staff');
        expect(staffUser.permissions.pengaturan).toBe('none');
        expect(staffUser.permissions.auditlog).toBe('none');
        expect(staffUser.permissions.santri).toBe('write');

        const viewerUser = buildFirebaseRoleUser({
            uid: 'fb-viewer-uid-456',
            email: 'viewer@pondok.id',
            displayName: 'Pengawas Viewer',
            role: 'viewer',
        });
        expect(viewerUser.role).toBe('staff');
        expect(viewerUser.permissions.santri).toBe('read');
        expect(viewerUser.permissions.keuangan).toBe('read');

        writeStoredSession(staffUser, {
            authSource: 'firebase_role',
            firebaseUid: staffUid,
            firebaseRole: 'staff',
        });

        const stored = readStoredSession();
        expect(stored).not.toBeNull();
        expect(stored?.userId).toBe(staffUser.id);
        expect(stored?.authSource).toBe('firebase_role');
        expect(stored?.firebaseUid).toBe(staffUid);
        expect(stored?.firebaseRole).toBe('staff');
        expect(stored?.email).toBe('staff@pondok.id');

        // Kompatibilitas format lama (menyimpan objek User utuh di localStorage)
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(viewerUser));
        const migrated = readStoredSession();
        expect(migrated?.userId).toBe(viewerUser.id);
        expect(migrated?.authSource).toBe('firebase_role');
        expect(migrated?.username).toBe('viewer@pondok.id');
    });

    it('Kritis 1.2: getPendingChangesCount menghitung perubahan paralel secara akurat across tabel', async () => {
        const lastSync = 1_700_000_000_000;
        await db.santri.put({
            id: 1,
            nis: '001',
            namaLengkap: 'Santri Baru',
            jenisKelamin: 'Laki-laki',
            tempatLahir: 'Solo',
            tanggalLahir: '2012-01-01',
            kewarganegaraan: 'WNI',
            alamat: { detail: 'Jl. Pondok' },
            namaAyah: 'Ayah',
            namaIbu: 'Ibu',
            jenjangId: 1,
            kelasId: 1,
            rombelId: 1,
            tanggalMasuk: '2026-01-01',
            jenisSantri: 'Mukim',
            status: 'Aktif',
            lastModified: lastSync + 5000,
        } as any);
        await db.santri.put({
            id: 2,
            nis: '002',
            namaLengkap: 'Santri Lama',
            jenisKelamin: 'Laki-laki',
            tempatLahir: 'Solo',
            tanggalLahir: '2012-01-02',
            kewarganegaraan: 'WNI',
            alamat: { detail: 'Jl. Pondok' },
            namaAyah: 'Ayah',
            namaIbu: 'Ibu',
            jenjangId: 1,
            kelasId: 1,
            rombelId: 1,
            tanggalMasuk: '2026-01-01',
            jenisSantri: 'Mukim',
            status: 'Aktif',
            lastModified: lastSync - 5000,
        } as any);
        await db.tagihan.put({
            id: 10,
            santriId: 1,
            biayaId: 1,
            deskripsi: 'SPP',
            jumlah: 150000,
            sudahDibayar: 0,
            status: 'Belum Lunas',
            bulan: 6,
            tahun: 2026,
            lastModified: lastSync + 1000,
        } as any);

        const count = await getPendingChangesCount({
            provider: 'dropbox',
            lastPushAt: lastSync,
            lastSync: new Date(lastSync).toISOString(),
        } as any);
        expect(count).toBe(2);
    });

    it('Kritis 1.3: pruneOldAuditLogs memangkas log tua/berlebih namun mempertahankan whatsapp_logs, dan micro-batching Dexie hook bekerja', async () => {
        const now = Date.now();
        const oldIso = new Date(now - 120 * 86400000).toISOString();
        const recentIso1 = new Date(now - 2 * 86400000).toISOString();
        const recentIso2 = new Date(now - 1 * 86400000).toISOString();
        const recentIso3 = new Date(now - 1000).toISOString();

        await db.auditLogs.bulkPut([
            {
                id: 'old-audit-1',
                table_name: 'santri',
                operation: 'UPDATE',
                record_id: '1',
                old_data: null,
                new_data: null,
                changed_by: 'admin',
                created_at: oldIso,
                lastModified: now - 120 * 86400000,
            },
            {
                id: 'old-wa-1',
                table_name: 'whatsapp_logs',
                operation: 'INSERT',
                record_id: 'wa-1',
                old_data: null,
                new_data: null,
                changed_by: 'admin',
                created_at: oldIso,
                lastModified: now - 120 * 86400000,
            },
            {
                id: 'recent-audit-1',
                table_name: 'santri',
                operation: 'INSERT',
                record_id: '2',
                old_data: null,
                new_data: null,
                changed_by: 'admin',
                created_at: recentIso1,
                lastModified: now - 2 * 86400000,
            },
            {
                id: 'recent-audit-2',
                table_name: 'tagihan',
                operation: 'INSERT',
                record_id: '3',
                old_data: null,
                new_data: null,
                changed_by: 'admin',
                created_at: recentIso2,
                lastModified: now - 1 * 86400000,
            },
            {
                id: 'recent-audit-3',
                table_name: 'pembayaran',
                operation: 'INSERT',
                record_id: '4',
                old_data: null,
                new_data: null,
                changed_by: 'admin',
                created_at: recentIso3,
                lastModified: now - 1000,
            },
        ]);

        const pruned = await pruneOldAuditLogs({ maxAgeDays: 90, maxRecords: 2 });
        expect(pruned).toBe(2); // old-audit-1 (expired) + recent-audit-1 (over maxRecords=2)

        const remainingIds = (await db.auditLogs.toArray()).map((l) => l.id).sort();
        expect(remainingIds).toEqual(['old-wa-1', 'recent-audit-2', 'recent-audit-3']);

        // Pastikan setupGlobalAuditHooks mencatat bulkPut dalam satu batch tanpa duplikasi no-op lastModified
        await db.auditLogs.clear();
        setupGlobalAuditHooks();
        await db.santri.bulkPut([
            {
                id: 501,
                nis: '501',
                namaLengkap: 'Batch Satu',
                jenisKelamin: 'Laki-laki',
                tempatLahir: 'Solo',
                tanggalLahir: '2012-01-01',
                kewarganegaraan: 'WNI',
                alamat: { detail: 'Jl. 1' },
                namaAyah: 'A',
                namaIbu: 'I',
                jenjangId: 1,
                kelasId: 1,
                rombelId: 1,
                tanggalMasuk: '2026-01-01',
                jenisSantri: 'Mukim',
                status: 'Aktif',
            } as any,
            {
                id: 502,
                nis: '502',
                namaLengkap: 'Batch Dua',
                jenisKelamin: 'Laki-laki',
                tempatLahir: 'Solo',
                tanggalLahir: '2012-01-01',
                kewarganegaraan: 'WNI',
                alamat: { detail: 'Jl. 2' },
                namaAyah: 'A',
                namaIbu: 'I',
                jenjangId: 1,
                kelasId: 1,
                rombelId: 1,
                tanggalMasuk: '2026-01-01',
                jenisSantri: 'Mukim',
                status: 'Aktif',
            } as any,
        ]);

        await new Promise((r) => setTimeout(r, 160));
        const autoLogs = await db.auditLogs.toArray();
        expect(autoLogs.length).toBe(2);

        // Update hanya lastModified -> tidak memicu audit log baru
        await db.auditLogs.clear();
        await db.santri.update(501, { lastModified: Date.now() + 9999 });
        await new Promise((r) => setTimeout(r, 150));
        expect(await db.auditLogs.count()).toBe(0);
    });

    it('Kritis 1.4: runFullHealthCheck mengabaikan record soft-deleted & pembersihan yatim memakai tombstone deleted=true', async () => {
        await db.settings.put({ ...initialSettings, id: 1 } as any);

        // Santri 1 aktif & punya saldo; Santri 2 soft-deleted
        await db.santri.bulkPut([
            {
                id: 1,
                nis: '001',
                namaLengkap: 'Aktif',
                jenisKelamin: 'Laki-laki',
                tempatLahir: 'Solo',
                tanggalLahir: '2012-01-01',
                kewarganegaraan: 'WNI',
                alamat: { detail: 'A' },
                namaAyah: 'A',
                namaIbu: 'I',
                jenjangId: 1,
                kelasId: 1,
                rombelId: 1,
                tanggalMasuk: '2026-01-01',
                jenisSantri: 'Mukim',
                status: 'Aktif',
            } as any,
            {
                id: 2,
                nis: '002',
                namaLengkap: 'Terhapus',
                jenisKelamin: 'Laki-laki',
                tempatLahir: 'Solo',
                tanggalLahir: '2012-01-01',
                kewarganegaraan: 'WNI',
                alamat: { detail: 'B' },
                namaAyah: 'A',
                namaIbu: 'I',
                jenjangId: 1,
                kelasId: 1,
                rombelId: 1,
                tanggalMasuk: '2026-01-01',
                jenisSantri: 'Mukim',
                status: 'Aktif',
                deleted: true,
            } as any,
        ]);
        await db.saldoSantri.put({ santriId: 1, saldo: 50000, lastModified: 1000 });

        // Tagihan 100 mengacu santri 2 (orphan aktif); Tagihan 101 sudah deleted:true (harus diabaikan)
        await db.tagihan.bulkPut([
            {
                id: 100,
                santriId: 2,
                biayaId: 1,
                deskripsi: 'Tagihan Yatim Aktif',
                jumlah: 100000,
                sudahDibayar: 0,
                status: 'Belum Lunas',
                bulan: 6,
                tahun: 2026,
                lastModified: 1000,
            } as any,
            {
                id: 101,
                santriId: 999,
                biayaId: 1,
                deskripsi: 'Tagihan Sudah Tombstone',
                jumlah: 100000,
                sudahDibayar: 0,
                status: 'Belum Lunas',
                bulan: 6,
                tahun: 2026,
                deleted: true,
                lastModified: 1000,
            } as any,
        ]);

        const checks = await runFullHealthCheck();
        const tagihanCheck = checks.find((c) => c.message.includes('Tagihan Yatim'));
        expect(tagihanCheck).toBeDefined();
        expect(tagihanCheck?.message).toContain('1 tagihan'); // Tagihan 101 yang sudah deleted:true tidak dihitung
        expect(checks.find((c) => c.category === 'Integritas Relasi Santri')?.status).toBe('ok'); // Santri 2 yang deleted tidak diminta saldo

        await tagihanCheck!.action!();

        const cleanedTagihan = await db.tagihan.get(100);
        expect(cleanedTagihan).toBeDefined(); // TIDAK hard-deleted!
        expect(cleanedTagihan?.deleted).toBe(true);
        expect((cleanedTagihan?.lastModified ?? 0)).toBeGreaterThan(1000);
    });
});
