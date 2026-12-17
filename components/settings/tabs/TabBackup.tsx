
import React, { useRef, useState, useEffect } from 'react';
import { PondokSettings, BackupFrequency } from '../../../types';
import { useAppContext } from '../../../AppContext';
import { db } from '../../../db';
import { formatBytes } from '../../../utils/formatters';
import { SectionCard } from '../../common/SectionCard';
import {
    CURRENT_PERMISSION_VERSION,
    type PermissionMigrationItem,
} from '../../../services/permissionMigrationService';
import {
    decryptBackupPayload,
    isEncryptedBackupEnvelope,
    type EncryptedBackupEnvelope,
} from '../../../utils/encryptedBackup';
import {
    canAccessSantriBerkas,
    deleteOrphanSantriBerkas,
    exportBerkasBackupZip,
    getBerkasStorageStats,
    inspectBerkasBackupZip,
    restoreBerkasBackupZip,
    type BerkasStorageStats,
} from '../../../services/santriBerkasService';
import { buildStandardExportFileName } from '../../../utils/exportFileName';
import { mergePortalConfig } from '../../../services/portalGasService';
import { setAuditSyncMute } from '../../../services/logService';
import { sanitizeRestoredBackupTableRows } from '../../../utils/sanitizeBackup';
import { loadSyncService } from '../../../utils/lazyCloudServices';

interface TabBackupProps {
    localSettings: PondokSettings;
    setLocalSettings: React.Dispatch<React.SetStateAction<PondokSettings>>;
}

type BackupPayload = Record<string, unknown>;

const RESTORE_TABLE_CONFIG: Array<{ key: string; label: string; table: any; aliases?: string[] }> = [
    { key: 'settings', label: 'Pengaturan', table: db.settings, aliases: ['config'] },
    { key: 'santri', label: 'Santri', table: db.santri },
    { key: 'tagihan', label: 'Tagihan', table: db.tagihan },
    { key: 'pembayaran', label: 'Pembayaran', table: db.pembayaran },
    { key: 'saldoSantri', label: 'Saldo Santri', table: db.saldoSantri },
    { key: 'transaksiSaldo', label: 'Transaksi Saldo', table: db.transaksiSaldo },
    { key: 'transaksiKas', label: 'Buku Kas', table: db.transaksiKas },
    { key: 'chartOfAccounts', label: 'Chart of Accounts', table: db.chartOfAccounts, aliases: ['coa'] },
    { key: 'suratTemplates', label: 'Template Surat', table: db.suratTemplates },
    { key: 'arsipSurat', label: 'Arsip Surat', table: db.arsipSurat },
    { key: 'pendaftar', label: 'Pendaftar PSB', table: db.pendaftar },
    { key: 'auditLogs', label: 'Audit Log', table: db.auditLogs },
    { key: 'users', label: 'User', table: db.users },
    { key: 'syncHistory', label: 'Riwayat Sync', table: db.syncHistory },
    { key: 'raporRecords', label: 'Rapor', table: db.raporRecords },
    { key: 'absensi', label: 'Absensi', table: db.absensi },
    { key: 'jurnalMengajar', label: 'Jurnal Mengajar', table: db.jurnalMengajar },
    { key: 'tahfizh', label: 'Tahfizh', table: db.tahfizh },
    { key: 'inventaris', label: 'Inventaris', table: db.inventaris },
    { key: 'calendarEvents', label: 'Kalender', table: db.calendarEvents },
    { key: 'buku', label: 'Buku Perpustakaan', table: db.buku },
    { key: 'sirkulasi', label: 'Sirkulasi Perpustakaan', table: db.sirkulasi },
    { key: 'obat', label: 'Data Obat', table: db.obat },
    { key: 'kesehatanRecords', label: 'Kesehatan', table: db.kesehatanRecords },
    { key: 'bkSessions', label: 'BK (Bimbingan Konseling)', table: db.bkSessions, aliases: ['bimbinganKonseling', 'konseling', 'bk', 'bk_sessions', 'bkSessions'] },
    { key: 'bukuTamu', label: 'Buku Tamu', table: db.bukuTamu },
    { key: 'jadwalPelajaran', label: 'Jadwal Pelajaran', table: db.jadwalPelajaran },
    { key: 'arsipJadwal', label: 'Arsip Jadwal', table: db.arsipJadwal },
    { key: 'jadwalUjian', label: 'Jadwal Ujian', table: db.jadwalUjian },
    { key: 'payrollRecords', label: 'Payroll', table: db.payrollRecords },
    { key: 'piketSchedules', label: 'Piket', table: db.piketSchedules },
    { key: 'produkKoperasi', label: 'Produk Koperasi', table: db.produkKoperasi },
    { key: 'transaksiKoperasi', label: 'Transaksi Koperasi', table: db.transaksiKoperasi },
    { key: 'riwayatStok', label: 'Riwayat Stok', table: db.riwayatStok },
    { key: 'keuanganKoperasi', label: 'Keuangan Koperasi', table: db.keuanganKoperasi },
    { key: 'pendingOrders', label: 'Pending Order', table: db.pendingOrders },
    { key: 'diskon', label: 'Diskon', table: db.diskon },
    { key: 'suppliers', label: 'Supplier', table: db.suppliers },
    { key: 'pembayaranHutang', label: 'Pembayaran Hutang', table: db.pembayaranHutang },
    { key: 'warehouses', label: 'Gudang', table: db.warehouses },
    { key: 'stockTransfers', label: 'Transfer Stok', table: db.stockTransfers },
    { key: 'digitalAssets', label: 'Aset Digital', table: db.digitalAssets },
];

const getArrayFromBackup = (payload: BackupPayload, key: string, aliases: string[] = []): unknown[] | null => {
    const candidates = [key, ...aliases];
    for (const candidate of candidates) {
        const value = payload[candidate];
        if (Array.isArray(value)) return value;
    }
    return null;
};

const HealthDashboard: React.FC = () => {
    const { currentUser, showConfirmation, showToast, showAlert } = useAppContext();
    const canManageBerkas = canAccessSantriBerkas(currentUser);
    const [stats, setStats] = useState<{
        dbStatus: 'OK' | 'NOT';
        checkTime: string;
        used: number;
        quota: number;
        isPersisted: boolean | null;
        berkasStats: BerkasStorageStats;
        counts: Record<string, number>;
    } | null>(null);
    const [isCleaningOrphans, setIsCleaningOrphans] = useState(false);

    const refreshHealth = async () => {
        try {
            const dbStatus = db.isOpen() ? 'OK' : 'NOT';

            let used = 0;
            let quota = 10240 * 1024 * 1024; // Default fallback 10GB
            let isPersisted: boolean | null = null;
            if (navigator.storage) {
                if (navigator.storage.estimate) {
                    const estimate = await navigator.storage.estimate();
                    used = estimate.usage || 0;
                    quota = estimate.quota || quota;
                }
                if (navigator.storage.persisted) {
                    isPersisted = await navigator.storage.persisted().catch(() => null);
                }
            }

            const berkasStats = await getBerkasStorageStats();

            const counts = {
                'Santri': await db.santri.filter(s => !s.deleted).count(),
                'Keuangan (Kas)': await db.transaksiKas.filter(k => !k.deleted).count(),
                'Tagihan': await db.tagihan.filter(t => !t.deleted).count(),
                'Pembayaran': await db.pembayaran.filter(p => !p.deleted).count(),
                'Pendaftar (PSB)': await db.pendaftar.filter(p => !p.deleted).count(),
                'Lampiran Offline': berkasStats.storedRows,
                'Rapor': await db.raporRecords.count(),
                'Absensi': await db.absensi.count(),
                'Konseling (BK)': await db.bkSessions.count(),
                'Buku Tamu': await db.bukuTamu.count(),
                'Arsip Surat': await db.arsipSurat.filter(a => !a.deleted).count(),
                'Tahfizh': await db.tahfizh.count(),
                'Inventaris': await db.inventaris.filter(i => !i.deleted).count(),
                'Koleksi Buku': await db.buku.filter(b => !b.deleted).count(),
                'Sirkulasi Perpus': await db.sirkulasi.count(),
                'Audit Logs': await db.auditLogs.count(),
            };

            setStats({
                dbStatus,
                checkTime: new Date().toLocaleString(),
                used,
                quota,
                isPersisted,
                berkasStats,
                counts
            });
        } catch (err) {
            console.error("Failed to fetch health stats", err);
        }
    };

    useEffect(() => {
        refreshHealth();
    }, []);

    const handleRequestPersist = async () => {
        try {
            if (!navigator.storage?.persist) {
                showToast('Peramban tidak mendukung navigator.storage.persist().', 'info');
                return;
            }
            const granted = await navigator.storage.persist();
            showToast(
                granted
                    ? 'Penyimpanan persisten diaktifkan oleh peramban.'
                    : 'Peramban belum mengizinkan mode persisten otomatis.',
                granted ? 'success' : 'info'
            );
            await refreshHealth();
        } catch {
            showToast('Gagal meminta izin penyimpanan persisten.', 'error');
        }
    };

    const handleCleanOrphanBerkas = () => {
        if (!canManageBerkas || !stats || stats.berkasStats.orphanCount === 0) return;
        showConfirmation(
            'Hapus Berkas Yatim Lokal?',
            `Ditemukan ${stats.berkasStats.orphanCount} berkas lampiran yatim (${formatBytes(stats.berkasStats.orphanBytes)}) yang santri/pendaftarnya sudah tidak ada atau terhapus akibat pemulihan JSON / sinkronisasi. Hapus berkas yatim tersebut secara permanen dari perangkat ini?`,
            async () => {
                setIsCleaningOrphans(true);
                try {
                    const res = await deleteOrphanSantriBerkas(currentUser);
                    showToast(`${res.deletedCount} berkas yatim dihapus (${formatBytes(res.freedBytes)} dibebaskan).`, 'success');
                    await refreshHealth();
                } catch (err: any) {
                    showAlert('Gagal Menghapus Berkas Yatim', err?.message || 'Terjadi kesalahan.');
                } finally {
                    setIsCleaningOrphans(false);
                }
            },
            { confirmText: 'Ya, Hapus Berkas Yatim', confirmColor: 'red' }
        );
    };

    if (!stats) return <div className="animate-pulse bg-gray-100 h-40 rounded-lg"></div>;

    const usageRatio = stats.quota > 0 ? stats.used / stats.quota : 0;
    const usagePercent = Math.min(Math.round(usageRatio * 100), 100);
    const isNearFull = usageRatio >= 0.8;
    const isCritical = usageRatio >= 0.9;

    return (
        <div className="mb-6 rounded-xl border border-app-border bg-app-subtle p-4 space-y-4">
            <div className="flex justify-between items-center">
                <h3 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-slate-700">
                    <i className="bi bi-heart-pulse text-red-500"></i> Dashboard Kesehatan Penyimpanan Lokal
                </h3>
                <button onClick={refreshHealth} className="text-xs font-semibold text-blue-600 hover:underline">
                    <i className="bi bi-arrow-clockwise"></i> Refresh
                </button>
            </div>

            {isNearFull && (
                <div className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${isCritical ? 'bg-red-50 border-red-300 text-red-900' : 'bg-amber-50 border-amber-300 text-amber-900'}`}>
                    <i className={`bi bi-exclamation-triangle-fill mt-0.5 shrink-0 ${isCritical ? 'text-red-600' : 'text-amber-600'}`}></i>
                    <div>
                        <div className="font-bold">
                            {isCritical ? 'Kuota Penyimpanan Peramban Hampir Penuh Kritis!' : 'Peringatan: Kuota Penyimpanan Hampir Penuh'}
                        </div>
                        <p className="mt-0.5">
                            Terpakai {usagePercent}% ({formatBytes(stats.used)} dari {formatBytes(stats.quota)}). Pertimbangkan mencadangkan berkas (ZIP), membersihkan berkas yatim, atau menghapus berkas santri yang sudah lulus.
                        </p>
                    </div>
                </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2.5">
                    <div className="flex items-center gap-2 text-sm">
                        <span className={stats.dbStatus === 'OK' ? 'text-green-600 font-semibold' : 'text-red-600 font-semibold'}>
                            {stats.dbStatus === 'OK' ? '✔' : '✘'} Database: {stats.dbStatus} (IndexedDB Mounted)
                        </span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-gray-600">
                        <span>🕒 Waktu Cek: {stats.checkTime}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`px-2 py-0.5 rounded-full font-semibold border ${stats.isPersisted ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-100 text-slate-700 border-slate-300'}`}>
                            {stats.isPersisted === true ? '✔ Penyimpanan Persisten Aktif' : stats.isPersisted === false ? 'Penyimpanan Standar (Non-persisten)' : 'Status Persisten Tidak Diketahui'}
                        </span>
                        {stats.isPersisted === false && (
                            <button
                                type="button"
                                onClick={handleRequestPersist}
                                className="text-xs font-semibold text-blue-700 hover:underline"
                            >
                                Aktifkan Mode Persisten
                            </button>
                        )}
                    </div>
                    <div className="pt-1">
                        <div className="flex justify-between mb-1">
                            <span className="text-xs font-medium text-gray-700 flex items-center gap-1">
                                💾 Storage Browser ({usagePercent}%)
                            </span>
                            <span className="text-xs text-gray-600 font-mono">
                                {formatBytes(stats.used)} / {formatBytes(stats.quota)}
                            </span>
                        </div>
                        <div className="w-full bg-gray-200 rounded-full h-2 overflow-hidden">
                            <div
                                className={`h-2 rounded-full ${isCritical ? 'bg-red-600' : isNearFull ? 'bg-amber-500' : 'bg-blue-600'}`}
                                style={{ width: `${usagePercent}%` }}
                            ></div>
                        </div>
                        <div className="mt-1.5 text-[11px] text-slate-600">
                            Ukuran lampiran santri/PSB lokal: <strong>{formatBytes(stats.berkasStats.totalBytes)}</strong> ({stats.berkasStats.storedRows} berkas tersimpan dari {stats.berkasStats.totalRows} entri).
                        </div>
                    </div>

                    {canManageBerkas && stats.berkasStats.orphanCount > 0 && (
                        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                                <div className="font-bold flex items-center gap-1">
                                    <i className="bi bi-folder-x text-amber-700"></i>
                                    Berkas Yatim Terdeteksi: {stats.berkasStats.orphanCount} berkas ({formatBytes(stats.berkasStats.orphanBytes)})
                                </div>
                                <div className="text-[11px] text-amber-800">
                                    Rujukan santri/pendaftar tidak lagi aktif (misal setelah pulihkan JSON atau sinkronisasi hapus).
                                </div>
                            </div>
                            <button
                                type="button"
                                disabled={isCleaningOrphans}
                                onClick={handleCleanOrphanBerkas}
                                className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold shrink-0 disabled:opacity-50"
                            >
                                {isCleaningOrphans ? 'Menghapus...' : 'Hapus Berkas Yatim'}
                            </button>
                        </div>
                    )}
                </div>

                <div className="bg-white p-3 rounded border border-gray-200">
                    <h4 className="text-xs font-bold text-gray-500 mb-2 border-b pb-1">TOTAL RECORD</h4>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                        {Object.entries(stats.counts).map(([label, count]) => (
                            <div key={label} className="flex justify-between text-[11px]">
                                <span className="text-gray-600">{label}:</span>
                                <span className="font-bold text-gray-800">{count.toLocaleString()}</span>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
};

export const TabBackup: React.FC<TabBackupProps> = ({ localSettings, setLocalSettings }) => {
    const { currentUser, downloadBackup, showConfirmation, showToast, showAlert, onDeleteSampleData, onResetToSampleData, isSampleDataDetected } = useAppContext();
    const canManageBerkas = canAccessSantriBerkas(currentUser);
    const [isResetting, setIsResetting] = useState(false);
    const [isDeletingSample, setIsDeletingSample] = useState(false);
    const restoreInputRef = useRef<HTMLInputElement>(null);
    // Optional encrypted backup state
    const [encryptBackup, setEncryptBackup] = useState(false);
    const [backupPassword, setBackupPassword] = useState('');
    const [backupPasswordConfirm, setBackupPasswordConfirm] = useState('');
    const [isDownloadingBackup, setIsDownloadingBackup] = useState(false);
    // Encrypted restore modal state
    const [pendingEncryptedEnvelope, setPendingEncryptedEnvelope] = useState<EncryptedBackupEnvelope | null>(null);
    const [restorePassword, setRestorePassword] = useState('');
    const [isDecryptingRestore, setIsDecryptingRestore] = useState(false);
    // Separate berkas ZIP backup & restore state (Butir 3.7)
    const berkasRestoreInputRef = useRef<HTMLInputElement>(null);
    const [encryptBerkasZip, setEncryptBerkasZip] = useState(false);
    const [berkasZipPassword, setBerkasZipPassword] = useState('');
    const [berkasZipPasswordConfirm, setBerkasZipPasswordConfirm] = useState('');
    const [isExportingBerkasZip, setIsExportingBerkasZip] = useState(false);
    const [isRestoringBerkasZip, setIsRestoringBerkasZip] = useState(false);
    const [berkasZipProgress, setBerkasZipProgress] = useState<{ processed: number; total: number } | null>(null);
    const [pendingEncryptedBerkasZip, setPendingEncryptedBerkasZip] = useState<{
        file: File;
        entryCount: number;
        createdAt: string;
    } | null>(null);
    const [berkasZipRestorePassword, setBerkasZipRestorePassword] = useState('');
    const [isRestoringCleanMaster, setIsRestoringCleanMaster] = useState(false);

    const handleRestoreCleanMaster = async () => {
        setIsRestoringCleanMaster(true);
        try {
            const resp = await fetch('/cadangan_esantri_al_ittiba.json');
            if (!resp.ok) {
                throw new Error('Gagal memuat berkas cadangan Al-Ittiba dari server.');
            }
            const data = await resp.json();
            proceedWithParsedBackup(data);
        } catch (err: any) {
            console.error('Failed to load clean master backup:', err);
            showToast(err?.message || 'Gagal memulihkan database Al-Ittiba.', 'error');
        } finally {
            setIsRestoringCleanMaster(false);
        }
    };

    const handleBackupConfigChange = (frequency: BackupFrequency) => {
        setLocalSettings(prev => ({
            ...prev,
            backupConfig: {
                ...prev.backupConfig,
                frequency
            }
        }));
    };

    const handleDeleteSampleData = () => {
        showConfirmation(
            'Hapus Seluruh Data Sampel?',
            'Tindakan ini akan mengosongkan data santri simulasi, tagihan, kas, absensi, dan mutaba\'ah agar aplikasi bersih dan siap diisi data riil pondok Anda. Pengaturan dasar pondok akan dipertahankan. Lanjutkan?',
            async () => {
                setIsDeletingSample(true);
                try {
                    await onDeleteSampleData();
                    showToast('Data sampel berhasil dibersihkan! Aplikasi siap diisi data pondok asli.', 'success');
                    setTimeout(() => window.location.reload(), 1200);
                } catch (error) {
                    console.error('Failed to delete sample data:', error);
                    showToast('Gagal menghapus data sampel.', 'error');
                } finally {
                    setIsDeletingSample(false);
                }
            },
            { confirmText: 'Ya, Bersihkan Data Sampel', confirmColor: 'red' }
        );
    };

    const handleResetToSampleData = () => {
        showConfirmation(
            'Kembalikan ke Data Awal / Sampel Bawaan?',
            'PERINGATAN: Tindakan ini akan MENGHAPUS SEMUA DATA saat ini (termasuk seluruh berkas lampiran lokal santri/PSB yang tersimpan di perangkat) dan MEMULIHKAN KEMBALI data simulasi bawaan aplikasi (Pondok Pesantren Al-Ikhlas, santri contoh, kelas, dan akun demo). Sangat disarankan membuat cadangan data JSON dan Cadangan Berkas (ZIP) terlebih dahulu sebelum melanjutkan. Apakah Anda yakin?',
            async () => {
                setIsResetting(true);
                try {
                    await onResetToSampleData();
                    showToast('Database berhasil di-reset ke data awal sampel! Memuat ulang aplikasi...', 'success');
                    setTimeout(() => window.location.reload(), 1500);
                } catch (error) {
                    console.error('Failed to reset database:', error);
                    showToast('Gagal mereset database ke data awal.', 'error');
                } finally {
                    setIsResetting(false);
                }
            },
            { confirmText: 'Ya, Reset ke Data Awal', confirmColor: 'red' }
        );
    };

    const handleDownloadBackupClick = async () => {
        if (encryptBackup) {
            if (backupPassword.length < 6) {
                showToast('Password enkripsi cadangan minimal 6 karakter.', 'error');
                return;
            }
            if (backupPassword !== backupPasswordConfirm) {
                showToast('Konfirmasi password enkripsi tidak cocok.', 'error');
                return;
            }
            setIsDownloadingBackup(true);
            try {
                await downloadBackup({ password: backupPassword });
                setBackupPassword('');
                setBackupPasswordConfirm('');
                showToast('Cadangan terenkripsi (AES-GCM) berhasil diunduh.', 'success');
            } catch (err) {
                showToast((err as Error)?.message || 'Gagal membuat cadangan terenkripsi.', 'error');
            } finally {
                setIsDownloadingBackup(false);
            }
            return;
        }
        setIsDownloadingBackup(true);
        try {
            await downloadBackup();
            showToast('Cadangan JSON berhasil diunduh.', 'success');
        } catch (err) {
            showToast((err as Error)?.message || 'Gagal membuat file cadangan.', 'error');
        } finally {
            setIsDownloadingBackup(false);
        }
    };

    const proceedWithParsedBackup = (data: unknown) => {
        if (!data || typeof data !== 'object') {
            throw new Error('File cadangan tidak valid atau rusak.');
        }

        const payload = data as BackupPayload;
        const restorePlan: Array<(typeof RESTORE_TABLE_CONFIG)[number] & { rows: unknown[] }> = [];
        for (const cfg of RESTORE_TABLE_CONFIG) {
            const rows = getArrayFromBackup(payload, cfg.key, cfg.aliases);
            if (rows) {
                restorePlan.push({ ...cfg, rows });
            }
        }

        if (restorePlan.length === 0) {
            throw new Error('Tidak ada tabel backup yang dikenali. Pastikan file berasal dari eSantri.');
        }

        const backupSettingsArr = getArrayFromBackup(payload, 'settings', ['config']) as Array<Partial<PondokSettings>> | null;
        const incomingE2ee = backupSettingsArr?.[0]?.e2eeConfig;
        const currentE2ee = localSettings.e2eeConfig;
        let e2eeWarning = '';
        if (currentE2ee?.enabled) {
            if (!incomingE2ee?.enabled) {
                e2eeWarning = `\n\nPERINGATAN KUNCI E2EE: Enkripsi E2EE saat ini AKTIF (Key ID: ${currentE2ee.keyId}), sedangkan file backup ini TIDAK mengaktifkan E2EE. Setelah restore, perangkat tidak akan membawa konfigurasi kunci aktif sehingga data cloud/formulir lama yang sudah terenkripsi tidak bisa didekripsi kecuali Anda memulihkan via File Kunci Darurat (.txt).`;
            } else if (incomingE2ee.keyId !== currentE2ee.keyId) {
                e2eeWarning = `\n\nPERINGATAN PERBEDAAN KUNCI E2EE: File backup memakai Key ID berbeda (${incomingE2ee.keyId}) dibanding kunci aktif saat ini (${currentE2ee.keyId}). Pastikan Anda memiliki password/File Kunci Darurat untuk Key ID baru maupun lama.`;
            }
        } else if (incomingE2ee?.enabled) {
            e2eeWarning = `\n\nINFO KUNCI E2EE: File backup ini membawa konfigurasi E2EE aktif (Key ID: ${incomingE2ee.keyId}). Setelah restore, masukkan Master Password E2EE yang sesuai.`;
        }
        
        const hasAdminKeysInBackup = Boolean(
            backupSettingsArr?.[0]?.psbConfig?.cloudAdminKey ||
            backupSettingsArr?.[0]?.portalConfig?.gasAdminKey ||
            backupSettingsArr?.[0]?.psbConfig?.cloudApiKey ||
            backupSettingsArr?.[0]?.cloudSyncConfig?.d1OwnerKey ||
            backupSettingsArr?.[0]?.cloudSyncConfig?.d1MemberKey ||
            backupSettingsArr?.[0]?.cloudSyncConfig?.d1ApiToken ||
            backupSettingsArr?.[0]?.cloudSyncConfig?.r2StaffKey ||
            backupSettingsArr?.[0]?.cloudSyncConfig?.r2AdminKey ||
            backupSettingsArr?.[0]?.cloudSyncConfig?.r2SecretAccessKey ||
            backupSettingsArr?.[0]?.cloudSyncConfig?.supabaseAnonKey
        );
        const adminKeyRestoreNote = !hasAdminKeysInBackup
            ? '\n\nCATATAN KUNCI ADMIN: File cadangan JSON biasa tidak menyimpan kunci rahasia admin/sync (cloudAdminKey, gasAdminKey, cloudApiKey, key/token R2/D1/Supabase). Pada perangkat baru, kunci admin perlu dimasukkan ulang (kunci lokal yang sudah ada pada perangkat ini tetap dipertahankan).'
            : '';

        showConfirmation(
            'Konfirmasi Pemulihan Data',
            `PERHATIAN: Data yang tersedia pada file backup akan menggantikan data saat ini. Lanjutkan pemulihan?${e2eeWarning}${adminKeyRestoreNote}`,
            async () => {
                try {
                    const permissionMigrationItems: PermissionMigrationItem[] = [];
                    const txTables = restorePlan.map((item) => item.table);
                    setAuditSyncMute(true);
                    try {
                        await (db as any).transaction('rw', ...txTables, async () => {
                            const existingLocalSettings = await db.settings.toArray();
                            const localSettingSnapshot = existingLocalSettings[0] || null;

                            for (const item of restorePlan) {
                                await item.table.clear();
                                if (item.rows.length === 0) continue;

                                const sanitizedRows = sanitizeRestoredBackupTableRows(item.key, item.rows, {
                                    localSettingSnapshot,
                                    mergePortalConfig,
                                    permissionMigrationItems,
                                });
                                if (sanitizedRows.length > 0) {
                                    await item.table.bulkPut(sanitizedRows);
                                }
                            }
                        });
                    } finally {
                        setTimeout(() => setAuditSyncMute(false), 120);
                    }

                    const restoredKeys = restorePlan.map((item) => item.key);
                    const restoredLabels = RESTORE_TABLE_CONFIG
                        .filter((cfg) => restoredKeys.includes(cfg.key))
                        .map((cfg) => cfg.label);
                    const skippedLabels = RESTORE_TABLE_CONFIG
                        .filter((cfg) => !restoredKeys.includes(cfg.key))
                        .map((cfg) => cfg.label);

                    showToast(`Restore berhasil untuk ${restorePlan.length} tabel. Aplikasi akan dimuat ulang.`, 'success');
                    const migrationSummary = permissionMigrationItems.length > 0
                        ? `\n\nMigrasi Permission Otomatis (${permissionMigrationItems.length} user, target v${CURRENT_PERMISSION_VERSION}):\n${permissionMigrationItems
                            .slice(0, 15)
                            .map((item) => `- ${item.username} (${item.role}): ${item.reason}`)
                            .join('\n')}${permissionMigrationItems.length > 15 ? '\n- ...dan lainnya' : ''}`
                        : '\n\nMigrasi Permission Otomatis: tidak ada user legacy yang perlu dimigrasi.';

                    showAlert(
                        'Laporan Hasil Restore',
                        `Data diperbarui (${restoredLabels.length}): ${restoredLabels.join(', ') || '-'}\n\nTidak ditemukan di file backup (${skippedLabels.length}): ${skippedLabels.join(', ') || '-'}${migrationSummary}`
                    );
                    setTimeout(() => window.location.reload(), 1500);
                } catch(dbError) {
                    console.error('Failed to restore data to DB:', dbError);
                    showToast('Gagal memulihkan data. Lihat konsol untuk detail.', 'error');
                }
            },
            { confirmText: 'Ya, Pulihkan Data', confirmColor: 'red' }
        );
    };

    const handleDecryptAndRestore = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!pendingEncryptedEnvelope) return;
        if (!restorePassword) {
            showToast('Masukkan password cadangan.', 'error');
            return;
        }
        setIsDecryptingRestore(true);
        try {
            const decrypted = await decryptBackupPayload(pendingEncryptedEnvelope, restorePassword);
            setPendingEncryptedEnvelope(null);
            setRestorePassword('');
            proceedWithParsedBackup(decrypted);
        } catch (err) {
            showToast((err as Error)?.message || 'Password salah atau file cadangan rusak.', 'error');
        } finally {
            setIsDecryptingRestore(false);
        }
    };

    const handleRestoreHandler = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const arrayBuffer = e.target?.result as ArrayBuffer;
                let data: any = null;
                try {
                    const jsonString = new TextDecoder().decode(arrayBuffer);
                    data = JSON.parse(jsonString);
                } catch {
                    const { decodeSyncPayload } = await loadSyncService();
                    data = await decodeSyncPayload(arrayBuffer, { rejectPlaintext: false });
                }

                if (isEncryptedBackupEnvelope(data)) {
                    setPendingEncryptedEnvelope(data);
                    setRestorePassword('');
                    return;
                }

                proceedWithParsedBackup(data);
            } catch (parseError) {
                console.error('Failed to parse backup file:', parseError);
                showToast('Gagal membaca file cadangan atau master cloud. Pastikan file berasal dari eSantri.', 'error');
            } finally {
                if (restoreInputRef.current) {
                    restoreInputRef.current.value = '';
                }
            }
        };

        reader.onerror = () => {
            console.error('Failed to read backup file:', reader.error);
            showToast('Gagal membaca file cadangan dari perangkat. Pastikan file tidak rusak atau terlalu besar.', 'error');
            if (restoreInputRef.current) {
                restoreInputRef.current.value = '';
            }
        };

        reader.readAsArrayBuffer(file);
    };

    const handleExportBerkasZip = async () => {
        if (!canManageBerkas) return;
        if (encryptBerkasZip) {
            if (berkasZipPassword.length < 6) {
                showToast('Password enkripsi cadangan berkas minimal 6 karakter.', 'error');
                return;
            }
            if (berkasZipPassword !== berkasZipPasswordConfirm) {
                showToast('Konfirmasi password cadangan berkas tidak cocok.', 'error');
                return;
            }
        }
        setIsExportingBerkasZip(true);
        setBerkasZipProgress(null);
        try {
            const res = await exportBerkasBackupZip({
                settings: localSettings,
                currentUser,
                password: encryptBerkasZip ? berkasZipPassword : undefined,
                onProgress: (prog) => setBerkasZipProgress(prog),
            });
            if (!res.zipBlob || res.fileCount === 0) {
                const detail = res.skippedLocked > 0
                    ? `${res.skippedLocked} berkas terenkripsi E2EE terkunci. Buka Master Password E2EE terlebih dahulu sebelum membuat cadangan berkas.`
                    : res.errors[0] || 'Belum ada berkas lampiran offline yang tersimpan.';
                showAlert('Tidak Ada Berkas Dicadangkan', detail);
                return;
            }
            const url = window.URL.createObjectURL(res.zipBlob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `${buildStandardExportFileName('cadangan-berkas-santri', [res.encrypted ? 'enc' : 'zip'])}.zip`;
            link.click();
            setTimeout(() => window.URL.revokeObjectURL(url), 10000);

            if (encryptBerkasZip) {
                setBerkasZipPassword('');
                setBerkasZipPasswordConfirm('');
            }
            const warnParts: string[] = [];
            if (res.skippedLocked > 0) warnParts.push(`${res.skippedLocked} terkunci E2EE dilewati`);
            if (res.failedIntegrity > 0) warnParts.push(`${res.failedIntegrity} gagal integritas`);
            const suffix = warnParts.length > 0 ? ` (${warnParts.join(', ')})` : '';
            showToast(`Cadangan ${res.fileCount} berkas lampiran (.ZIP) berhasil diunduh${suffix}.`, 'success');
        } catch (err: any) {
            showAlert('Gagal Mencadangkan Berkas', err?.message || 'Terjadi kesalahan saat membuat cadangan berkas.');
        } finally {
            setIsExportingBerkasZip(false);
            setBerkasZipProgress(null);
        }
    };

    const runRestoreBerkasZip = async (file: File, password?: string) => {
        setIsRestoringBerkasZip(true);
        setBerkasZipProgress(null);
        try {
            const res = await restoreBerkasBackupZip(file, {
                settings: localSettings,
                currentUser,
                password,
                onProgress: (prog) => setBerkasZipProgress(prog),
            });
            setPendingEncryptedBerkasZip(null);
            setBerkasZipRestorePassword('');
            const detailErrors = res.errors.length > 0
                ? `\n\nDetail ditolak (${res.rejected}):\n- ${res.errors.slice(0, 8).join('\n- ')}${res.errors.length > 8 ? '\n- ...dan lainnya' : ''}`
                : '';
            showAlert(
                'Hasil Pemulihan Berkas (.ZIP)',
                `Total entri manifest: ${res.totalEntries}\nBerhasil dipulihkan & diverifikasi SHA-256: ${res.restored}\nDitolak (hash/MIME/korup): ${res.rejected}${detailErrors}`
            );
            showToast(`${res.restored} berkas lampiran berhasil dipulihkan.`, res.restored > 0 ? 'success' : 'info');
        } catch (err: any) {
            showAlert('Gagal Memulihkan Berkas (.ZIP)', err?.message || 'Password salah atau arsip berkas rusak.');
        } finally {
            setIsRestoringBerkasZip(false);
            setBerkasZipProgress(null);
        }
    };

    const handleBerkasZipRestoreSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (berkasRestoreInputRef.current) {
            berkasRestoreInputRef.current.value = '';
        }
        if (!file || !canManageBerkas) return;
        try {
            const meta = await inspectBerkasBackupZip(file);
            if (meta.encrypted) {
                setPendingEncryptedBerkasZip({
                    file,
                    entryCount: meta.entryCount,
                    createdAt: meta.createdAt,
                });
                setBerkasZipRestorePassword('');
                return;
            }
            showConfirmation(
                'Pulihkan Cadangan Berkas (.ZIP)?',
                `Ditemukan ${meta.entryCount} berkas dalam arsip cadangan (dibuat ${meta.createdAt ? new Date(meta.createdAt).toLocaleString('id-ID') : '-'}). Setiap file akan diverifikasi tipe MIME & checksum SHA-256 sebelum disimpan lokal${localSettings.e2eeConfig?.enabled ? ' (otomatis dienkripsi ulang dengan E2EE lokal)' : ''}. Lanjutkan?`,
                async () => {
                    await runRestoreBerkasZip(file);
                },
                { confirmText: 'Ya, Pulihkan Berkas', confirmColor: 'blue' }
            );
        } catch (err: any) {
            showAlert('File Cadangan Berkas Tidak Valid', err?.message || 'Pastikan file berasal dari fitur Cadangan Berkas (.ZIP) eSantri.');
        }
    };

    const handleEncryptedBerkasZipSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!pendingEncryptedBerkasZip) return;
        if (!berkasZipRestorePassword) {
            showToast('Masukkan password cadangan berkas.', 'error');
            return;
        }
        await runRestoreBerkasZip(pendingEncryptedBerkasZip.file, berkasZipRestorePassword);
    };

    return (
        <div className="space-y-6">
            <SectionCard
                title="Cadangkan & Pulihkan Data Lokal"
                description="Kelola backup manual, jadwal pengingat backup, dan restore data dari file JSON."
                contentClassName="space-y-6 p-6"
            >
                <HealthDashboard />

                {/* Banner Pemulihan Siap Pakai Al-Ittiba' Sumpiuh */}
                <div className="rounded-2xl border-2 border-emerald-500/40 bg-gradient-to-br from-emerald-50/90 via-white to-teal-50/70 p-5 shadow-sm space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-3">
                            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-md">
                                <i className="bi bi-patch-check-fill text-xl"></i>
                            </div>
                            <div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <h4 className="text-base font-bold text-slate-900">
                                        Pemulihan Siap Pakai: Pondok Pesantren Al Ittiba' Sumpiuh
                                    </h4>
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                        Data Bersih & Utuh (5.3 MB)
                                    </span>
                                </div>
                                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                                    Master data original Anda telah diekstrak dan dibersihkan dari tumpukan log audit (540 MB). Seluruh data lembaga, struktur akademik, guru, aset digital, dan 475 santri siap dipulihkan ke database lokal dalam 1-klik.
                                </p>
                            </div>
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100/70 text-emerald-900 font-semibold border border-emerald-200">
                            <i className="bi bi-people-fill text-emerald-700"></i> 475 Santri
                        </span>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-100/70 text-teal-900 font-semibold border border-teal-200">
                            <i className="bi bi-mortarboard-fill text-teal-700"></i> 4 Jenjang
                        </span>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-100/70 text-blue-900 font-semibold border border-blue-200">
                            <i className="bi bi-door-open-fill text-blue-700"></i> 32 Kelas & 64 Rombel
                        </span>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-100/70 text-purple-900 font-semibold border border-purple-200">
                            <i className="bi bi-person-badge-fill text-purple-700"></i> 32 Guru / Pengajar
                        </span>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-100/70 text-indigo-900 font-semibold border border-indigo-200">
                            <i className="bi bi-book-fill text-indigo-700"></i> 52 Mata Pelajaran
                        </span>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100/70 text-amber-900 font-semibold border border-amber-200">
                            <i className="bi bi-calendar-event-fill text-amber-700"></i> 44 Agenda Kalender
                        </span>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-100/70 text-rose-900 font-semibold border border-rose-200">
                            <i className="bi bi-card-image text-rose-700"></i> 3 Aset Kop & Stempel Digital
                        </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-emerald-200/60">
                        <button
                            type="button"
                            disabled={isRestoringCleanMaster}
                            onClick={handleRestoreCleanMaster}
                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-all disabled:opacity-50 cursor-pointer"
                        >
                            <i className={isRestoringCleanMaster ? 'bi bi-arrow-repeat animate-spin' : 'bi bi-lightning-charge-fill'}></i>
                            <span>{isRestoringCleanMaster ? 'Memuat dan Menerapkan Data...' : 'Pulihkan Database Al-Ittiba\' Sekarang'}</span>
                        </button>
                        <a
                            href="/cadangan_esantri_al_ittiba.json"
                            download="cadangan_esantri_al_ittiba_sumpiuh.json"
                            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-700 shadow-xs transition-all"
                        >
                            <i className="bi bi-download text-slate-500"></i>
                            <span>Unduh File Cadangan Bersih (.JSON 5.3 MB)</span>
                        </a>
                    </div>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between">
                        <div>
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-lg font-semibold text-slate-800">Cadangkan Data (Manual)</h3>
                                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                                    localSettings.backupConfig?.lastBackup
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-amber-100 text-amber-800'
                                }`}>
                                    {localSettings.backupConfig?.lastBackup
                                        ? `Terakhir: ${new Date(localSettings.backupConfig.lastBackup).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}`
                                        : 'Belum Pernah Backup'}
                                </span>
                            </div>
                            <p className="mb-4 mt-1 text-sm text-slate-600">Simpan salinan semua data santri, keuangan, akademik, sarpras, dan pengaturan ke dalam satu file JSON di komputer Anda.</p>
                            <div className="mb-4 rounded-xl border border-yellow-200 bg-yellow-50 p-3">
                                <h4 className="mb-2 text-sm font-semibold text-yellow-800">Pengingat Backup Otomatis</h4>
                                <div className="flex flex-wrap gap-2">
                                    {[{ value: 'daily', label: 'Setiap Hari' }, { value: 'weekly', label: 'Setiap Minggu' }, { value: 'never', label: 'Matikan' }].map(opt => (
                                        <label key={opt.value} className="flex cursor-pointer items-center gap-2 rounded border bg-white px-3 py-1.5 hover:bg-gray-50">
                                            <input type="radio" name="backupFreq" value={opt.value} checked={localSettings.backupConfig?.frequency === opt.value} onChange={() => handleBackupConfigChange(opt.value as any)} className="text-teal-600 focus:ring-teal-500"/>
                                            <span className="text-sm text-gray-700">{opt.label}</span>
                                        </label>
                                    ))}
                                </div>
                            </div>
                            {!encryptBackup && (
                                <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-[11px] text-amber-900 flex items-start gap-2">
                                    <i className="bi bi-shield-exclamation text-amber-600 shrink-0 mt-0.5 text-sm"></i>
                                    <span className="leading-relaxed">
                                        <strong>Catatan Keamanan Cadangan:</strong> Cadangan <code>.JSON</code> biasa (tanpa enkripsi) <strong>tidak menyertakan rahasia admin/sync</strong> (<code>cloudAdminKey</code>, <code>gasAdminKey</code>, <code>cloudApiKey</code>, key/token D1/R2/Supabase) — saat dipulihkan ke perangkat baru, <strong>kunci admin perlu dimasukkan ulang</strong>. Aktifkan enkripsi AES-GCM di bawah jika ingin menyertakan kunci secara aman.
                                        {localSettings.e2eeConfig?.enabled && ' (Data lain tetap berbentuk teks biasa untuk pemulihan darurat bila tidak dienkripsi.)'}
                                    </span>
                                </div>
                            )}
                            <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                                <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-slate-800">
                                    <input
                                        type="checkbox"
                                        checked={encryptBackup}
                                        onChange={(e) => {
                                            setEncryptBackup(e.target.checked);
                                            if (!e.target.checked) {
                                                setBackupPassword('');
                                                setBackupPasswordConfirm('');
                                            }
                                        }}
                                        className="rounded text-teal-600 focus:ring-teal-500"
                                    />
                                    <span>Enkripsi file cadangan dengan password (AES-GCM)</span>
                                </label>
                                {encryptBackup && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                        <input
                                            type="password"
                                            value={backupPassword}
                                            onChange={(e) => setBackupPassword(e.target.value)}
                                            placeholder="Password enkripsi (min. 6 karakter)"
                                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                        />
                                        <input
                                            type="password"
                                            value={backupPasswordConfirm}
                                            onChange={(e) => setBackupPasswordConfirm(e.target.value)}
                                            placeholder="Ulangi password enkripsi"
                                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                        />
                                    </div>
                                )}
                            </div>
                        </div>
                        <button
                            onClick={handleDownloadBackupClick}
                            disabled={isDownloadingBackup}
                            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 sm:w-auto"
                        >
                            <i className={encryptBackup ? 'bi bi-file-earmark-lock-fill' : 'bi bi-download'}></i>
                            <span>
                                {isDownloadingBackup
                                    ? 'Mengenkripsi...'
                                    : encryptBackup
                                        ? 'Unduh Cadangan Terenkripsi (.JSON)'
                                        : 'Unduh Cadangan Data (.JSON)'}
                            </span>
                        </button>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between">
                        <div>
                            <h3 className="text-lg font-semibold text-slate-800">Pulihkan Data (Restore JSON)</h3>
                            <p className="mb-3 mt-1 text-sm text-slate-600">Pulihkan seluruh database dari file cadangan JSON. Sistem otomatis memvalidasi struktur tabel & melakukan migrasi hak akses user lama.</p>
                            <div className="mb-4 rounded-xl border border-blue-100 bg-blue-50/70 p-3 text-xs text-blue-900 space-y-1.5">
                                <div className="font-bold flex items-center gap-1.5">
                                    <i className="bi bi-shield-lock-fill text-blue-600"></i>
                                    Proteksi Pemulihan Aman:
                                </div>
                                <p className="text-blue-800 leading-relaxed">
                                    Mendukung pemulihan 40+ tabel modul secara transaksional (Atomic Transaction). Pastikan Anda telah mengunduh cadangan terbaru sebelum melakukan pemulihan.
                                </p>
                                <p className="text-[11px] text-amber-900 bg-amber-50/80 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-relaxed">
                                    <strong>Catatan Restore:</strong> Jika memulihkan file JSON biasa (tanpa enkripsi) pada perangkat baru, kunci admin (PSB/Portal/Sync R2/D1/Supabase) perlu dimasukkan ulang setelah pemulihan.
                                </p>
                            </div>
                        </div>
                        <div>
                            <input type="file" accept=".json,.jsonl,.*" onChange={handleRestoreHandler} ref={restoreInputRef} id="restore-input" className="hidden" />
                            <label htmlFor="restore-input" className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-700 sm:w-auto"><i className="bi bi-upload"></i><span>Pilih File Cadangan / Master Cloud (.JSON)</span></label>
                        </div>
                    </div>
                </div>
            </SectionCard>

            {canManageBerkas && (
                <SectionCard
                    title="Cadangan & Pemulihan Berkas Lampiran (.ZIP Terpisah)"
                    description="Cadangan khusus lampiran offline (KK, akta, ijazah, pas foto) yang sengaja dipisahkan dari cadangan JSON dan sinkronisasi cloud."
                    contentClassName="space-y-4 p-6"
                >
                    <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-900 flex items-start gap-2">
                        <i className="bi bi-info-circle-fill text-sky-600 mt-0.5 shrink-0"></i>
                        <span className="leading-relaxed">
                            Berkas biner lampiran santri/PSB tidak pernah dimasukkan ke file <code>.JSON</code> maupun sinkronisasi cloud. Gunakan fitur ini untuk mencadangkan dan memindahkan berkas offline antar-perangkat secara aman.
                            {localSettings.e2eeConfig?.enabled && ' Saat E2EE aktif, pemulihan mewajibkan Master Password dalam keadaan terbuka agar berkas langsung terenkripsi lokal.'}
                        </span>
                    </div>

                    {berkasZipProgress && (
                        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950 space-y-1.5">
                            <div className="flex justify-between font-bold">
                                <span>Memproses arsip berkas...</span>
                                <span>{berkasZipProgress.processed} / {berkasZipProgress.total}</span>
                            </div>
                            <div className="w-full h-2 rounded-full bg-indigo-200 overflow-hidden">
                                <div
                                    className="h-2 bg-indigo-600 transition-all"
                                    style={{ width: `${berkasZipProgress.total > 0 ? Math.round((berkasZipProgress.processed / berkasZipProgress.total) * 100) : 0}%` }}
                                />
                            </div>
                        </div>
                    )}

                    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                        <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between space-y-4">
                            <div>
                                <h3 className="text-base font-semibold text-slate-800">Cadangkan Berkas (.ZIP)</h3>
                                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                                    Mengekspor seluruh berkas tersimpan beserta <code>manifest.json</code> dan checksum SHA-256. Berkas terenkripsi lokal didekripsi otomatis saat ekspor.
                                </p>
                                <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                                    <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-800">
                                        <input
                                            type="checkbox"
                                            checked={encryptBerkasZip}
                                            onChange={(e) => {
                                                setEncryptBerkasZip(e.target.checked);
                                                if (!e.target.checked) {
                                                    setBerkasZipPassword('');
                                                    setBerkasZipPasswordConfirm('');
                                                }
                                            }}
                                            className="rounded text-teal-600 focus:ring-teal-500"
                                        />
                                        <span>Enkripsi isi file cadangan dengan password (AES-GCM)</span>
                                    </label>
                                    {encryptBerkasZip && (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                            <input
                                                type="password"
                                                value={berkasZipPassword}
                                                onChange={(e) => setBerkasZipPassword(e.target.value)}
                                                placeholder="Password ZIP (min. 6 karakter)"
                                                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                            />
                                            <input
                                                type="password"
                                                value={berkasZipPasswordConfirm}
                                                onChange={(e) => setBerkasZipPasswordConfirm(e.target.value)}
                                                placeholder="Ulangi password ZIP"
                                                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                            />
                                        </div>
                                    )}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={handleExportBerkasZip}
                                disabled={isExportingBerkasZip || isRestoringBerkasZip}
                                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 sm:w-auto"
                            >
                                <i className={encryptBerkasZip ? 'bi bi-file-earmark-lock-fill' : 'bi bi-file-earmark-zip-fill'}></i>
                                <span>{isExportingBerkasZip ? 'Membuat ZIP Berkas...' : 'Cadangkan Berkas (.ZIP)'}</span>
                            </button>
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between space-y-4">
                            <div>
                                <h3 className="text-base font-semibold text-slate-800">Pulihkan Berkas dari (.ZIP)</h3>
                                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                                    Memulihkan berkas ke tabel offline perangkat ini. Setiap berkas diverifikasi MIME allowlist, ukuran maks 5 MB, dan kecocokan checksum SHA-256 terhadap manifest.
                                </p>
                            </div>
                            <div>
                                <input
                                    type="file"
                                    accept=".zip,application/zip"
                                    onChange={handleBerkasZipRestoreSelect}
                                    ref={berkasRestoreInputRef}
                                    id="berkas-zip-restore-input"
                                    className="hidden"
                                />
                                <label
                                    htmlFor="berkas-zip-restore-input"
                                    className={`inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 sm:w-auto ${isRestoringBerkasZip || isExportingBerkasZip ? 'opacity-60 pointer-events-none' : ''}`}
                                >
                                    <i className="bi bi-folder-symlink-fill"></i>
                                    <span>{isRestoringBerkasZip ? 'Memulihkan Berkas...' : 'Pilih Cadangan Berkas (.ZIP)'}</span>
                                </label>
                            </div>
                        </div>
                    </div>
                </SectionCard>
            )}

            {/* Zona Pengelolaan Data Awal & Reset */}
            <SectionCard
                title="Zona Reset & Pengelolaan Data Sampel"
                description="Opsi pembersihan data simulasi awal serta pemulihan ulang ke data sampel bawaan untuk pengujian atau demonstrasi."
                contentClassName="space-y-6 p-6"
            >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Kartu 1: Bersihkan Data Sampel */}
                    <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-5 flex flex-col justify-between">
                        <div>
                            <div className="flex items-center gap-2.5 mb-2">
                                <span className="p-2 rounded-lg bg-amber-100 text-amber-700">
                                    <i className="bi bi-trash3-fill"></i>
                                </span>
                                <h4 className="font-bold text-slate-800">Bersihkan Seluruh Data Sampel</h4>
                            </div>
                            <p className="text-xs text-slate-600 leading-relaxed mb-4">
                                Mengosongkan data transaksi, santri simulasi, tagihan contoh, kas simulasi, dan catatan mutaba'ah. 
                                Pengaturan pondok tetap dipertahankan sehingga Anda dapat langsung menginputkan data riil santri & staf pondok.
                            </p>
                            {isSampleDataDetected && (
                                <div className="mb-3 text-[11px] font-medium text-amber-800 flex items-center gap-1.5">
                                    <i className="bi bi-info-circle-fill"></i>
                                    <span>Status: Data sampel saat ini masih terdeteksi aktif.</span>
                                </div>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={handleDeleteSampleData}
                            disabled={isDeletingSample}
                            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-4 py-2.5 text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
                        >
                            <i className="bi bi-eraser-fill"></i>
                            <span>{isDeletingSample ? 'Membersihkan...' : 'Hapus Semua Data Sampel'}</span>
                        </button>
                    </div>

                    {/* Kartu 2: Reset ke Data Awal / Sampel (Factory Reset) */}
                    <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-5 flex flex-col justify-between">
                        <div>
                            <div className="flex items-center gap-2.5 mb-2">
                                <span className="p-2 rounded-lg bg-rose-100 text-rose-700">
                                    <i className="bi bi-arrow-counterclockwise"></i>
                                </span>
                                <h4 className="font-bold text-slate-800">Reset ke Data Awal / Sampel Bawaan</h4>
                            </div>
                            <p className="text-xs text-slate-600 leading-relaxed mb-4">
                                Mengembalikan seluruh database ke kondisi awal aplikasi (Pondok Pesantren Al-Ikhlas, santri contoh, kelas, halaqah, dan akun demo).
                                Sangat bermanfaat saat Anda selesai melakukan pengujian atau ingin mengadakan pelatihan untuk staf pengajar.
                            </p>
                            <div className="mb-3 text-[11px] font-medium text-rose-700 flex items-center gap-1.5">
                                <i className="bi bi-exclamation-octagon-fill"></i>
                                <span>Perhatian: Seluruh perubahan data saat ini akan digantikan data demo awal.</span>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={handleResetToSampleData}
                            disabled={isResetting}
                            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-4 py-2.5 text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
                        >
                            <i className="bi bi-arrow-repeat"></i>
                            <span>{isResetting ? 'Mereset Database...' : 'Reset ke Data Awal (Demo Sampel)'}</span>
                        </button>
                    </div>
                </div>
            </SectionCard>
            {pendingEncryptedEnvelope && (
                <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4">
                    <form onSubmit={handleDecryptAndRestore} className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border-t-4 border-teal-600 space-y-4">
                        <div className="flex items-center gap-2 text-slate-800">
                            <i className="bi bi-file-earmark-lock2-fill text-teal-600 text-xl"></i>
                            <h3 className="text-lg font-bold">Cadangan Terenkripsi Terdeteksi</h3>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                            File ini dilindungi enkripsi AES-256-GCM (dibuat {new Date(pendingEncryptedEnvelope.createdAt).toLocaleString('id-ID')}). Masukkan password untuk mendekripsi dan memulihkan data.
                        </p>
                        <input
                            type="password"
                            value={restorePassword}
                            onChange={(e) => setRestorePassword(e.target.value)}
                            placeholder="Masukkan password cadangan..."
                            autoFocus
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            required
                        />
                        <div className="flex justify-end gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => { setPendingEncryptedEnvelope(null); setRestorePassword(''); }}
                                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                                Batal
                            </button>
                            <button
                                type="submit"
                                disabled={isDecryptingRestore}
                                className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
                            >
                                {isDecryptingRestore ? 'Mendekripsi...' : 'Dekripsi & Lanjutkan'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
            {pendingEncryptedBerkasZip && (
                <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4">
                    <form onSubmit={handleEncryptedBerkasZipSubmit} className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border-t-4 border-indigo-600 space-y-4">
                        <div className="flex items-center gap-2 text-slate-800">
                            <i className="bi bi-file-earmark-lock2-fill text-indigo-600 text-xl"></i>
                            <h3 className="text-lg font-bold">Cadangan Berkas ZIP Terenkripsi</h3>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                            Arsip berisi {pendingEncryptedBerkasZip.entryCount} berkas dilindungi AES-256-GCM (dibuat {pendingEncryptedBerkasZip.createdAt ? new Date(pendingEncryptedBerkasZip.createdAt).toLocaleString('id-ID') : '-'}). Masukkan password untuk mendekripsi dan memulihkan berkas.
                        </p>
                        <input
                            type="password"
                            value={berkasZipRestorePassword}
                            onChange={(e) => setBerkasZipRestorePassword(e.target.value)}
                            placeholder="Masukkan password cadangan berkas..."
                            autoFocus
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            required
                        />
                        <div className="flex justify-end gap-2 pt-1">
                            <button
                                type="button"
                                disabled={isRestoringBerkasZip}
                                onClick={() => { setPendingEncryptedBerkasZip(null); setBerkasZipRestorePassword(''); }}
                                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                            >
                                Batal
                            </button>
                            <button
                                type="submit"
                                disabled={isRestoringBerkasZip}
                                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                            >
                                {isRestoringBerkasZip ? 'Memulihkan...' : 'Dekripsi & Pulihkan'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
};
