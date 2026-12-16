import React, { useState } from 'react';
import type { PondokSettings } from '../../../types';
import { SensitiveInput } from './SensitiveInput';
import { useAppContext } from '../../../AppContext';
import {
    CURRENT_SYNC_D1_WORKER_SCRIPT_VERSION,
    SYNC_D1_SQL_SCHEMA,
    SYNC_D1_WORKER_SCRIPT,
} from '../../../services/syncD1WorkerScripts';
import {
    D1RecordStoreAdapter,
    D1WorkerHttpError,
    type D1MemberSummary,
    type D1WhoAmIResult,
} from '../../../services/syncProviders/d1Adapter';

export interface D1PairingOverride {
    workerUrl?: string;
    memberKey: string;
    tenantId?: string;
    role?: 'admin' | 'staff' | 'viewer';
    label?: string;
}

interface CloudflareD1PanelProps {
    localSettings: PondokSettings;
    savedCloudConfig: PondokSettings['cloudSyncConfig'];
    onSyncConfigChange: (field: string, value: unknown) => void;
    onGeneratePairingCode: (d1Override?: D1PairingOverride) => Promise<void>;
}

export const CloudflareD1Panel: React.FC<CloudflareD1PanelProps> = ({
    localSettings,
    savedCloudConfig,
    onSyncConfigChange,
    onGeneratePairingCode,
}) => {
    const { showToast, showConfirmation, currentUser } = useAppContext();
    const config = localSettings.cloudSyncConfig;

    const effectiveWorkerUrl = (config.d1WorkerUrl || savedCloudConfig.d1WorkerUrl || '').trim();
    const effectiveTenantId = (config.d1TenantId || savedCloudConfig.d1TenantId || 'default').trim() || 'default';
    const effectiveOwnerKey = (config.d1OwnerKey || savedCloudConfig.d1OwnerKey || '').trim();
    const effectiveMemberKey = (config.d1MemberKey || savedCloudConfig.d1MemberKey || '').trim();
    const effectiveLegacyToken = (config.d1ApiToken || savedCloudConfig.d1ApiToken || '').trim();

    const isAdminUser = Boolean(
        currentUser?.role === 'admin' || currentUser?.permissions?.syncAdmin || effectiveOwnerKey
    );

    const [showOwnerKeyInput, setShowOwnerKeyInput] = useState<boolean>(() => isAdminUser);
    const [copiedSql, setCopiedSql] = useState(false);
    const [copiedScript, setCopiedScript] = useState(false);

    const [isTesting, setIsTesting] = useState(false);
    const [testResult, setTestResult] = useState<{
        ok: boolean;
        version?: number;
        isOutdated?: boolean;
        whoami?: D1WhoAmIResult;
        message?: string;
        errorCode?: string;
    } | null>(null);

    // Member management states (Owner only)
    const [members, setMembers] = useState<D1MemberSummary[]>([]);
    const [isLoadingMembers, setIsLoadingMembers] = useState(false);
    const [newMemberRole, setNewMemberRole] = useState<'admin' | 'staff' | 'viewer'>('staff');
    const [newMemberLabel, setNewMemberLabel] = useState('');
    const [isCreatingMember, setIsCreatingMember] = useState(false);
    const [newlyCreatedMemberKey, setNewlyCreatedMemberKey] = useState<{
        memberKey: string;
        role: 'admin' | 'staff' | 'viewer';
        label: string;
        tenantId: string;
    } | null>(null);
    const [copiedNewKey, setCopiedNewKey] = useState(false);
    const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);
    const [revokingMemberId, setRevokingMemberId] = useState<string | null>(null);

    const isConfigured = Boolean(
        effectiveWorkerUrl && (effectiveOwnerKey || effectiveMemberKey || effectiveLegacyToken)
    );

    const normalizeWorkerUrl = (raw: string): string => {
        let clean = raw.trim().replace(/\/+$/, '');
        if (clean && !clean.startsWith('http://') && !clean.startsWith('https://')) {
            clean = `https://${clean}`;
        }
        return clean;
    };

    const buildAdapter = (requireOwner: boolean = false): D1RecordStoreAdapter => {
        const cleanUrl = normalizeWorkerUrl(effectiveWorkerUrl);
        if (!cleanUrl) {
            throw new Error('URL Cloudflare Worker D1 belum diisi.');
        }
        if (requireOwner && !effectiveOwnerKey) {
            throw new Error('OWNER_KEY wajib diisi untuk mengelola daftar anggota D1.');
        }
        if (!effectiveOwnerKey && !effectiveMemberKey && !effectiveLegacyToken) {
            throw new Error('Isi Owner Key atau Member Key terlebih dahulu.');
        }
        return new D1RecordStoreAdapter({
            workerUrl: cleanUrl,
            ownerKey: effectiveOwnerKey || undefined,
            memberKey: effectiveMemberKey || undefined,
            legacyApiToken: effectiveLegacyToken || undefined,
            tenantId: effectiveTenantId,
        });
    };

    const handleCopySqlSchema = () => {
        navigator.clipboard.writeText(SYNC_D1_SQL_SCHEMA);
        setCopiedSql(true);
        showToast('Skema SQL D1 berhasil disalin ke clipboard!', 'success');
        setTimeout(() => setCopiedSql(false), 2500);
    };

    const handleCopyWorkerScript = () => {
        navigator.clipboard.writeText(SYNC_D1_WORKER_SCRIPT);
        setCopiedScript(true);
        showToast('Skrip Worker D1 berhasil disalin ke clipboard!', 'success');
        setTimeout(() => setCopiedScript(false), 2500);
    };

    const handleTestConnection = async () => {
        const cleanUrl = normalizeWorkerUrl(effectiveWorkerUrl);
        if (!cleanUrl) {
            showToast('Harap isi URL Worker D1 terlebih dahulu.', 'error');
            return;
        }

        setIsTesting(true);
        setTestResult(null);

        try {
            const probeAdapter = new D1RecordStoreAdapter({
                workerUrl: cleanUrl,
                ownerKey: effectiveOwnerKey || undefined,
                memberKey: effectiveMemberKey || undefined,
                legacyApiToken: effectiveLegacyToken || undefined,
                tenantId: effectiveTenantId,
            });

            const ver = await probeAdapter.checkVersion();
            if (ver.service !== 'esantri-d1-sync') {
                throw new Error('Worker merespons, tetapi bukan skrip Sinkronisasi D1 e-Santri (esantri-d1-sync) yang valid.');
            }

            let who: D1WhoAmIResult | undefined;
            if (effectiveOwnerKey || effectiveMemberKey || effectiveLegacyToken) {
                who = await probeAdapter.whoami();
                onSyncConfigChange('d1MemberRole', who.role);
                if (who.label) {
                    onSyncConfigChange('d1MemberLabel', who.label);
                }
            }

            const roleText = who
                ? ` Terautentikasi sebagai ${who.role.toUpperCase()}${who.label ? ` (${who.label})` : ''} di tenant "${who.tenantId}".`
                : ' Masukkan Owner Key atau Member Key lalu uji lagi untuk memverifikasi autentikasi.';

            setTestResult({
                ok: true,
                version: ver.scriptVersion,
                isOutdated: ver.isOutdated,
                whoami: who,
                message: ver.isOutdated
                    ? `Worker terhubung (v${ver.scriptVersion}), namun skrip versi lama! Salin versi terbaru v${ver.expectedVersion} dan deploy ulang.${roleText}`
                    : `Worker D1 terhubung sempurna (v${ver.scriptVersion}).${roleText}`,
            });

            if (ver.isOutdated) {
                showToast(`Skrip Worker D1 versi lama (v${ver.scriptVersion}). Salin versi v${ver.expectedVersion}.`, 'info');
            } else {
                showToast(`Koneksi Worker D1 Berhasil! (v${ver.scriptVersion})`, 'success');
            }
        } catch (err) {
            const msg = (err as Error)?.message || 'Gagal menghubungi Worker D1.';
            const errorCode = err instanceof D1WorkerHttpError ? err.code : undefined;
            setTestResult({
                ok: false,
                message: msg,
                errorCode,
            });
            showToast(`Uji koneksi D1 gagal: ${msg}`, 'error');
        } finally {
            setIsTesting(false);
        }
    };

    const handleLoadMembers = async () => {
        setIsLoadingMembers(true);
        try {
            const adapter = buildAdapter(true);
            const list = await adapter.listMembers();
            setMembers(list);
        } catch (err) {
            showToast(`Gagal memuat anggota D1: ${(err as Error).message}`, 'error');
        } finally {
            setIsLoadingMembers(false);
        }
    };

    const handleCreateMember = async () => {
        const cleanLabel = newMemberLabel.trim();
        if (!cleanLabel) {
            showToast('Masukkan nama/label perangkat anggota (mis. Kasir Koperasi).', 'error');
            return;
        }
        setIsCreatingMember(true);
        try {
            const adapter = buildAdapter(true);
            const res = await adapter.createMember(newMemberRole, cleanLabel);
            setMembers((prev) => [res.member, ...prev]);
            setNewlyCreatedMemberKey({
                memberKey: res.memberKey,
                role: res.member.role,
                label: res.member.label,
                tenantId: res.member.tenantId,
            });
            setNewMemberLabel('');
            showToast(`Kunci anggota "${res.member.label}" berhasil dibuat!`, 'success');
        } catch (err) {
            showToast(`Gagal membuat anggota: ${(err as Error).message}`, 'error');
        } finally {
            setIsCreatingMember(false);
        }
    };

    const handleChangeMemberRole = async (memberId: string, nextRole: 'admin' | 'staff' | 'viewer') => {
        setUpdatingMemberId(memberId);
        try {
            const adapter = buildAdapter(true);
            await adapter.updateMemberRole(memberId, nextRole);
            setMembers((prev) =>
                prev.map((m) => (m.memberId === memberId ? { ...m, role: nextRole } : m))
            );
            showToast(`Role anggota berhasil diubah menjadi ${nextRole}.`, 'success');
        } catch (err) {
            showToast(`Gagal mengubah role anggota: ${(err as Error).message}`, 'error');
        } finally {
            setUpdatingMemberId(null);
        }
    };

    const handleRevokeMember = (member: D1MemberSummary) => {
        showConfirmation(
            'Cabut Kunci Anggota D1',
            `Yakin ingin mencabut akses "${member.label || member.memberId}" (${member.role})? Mulai permintaan berikutnya perangkat tersebut langsung ditolak (401 Unauthorized).`,
            async () => {
                setRevokingMemberId(member.memberId);
                try {
                    const adapter = buildAdapter(true);
                    await adapter.revokeMember(member.memberId);
                    setMembers((prev) =>
                        prev.map((m) =>
                            m.memberId === member.memberId ? { ...m, revokedAt: Date.now() } : m
                        )
                    );
                    showToast(`Akses "${member.label || member.memberId}" berhasil dicabut.`, 'success');
                } catch (err) {
                    showToast(`Gagal mencabut akses anggota: ${(err as Error).message}`, 'error');
                } finally {
                    setRevokingMemberId(null);
                }
            }
        );
    };

    return (
        <div className="space-y-6">
            <div className="app-panel-soft grid grid-cols-1 gap-4 rounded-[24px] p-5 sm:p-6">
                {/* Header */}
                <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-lg bg-cyan-100 text-cyan-700 flex items-center justify-center font-bold text-sm">
                            <i className="bi bi-hdd-stack"></i>
                        </div>
                        <div>
                            <h4 className="font-bold text-cyan-950 text-sm">Cloudflare D1 + Workers (Model Real-Time Edge SQLite)</h4>
                            <p className="text-[11px] text-cyan-800/80">
                                Polling Adaptif 5 detik / 45 detik • LWW + Monotonic Cursor • Kuota Gratis 5 Juta Baca &amp; 100 Ribu Tulis/Hari
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => window.dispatchEvent(new CustomEvent('open-panduan', { detail: 'd1' }))}
                            className="text-xs text-cyan-800 hover:text-cyan-950 hover:underline flex items-center gap-1 font-semibold bg-cyan-100/70 hover:bg-cyan-100 px-2.5 py-1 rounded-lg border border-cyan-200 transition-colors"
                        >
                            <i className="bi bi-question-circle"></i> Panduan D1
                        </button>
                        {isConfigured && (
                            <span className="text-green-700 text-xs font-bold bg-green-100 px-2.5 py-1 rounded-full border border-green-200 flex items-center gap-1">
                                <i className="bi bi-check-circle-fill"></i> Terkonfigurasi
                            </span>
                        )}
                    </div>
                </div>

                {/* Test Connection & Version Banner */}
                {testResult && (
                    <div
                        className={`rounded-[18px] border p-3.5 text-xs space-y-1 ${
                            testResult.ok
                                ? testResult.isOutdated
                                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                                    : 'border-green-300 bg-green-50 text-green-950'
                                : 'border-red-300 bg-red-50 text-red-950'
                        }`}
                    >
                        <div className="font-bold flex items-center gap-1.5">
                            <i
                                className={`bi ${
                                    testResult.ok
                                        ? testResult.isOutdated
                                            ? 'bi-exclamation-triangle-fill text-amber-600'
                                            : 'bi-check-circle-fill text-green-600'
                                        : 'bi-exclamation-triangle-fill text-red-600'
                                }`}
                            ></i>
                            <span>
                                {testResult.ok
                                    ? testResult.isOutdated
                                        ? 'Skrip Worker D1 Anda Versi Lama — Salin Skrip Terbaru'
                                        : 'Hasil Uji Koneksi Worker Cloudflare D1'
                                    : 'Uji Koneksi D1 Gagal'}
                            </span>
                        </div>
                        <p className="text-[11px] leading-relaxed">{testResult.message}</p>
                        {!testResult.ok && testResult.errorCode === 'DB_NOT_BOUND' && (
                            <div className="mt-2 rounded-xl border border-red-200 bg-white/80 p-2.5 text-[11px] text-red-900 space-y-1">
                                <p className="font-bold">Cara Memeriksa di Dashboard Cloudflare:</p>
                                <ol className="list-decimal list-inside space-y-0.5 text-red-800">
                                    <li>
                                        Worker sudah merespons (skrip aktif), tetapi <code>env.DB</code> kosong. Buka Worker terkait &rarr; <strong>Settings &gt; Bindings</strong> (bukan menu <em>Variables and Secrets</em>).
                                    </li>
                                    <li>
                                        Klik <strong>+ Add</strong> &rarr; pilih <strong>D1 database</strong>. Isi <strong>Variable name</strong> persis <code>DB</code> (huruf kapital semua, bukan nama database), lalu pilih database Anda di dropdown <strong>D1 database</strong>.
                                    </li>
                                    <li>
                                        Pastikan Anda menekan <strong>Deploy / Save</strong> setelah menambah binding agar aktif di deployment Production (bukan hanya Preview).
                                    </li>
                                    <li>
                                        Pastikan URL Worker di atas sama persis dengan Worker tempat binding <code>DB</code> dipasang.
                                    </li>
                                </ol>
                            </div>
                        )}
                        {!testResult.ok && testResult.errorCode === 'MISCONFIGURED_WORKER' && (
                            <p className="mt-1.5 text-[11px] text-red-800 bg-white/80 rounded-lg border border-red-200 px-2.5 py-1.5">
                                Buka Worker Anda &rarr; <strong>Settings &gt; Variables and Secrets</strong> &rarr; tambahkan Secret bernama persis <code>OWNER_KEY</code>, lalu pastikan sudah di-Deploy.
                            </p>
                        )}
                    </div>
                )}

                {/* Two-Key Security Model Notice */}
                <div className="rounded-[18px] border border-cyan-200 bg-cyan-50/80 p-3.5 text-xs text-cyan-900 space-y-1.5">
                    <div className="font-bold flex items-center gap-1.5">
                        <i className="bi bi-shield-check text-cyan-600"></i> Pola Keamanan Dua Kunci (Owner Key vs Member Key):
                    </div>
                    <ul className="list-disc list-inside text-[11px] space-y-0.5 text-cyan-800">
                        <li>
                            <strong>Owner Key (<code>OWNER_KEY</code>):</strong> Secret Worker hanya untuk perangkat Pemilik/Admin Inti guna mengelola anggota dan sinkronisasi penuh. <strong>Jangan pernah dibagikan atau dimasukkan ke kode pairing.</strong>
                        </li>
                        <li>
                            <strong>Member Key (<code>X-Member-Key</code>):</strong> Kunci unik per perangkat/staff dengan role <code>admin</code>, <code>staff</code>, atau <code>viewer</code> yang disimpan Worker sebagai hash SHA-256 dan dapat dicabut kapan saja.
                        </li>
                        <li>
                            <strong>E2EE Tetap Utuh:</strong> Bila modul Sync E2EE aktif, Worker dan D1 hanya menyimpan ciphertext terenkripsi dan metadata seq/tabel tanpa bisa membaca isi data pondok.
                        </li>
                    </ul>
                </div>

                {/* Copy SQL Schema & Worker Script */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-3.5 bg-slate-50 rounded-[18px] border border-slate-200 flex flex-col justify-between gap-2.5">
                        <div>
                            <span className="text-xs font-bold text-slate-800 block">
                                1. Skema SQL Database D1
                            </span>
                            <span className="text-[11px] text-slate-500">
                                Jalankan SQL ini di Cloudflare Dashboard &rarr; D1 &rarr; Console untuk membuat tabel <code>records</code>, <code>tenant_seq</code>, dan <code>members</code>.
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={handleCopySqlSchema}
                            className="self-start px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 shadow-xs"
                        >
                            <i className={`bi ${copiedSql ? 'bi-check-lg' : 'bi-database-add'}`}></i>
                            {copiedSql ? 'SQL Tersalin' : 'Salin Skema SQL D1'}
                        </button>
                    </div>

                    <div className="p-3.5 bg-slate-50 rounded-[18px] border border-slate-200 flex flex-col justify-between gap-2.5">
                        <div>
                            <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-slate-800">
                                    2. Skrip Cloudflare Worker
                                </span>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-100 text-cyan-800 border border-cyan-200">
                                    v{CURRENT_SYNC_D1_WORKER_SCRIPT_VERSION}
                                </span>
                            </div>
                            <span className="text-[11px] text-slate-500 block mt-0.5">
                                Tempel ke Worker, pasang D1 binding bernama <code>DB</code>, dan atur Secret <code>OWNER_KEY</code> (minimal 24 karakter acak).
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={handleCopyWorkerScript}
                            className="self-start px-3 py-1.5 bg-cyan-600 hover:bg-cyan-700 text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 shadow-xs"
                        >
                            <i className={`bi ${copiedScript ? 'bi-check-lg' : 'bi-clipboard'}`}></i>
                            {copiedScript ? 'Skrip Tersalin' : 'Salin Skrip Worker D1'}
                        </button>
                    </div>
                </div>

                {/* Endpoint, Tenant & Keys Form */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="md:col-span-2">
                        <label className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-gray-700">
                            Cloudflare Worker API URL <span className="text-red-500">*</span>
                        </label>
                        <div className="flex gap-2">
                            <input
                                type="text"
                                value={config.d1WorkerUrl || ''}
                                onChange={(e) => onSyncConfigChange('d1WorkerUrl', e.target.value)}
                                placeholder="https://esantri-d1-sync.subdomain.workers.dev"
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
                                        <i className="bi bi-lightning-charge"></i> Uji Koneksi &amp; Versi
                                    </>
                                )}
                            </button>
                        </div>
                    </div>

                    <div>
                        <label className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-gray-700">
                            ID Tenant Pondok (Default: default)
                        </label>
                        <input
                            type="text"
                            value={config.d1TenantId || ''}
                            onChange={(e) => onSyncConfigChange('d1TenantId', e.target.value)}
                            placeholder="default"
                            className="app-input text-xs font-mono"
                        />
                        <span className="text-[10px] text-gray-500 mt-1 block">
                            Pisahkan beberapa pondok/cabang pada satu D1 yang sama, atau biarkan <code>default</code>.
                        </span>
                    </div>

                    <div>
                        <label className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-gray-700">
                            Nama Database D1 (Opsional / Catatan)
                        </label>
                        <input
                            type="text"
                            value={config.d1DatabaseName || ''}
                            onChange={(e) => onSyncConfigChange('d1DatabaseName', e.target.value)}
                            placeholder="esantri-db"
                            className="app-input text-xs"
                        />
                        <span className="text-[10px] text-gray-500 mt-1 block">
                            Catatan referensi nama database D1 yang di-bind ke Worker sebagai <code>DB</code>.
                        </span>
                    </div>

                    <div className={showOwnerKeyInput ? '' : 'md:col-span-2'}>
                        <label className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-gray-700">
                            Member Key (Kunci Perangkat / Staff)
                        </label>
                        <SensitiveInput
                            value={config.d1MemberKey || ''}
                            onChange={(val) => onSyncConfigChange('d1MemberKey', val)}
                            placeholder="esd1_... (kunci perangkat terhubung)"
                        />
                        <span className="text-[10px] text-gray-500 mt-1 block">
                            Terisi otomatis saat perangkat staff dipasangkan lewat Kode Pairing v2. Role saat ini:{' '}
                            <strong>{config.d1MemberRole || savedCloudConfig.d1MemberRole || (effectiveOwnerKey ? 'owner' : 'belum diuji')}</strong>
                            {(config.d1MemberLabel || savedCloudConfig.d1MemberLabel) ? ` (${config.d1MemberLabel || savedCloudConfig.d1MemberLabel})` : ''}.
                        </span>
                    </div>

                    {showOwnerKeyInput && (
                        <div>
                            <div className="flex items-center justify-between mb-1.5">
                                <label className="text-xs font-bold uppercase tracking-wider text-red-700">
                                    Owner Key <span className="font-semibold">(Rahasia Pemilik Pusat)</span>
                                </label>
                                {savedCloudConfig.d1OwnerKey && !config.d1OwnerKey && (
                                    <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                                        <i className="bi bi-shield-check-fill mr-1"></i> Tersimpan Aman di DB
                                    </span>
                                )}
                            </div>
                            <SensitiveInput
                                value={config.d1OwnerKey || ''}
                                onChange={(val) => onSyncConfigChange('d1OwnerKey', val)}
                                placeholder="Secret OWNER_KEY pada Worker Cloudflare"
                            />
                            <span className="text-[10px] text-red-700 mt-1 block">
                                <strong>Peringatan:</strong> Jangan bagikan Owner Key atau memasukkannya ke kode pairing! Gunakan bagian Manajemen Anggota di bawah untuk membuat Member Key per perangkat.
                            </span>
                        </div>
                    )}
                </div>

                {!showOwnerKeyInput && (
                    <div>
                        <button
                            type="button"
                            onClick={() => setShowOwnerKeyInput(true)}
                            className="text-xs font-semibold text-cyan-700 hover:text-cyan-900 underline"
                        >
                            Tampilkan input Owner Key (Khusus Pemilik Pusat)
                        </button>
                    </div>
                )}

                {effectiveLegacyToken && !effectiveOwnerKey && !effectiveMemberKey && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
                        <i className="bi bi-info-circle-fill mr-1 text-amber-600"></i>
                        Token lama (<code>d1ApiToken</code>) terdeteksi. Disarankan memindahkannya ke <strong>Owner Key</strong> (untuk Admin Pusat) atau membuat <strong>Member Key</strong> baru demi keamanan pemisahan peran.
                    </div>
                )}

                {/* Member Management Card (Owner Only) */}
                {effectiveWorkerUrl && effectiveOwnerKey && (
                    <div className="rounded-[20px] border border-cyan-200 bg-white p-4 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <h5 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                                    <i className="bi bi-people-fill text-cyan-600"></i>
                                    Manajemen Anggota &amp; Kunci Perangkat (Khusus Owner)
                                </h5>
                                <p className="text-[11px] text-slate-500">
                                    Buat kunci khusus per perangkat (Admin, Staff, atau Viewer). Kunci hanya ditampilkan satu kali saat dibuat.
                                </p>
                            </div>
                            <button
                                type="button"
                                disabled={isLoadingMembers}
                                onClick={() => { void handleLoadMembers(); }}
                                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                            >
                                <i className={`bi ${isLoadingMembers ? 'bi-arrow-repeat animate-spin' : 'bi-arrow-clockwise'}`}></i>
                                {isLoadingMembers ? 'Memuat...' : 'Muat Anggota'}
                            </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-slate-50 p-3 rounded-xl border border-slate-200">
                            <div className="sm:col-span-5">
                                <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                                    Label Perangkat / Petugas
                                </label>
                                <input
                                    type="text"
                                    value={newMemberLabel}
                                    onChange={(e) => setNewMemberLabel(e.target.value)}
                                    placeholder="Mis: Kasir Putra / Operator PSB"
                                    className="app-input text-xs w-full"
                                />
                            </div>
                            <div className="sm:col-span-3">
                                <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                                    Role Izin
                                </label>
                                <select
                                    value={newMemberRole}
                                    onChange={(e) => setNewMemberRole(e.target.value as 'admin' | 'staff' | 'viewer')}
                                    className="app-input text-xs w-full"
                                >
                                    <option value="staff">Staff (Operasional)</option>
                                    <option value="admin">Admin (Penuh)</option>
                                    <option value="viewer">Viewer (Hanya Baca)</option>
                                </select>
                            </div>
                            <div className="sm:col-span-4">
                                <button
                                    type="button"
                                    disabled={isCreatingMember}
                                    onClick={() => { void handleCreateMember(); }}
                                    className="w-full py-2 px-3 rounded-xl bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                                >
                                    <i className="bi bi-key-fill"></i>
                                    {isCreatingMember ? 'Membuat...' : 'Buat Kunci Anggota Baru'}
                                </button>
                            </div>
                        </div>

                        {newlyCreatedMemberKey && (
                            <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-3.5 space-y-2.5 text-xs">
                                <div className="font-bold text-emerald-950 flex items-center gap-1.5">
                                    <i className="bi bi-check-circle-fill text-emerald-600"></i>
                                    Kunci Anggota Baru untuk &ldquo;{newlyCreatedMemberKey.label}&rdquo; ({newlyCreatedMemberKey.role})
                                </div>
                                <p className="text-[11px] text-emerald-900">
                                    Salin kunci ini sekarang atau langsung bungkus menjadi Kode Pairing v2 terenkripsi. Worker hanya menyimpan hash SHA-256 sehingga kunci tidak dapat dilihat lagi setelah kotak ini ditutup.
                                </p>
                                <div className="flex flex-wrap items-center gap-2 bg-white p-2.5 rounded-lg border border-emerald-200">
                                    <code className="text-[11px] font-mono break-all flex-1 text-slate-800">
                                        {newlyCreatedMemberKey.memberKey}
                                    </code>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            navigator.clipboard.writeText(newlyCreatedMemberKey.memberKey);
                                            setCopiedNewKey(true);
                                            showToast('Kunci anggota disalin!', 'success');
                                            setTimeout(() => setCopiedNewKey(false), 2000);
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold"
                                    >
                                        <i className={`bi ${copiedNewKey ? 'bi-check-lg text-green-600' : 'bi-clipboard'}`}></i> {copiedNewKey ? 'Tersalin' : 'Salin'}
                                    </button>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            void onGeneratePairingCode({
                                                workerUrl: effectiveWorkerUrl,
                                                memberKey: newlyCreatedMemberKey.memberKey,
                                                tenantId: newlyCreatedMemberKey.tenantId,
                                                role: newlyCreatedMemberKey.role,
                                                label: newlyCreatedMemberKey.label,
                                            });
                                        }}
                                        className="px-3.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5"
                                    >
                                        <i className="bi bi-qr-code"></i> Buat Kode Pairing v2 untuk Anggota Ini
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setNewlyCreatedMemberKey(null)}
                                        className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-600 text-xs font-semibold hover:bg-slate-50"
                                    >
                                        Tutup
                                    </button>
                                </div>
                            </div>
                        )}

                        {members.length > 0 && (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs border-collapse">
                                    <thead>
                                        <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                                            <th className="py-2 pr-3">Label / ID</th>
                                            <th className="py-2 pr-3">Role</th>
                                            <th className="py-2 pr-3">Status</th>
                                            <th className="py-2 text-right">Aksi</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {members.map((m) => {
                                            const isRevoked = Boolean(m.revokedAt);
                                            return (
                                                <tr key={m.memberId}>
                                                    <td className="py-2 pr-3">
                                                        <div className="font-bold text-slate-800">{m.label || m.memberId}</div>
                                                        <div className="text-[10px] text-slate-400 font-mono">{m.memberId}</div>
                                                    </td>
                                                    <td className="py-2 pr-3">
                                                        <select
                                                            disabled={isRevoked || updatingMemberId === m.memberId}
                                                            value={m.role}
                                                            onChange={(e) => {
                                                                void handleChangeMemberRole(
                                                                    m.memberId,
                                                                    e.target.value as 'admin' | 'staff' | 'viewer'
                                                                );
                                                            }}
                                                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold disabled:bg-slate-100"
                                                        >
                                                            <option value="admin">admin</option>
                                                            <option value="staff">staff</option>
                                                            <option value="viewer">viewer</option>
                                                        </select>
                                                    </td>
                                                    <td className="py-2 pr-3">
                                                        {isRevoked ? (
                                                            <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-bold">
                                                                Dicabut
                                                            </span>
                                                        ) : (
                                                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-bold">
                                                                Aktif
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="py-2 text-right">
                                                        {!isRevoked && (
                                                            <button
                                                                type="button"
                                                                disabled={revokingMemberId === m.memberId}
                                                                onClick={() => handleRevokeMember(m)}
                                                                className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[11px] font-bold disabled:opacity-50"
                                                            >
                                                                {revokingMemberId === m.memberId ? 'Mencabut...' : 'Cabut'}
                                                            </button>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                )}

                <div className="border-t border-cyan-200/60 pt-4 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <p className="text-xs text-gray-600">
                        Klik <strong>&ldquo;Simpan Perubahan&rdquo;</strong> di bawah untuk mengaktifkan sinkronisasi real-time D1.
                    </p>
                    {effectiveWorkerUrl && effectiveMemberKey ? (
                        <button
                            type="button"
                            onClick={() => { void onGeneratePairingCode(); }}
                            className="flex items-center gap-2 rounded-[16px] bg-cyan-600 hover:bg-cyan-700 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors"
                        >
                            <i className="bi bi-qr-code"></i> Bagikan Sesi Pairing (Member Key)
                        </button>
                    ) : (
                        <span className="text-[11px] text-slate-500 italic">
                            Untuk membuat Kode Pairing Staff, isi Member Key atau buat anggota baru di atas (Owner Key tidak pernah disertakan).
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
};
