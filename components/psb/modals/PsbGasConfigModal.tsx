import React, { useState, useMemo, useEffect } from 'react';
import { PondokSettings, PsbCloudProvider } from '../../../types';
import { useAppContext } from '../../../AppContext';
import { extractDriveFolderId } from '../utils/psbUtils';
import {
    buildPsbGasScriptV31,
    clearPsbGasProbeCache,
    clearPsbSupabaseProbeCache,
    clearPsbWorkerProbeCache,
    generatePsbAdminKey,
    generatePsbPublicKey,
    getPsbCloudProviderMeta,
    getPsbSupabaseAdminSession,
    isPsbCloudEndpointValid,
    isSupabaseSecretKey,
    PSB_CLOUDFLARE_D1_WORKER_SCRIPT,
    PSB_CLOUDFLARE_R2_WORKER_SCRIPT,
    PSB_SUPABASE_SQL_SETUP,
    signInPsbSupabaseAdmin,
    signOutPsbSupabaseAdmin,
    testPsbCloudConnection
} from '../../../services/psbCloudService';

interface PsbGasConfigModalProps {
    isOpen: boolean;
    onClose: () => void;
    settings: PondokSettings;
    onSyncNow?: () => void;
}

const PROVIDERS: PsbCloudProvider[] = ['gas', 'cloudflare_d1', 'cloudflare_r2', 'supabase'];
const usesDualKeyProvider = (p: PsbCloudProvider): boolean =>
    p === 'gas' || p === 'cloudflare_d1' || p === 'cloudflare_r2';

export const PsbGasConfigModal: React.FC<PsbGasConfigModalProps> = ({
    isOpen,
    onClose,
    settings,
    onSyncNow
}) => {
    const { onUpdateSettings, showToast } = useAppContext();
    const currentUrl = settings.psbConfig?.googleScriptUrl || '';
    const hasExistingEndpoint = currentUrl.trim().length > 0;
    const currentProvider: PsbCloudProvider = settings.psbConfig?.backendProvider || 'gas';
    const currentApiKey = settings.psbConfig?.cloudApiKey || '';
    const savedPub = (settings.psbConfig?.cloudPublicKey || '').trim();
    const savedAdm = (settings.psbConfig?.cloudAdminKey || '').trim();
    const initialPublicKey = savedPub || (usesDualKeyProvider(currentProvider) ? generatePsbPublicKey() : '');
    const initialAdminKey = (savedAdm && savedAdm !== initialPublicKey)
        ? savedAdm
        : (usesDualKeyProvider(currentProvider) && !hasExistingEndpoint ? generatePsbAdminKey(initialPublicKey) : '');
    const currentFolderId = settings.psbConfig?.driveFolderId || '';
    const currentBucket = settings.psbConfig?.supabaseBucket || 'psb-berkas';

    const [backendProvider, setBackendProvider] = useState<PsbCloudProvider>(currentProvider);
    const [scriptUrl, setScriptUrl] = useState(currentUrl);
    const [cloudApiKey, setCloudApiKey] = useState(currentApiKey);
    const [cloudPublicKey, setCloudPublicKey] = useState(initialPublicKey);
    const [cloudAdminKey, setCloudAdminKey] = useState(initialAdminKey);
    const [showAdminKey, setShowAdminKey] = useState(false);
    const [driveFolderId, setDriveFolderId] = useState(currentFolderId);
    const [supabaseBucket, setSupabaseBucket] = useState(currentBucket);
    const cleanDriveFolderId = extractDriveFolderId(driveFolderId);

    const [isTesting, setIsTesting] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [showScriptBox, setShowScriptBox] = useState(false);
    const [copiedScript, setCopiedScript] = useState(false);
    const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

    // Supabase Admin Auth session state (disimpan hanya di memori / sessionStorage, tidak ikut sync/backup)
    const [sbEmail, setSbEmail] = useState('');
    const [sbPassword, setSbPassword] = useState('');
    const [isSbAuthBusy, setIsSbAuthBusy] = useState(false);
    const [sbAuthError, setSbAuthError] = useState<string | null>(null);
    const [sbSessionTick, setSbSessionTick] = useState(0);

    useEffect(() => {
        const handler = () => setSbSessionTick((t) => t + 1);
        window.addEventListener('esantri:psb-supabase-session-changed', handler);
        return () => window.removeEventListener('esantri:psb-supabase-session-changed', handler);
    }, []);

    const activeSbSession = useMemo(
        () => (backendProvider === 'supabase' ? getPsbSupabaseAdminSession(scriptUrl) : null),
        [backendProvider, scriptUrl, sbSessionTick]
    );

    const providerMeta = useMemo(() => getPsbCloudProviderMeta(backendProvider), [backendProvider]);

    const setupScriptCode = useMemo(() => {
        switch (backendProvider) {
            case 'cloudflare_d1':
                return PSB_CLOUDFLARE_D1_WORKER_SCRIPT;
            case 'cloudflare_r2':
                return PSB_CLOUDFLARE_R2_WORKER_SCRIPT;
            case 'supabase':
                return PSB_SUPABASE_SQL_SETUP;
            case 'gas':
            default:
                return buildPsbGasScriptV31(cleanDriveFolderId, cloudPublicKey.trim(), cloudAdminKey.trim());
        }
    }, [backendProvider, cleanDriveFolderId, cloudPublicKey, cloudAdminKey]);

    const hasUnsavedKeyChanges =
        usesDualKeyProvider(backendProvider) &&
        (cloudPublicKey.trim() !== savedPub || cloudAdminKey.trim() !== savedAdm);

    const isMissingSyncedKey =
        hasExistingEndpoint &&
        backendProvider === currentProvider &&
        ((usesDualKeyProvider(backendProvider) && !cloudAdminKey.trim()) ||
            (backendProvider === 'supabase' && !cloudApiKey.trim()));

    if (!isOpen) return null;

    const handleTestConnection = async () => {
        setIsTesting(true);
        setTestResult(null);
        try {
            const res = await testPsbCloudConnection({
                endpointUrl: scriptUrl,
                backendProvider,
                apiKey: cloudApiKey,
                publicKey: cloudPublicKey,
                adminKey: cloudAdminKey,
            });
            setTestResult({ success: true, message: res.message });
        } catch (err: any) {
            setTestResult({
                success: false,
                message: err?.message || 'Gagal menghubungi server Cloud. Pastikan deployment publik/izin akses sudah benar.'
            });
        } finally {
            setIsTesting(false);
        }
    };

    const handleCopyScript = async () => {
        const text = setupScriptCode.trim();
        let copied = false;
        try {
            await navigator.clipboard.writeText(text);
            copied = true;
        } catch {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                document.body.appendChild(ta);
                ta.select();
                copied = document.execCommand('copy');
                ta.remove();
            } catch {
                copied = false;
            }
        }
        if (!copied) {
            showToast('Gagal menyalin kode otomatis. Silakan blok teks lalu salin manual (Ctrl+C).', 'error');
            return;
        }
        setCopiedScript(true);
        showToast(
            backendProvider === 'gas'
                ? 'Script GAS disalin! Setelah menempel, wajib Deploy > Kelola deployment > Edit > Version: New version.'
                : `${providerMeta.scriptBadge} disalin ke clipboard!`,
            'success'
        );
        setTimeout(() => setCopiedScript(false), 2500);
    };

    const handleSave = async () => {
        const trimmed = scriptUrl.trim();
        const cleanPub = cloudPublicKey.trim();
        const cleanAdm = cloudAdminKey.trim();

        if (trimmed && !isPsbCloudEndpointValid(trimmed, backendProvider)) {
            showToast(
                backendProvider === 'gas'
                    ? 'URL GAS harus berakhiran /exec (URL Deployment Web App).'
                    : 'Format URL endpoint harus diawali https:// yang valid.',
                'error'
            );
            return;
        }
        if (backendProvider === 'supabase' && trimmed) {
            if (!cloudApiKey.trim()) {
                showToast('Supabase Anon / Publishable Key wajib diisi.', 'error');
                return;
            }
            if (isSupabaseSecretKey(cloudApiKey)) {
                showToast('Dilarang memakai sb_secret_ key! Gunakan Anon / Publishable Key lalu Login Admin Supabase.', 'error');
                return;
            }
        }
        if (usesDualKeyProvider(backendProvider)) {
            const pubLabel = backendProvider === 'gas' ? 'PUBLIC_KEY' : 'PUBLIC_WRITE_KEY';
            if (!cleanPub) {
                showToast(`Kunci Kirim Publik (${pubLabel}) wajib diisi untuk ${providerMeta.name}.`, 'error');
                return;
            }
            if (cleanAdm.length < 32) {
                showToast(
                    hasExistingEndpoint && !savedAdm
                        ? 'Kunci Admin (ADMIN_KEY) belum diisi. Tempel ADMIN_KEY lama dari PC utama (jangan klik "Acak Ulang" kecuali ingin mengganti kunci di server).'
                        : 'Kunci Admin (ADMIN_KEY) minimal 32 karakter acak. Klik "Acak Ulang" untuk membuat otomatis.',
                    'error'
                );
                return;
            }
            if (cleanAdm === cleanPub) {
                showToast(`ADMIN_KEY tidak boleh sama dengan ${pubLabel}.`, 'error');
                return;
            }
        }

        setIsSaving(true);
        try {
            const currentMethod = settings.psbConfig?.submissionMethod;
            const newMethod = currentMethod === 'whatsapp' || !currentMethod || currentMethod === 'portal' ? 'hybrid' : currentMethod;

            const updatedSettings: PondokSettings = {
                ...settings,
                psbConfig: {
                    ...settings.psbConfig,
                    backendProvider,
                    googleScriptUrl: trimmed,
                    cloudApiKey: cloudApiKey.trim(),
                    cloudPublicKey: cleanPub,
                    cloudAdminKey: cleanAdm,
                    driveFolderId: cleanDriveFolderId,
                    supabaseBucket: supabaseBucket.trim() || 'psb-berkas',
                    submissionMethod: newMethod as any
                }
            };

            await onUpdateSettings(updatedSettings);
            clearPsbGasProbeCache(trimmed || undefined);
            clearPsbWorkerProbeCache(trimmed || undefined);
            clearPsbSupabaseProbeCache(trimmed || undefined);
            showToast(`Konfigurasi Cloud PSB (${providerMeta.name}) berhasil disimpan!`, 'success');
            onClose();
        } catch (e: any) {
            showToast('Gagal menyimpan pengaturan: ' + e.message, 'error');
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-xs animate-fade-in overflow-y-auto">
            <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-gray-200 overflow-hidden my-auto max-h-[92vh] flex flex-col">
                {/* Modal Header */}
                <div className="p-4 sm:p-5 border-b flex justify-between items-center bg-teal-800 text-white shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-teal-700/70 border border-teal-600/60 flex items-center justify-center text-lg text-teal-200 shrink-0">
                            <i className="bi bi-cloud-check-fill"></i>
                        </div>
                        <div>
                            <h3 className="font-bold text-base leading-tight">Koneksi Cloud PSB &amp; Penyimpanan Lampiran</h3>
                            <p className="text-xs text-teal-100">Pilih Google Apps Script + Drive, Cloudflare D1/R2, atau Supabase</p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-teal-200 hover:text-white hover:bg-teal-700/50 transition-colors"
                        title="Tutup Modal"
                    >
                        <i className="bi bi-x-lg text-lg"></i>
                    </button>
                </div>

                {/* Modal Body */}
                <div className="p-5 space-y-4 text-xs text-gray-700 overflow-y-auto flex-1">
                    {/* Status Card */}
                    <div className="flex items-center justify-between p-3 rounded-xl bg-teal-50/70 border border-teal-200/80 gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${currentUrl ? 'bg-emerald-500 ring-4 ring-emerald-100' : 'bg-amber-400 ring-4 ring-amber-100'}`}></span>
                            <div className="min-w-0">
                                <span className="font-semibold text-teal-950 block truncate">
                                    {currentUrl ? `Aktif: ${getPsbCloudProviderMeta(currentProvider).name}` : 'Belum Ada Tautan Aktif'}
                                </span>
                                <span className="text-[11px] text-teal-700 block truncate">
                                    Lampiran: {providerMeta.attachmentLabel}
                                </span>
                            </div>
                        </div>
                        {currentUrl && onSyncNow && (
                            <button
                                onClick={() => {
                                    onClose();
                                    onSyncNow();
                                }}
                                className="bg-white text-teal-800 border border-teal-300 hover:bg-teal-100/60 font-semibold px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors shadow-2xs text-[11px] shrink-0"
                            >
                                <i className="bi bi-arrow-repeat text-teal-700"></i>
                                <span>Tarik Sekarang</span>
                            </button>
                        )}
                    </div>

                    {/* Alert: Existing synced endpoint missing local-only admin/API key */}
                    {isMissingSyncedKey && (
                        <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 flex items-start gap-2.5 text-[11px] leading-relaxed">
                            <i className="bi bi-exclamation-triangle-fill text-amber-600 text-sm shrink-0 mt-0.5"></i>
                            <div>
                                <strong className="block mb-0.5">
                                    {backendProvider === 'supabase'
                                        ? 'API Key / Anon Key Supabase belum terisi di perangkat ini.'
                                        : 'Kunci Admin (ADMIN_KEY) belum terisi di perangkat ini.'}
                                </strong>
                                Demi keamanan, kunci rahasia admin &amp; API Key PSB <strong>sengaja tidak ikut dikirim lewat Sinkronisasi Cloud maupun backup JSON biasa</strong> (meski E2EE aktif).{' '}
                                {backendProvider === 'supabase'
                                    ? 'Tempel kunci dari PC utama atau pulihkan Cadangan Terenkripsi (dengan kata sandi), lalu login ulang akun Admin Supabase di bawah.'
                                    : 'Tempel ADMIN_KEY yang sama persis dari PC utama (atau pulihkan Cadangan Terenkripsi dengan kata sandi). Jangan klik "Acak Ulang" kecuali Anda juga akan memperbarui kunci di server.'}
                            </div>
                        </div>
                    )}

                    {/* Provider Selector */}
                    <div>
                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                            Pilih Backend Server &amp; Penyimpanan Berkas
                        </label>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {PROVIDERS.map((pid) => {
                                const m = getPsbCloudProviderMeta(pid);
                                const active = backendProvider === pid;
                                return (
                                    <button
                                        key={pid}
                                        type="button"
                                        onClick={() => {
                                            setBackendProvider(pid);
                                            if (usesDualKeyProvider(pid)) {
                                                const pub = cloudPublicKey.trim() || generatePsbPublicKey();
                                                if (!cloudPublicKey.trim()) setCloudPublicKey(pub);
                                                const preserveEmptyForSyncedServer =
                                                    hasExistingEndpoint && pid === currentProvider && !savedAdm;
                                                if (
                                                    !preserveEmptyForSyncedServer &&
                                                    (!cloudAdminKey.trim() || cloudAdminKey.trim() === pub)
                                                ) {
                                                    setCloudAdminKey(generatePsbAdminKey(pub));
                                                }
                                            }
                                            setTestResult(null);
                                        }}
                                        className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                                            active
                                                ? 'border-teal-600 bg-teal-50 text-teal-950 ring-2 ring-teal-200'
                                                : 'border-gray-200 bg-white hover:bg-gray-50 text-gray-700'
                                        }`}
                                    >
                                        <div className="font-bold text-[11px] truncate">{m.shortName}</div>
                                        <div className="text-[10px] text-gray-500 truncate mt-0.5">{m.attachmentLabel}</div>
                                    </button>
                                );
                            })}
                        </div>
                        <p className="text-[11px] text-slate-600 mt-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                            <i className="bi bi-info-circle-fill text-teal-700 mr-1"></i>
                            {providerMeta.helperSummary}
                        </p>
                    </div>

                    {/* Endpoint Input Field */}
                    <div>
                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                            {providerMeta.endpointLabel}
                        </label>
                        <div className="relative">
                            <input
                                type="url"
                                value={scriptUrl}
                                onChange={(e) => {
                                    setScriptUrl(e.target.value);
                                    setTestResult(null);
                                }}
                                placeholder={providerMeta.endpointPlaceholder}
                                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs font-mono focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden pr-14 bg-white"
                            />
                            {scriptUrl && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setScriptUrl('');
                                        setTestResult(null);
                                    }}
                                    className="absolute right-2 top-2 text-[11px] text-gray-400 hover:text-gray-600 px-1.5 py-0.5 rounded"
                                    title="Hapus tautan"
                                >
                                    Hapus
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Conditional API Key / Anon Key (Non-GAS providers) */}
                    {providerMeta.supportsApiKey && (
                        <div>
                            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                {providerMeta.apiKeyLabel}
                            </label>
                            <input
                                type="password"
                                value={cloudApiKey}
                                onChange={(e) => {
                                    setCloudApiKey(e.target.value);
                                    setTestResult(null);
                                }}
                                placeholder={providerMeta.apiKeyPlaceholder}
                                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs font-mono focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden bg-white"
                            />
                            <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                                {providerMeta.apiKeyHelp}{' '}
                                <span className="text-amber-800">
                                    Demi keamanan, nilai ini tidak ikut sinkronisasi Cloud maupun backup JSON biasa (walau E2EE aktif). Saat pindah PC, tempel manual atau pulihkan <strong>Cadangan Terenkripsi</strong>.
                                    {backendProvider === 'supabase' ? ' Sesi login admin Supabase juga hanya tersimpan sementara di browser ini dan perlu masuk ulang di PC baru.' : ''}
                                </span>
                            </p>
                        </div>
                    )}

                    {/* Legacy Cloudflare API Key Transition Banner */}
                    {(backendProvider === 'cloudflare_d1' || backendProvider === 'cloudflare_r2') && cloudApiKey.trim() !== '' && (
                        <div className="p-3 rounded-xl border border-amber-200 bg-amber-50/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-950">
                            <div className="flex-1 min-w-[200px] leading-snug">
                                <strong>Token Worker Lama (<code>API_KEY</code>) terdeteksi.</strong> Token ini hanya dipertahankan sementara untuk kompatibilitas Worker versi lama. Setelah Anda deploy kode Worker v2 dengan Dual Key di bawah, klik <em>Hapus Key Lama</em>.
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setCloudApiKey('');
                                    setTestResult(null);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold hover:bg-amber-100 shrink-0 cursor-pointer"
                            >
                                Hapus Key Lama
                            </button>
                        </div>
                    )}

                    {/* GAS & Cloudflare Dual-Key Security Inputs */}
                    {usesDualKeyProvider(backendProvider) && (
                        <div className="p-3.5 rounded-xl border border-teal-200 bg-teal-50/40 space-y-3">
                            <div className="flex items-center gap-1.5 font-bold text-teal-950 text-xs">
                                <i className="bi bi-shield-lock-fill text-teal-700"></i>
                                <span>
                                    Dua Kunci Keamanan {backendProvider === 'gas' ? 'GAS' : 'Cloudflare Worker'} (Kunci Kirim Publik &amp; Kunci Admin)
                                </span>
                            </div>

                            <div>
                                <div className="flex items-center justify-between mb-1">
                                    <label className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">
                                        1. Kunci Kirim Publik ({backendProvider === 'gas' ? 'PUBLIC_KEY' : 'PUBLIC_WRITE_KEY'})
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const nextPub = generatePsbPublicKey();
                                            setCloudPublicKey(nextPub);
                                            if (cloudAdminKey.trim() === nextPub) {
                                                setCloudAdminKey(generatePsbAdminKey(nextPub));
                                            }
                                            setTestResult(null);
                                        }}
                                        className="text-[11px] font-bold text-teal-700 hover:text-teal-900 bg-white border border-teal-300 px-2 py-0.5 rounded-md cursor-pointer"
                                    >
                                        <i className="bi bi-shuffle mr-1"></i>Acak Ulang
                                    </button>
                                </div>
                                <input
                                    type="text"
                                    value={cloudPublicKey}
                                    onChange={(e) => {
                                        setCloudPublicKey(e.target.value);
                                        setTestResult(null);
                                    }}
                                    placeholder="pub_..."
                                    className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs font-mono focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden bg-white"
                                />
                                <p className="text-[11px] text-gray-600 mt-1 leading-snug">
                                    {backendProvider === 'gas'
                                        ? <>Tertanam di file HTML formulir PSB (<strong>bukan rahasia</strong> — berfungsi sebagai anti-penyalahgunaan &amp; sarana rotasi). Hanya boleh untuk mengirim pendaftaran baru. Jika diubah, salin ulang script &amp; <strong>terbitkan ulang formulir HTML</strong>.</>
                                        : <>Tertanam di file HTML formulir PSB (<strong>bukan rahasia</strong> — hanya untuk POST pendaftaran baru). Wajib diset sebagai Secret <code>PUBLIC_WRITE_KEY</code> di Cloudflare Worker &gt; Settings &gt; Variables and Secrets. Jika diubah, <strong>terbitkan ulang formulir HTML</strong>.</>}
                                </p>
                            </div>

                            <div>
                                <div className="flex items-center justify-between mb-1">
                                    <label className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">
                                        2. Kunci Admin (ADMIN_KEY — Min. 32 Karakter)
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setCloudAdminKey(generatePsbAdminKey(cloudPublicKey));
                                            setTestResult(null);
                                        }}
                                        className="text-[11px] font-bold text-rose-700 hover:text-rose-900 bg-white border border-rose-300 px-2 py-0.5 rounded-md cursor-pointer"
                                    >
                                        <i className="bi bi-key-fill mr-1"></i>Acak Ulang
                                    </button>
                                </div>
                                <div className="relative">
                                    <input
                                        type={showAdminKey ? 'text' : 'password'}
                                        value={cloudAdminKey}
                                        onChange={(e) => {
                                            setCloudAdminKey(e.target.value);
                                            setTestResult(null);
                                        }}
                                        placeholder="adm_... (minimal 32 karakter)"
                                        className="w-full px-3 py-2 pr-9 border border-gray-300 rounded-xl text-xs font-mono focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden bg-white"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowAdminKey((prev) => !prev)}
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                                        title={showAdminKey ? 'Sembunyikan ADMIN_KEY' : 'Lihat ADMIN_KEY'}
                                    >
                                        <i className={`bi ${showAdminKey ? 'bi-eye-slash' : 'bi-eye'}`}></i>
                                    </button>
                                </div>
                                <p className="text-[11px] text-rose-800 mt-1 leading-snug">
                                    <strong>RAHASIA:</strong>{' '}
                                    {backendProvider === 'gas'
                                        ? 'Hanya disimpan lokal di perangkat Admin & Script Properties GAS. Tidak pernah masuk ke HTML formulir publik. Wajib untuk menarik data & mengunduh lampiran (akses ditolak jika kosong).'
                                        : 'Hanya disimpan lokal di perangkat Admin & Cloudflare Worker Secret (ADMIN_KEY). Tidak pernah masuk ke HTML formulir publik. Wajib untuk menarik data, mengunduh, & menghapus berkas privat di R2.'}{' '}
                                    <strong>Tidak ikut sinkronisasi Cloud maupun backup JSON biasa (walau E2EE aktif)</strong> — saat pindah PC, salin manual dari PC utama atau gunakan <strong>Cadangan Terenkripsi</strong>.
                                </p>
                            </div>
                        </div>
                    )}

                    {/* Conditional Drive Folder ID (GAS) */}
                    {providerMeta.usesDriveFolder && (
                        <div>
                            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                ID atau Link Folder Google Drive Tujuan Berkas (Opsional)
                            </label>
                            <input
                                type="text"
                                value={driveFolderId}
                                onChange={(e) => setDriveFolderId(e.target.value)}
                                placeholder="Tempel Link Folder Drive atau ID Folder (cth: 1a2B3c4D5e...)"
                                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs font-mono focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden bg-white"
                            />
                            {driveFolderId.trim() ? (
                                cleanDriveFolderId ? (
                                    <p className="text-[11px] text-teal-700 mt-1 flex items-center gap-1 font-medium">
                                        <i className="bi bi-check-circle-fill"></i> ID Folder Induk: <code className="bg-teal-100 px-1 rounded font-bold">{cleanDriveFolderId}</code> (Subfolder <code>berkas-psb-&lt;tahun-ajaran&gt;</code> otomatis dibuat di dalamnya)
                                    </p>
                                ) : (
                                    <p className="text-[11px] text-amber-700 mt-1">
                                        Format ID Folder belum dikenali. Salin link folder dari browser (<code>drive.google.com/drive/folders/ID_FOLDER</code>).
                                    </p>
                                )
                            ) : (
                                <p className="text-[11px] text-gray-500 mt-1">
                                    Opsional: bila dikosongkan, script otomatis membuat folder <code>berkas-psb-&lt;tahun-ajaran&gt;</code> di Google Drive utama. Jika diisi link Folder Induk (mis. <strong>Arsip PSB</strong>), subfolder per tahun otomatis dibuat di dalamnya.
                                </p>
                            )}
                        </div>
                    )}

                    {/* Conditional Supabase Storage Bucket + Admin Auth Login */}
                    {providerMeta.usesSupabaseBucket && (
                        <div className="space-y-3">
                            <div>
                                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                                    Nama Bucket Supabase Storage (Privat)
                                </label>
                                <input
                                    type="text"
                                    value={supabaseBucket}
                                    onChange={(e) => setSupabaseBucket(e.target.value)}
                                    placeholder="psb-berkas"
                                    className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs font-mono focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden bg-white"
                                />
                                <p className="text-[11px] text-gray-500 mt-1">
                                    Default: <code>psb-berkas</code> (otomatis dibuat sebagai bucket <strong>privat</strong> oleh SQL Setup v2 di bawah).
                                </p>
                            </div>

                            <div className="p-3.5 rounded-xl border border-teal-200 bg-teal-50/40 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 font-bold text-teal-950 text-xs">
                                        <i className="bi bi-person-badge-fill text-teal-700"></i>
                                        <span>Sesi Login Admin Supabase (Tarik Data &amp; Berkas)</span>
                                    </div>
                                    {activeSbSession && (
                                        <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold">
                                            Aktif
                                        </span>
                                    )}
                                </div>

                                {activeSbSession ? (
                                    <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-emerald-200 rounded-xl p-2.5">
                                        <div className="min-w-0">
                                            <div className="text-[11px] font-bold text-emerald-900 truncate">
                                                Login sebagai: {activeSbSession.email}
                                            </div>
                                            <div className="text-[10px] text-gray-500">
                                                Token sesi hanya tersimpan sementara di browser ini (tidak ikut sinkronisasi/cadangan).
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={isSbAuthBusy}
                                            onClick={async () => {
                                                setIsSbAuthBusy(true);
                                                setSbAuthError(null);
                                                try {
                                                    await signOutPsbSupabaseAdmin(scriptUrl, cloudApiKey);
                                                    setTestResult(null);
                                                    showToast('Sesi Admin Supabase ditutup.', 'info');
                                                } finally {
                                                    setIsSbAuthBusy(false);
                                                }
                                            }}
                                            className="px-2.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                                        >
                                            {isSbAuthBusy ? 'Keluar...' : 'Keluar Sesi'}
                                        </button>
                                    </div>
                                ) : (
                                    <div className="space-y-2">
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                            <input
                                                type="email"
                                                value={sbEmail}
                                                onChange={(e) => {
                                                    setSbEmail(e.target.value);
                                                    setSbAuthError(null);
                                                }}
                                                placeholder="Email admin (di Authentication > Users)"
                                                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden"
                                            />
                                            <input
                                                type="password"
                                                value={sbPassword}
                                                onChange={(e) => {
                                                    setSbPassword(e.target.value);
                                                    setSbAuthError(null);
                                                }}
                                                placeholder="Kata sandi admin Supabase"
                                                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden"
                                            />
                                        </div>
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <p className="text-[11px] text-gray-600 leading-snug flex-1 min-w-[200px]">
                                                Buat akun panitia di <strong>Authentication &gt; Users</strong>, daftarkan ke tabel <code>public.psb_admins</code> via SQL Editor, dan matikan <em>Allow new users to sign up</em>. Token login hanya disimpan sementara di browser.
                                            </p>
                                            <button
                                                type="button"
                                                disabled={isSbAuthBusy || !scriptUrl.trim() || !cloudApiKey.trim()}
                                                onClick={async () => {
                                                    setIsSbAuthBusy(true);
                                                    setSbAuthError(null);
                                                    try {
                                                        const sess = await signInPsbSupabaseAdmin({
                                                            endpointUrl: scriptUrl,
                                                            apiKey: cloudApiKey,
                                                            email: sbEmail,
                                                            password: sbPassword,
                                                        });
                                                        setSbPassword('');
                                                        setTestResult(null);
                                                        showToast(`Berhasil login Admin Supabase (${sess.email})!`, 'success');
                                                    } catch (err: any) {
                                                        setSbAuthError(err?.message || 'Login Admin Supabase gagal.');
                                                    } finally {
                                                        setIsSbAuthBusy(false);
                                                    }
                                                }}
                                                className="px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                                            >
                                                {isSbAuthBusy ? 'Memverifikasi...' : 'Login Admin Supabase'}
                                            </button>
                                        </div>
                                        {sbAuthError && (
                                            <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-900">
                                                {sbAuthError}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Test Connection Button & Result */}
                    <div className="space-y-2 pt-1">
                        <button
                            type="button"
                            onClick={handleTestConnection}
                            disabled={isTesting || !scriptUrl.trim()}
                            className="w-full h-9 px-3 rounded-xl border border-teal-300 bg-teal-50 hover:bg-teal-100/70 text-teal-900 font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50 shadow-2xs"
                        >
                            {isTesting ? (
                                <>
                                    <i className="bi bi-arrow-repeat animate-spin text-teal-700"></i>
                                    <span>Menguji respon {providerMeta.name}...</span>
                                </>
                            ) : (
                                <>
                                    <i className="bi bi-broadcast text-teal-700"></i>
                                    <span>Test Koneksi ke {providerMeta.name}</span>
                                </>
                            )}
                        </button>

                        {hasUnsavedKeyChanges && (
                            <div className="p-2.5 rounded-xl border border-amber-200 bg-amber-50 text-[11px] text-amber-900 leading-snug">
                                <i className="bi bi-exclamation-triangle-fill text-amber-600 mr-1.5"></i>
                                Kunci {backendProvider === 'gas' ? 'GAS' : 'Cloudflare Worker'} di form ini <strong>belum tersimpan</strong> ke pengaturan aplikasi. Setelah <strong>Test Koneksi</strong> berhasil (atau sebelum menutup jendela), pastikan klik <strong>Simpan Konfigurasi</strong> agar kunci tidak berubah lagi saat modal dibuka ulang.
                            </div>
                        )}

                        {testResult && (
                            <div
                                className={`p-3 rounded-xl border text-xs leading-relaxed whitespace-pre-line ${
                                    testResult.success
                                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                        : 'bg-rose-50 border-rose-200 text-rose-900'
                                }`}
                            >
                                {testResult.message}
                            </div>
                        )}
                    </div>

                    {/* Collapsible Setup Code Box */}
                    <div>
                        <button
                            type="button"
                            onClick={() => setShowScriptBox(!showScriptBox)}
                            className="w-full flex items-center justify-between px-3 py-2 bg-slate-100 hover:bg-slate-200/70 border border-slate-300 rounded-xl text-slate-800 font-semibold text-xs transition-colors"
                        >
                            <span className="flex items-center gap-1.5">
                                <i className="bi bi-code-slash text-teal-700"></i>
                                <span>{providerMeta.scriptButtonLabel}</span>
                            </span>
                            <i className={`bi ${showScriptBox ? 'bi-chevron-up' : 'bi-chevron-down'}`}></i>
                        </button>

                        {showScriptBox && (
                            <div className="mt-2 space-y-2">
                                {backendProvider === 'supabase' && (
                                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 leading-relaxed space-y-1">
                                        <strong>Setup / Pembaruan Supabase PSB (Aman v3):</strong>
                                        <ol className="list-decimal pl-4 mt-1 space-y-0.5">
                                            <li>Buat akun email+password khusus panitia di <strong>Authentication &gt; Users &gt; Add user</strong>.</li>
                                            <li>Jalankan SQL v3 di bawah via <strong>SQL Editor &gt; New Query</strong> (membuat daftar admin <code>psb_admins</code>, RLS ketat, rate limit, fungsi <code>psb_schema_version</code>, &amp; bucket privat <code>psb-berkas</code>).</li>
                                            <li><strong>Wajib daftarkan admin di <code>psb_admins</code></strong> agar akun dapat membaca data (lihat perintah <code>INSERT INTO public.psb_admins ...</code> di komentar bagian atas SQL).</li>
                                            <li>Sebagai lapisan tambahan, matikan <em>&ldquo;Allow new users to sign up&rdquo;</em> di <strong>Authentication &gt; Settings</strong>, lalu login di kolom Sesi Admin di atas.</li>
                                        </ol>
                                    </div>
                                )}
                                {backendProvider === 'cloudflare_d1' && (
                                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 leading-relaxed space-y-1">
                                        <strong>Setup Cloudflare Worker D1 + R2 (Terharden v1):</strong>
                                        <ol className="list-decimal pl-4 mt-1 space-y-0.5">
                                            <li>Buat <strong>D1 Database</strong> (<code>db_psb</code>) dan jalankan query SQL <code>CREATE TABLE psb_submissions</code> pada baris atas kode Worker di bawah.</li>
                                            <li>Buat <strong>R2 Bucket</strong> (tetap <strong>Privat</strong>, misal <code>psb-berkas</code> — jangan aktifkan Public Access).</li>
                                            <li>Di Worker Settings &gt; Bindings &amp; Variables: pasang D1 <code>DB</code>, R2 <code>R2_BUCKET</code>, dua Secret wajib <code>PUBLIC_WRITE_KEY</code> dan <code>ADMIN_KEY</code> (salin dari kolom di atas), serta opsional binding <code>RATE_LIMITER</code>.</li>
                                            <li>Deploy Worker, tempel URL <code>*.workers.dev</code> ke kolom di atas, lalu klik <strong>Simpan Konfigurasi</strong> &amp; terbitkan ulang formulir HTML.</li>
                                        </ol>
                                    </div>
                                )}
                                {backendProvider === 'cloudflare_r2' && (
                                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 leading-relaxed space-y-1">
                                        <strong>Setup Cloudflare Worker R2 Only (Terharden v1):</strong>
                                        <ol className="list-decimal pl-4 mt-1 space-y-0.5">
                                            <li>Buat 1 <strong>R2 Bucket</strong> baru (tetap <strong>Privat</strong>, jangan aktifkan r2.dev/Public Access).</li>
                                            <li>Buat Worker, tempel kode di bawah, lalu di Settings &gt; Bindings &amp; Variables pasang R2 <code>R2_BUCKET</code>, Secret <code>PUBLIC_WRITE_KEY</code> dan <code>ADMIN_KEY</code> (harus berbeda, salin dari kolom di atas), serta opsional <code>RATE_LIMITER</code>.</li>
                                            <li>Deploy Worker, tempel URL <code>*.workers.dev</code> di atas, klik <strong>Simpan Konfigurasi</strong> &amp; terbitkan ulang formulir HTML.</li>
                                        </ol>
                                    </div>
                                )}
                                {backendProvider === 'gas' && (
                                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 leading-relaxed space-y-1.5">
                                        <div>
                                            <strong>Setup Awal / Pembaruan Script GAS:</strong>
                                            <ol className="list-decimal pl-4 mt-1 space-y-0.5">
                                                <li>Buka <strong>Google Spreadsheet</strong> panitia PSB &gt; <strong>Ekstensi &gt; Apps Script</strong> (wajib dibuat dari Spreadsheet, bukan script kosong).</li>
                                                <li>Tempel kode di bawah (kunci <code>DEFAULT_PUBLIC_KEY</code> &amp; <code>DEFAULT_ADMIN_KEY</code> sudah otomatis tertanam), lalu simpan (<kbd>Ctrl+S</kbd>).</li>
                                                <li>Klik <strong>Deploy &gt; New deployment &gt; Web app</strong> &gt; Execute as: <strong>Me</strong> &gt; Who has access: <strong>Anyone (Siapa saja)</strong> &gt; salin URL <code>/exec</code>. Jika memperbarui script lama, wajib klik <strong>Deploy &gt; Manage deployments &gt; Edit &gt; Version: New version</strong> (jangan hanya klik Save!).</li>
                                                <li>Jalankan fungsi <code>makeExistingFilesPrivate()</code> 1x di editor jika sebelumnya pernah memakai script lama, lalu klik <strong>Simpan Konfigurasi</strong> &amp; <strong>terbitkan ulang formulir HTML</strong>.</li>
                                            </ol>
                                        </div>
                                        <div>
                                            <strong>Catatan Lintas Tahun &amp; Lampiran:</strong> 1 URL GAS yang sama bisa terus dipakai untuk tahun ajaran berikutnya—tab Sheet (<code>Nama Formulir (2026-2027)</code>) &amp; folder Drive (<code>berkas-psb-&lt;tahun&gt;</code>) otomatis dipisah per tahun ajaran (membuat Spreadsheet baru hanya opsional jika ingin memisah file). Berkas lampiran PSB diunggah mentah agar tetap dapat dibuka di Google Drive/backend panitia.
                                        </div>
                                    </div>
                                )}
                                <div className="rounded-xl border border-slate-700/80 overflow-hidden bg-slate-900 shadow-sm">
                                    <div className="bg-slate-800 px-3 py-2 border-b border-slate-700 flex items-center justify-between gap-2">
                                        <span className="text-[11px] font-bold text-slate-100 truncate">
                                            {providerMeta.name} ({providerMeta.scriptBadge})
                                        </span>
                                        <button
                                            type="button"
                                            onClick={handleCopyScript}
                                            className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                                                copiedScript ? 'bg-emerald-600 text-white' : 'bg-teal-600 hover:bg-teal-500 text-white'
                                            }`}
                                        >
                                            <i className={`bi ${copiedScript ? 'bi-check2-all' : 'bi-clipboard'}`}></i>
                                            <span>{copiedScript ? 'Tersalin!' : 'Salin Kode'}</span>
                                        </button>
                                    </div>
                                    <textarea
                                        readOnly
                                        value={setupScriptCode}
                                        rows={7}
                                        className="w-full bg-slate-950 text-emerald-300 font-mono text-[11px] p-3 border-0 focus:ring-0 focus:outline-hidden resize-y leading-relaxed"
                                    />
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* Modal Footer */}
                <div className="p-4 bg-gray-50 border-t border-gray-200 flex items-center justify-end gap-2 shrink-0">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 rounded-xl text-gray-600 hover:bg-gray-200 text-xs font-semibold transition-colors"
                    >
                        Tutup
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={isSaving}
                        className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold shadow-2xs transition-colors flex items-center gap-1.5 disabled:opacity-50"
                    >
                        {isSaving ? (
                            <>
                                <i className="bi bi-arrow-repeat animate-spin"></i>
                                <span>Menyimpan...</span>
                            </>
                        ) : (
                            <>
                                <i className="bi bi-check2-circle"></i>
                                <span>Simpan Konfigurasi</span>
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
};
