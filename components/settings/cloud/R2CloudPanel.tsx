import React, { useState } from 'react';
import type { PondokSettings } from '../../../types';
import { SensitiveInput } from './SensitiveInput';
import { useAppContext } from '../../../AppContext';
import {
    CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION,
    SYNC_R2_WORKER_SCRIPT,
} from '../../../services/syncCloudflareWorkerScripts';

interface R2CloudPanelProps {
    localSettings: PondokSettings;
    savedCloudConfig: PondokSettings['cloudSyncConfig'];
    onSyncConfigChange: (field: string, value: unknown) => void;
    onGeneratePairingCode: () => Promise<void>;
}

export const R2CloudPanel: React.FC<R2CloudPanelProps> = ({
    localSettings,
    savedCloudConfig,
    onSyncConfigChange,
    onGeneratePairingCode,
}) => {
    const { showToast, currentUser } = useAppContext();
    const config = localSettings.cloudSyncConfig;

    const effectiveWorkerUrl = config.r2WorkerUrl || savedCloudConfig.r2WorkerUrl || '';
    const effectiveStaffKey = config.r2StaffKey || savedCloudConfig.r2StaffKey || '';
    const effectiveAdminKey = config.r2AdminKey || savedCloudConfig.r2AdminKey || '';
    const isAdminUser = Boolean(
        currentUser?.role === 'admin' || currentUser?.permissions?.syncAdmin || effectiveAdminKey
    );

    const [isTesting, setIsTesting] = useState(false);
    const [testResult, setTestResult] = useState<{
        ok: boolean;
        version?: number;
        authVerified?: boolean;
        roleTested?: 'admin' | 'staff';
        message?: string;
    } | null>(null);
    const [copiedScript, setCopiedScript] = useState(false);
    const [showAdminKeyInput, setShowAdminKeyInput] = useState<boolean>(() => isAdminUser);

    const isConfigured = Boolean(effectiveWorkerUrl && (effectiveStaffKey || effectiveAdminKey));

    const handleCopyWorkerScript = () => {
        navigator.clipboard.writeText(SYNC_R2_WORKER_SCRIPT);
        setCopiedScript(true);
        showToast('Skrip Worker R2 berhasil disalin ke clipboard!', 'success');
        setTimeout(() => setCopiedScript(false), 2500);
    };

    const handleTestConnection = async () => {
        if (!effectiveWorkerUrl.trim()) {
            showToast('Harap isi URL Worker R2 terlebih dahulu.', 'error');
            return;
        }

        setIsTesting(true);
        setTestResult(null);

        try {
            let cleanUrl = effectiveWorkerUrl.trim().replace(/\/+$/, '');
            if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
                cleanUrl = `https://${cleanUrl}`;
            }

            // Langkah 1: Periksa /version
            const versionUrl = `${cleanUrl}/version`;
            const res = await fetch(versionUrl, { method: 'GET' });

            if (!res.ok) {
                throw new Error(`Worker mengembalikan HTTP ${res.status}: ${res.statusText}`);
            }

            const data = (await res.json()) as {
                success?: boolean;
                service?: string;
                scriptVersion?: number;
            };

            if (data.service !== 'esantri-r2-sync') {
                throw new Error('Worker terhubung tetapi bukan skrip Sinkronisasi R2 eSantri yang valid.');
            }

            const workerVer = Number(data.scriptVersion) || 1;
            const isOutdated = workerVer < CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION;

            // Langkah 2: Operasi aman terautentikasi (cek kunci & binding R2 BUCKET)
            let authVerified = false;
            let roleTested: 'admin' | 'staff' | undefined;

            if (effectiveAdminKey.trim()) {
                roleTested = 'admin';
                const statsRes = await fetch(`${cleanUrl}/stats`, {
                    method: 'GET',
                    headers: { 'X-Admin-Key': effectiveAdminKey.trim() },
                });
                if (statsRes.status === 401 || statsRes.status === 403) {
                    throw new Error('Admin Key ditolak oleh Worker R2 (401/403). Periksa Secret ADMIN_KEY di Cloudflare.');
                }
                if (statsRes.status === 500) {
                    const errBody = (await statsRes.json().catch(() => ({}))) as any;
                    throw new Error(errBody.error || 'Worker mengembalikan galat internal (cek binding BUCKET).');
                }
                if (!statsRes.ok) {
                    throw new Error(`Uji operasi Admin gagal (${statsRes.status}).`);
                }
                authVerified = true;
            } else if (effectiveStaffKey.trim()) {
                roleTested = 'staff';
                const headRes = await fetch(`${cleanUrl}/obj/eSantri_Cloud/master_data.json`, {
                    method: 'HEAD',
                    headers: { 'X-Staff-Key': effectiveStaffKey.trim() },
                });
                if (headRes.status === 401 || headRes.status === 403) {
                    throw new Error('Staff Key ditolak oleh Worker R2 (401/403). Periksa Secret STAFF_KEY di Cloudflare.');
                }
                if (headRes.status === 500) {
                    const errBody = (await headRes.json().catch(() => ({}))) as any;
                    throw new Error(errBody.error || 'Worker mengembalikan galat internal (cek binding BUCKET).');
                }
                if (!headRes.ok && headRes.status !== 404) {
                    throw new Error(`Uji operasi Staff gagal (${headRes.status}).`);
                }
                authVerified = true;
            }

            const statusNote = authVerified
                ? ` Autentikasi peran ${roleTested === 'admin' ? 'Admin' : 'Staff'} & binding R2 BUCKET terverifikasi.`
                : ' Masukkan Staff Key / Admin Key lalu uji ulang untuk memverifikasi autentikasi bucket.';

            setTestResult({
                ok: true,
                version: workerVer,
                authVerified,
                roleTested,
                message: isOutdated
                    ? `Worker terhubung (v${workerVer}), namun skrip versi lama! Salin versi terbaru v${CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION} dan deploy ulang.${statusNote}`
                    : `Worker terhubung dengan sempurna (v${workerVer}).${statusNote}`,
            });

            if (isOutdated) {
                showToast(`Peringatan: Skrip Worker R2 versi lama (v${workerVer}). Salin skrip v${CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION}.`, 'info');
            } else {
                showToast(`Koneksi Worker R2 Berhasil! (v${workerVer})`, 'success');
            }
        } catch (err) {
            const msg = (err as Error).message || 'Gagal menghubungi Worker R2.';
            setTestResult({
                ok: false,
                message: msg,
            });
            showToast(`Uji koneksi gagal: ${msg}`, 'error');
        } finally {
            setIsTesting(false);
        }
    };

    return (
        <div className="space-y-6">
            <div className="app-panel-soft grid grid-cols-1 gap-4 rounded-[24px] p-5 sm:p-6">
                <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-lg bg-orange-100 text-orange-600 flex items-center justify-center font-bold text-sm">
                            <i className="bi bi-box-seam"></i>
                        </div>
                        <div>
                            <h4 className="font-bold text-orange-950 text-sm">Cloudflare R2 (Model Hub & Spoke via Worker)</h4>
                            <p className="text-[11px] text-orange-800/80">Privat • 10 GB Kuota Gratis • $0 Egress • Tanpa Kunci S3 di Browser</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => window.dispatchEvent(new CustomEvent('open-panduan', { detail: 'r2' }))}
                            className="text-xs text-orange-700 hover:text-orange-900 hover:underline flex items-center gap-1 font-semibold bg-orange-100/70 hover:bg-orange-100 px-2.5 py-1 rounded-lg border border-orange-200 transition-colors"
                        >
                            <i className="bi bi-question-circle"></i> Panduan R2
                        </button>
                        {isConfigured && (
                            <span className="text-green-700 text-xs font-bold bg-green-100 px-2.5 py-1 rounded-full border border-green-200 flex items-center gap-1">
                                <i className="bi bi-check-circle-fill"></i> Terkonfigurasi
                            </span>
                        )}
                    </div>
                </div>

                {/* Banner Status Skrip & Uji Koneksi */}
                {testResult && (
                    <div
                        className={`rounded-[18px] border p-3.5 text-xs space-y-1 ${
                            testResult.ok
                                ? testResult.version && testResult.version < CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION
                                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                                    : 'border-green-300 bg-green-50 text-green-950'
                                : 'border-red-300 bg-red-50 text-red-950'
                        }`}
                    >
                        <div className="font-bold flex items-center gap-1.5">
                            <i
                                className={`bi ${
                                    testResult.ok
                                        ? testResult.version && testResult.version < CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION
                                            ? 'bi-exclamation-triangle-fill text-amber-600'
                                            : 'bi-check-circle-fill text-green-600'
                                        : 'bi-exclamation-triangle-fill text-red-600'
                                }`}
                            ></i>
                            <span>
                                {testResult.ok
                                    ? testResult.version && testResult.version < CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION
                                        ? 'Skrip Worker R2 Versi Lama — Salin Versi Terbaru'
                                        : 'Hasil Uji Koneksi Cloudflare Worker R2'
                                    : 'Uji Koneksi Gagal'}
                            </span>
                        </div>
                        <p className="text-[11px] leading-relaxed">{testResult.message}</p>
                    </div>
                )}

                {/* Informasi Arsitektur Keamanan Dua Kunci */}
                <div className="rounded-[18px] border border-orange-200 bg-orange-50/80 p-3.5 text-xs text-orange-900 space-y-1.5">
                    <div className="font-bold flex items-center gap-1.5">
                        <i className="bi bi-shield-check text-orange-600"></i> Keamanan Sinkronisasi Cloudflare R2 (Pola Dua Kunci):
                    </div>
                    <ul className="list-disc list-inside text-[11px] space-y-0.5 text-orange-800">
                        <li>
                            <strong>Kunci Admin (Admin Key):</strong> Hanya tampil &amp; diisi pada perangkat Admin Pusat untuk menerbitkan Master Data dan memproses inbox staff.
                        </li>
                        <li>
                            <strong>Kunci Staff (Staff Key):</strong> Diberikan ke kasir/petugas POS. Hanya bisa mengirim transaksi ke inbox dan mengunduh master (tidak bisa membaca inbox lain).
                        </li>
                        <li>
                            <strong>Kredensial S3 Terlindungi:</strong> Akses bucket R2 dijembatani Cloudflare Worker privat tanpa kunci S3 di browser.
                        </li>
                    </ul>
                </div>

                {/* Tombol Salin Skrip Worker & Langkah Setup */}
                <div className="p-3.5 bg-slate-50 rounded-[18px] border border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div>
                        <span className="text-xs font-bold text-slate-800 block">
                            Skrip Cloudflare Worker (Versi {CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION})
                        </span>
                        <span className="text-[11px] text-slate-500">
                            Tempel skrip ini ke Cloudflare Worker baru, pasang binding R2 (nama: <code>BUCKET</code>), dan tambahkan Secrets <code>ADMIN_KEY</code> &amp; <code>STAFF_KEY</code>.
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={handleCopyWorkerScript}
                        className="px-3 py-1.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 shadow-xs whitespace-nowrap"
                    >
                        <i className={`bi ${copiedScript ? 'bi-check-lg' : 'bi-clipboard'}`}></i>
                        {copiedScript ? 'Tersalin' : 'Salin Skrip Worker'}
                    </button>
                </div>

                {/* Form Input Worker URL, Staff Key & Admin Key */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="md:col-span-2">
                        <label className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-gray-700">
                            Cloudflare Worker URL <span className="text-red-500">*</span>
                        </label>
                        <div className="flex gap-2">
                            <input
                                type="text"
                                value={config.r2WorkerUrl || ''}
                                onChange={(e) => onSyncConfigChange('r2WorkerUrl', e.target.value)}
                                placeholder="Contoh: https://esantri-r2-sync.username.workers.dev"
                                className="app-input text-xs font-mono flex-1"
                            />
                            <button
                                type="button"
                                disabled={isTesting || !effectiveWorkerUrl}
                                onClick={() => { void handleTestConnection(); }}
                                className="px-3.5 py-2 bg-slate-700 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 whitespace-nowrap"
                            >
                                {isTesting ? (
                                    <>
                                        <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                                        Menguji...
                                    </>
                                ) : (
                                    <>
                                        <i className="bi bi-lightning-charge"></i> Uji Koneksi
                                    </>
                                )}
                            </button>
                        </div>
                        <span className="text-[10px] text-gray-500 mt-1 block">
                            URL deployment Cloudflare Worker yang menghubungkan aplikasi ke bucket R2.
                        </span>
                    </div>

                    <div className={showAdminKeyInput ? '' : 'md:col-span-2'}>
                        <label className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-gray-700">
                            Staff Key (Kunci Pengirim Perangkat Staff) <span className="text-red-500">*</span>
                        </label>
                        <SensitiveInput
                            value={config.r2StaffKey || ''}
                            onChange={(val) => onSyncConfigChange('r2StaffKey', val)}
                            placeholder="Kunci rahasia STAFF_KEY pada Worker"
                        />
                        <span className="text-[10px] text-gray-500 mt-1 block">
                            Kunci ini disertakan (tanpa Admin Key) saat membuat Kode Pairing untuk perangkat staff.
                        </span>
                    </div>

                    {showAdminKeyInput && (
                        <div>
                            <label className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-gray-700">
                                Admin Key <span className="text-amber-700 font-semibold">(Khusus Komputer Admin Pusat)</span>
                            </label>
                            <SensitiveInput
                                value={config.r2AdminKey || ''}
                                onChange={(val) => onSyncConfigChange('r2AdminKey', val)}
                                placeholder="Kunci rahasia ADMIN_KEY pada Worker"
                            />
                            <span className="text-[10px] text-gray-500 mt-1 block">
                                Wajib diisi pada komputer Admin untuk publikasi master &amp; proses inbox. Jangan bagikan ke staff.
                            </span>
                        </div>
                    )}
                </div>

                {!showAdminKeyInput && isAdminUser && (
                    <div>
                        <button
                            type="button"
                            onClick={() => setShowAdminKeyInput(true)}
                            className="text-xs font-semibold text-orange-700 hover:text-orange-900 underline"
                        >
                            Tampilkan input Admin Key (Khusus perangkat Admin Pusat)
                        </button>
                    </div>
                )}

                <div className="border-t border-orange-200/60 pt-4 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <p className="text-xs text-gray-600">
                        Klik <strong>"Simpan Perubahan"</strong> di bawah untuk menerapkan konfigurasi ini.
                    </p>
                    {isConfigured && isAdminUser && (
                        <button
                            type="button"
                            onClick={() => { void onGeneratePairingCode(); }}
                            className="flex items-center gap-2 rounded-[16px] bg-orange-600 px-4 py-2 text-xs font-bold text-white hover:bg-orange-700 shadow-sm transition-colors"
                        >
                            <i className="bi bi-qr-code"></i> Bagikan Sesi Pairing Staff
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};
