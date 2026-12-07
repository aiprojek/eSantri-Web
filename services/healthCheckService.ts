
import { db } from '../db';
import { isFirebaseClientConfigReady } from '../firebaseApp';

export interface HealthCheckResult {
    category: string;
    status: 'ok' | 'warning' | 'error';
    message: string;
    details?: string;
    actionLabel?: string;
    action?: () => Promise<void>;
}

export const runFullHealthCheck = async (): Promise<HealthCheckResult[]> => {
    const results: HealthCheckResult[] = [];

    // Master Santri IDs (active only)
    const santriList = (await db.santri.toArray()).filter(s => !s.deleted);
    const allSantriIds = new Set(santriList.map(s => s.id));
    const settings = (await db.settings.toArray())[0];

    // 1. Data Integrity: Santri & Saldo (1-to-1)
    const activeSaldos = (await db.saldoSantri.toArray()).filter(s => !s.deleted);
    const saldoCount = activeSaldos.length;
    const existingSaldoIds = new Set(activeSaldos.map(s => s.santriId));
    const missingSaldoIds = santriList.filter(s => !existingSaldoIds.has(s.id)).map(s => s.id);

    if (missingSaldoIds.length > 0) {
        results.push({
            category: 'Integritas Relasi Santri',
            status: 'warning',
            message: `Ketimpangan Saldo: ${missingSaldoIds.length} santri belum memiliki buku saldo.`,
            details: `Ada ${santriList.length} santri terdaftar namun baru ${saldoCount} data saldo. Saldo awal Rp 0 akan otomatis dibuatkan.`,
            actionLabel: 'Buat Saldo Awal',
            action: async () => {
                const now = Date.now();
                const newSaldos = missingSaldoIds.map(id => ({
                    santriId: id,
                    saldo: 0,
                    deleted: false,
                    lastModified: now
                }));
                await db.saldoSantri.bulkPut(newSaldos);
            }
        });
    } else {
        results.push({
            category: 'Integritas Relasi Santri',
            status: 'ok',
            message: `Relasi Santri & Saldo Sempurna (100% dari ${santriList.length} santri terhubung).`
        });
    }

    // 2. Data Integrity: Tagihan Tanpa Santri (Orphaned Tagihan)
    const tagihanList = (await db.tagihan.toArray()).filter(t => !t.deleted);
    const orphanedTagihan = tagihanList.filter(t => !allSantriIds.has(t.santriId));
    if (orphanedTagihan.length > 0) {
        results.push({
            category: 'Integritas Keuangan',
            status: 'warning',
            message: `Tagihan Yatim: Ditemukan ${orphanedTagihan.length} tagihan merujuk santri yang sudah dihapus.`,
            details: `Tagihan tanpa induk santri dapat merusak rekapitulasi tunggakan dan laporan kas masuk.`,
            actionLabel: 'Bersihkan Tagihan Yatim',
            action: async () => {
                const now = Date.now();
                await db.tagihan.bulkPut(orphanedTagihan.map(t => ({ ...t, deleted: true, lastModified: now })));
            }
        });
    } else {
        results.push({
            category: 'Integritas Keuangan',
            status: 'ok',
            message: `Seluruh Tagihan (${tagihanList.length} data) valid dan terhubung ke santri aktif.`
        });
    }

    // 3. Data Integrity: Pembayaran Tanpa Santri
    const pembayaranList = (await db.pembayaran.toArray()).filter(p => !p.deleted);
    const orphanedPembayaran = pembayaranList.filter(p => !allSantriIds.has(p.santriId));
    if (orphanedPembayaran.length > 0) {
        results.push({
            category: 'Integritas Keuangan',
            status: 'warning',
            message: `Pembayaran Yatim: Ditemukan ${orphanedPembayaran.length} pembayaran tanpa santri aktif.`,
            details: `Catatan pembayaran ini merujuk ke ID santri yang sudah tidak ada.`,
            actionLabel: 'Bersihkan Pembayaran Yatim',
            action: async () => {
                const now = Date.now();
                await db.pembayaran.bulkPut(orphanedPembayaran.map(p => ({ ...p, deleted: true, lastModified: now })));
            }
        });
    } else {
        results.push({
            category: 'Integritas Keuangan',
            status: 'ok',
            message: `Seluruh Catatan Pembayaran (${pembayaranList.length} data) terhubung ke santri valid.`
        });
    }

    // 4. Data Integrity: Transaksi Saldo Tabungan Tanpa Santri
    const transaksiSantri = (await db.transaksiSaldo.toArray()).filter(t => !t.deleted);
    const orphanedTransaksi = transaksiSantri.filter(t => !allSantriIds.has(t.santriId));
    if (orphanedTransaksi.length > 0) {
        results.push({
            category: 'Integritas Keuangan',
            status: 'warning',
            message: `Mutasi Saldo Yatim: Ditemukan ${orphanedTransaksi.length} mutasi saldo tanpa santri.`,
            details: `Data riwayat tabungan tidak bertuan dapat menyebabkan selisih saldo agregat.`,
            actionLabel: 'Bersihkan Mutasi Yatim',
            action: async () => {
                const now = Date.now();
                await db.transaksiSaldo.bulkPut(orphanedTransaksi.map(t => ({ ...t, deleted: true, lastModified: now })));
            }
        });
    } else {
        results.push({
            category: 'Integritas Keuangan',
            status: 'ok',
            message: `Mutasi Saldo Tabungan (${transaksiSantri.length} transaksi) bersih dan terhubung.`
        });
    }

    // 5. Data Integrity: Akademik & Catatan Harian (Absensi, Tahfizh, Kesehatan, BK, Rapor)
    const [rawAbsensi, rawTahfizh, rawKesehatan, rawBk, rawSirkulasi] = await Promise.all([
        db.absensi.toArray(),
        db.tahfizh.toArray(),
        db.kesehatanRecords.toArray(),
        db.bkSessions.toArray(),
        db.sirkulasi.toArray()
    ]);

    const absensiList = rawAbsensi.filter(a => !a.deleted);
    const tahfizhList = rawTahfizh.filter(t => !t.deleted);
    const kesehatanList = rawKesehatan.filter(k => !k.deleted);
    const bkList = rawBk.filter(b => !b.deleted);
    const sirkulasiList = rawSirkulasi.filter(s => !s.deleted);

    const orphanAbsensiRows = absensiList.filter(a => !allSantriIds.has(a.santriId));
    const orphanTahfizhRows = tahfizhList.filter(t => !allSantriIds.has(t.santriId));
    const orphanKesehatanRows = kesehatanList.filter(k => !allSantriIds.has(k.santriId));
    const orphanBkRows = bkList.filter(b => !allSantriIds.has(b.santriId));
    const orphanSirkulasiRows = sirkulasiList.filter(s => !allSantriIds.has(s.santriId));

    const orphanAbsensi = orphanAbsensiRows.length;
    const orphanTahfizh = orphanTahfizhRows.length;
    const orphanKesehatan = orphanKesehatanRows.length;
    const orphanBk = orphanBkRows.length;
    const orphanSirkulasi = orphanSirkulasiRows.length;
    const totalAcademicOrphans = orphanAbsensi + orphanTahfizh + orphanKesehatan + orphanBk + orphanSirkulasi;

    if (totalAcademicOrphans > 0) {
        results.push({
            category: 'Integritas Akademik & Santri',
            status: 'warning',
            message: `Catatan Santri Yatim: Ditemukan ${totalAcademicOrphans} catatan tak bertuan.`,
            details: `Rincian: Absensi (${orphanAbsensi}), Tahfizh (${orphanTahfizh}), Kesehatan (${orphanKesehatan}), BK (${orphanBk}), Sirkulasi Buku (${orphanSirkulasi}).`,
            actionLabel: 'Bersihkan Catatan Yatim',
            action: async () => {
                const now = Date.now();
                if (orphanAbsensi > 0) {
                    await db.absensi.bulkPut(orphanAbsensiRows.map(a => ({ ...a, deleted: true, lastModified: now })));
                }
                if (orphanTahfizh > 0) {
                    await db.tahfizh.bulkPut(orphanTahfizhRows.map(t => ({ ...t, deleted: true, lastModified: now })));
                }
                if (orphanKesehatan > 0) {
                    await db.kesehatanRecords.bulkPut(orphanKesehatanRows.map(k => ({ ...k, deleted: true, lastModified: now })));
                }
                if (orphanBk > 0) {
                    await db.bkSessions.bulkPut(orphanBkRows.map(b => ({ ...b, deleted: true, lastModified: now })));
                }
                if (orphanSirkulasi > 0) {
                    await db.sirkulasi.bulkPut(orphanSirkulasiRows.map(s => ({ ...s, deleted: true, lastModified: now })));
                }
            }
        });
    } else {
        results.push({
            category: 'Integritas Akademik & Santri',
            status: 'ok',
            message: 'Semua rekam jejak santri (Absensi, Tahfizh, Kesehatan, BK, Perpustakaan) valid.'
        });
    }

    // 6. Master Data Settings vs Santri Reference (Jenjang, Kelas, Rombel, Kamar)
    if (settings) {
        const validKamarIds = new Set((settings.kamar || []).map(k => k.id));
        const santriInvalidKamar = santriList.filter(s => s.kamarId && !validKamarIds.has(s.kamarId));

        if (santriInvalidKamar.length > 0) {
            results.push({
                category: 'Master Data Pondok',
                status: 'warning',
                message: `Asrama/Kamar Kadaluarsa: Ada ${santriInvalidKamar.length} santri di kamar yang sudah dihapus.`,
                details: `Santri masih mencantumkan kamar lama. Tindakan ini akan mengosongkan ID kamar agar siap ditempatkan ulang.`,
                actionLabel: 'Reset Kamar Santri',
                action: async () => {
                    const now = Date.now();
                    for (const s of santriInvalidKamar) {
                        await db.santri.update(s.id, { kamarId: undefined, lastModified: now });
                    }
                }
            });
        } else {
            results.push({
                category: 'Master Data Pondok',
                status: 'ok',
                message: 'Pemetaan Kamar & Asrama seluruh santri valid.'
            });
        }
    }

    // 7. Jadwal Piket Ibadah & Kalender
    const piketList = (await db.piketSchedules.toArray()).filter(p => !p.deleted);
    const calendarList = (await db.calendarEvents.toArray()).filter(c => !c.deleted);
    const invalidPiketCount = piketList.filter(p => {
        if (!p.tanggal || !p.sholat) return true;
        const muadzinValid = !p.muadzinSantriId || allSantriIds.has(p.muadzinSantriId);
        const imamValid = !p.imamSantriId || allSantriIds.has(p.imamSantriId);
        return !muadzinValid || !imamValid;
    }).length;

    if (invalidPiketCount > 0) {
        results.push({
            category: 'Kalender & Piket Ibadah',
            status: 'warning',
            message: `Jadwal Piket: Ditemukan ${invalidPiketCount} jadwal dengan petugas tidak aktif.`,
            details: 'Petugas muadzin atau imam merujuk ke santri yang sudah tidak aktif / dihapus.',
            actionLabel: 'Bersihkan Petugas Non-Aktif',
            action: async () => {
                const now = Date.now();
                for (const p of piketList) {
                    let updated = false;
                    const mods: any = { lastModified: now };
                    if (p.muadzinSantriId && !allSantriIds.has(p.muadzinSantriId)) {
                        mods.muadzinSantriId = undefined;
                        updated = true;
                    }
                    if (p.imamSantriId && !allSantriIds.has(p.imamSantriId)) {
                        mods.imamSantriId = undefined;
                        updated = true;
                    }
                    if (updated && p.id) {
                        await db.piketSchedules.update(p.id, mods);
                    }
                }
            }
        });
    } else {
        results.push({
            category: 'Kalender & Piket Ibadah',
            status: 'ok',
            message: `Data Kalender (${calendarList.length} agenda) & Piket Ibadah (${piketList.length} jadwal) konsisten.`
        });
    }

    // 8. Akademik Rapor: Orphan Rapor Records
    const allRapor = await db.raporRecords.filter(r => !r.deleted).toArray();
    const orphanRapor = allRapor.filter(r => !allSantriIds.has(r.santriId));

    if (orphanRapor.length > 0) {
        results.push({
            category: 'Akademik & Rapor',
            status: 'warning',
            message: `Ditemukan ${orphanRapor.length} Rapor Yatim`,
            details: 'Beberapa catatan nilai rapor merujuk ke santri yang sudah tidak ada di database.',
            actionLabel: 'Bersihkan Rapor Yatim',
            action: async () => {
                const now = Date.now();
                await db.raporRecords.bulkPut(orphanRapor.map(r => ({ ...r, deleted: true, lastModified: now })));
            }
        });
    } else {
        results.push({
            category: 'Akademik & Rapor',
            status: 'ok',
            message: `Data Rapor (${allRapor.length} dokumen) konsisten dan terhubung ke santri valid.`
        });
    }

    // 10. Sarpras & Inventaris: Validasi Kuantitas & Lokasi
    const allInventaris = await db.inventaris.filter(i => !i.deleted).toArray();
    const invalidInventaris = allInventaris.filter(i => (typeof i.jumlah === 'number' && i.jumlah < 0) || !i.nama?.trim());

    if (invalidInventaris.length > 0) {
        results.push({
            category: 'Sarpras & Inventaris',
            status: 'warning',
            message: `Ditemukan ${invalidInventaris.length} Aset Inventaris Tidak Valid`,
            details: 'Terdapat data inventaris dengan jumlah negatif atau nama aset kosong.',
            actionLabel: 'Normalisasi Inventaris',
            action: async () => {
                const now = Date.now();
                await db.inventaris.bulkPut(invalidInventaris.map(item => ({
                    ...item,
                    nama: item.nama?.trim() || 'Aset Tanpa Nama',
                    jumlah: Math.max(0, Number(item.jumlah) || 0),
                    lastModified: now
                })));
            }
        });
    } else {
        results.push({
            category: 'Sarpras & Inventaris',
            status: 'ok',
            message: `Data Inventaris (${allInventaris.length} item aset) valid dan terstruktur.`
        });
    }

    // 11. Sampah Database (Soft-Deleted Records) dengan masa tenggang 30 hari
    const TOMBSTONE_GRACE_MS = 30 * 24 * 60 * 60 * 1000;
    const purgeCutoff = Date.now() - TOMBSTONE_GRACE_MS;
    const purgeableTables = [
        'santri', 'tagihan', 'pembayaran', 'saldoSantri', 'transaksiSaldo', 'transaksiKas',
        'absensi', 'tahfizh', 'raporRecords', 'inventaris', 'calendarEvents', 'piketSchedules',
        'arsipSurat', 'digitalAssets', 'produkKoperasi', 'riwayatStok',
    ] as const;
    let eligibleTombstones = 0;
    let protectedRecentTombstones = 0;
    for (const tbl of purgeableTables) {
        if ((db as any)[tbl]) {
            const deletedRows = await (db as any)[tbl].filter((r: any) => r.deleted === true).toArray();
            for (const row of deletedRows) {
                if (typeof row.lastModified === 'number' && row.lastModified > 0 && row.lastModified < purgeCutoff) {
                    eligibleTombstones++;
                } else {
                    protectedRecentTombstones++;
                }
            }
        }
    }

    if (eligibleTombstones > 0) {
        results.push({
            category: 'Optimasi & Sampah Database',
            status: eligibleTombstones > 100 ? 'warning' : 'ok',
            message: `Terdapat ${eligibleTombstones} Tombstone Terhapus (> 30 Hari) Siap Dibersihkan`,
            details: `Tombstone berusia > 30 hari aman dibersihkan jika seluruh perangkat sudah sinkron.${protectedRecentTombstones > 0 ? ` (${protectedRecentTombstones} tombstone < 30 hari tetap dilindungi agar sinkronisasi offline perangkat lain tetap akurat.)` : ''}`,
            actionLabel: 'Bersihkan Tombstone > 30 Hari',
            action: async () => {
                const cutoff = Date.now() - TOMBSTONE_GRACE_MS;
                for (const tbl of purgeableTables) {
                    if ((db as any)[tbl]) {
                        const oldDeletedKeys = await (db as any)[tbl]
                            .filter((r: any) => r.deleted === true && typeof r.lastModified === 'number' && r.lastModified > 0 && r.lastModified < cutoff)
                            .primaryKeys();
                        if (oldDeletedKeys.length > 0) {
                            await (db as any)[tbl].bulkDelete(oldDeletedKeys);
                        }
                    }
                }
            }
        });
    } else if (protectedRecentTombstones > 0) {
        results.push({
            category: 'Optimasi & Sampah Database',
            status: 'ok',
            message: `${protectedRecentTombstones} Tombstone Terhapus Baru (< 30 Hari) Sedang Dilindungi`,
            details: 'Penanda hapus disimpan selama 30 hari agar perangkat yang lama offline tetap menerima status penghapusan saat sinkronisasi.'
        });
    } else {
        results.push({
            category: 'Optimasi & Sampah Database',
            status: 'ok',
            message: 'Database lokal bebas dari tumpukan sampah record terhapus.'
        });
    }

    // 12. Indexing: lastModified check across all syncable tables
    const tablesToCheck = ['santri', 'transaksiSaldo', 'transaksiKas', 'absensi', 'tahfizh', 'tagihan', 'pembayaran', 'piketSchedules', 'calendarEvents', 'inventaris'] as const;
    let tablesMissingIndex: typeof tablesToCheck[number][] = [];
    
    for (const table of tablesToCheck) {
        const sample = await (db as any)[table].limit(50).toArray();
        const missing = sample.some((r: any) => !r.lastModified);
        if (missing) tablesMissingIndex.push(table);
    }

    if (tablesMissingIndex.length > 0) {
        results.push({
            category: 'Kinerja Cloud Sync',
            status: 'warning',
            message: `Index Sinkronisasi Tidak Lengkap (${tablesMissingIndex.length} tabel)`,
            details: 'Beberapa record lama belum memiliki timestamp sinkronisasi. Re-index akan melengkapi timestamp untuk sinkronisasi cloud.',
            actionLabel: 'Re-Index Data',
            action: async () => {
                const now = Date.now();
                for (const table of tablesMissingIndex) {
                    await (db as any)[table].toCollection().modify((obj: any) => {
                        if (!obj.lastModified) obj.lastModified = now;
                    });
                }
            }
        });
    } else {
        results.push({
            category: 'Kinerja Cloud Sync',
            status: 'ok',
            message: 'Index Sinkronisasi (lastModified) Lengkap pada semua tabel utama.'
        });
    }

    // 9. Cloud Configuration Status
    if (isFirebaseClientConfigReady) {
        const pairedTenant = settings?.cloudSyncConfig?.firebasePairedTenantId;
        results.push({
            category: 'Konektivitas Cloud',
            status: 'ok',
            message: 'Konfigurasi Firebase Firestore Siap.',
            details: pairedTenant 
                ? `Perangkat terhubung dengan Tenant ID: ${pairedTenant}. Sinkronisasi multi-perangkat aktif.`
                : 'Firebase siap digunakan. Anda dapat melakukan pairing atau sinkronisasi data antar perangkat.'
        });
    } else {
        results.push({
            category: 'Konektivitas Cloud',
            status: 'warning',
            message: 'Konfigurasi Firebase belum terpasang penuh.',
            details: 'Aplikasi berjalan dalam mode Database Lokal Mandiri (IndexedDB offline-first).'
        });
    }

    // 10. Browser Storage Quota
    if (navigator.storage && navigator.storage.estimate) {
        const estimate = await navigator.storage.estimate();
        const usage = estimate.usage || 0;
        const quota = estimate.quota || 1;
        const percent = (usage / quota) * 100;

        if (percent > 80) {
            results.push({
                category: 'Penyimpanan Lokal Browser',
                status: 'error',
                message: `Kapasitas Browser Hampir Penuh (${percent.toFixed(1)}%)`,
                details: 'Segera lakukan backup data ke file JSON atau sinkronkan ke cloud.'
            });
        } else {
            results.push({
                category: 'Penyimpanan Lokal Browser',
                status: 'ok',
                message: `Penyimpanan Aman (Terpakai: ${(usage / 1024 / 1024).toFixed(1)} MB dari ${(quota / 1024 / 1024 / 1024).toFixed(1)} GB).`
            });
        }
    }

    return results;
};

