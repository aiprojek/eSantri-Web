import React, { useCallback, useEffect, useState } from 'react';
import type { PondokSettings } from '../../../types';
import { SensitiveInput } from './SensitiveInput';
import { useAppContext } from '../../../AppContext';
import {
    CURRENT_SYNC_SUPABASE_SCHEMA_VERSION,
    SYNC_SUPABASE_MIGRATION_V1_TO_V2_SQL,
    SYNC_SUPABASE_SQL_SETUP,
} from '../../../services/syncSupabaseScripts';
import {
    buildSupabaseGoogleOAuthUrl,
    completeSupabaseOAuthCallbackIfPresent,
    ESANTRI_SUPABASE_SESSION_CHANGED_EVENT,
    extractSupabaseBaseUrl,
    getSupabaseSyncSession,
    isSupabaseSecretKey,
    signInSupabaseSyncWithPassword,
    signOutSupabaseSync,
    signUpSupabaseSyncWithPassword,
    type SupabaseSyncAuthSession,
} from '../../../services/supabaseClient';
import {
    SupabaseRecordStoreAdapter,
    type SupabaseMemberSummary,
    type SupabaseWhoAmIResult,
} from '../../../services/syncProviders/supabaseAdapter';

export interface SupabasePairingOverride {
    supabaseUrl?: string;
    anonKey?: string;
    tenantId?: string;
    role: 'admin' | 'staff' | 'viewer';
    label?: string;
}

interface SupabaseCloudPanelProps {
    localSettings: PondokSettings;
    savedCloudConfig: PondokSettings['cloudSyncConfig'];
    onSyncConfigChange: (field: string, value: unknown) => void;
    onGeneratePairingCode: (sbOverride?: SupabasePairingOverride) => Promise<void>;
}

export const SupabaseCloudPanel: React.FC<SupabaseCloudPanelProps> = ({
    localSettings,
    savedCloudConfig,
    onSyncConfigChange,
    onGeneratePairingCode,
}) => {
    const { showToast, showConfirmation } = useAppContext();
    const config = localSettings.cloudSyncConfig;

    const effectiveUrl = extractSupabaseBaseUrl(config.supabaseUrl || savedCloudConfig.supabaseUrl || '');
    const effectiveAnonKey = (config.supabaseAnonKey || savedCloudConfig.supabaseAnonKey || '').trim();
    const effectiveTenantId = (config.supabasePairedTenantId || savedCloudConfig.supabasePairedTenantId || 'default').trim() || 'default';
    const hasSecretKeyError = Boolean(effectiveAnonKey && isSupabaseSecretKey(effectiveAnonKey));
    const isConfigured = Boolean(effectiveUrl && effectiveAnonKey && !hasSecretKeyError);

    const [copiedSql, setCopiedSql] = useState(false);
    const [copiedMigrationSql, setCopiedMigrationSql] = useState(false);
    const [isTesting, setIsTesting] = useState(false);
    const [allowlistError, setAllowlistError] = useState<{
        userId?: string;
        message: string;
    } | null>(null);
    const [testResult, setTestResult] = useState<{
        ok: boolean;
        schemaVersion?: number | null;
        isOutdated?: boolean;
        whoami?: SupabaseWhoAmIResult;
        message: string;
    } | null>(null);

    // Supabase Auth States
    const [authSession, setAuthSession] = useState<SupabaseSyncAuthSession | null>(() =>
        effectiveUrl ? getSupabaseSyncSession(effectiveUrl) : null
    );
    const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
    const [authEmail, setAuthEmail] = useState('');
    const [authPassword, setAuthPassword] = useState('');
    const [authFullName, setAuthFullName] = useState('');
    const [isAuthBusy, setIsAuthBusy] = useState(false);

    // Bootstrap & Member management states
    const [bootstrapLabel, setBootstrapLabel] = useState('');
    const [isBootstrapping, setIsBootstrapping] = useState(false);
    const [whoAmIState, setWhoAmIState] = useState<SupabaseWhoAmIResult | null>(null);
    const [members, setMembers] = useState<SupabaseMemberSummary[]>([]);
    const [isLoadingMembers, setIsLoadingMembers] = useState(false);
    const [inviteRole, setInviteRole] = useState<'admin' | 'staff' | 'viewer'>('staff');
    const [inviteLabel, setInviteLabel] = useState('');
    const [isCleaningInvites, setIsCleaningInvites] = useState(false);
    const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
    const [revokingUserId, setRevokingUserId] = useState<string | null>(null);

    const refreshSessionFromStore = useCallback(() => {
        setAuthSession(effectiveUrl ? getSupabaseSyncSession(effectiveUrl) : null);
    }, [effectiveUrl]);

    useEffect(() => {
        refreshSessionFromStore();
    }, [refreshSessionFromStore]);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const onChange = () => refreshSessionFromStore();
        window.addEventListener(ESANTRI_SUPABASE_SESSION_CHANGED_EVENT, onChange);
        return () => window.removeEventListener(ESANTRI_SUPABASE_SESSION_CHANGED_EVENT, onChange);
    }, [refreshSessionFromStore]);

    useEffect(() => {
        if (typeof window === 'undefined' || !isConfigured) return;
        const hasOAuth =
            window.location.search.includes('code=') || window.location.hash.includes('access_token=');
        if (!hasOAuth) return;
        void completeSupabaseOAuthCallbackIfPresent({
            supabaseUrl: effectiveUrl,
            anonKey: effectiveAnonKey,
        })
            .then((sess) => {
                if (sess) {
                    refreshSessionFromStore();
                    showToast(`Login Google Supabase berhasil (${sess.email || sess.userId}).`, 'success');
                }
            })
            .catch((err) => {
                showToast(`Callback OAuth Google Supabase gagal: ${(err as Error).message}`, 'error');
            });
    }, [isConfigured, effectiveUrl, effectiveAnonKey, refreshSessionFromStore, showToast]);

    const buildAdapter = (): SupabaseRecordStoreAdapter => {
        if (!effectiveUrl) {
            throw new Error('Project URL Supabase belum diisi.');
        }
        if (!effectiveAnonKey) {
            throw new Error('Supabase Publishable / Anon Key wajib diisi.');
        }
        if (hasSecretKeyError) {
            throw new Error('Kunci sb_secret_ atau service_role DILARANG digunakan di browser!');
        }
        return new SupabaseRecordStoreAdapter({
            supabaseUrl: effectiveUrl,
            anonKey: effectiveAnonKey,
            tenantId: effectiveTenantId,
        });
    };

    const handleCopySql = () => {
        navigator.clipboard.writeText(SYNC_SUPABASE_SQL_SETUP);
        setCopiedSql(true);
        showToast('Skema SQL Supabase berhasil disalin ke clipboard!', 'success');
        setTimeout(() => setCopiedSql(false), 2500);
    };

    const handleCopyMigrationSql = () => {
        navigator.clipboard.writeText(SYNC_SUPABASE_MIGRATION_V1_TO_V2_SQL);
        setCopiedMigrationSql(true);
        showToast('Skrip Migrasi SQL Supabase (v1 -> v2) disalin ke clipboard!', 'success');
        setTimeout(() => setCopiedMigrationSql(false), 2500);
    };

    const handleTestConnection = async () => {
        if (!isConfigured) {
            showToast(
                hasSecretKeyError
                    ? 'Kunci secret/service_role tidak boleh dipakai di browser.'
                    : 'Harap isi Project URL dan Publishable/Anon Key Supabase terlebih dahulu.',
                'error'
            );
            return;
        }
        setIsTesting(true);
        setTestResult(null);
        try {
            const adapter = buildAdapter();
            const ver = await adapter.checkSchemaVersion();
            if (ver.isOutdated) {
                setTestResult({
                    ok: true,
                    schemaVersion: ver.schemaVersion,
                    isOutdated: true,
                    message:
                        ver.schemaVersion === null
                            ? `Project Supabase terjangkau, namun Skema SQL Sinkronisasi e-Santri belum terpasang. Salin Skema SQL v${ver.expectedVersion} di atas lalu jalankan di Supabase SQL Editor.`
                            : `Skema SQL Supabase versi lama (v${ver.schemaVersion}). Salin versi terbaru v${ver.expectedVersion} dan jalankan ulang di Supabase SQL Editor.`,
                });
                showToast('Skema SQL Supabase belum terpasang atau versi lama.', 'info');
                return;
            }

            let who: SupabaseWhoAmIResult | undefined;
            if (authSession?.accessToken) {
                try {
                    who = await adapter.whoami();
                    setWhoAmIState(who);
                    onSyncConfigChange('supabaseMemberRole', who.role);
                    if (who.label) onSyncConfigChange('supabaseMemberLabel', who.label);
                    if (who.tenantId && !config.supabasePairedTenantId) {
                        onSyncConfigChange('supabasePairedTenantId', who.tenantId);
                    }
                } catch {
                    // user login ada, tapi belum bootstrap/bergabung tenant
                }
            }

            const roleSuffix = who
                ? ` Terautentikasi sebagai ${who.role.toUpperCase()}${who.label ? ` (${who.label})` : ''} di tenant "${who.tenantId}".`
                : authSession
                ? ' Akun Supabase sudah login, namun belum terdaftar sebagai anggota tenant ini (klik Inisialisasi Owner atau gunakan Kode Pairing).'
                : ' Silakan login akun Supabase di bawah untuk mengaktifkan sinkronisasi.';

            setTestResult({
                ok: true,
                schemaVersion: ver.schemaVersion,
                isOutdated: false,
                whoami: who,
                message: `Supabase Sync terhubung (Skema SQL v${ver.schemaVersion}).${roleSuffix}`,
            });
            showToast(`Koneksi Supabase Berhasil (Skema SQL v${ver.schemaVersion})!`, 'success');
        } catch (err) {
            const msg = (err as Error)?.message || 'Gagal menghubungi project Supabase.';
            setTestResult({ ok: false, message: msg });
            showToast(`Uji koneksi Supabase gagal: ${msg}`, 'error');
        } finally {
            setIsTesting(false);
        }
    };

    const handleAuthSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!isConfigured) {
            showToast('Isi Project URL & Publishable/Anon Key yang valid terlebih dahulu.', 'error');
            return;
        }
        setIsAuthBusy(true);
        try {
            if (authMode === 'login') {
                await signInSupabaseSyncWithPassword({
                    supabaseUrl: effectiveUrl,
                    anonKey: effectiveAnonKey,
                    email: authEmail,
                    password: authPassword,
                });
                setAuthPassword('');
                refreshSessionFromStore();
                showToast('Login Supabase berhasil!', 'success');
            } else {
                const res = await signUpSupabaseSyncWithPassword({
                    supabaseUrl: effectiveUrl,
                    anonKey: effectiveAnonKey,
                    email: authEmail,
                    password: authPassword,
                    fullName: authFullName,
                });
                setAuthPassword('');
                refreshSessionFromStore();
                if (res.needsEmailConfirmation) {
                    showToast(
                        'Pendaftaran berhasil. Silakan cek kotak masuk email Anda untuk konfirmasi sebelum login.',
                        'info'
                    );
                } else {
                    showToast('Akun Supabase terdaftar & langsung login!', 'success');
                }
            }
        } catch (err) {
            showToast((err as Error).message, 'error');
        } finally {
            setIsAuthBusy(false);
        }
    };

    const handleGoogleOAuth = async () => {
        if (!isConfigured) {
            showToast('Isi Project URL & Publishable/Anon Key terlebih dahulu.', 'error');
            return;
        }
        setIsAuthBusy(true);
        try {
            const url = await buildSupabaseGoogleOAuthUrl({ supabaseUrl: effectiveUrl });
            window.location.assign(url);
        } catch (err) {
            showToast(`Gagal memulai Google OAuth Supabase: ${(err as Error).message}`, 'error');
            setIsAuthBusy(false);
        }
    };

    const handleSignOut = async () => {
        setIsAuthBusy(true);
        try {
            const { flushActiveRecordStoreAuditLogs } = await import('../../../services/recordStoreSync');
            await flushActiveRecordStoreAuditLogs().catch(() => undefined);
            await signOutSupabaseSync(effectiveUrl, effectiveAnonKey);
            setWhoAmIState(null);
            setMembers([]);
            refreshSessionFromStore();
            showToast('Sesi akun Supabase ditutup.', 'info');
        } finally {
            setIsAuthBusy(false);
        }
    };

    const handleBootstrapOwner = async () => {
        if (!authSession?.accessToken) {
            showToast('Login akun Supabase terlebih dahulu.', 'error');
            return;
        }
        setIsBootstrapping(true);
        setAllowlistError(null);
        try {
            const adapter = buildAdapter();
            const res = await adapter.bootstrapTenant(bootstrapLabel.trim() || undefined);
            onSyncConfigChange('supabasePairedTenantId', res.tenantId || effectiveTenantId);
            onSyncConfigChange('supabaseMemberRole', res.role);
            if (res.label) onSyncConfigChange('supabaseMemberLabel', res.label);
            showToast(`Tenant "${res.tenantId}" berhasil diinisialisasi dengan Anda sebagai Owner!`, 'success');
            await handleRefreshMembers();
        } catch (err) {
            const rawMsg = (err as Error)?.message || '';
            if (rawMsg.includes('NOT_ALLOWED_TO_CREATE_TENANT')) {
                setAllowlistError({
                    userId: authSession.userId,
                    message: rawMsg,
                });
                showToast('Akun Anda belum terdaftar di allowlist pemilik tenant (public.esantri_tenant_owners).', 'error');
            } else {
                showToast(`Gagal inisialisasi tenant owner: ${rawMsg}`, 'error');
            }
        } finally {
            setIsBootstrapping(false);
        }
    };

    const handleRefreshMembers = async () => {
        if (!isConfigured || !authSession?.accessToken) return;
        setIsLoadingMembers(true);
        try {
            const adapter = buildAdapter();
            const who = await adapter.whoami();
            setWhoAmIState(who);
            onSyncConfigChange('supabaseMemberRole', who.role);
            if (who.label) onSyncConfigChange('supabaseMemberLabel', who.label);
            if (who.isOwner || who.role === 'owner' || who.role === 'admin') {
                const list = await adapter.listMembers();
                setMembers(list);
            }
        } catch (err) {
            showToast(`Gagal memuat anggota tenant Supabase: ${(err as Error).message}`, 'error');
        } finally {
            setIsLoadingMembers(false);
        }
    };

    const handleCreateInvitePairing = async () => {
        if (!authSession?.accessToken) {
            showToast('Login akun Supabase terlebih dahulu sebelum membuat undangan pairing.', 'error');
            return;
        }
        await onGeneratePairingCode({
            supabaseUrl: effectiveUrl,
            anonKey: effectiveAnonKey,
            tenantId: effectiveTenantId,
            role: inviteRole,
            label: inviteLabel.trim() || undefined,
        });
    };

    const handleCleanupInvites = async () => {
        setIsCleaningInvites(true);
        try {
            const adapter = buildAdapter();
            const res = await adapter.cleanupInvites();
            if (res.deletedCount > 0) {
                showToast(`Berhasil menghapus ${res.deletedCount} undangan terpakai/kedaluwarsa.`, 'success');
            } else {
                showToast('Tidak ada undangan lama yang perlu dibersihkan.', 'info');
            }
        } catch (err) {
            showToast(`Gagal membersihkan undangan: ${(err as Error).message}`, 'error');
        } finally {
            setIsCleaningInvites(false);
        }
    };

    const handleChangeMemberRole = async (userId: string, role: 'admin' | 'staff' | 'viewer') => {
        setUpdatingUserId(userId);
        try {
            const adapter = buildAdapter();
            await adapter.updateMemberRole(userId, role);
            setMembers((prev) => prev.map((m) => (m.userId === userId ? { ...m, role } : m)));
            showToast(`Peran anggota diperbarui menjadi ${role}.`, 'success');
        } catch (err) {
            showToast(`Gagal mengubah peran anggota: ${(err as Error).message}`, 'error');
        } finally {
            setUpdatingUserId(null);
        }
    };

    const handleRevokeMember = (member: SupabaseMemberSummary) => {
        showConfirmation(
            'Cabut Akses Anggota Supabase',
            `Yakin mencabut akses "${member.label || member.email || member.userId}"? Semua sync dan login perangkat ini akan langsung diblokir oleh RLS Supabase.`,
            async () => {
                setRevokingUserId(member.userId);
                try {
                    const adapter = buildAdapter();
                    await adapter.revokeMember(member.userId);
                    setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
                    showToast('Akses anggota Supabase berhasil dicabut.', 'success');
                } catch (err) {
                    showToast(`Gagal mencabut akses: ${(err as Error).message}`, 'error');
                } finally {
                    setRevokingUserId(null);
                }
            }
        );
    };

    const effectiveRole = whoAmIState?.role || config.supabaseMemberRole || savedCloudConfig.supabaseMemberRole;
    const isOwner = Boolean(whoAmIState?.isOwner || effectiveRole === 'owner');
    const canManageInvites = Boolean(isOwner || effectiveRole === 'admin');

    return (
        <div className="space-y-6">
            <div className="app-panel-soft grid grid-cols-1 gap-4 rounded-[24px] p-5 sm:p-6">
                <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-sm">
                            <i className="bi bi-database-check"></i>
                        </div>
                        <div>
                            <h4 className="font-bold text-emerald-950 text-sm">Supabase (Model Real-Time Live Sync)</h4>
                            <p className="text-[11px] text-emerald-800/80">
                                PostgreSQL Cloud + RLS + WebSocket Realtime • Skema SQL v{CURRENT_SYNC_SUPABASE_SCHEMA_VERSION}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => window.dispatchEvent(new CustomEvent('open-panduan', { detail: 'supabase' }))}
                            className="text-xs text-emerald-700 hover:text-emerald-900 hover:underline flex items-center gap-1 font-semibold bg-emerald-100/70 hover:bg-emerald-100 px-2.5 py-1 rounded-lg border border-emerald-200 transition-colors"
                        >
                            <i className="bi bi-question-circle"></i> Panduan Supabase
                        </button>
                        {isConfigured && (
                            <span className="text-green-700 text-xs font-bold bg-green-100 px-2.5 py-1 rounded-full border border-green-200 flex items-center gap-1">
                                <i className="bi bi-check-circle-fill"></i> Terkonfigurasi
                            </span>
                        )}
                    </div>
                </div>

                {hasSecretKeyError && (
                    <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3.5 text-xs text-red-900 flex items-start gap-2.5">
                        <i className="bi bi-shield-fill-exclamation text-red-600 text-base shrink-0 mt-0.5"></i>
                        <div>
                            <div className="font-bold">Kunci Rahasia Supabase Ditolak di Browser!</div>
                            <p className="text-[11px] mt-0.5">
                                Anda memasukkan kunci <code>sb_secret_...</code> atau <code>service_role</code>. Kunci tersebut memiliki akses superadmin penuh dan DILARANG ditaruh di aplikasi browser. Ganti dengan <strong>Publishable key</strong> (<code>sb_publishable_...</code>) atau <strong>anon public</strong>.
                            </p>
                        </div>
                    </div>
                )}

                {testResult?.isOutdated && (
                    <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
                        <i className="bi bi-exclamation-triangle-fill text-amber-600 text-base shrink-0 mt-0.5"></i>
                        <div className="space-y-2 flex-1">
                            <div className="font-bold text-amber-900">
                                Skema SQL Supabase Belum Terpasang atau Versi Lama!
                            </div>
                            <p className="text-[11px] leading-relaxed">
                                {testResult.message}
                            </p>
                            <div className="flex flex-wrap gap-2 pt-1">
                                {testResult.schemaVersion === 1 && (
                                    <button
                                        type="button"
                                        onClick={handleCopyMigrationSql}
                                        className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold flex items-center gap-1.5 shadow-xs transition-colors"
                                    >
                                        <i className={`bi ${copiedMigrationSql ? 'bi-check2-all' : 'bi-clipboard'}`}></i>
                                        {copiedMigrationSql ? 'Migrasi SQL v1->v2 Tersalin!' : 'Salin Skrip Migrasi (v1 -> v2)'}
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={handleCopySql}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold flex items-center gap-1.5 shadow-xs transition-colors"
                                >
                                    <i className={`bi ${copiedSql ? 'bi-check2-all' : 'bi-clipboard'}`}></i>
                                    {copiedSql ? 'SQL Lengkap Tersalin!' : `Salin Skema Lengkap (v${CURRENT_SYNC_SUPABASE_SCHEMA_VERSION})`}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                <div className="rounded-[18px] border border-emerald-200 bg-emerald-50/80 p-3.5 text-xs text-emerald-950 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold flex items-center gap-1.5 text-emerald-900">
                            <i className="bi bi-filetype-sql text-emerald-600"></i>
                            Langkah Setup Server (Salin-Tempel ke SQL Editor Supabase):
                        </div>
                        <button
                            type="button"
                            onClick={handleCopySql}
                            className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold flex items-center gap-1.5 shadow-xs transition-colors"
                        >
                            <i className={`bi ${copiedSql ? 'bi-check2-all' : 'bi-clipboard'}`}></i>
                            {copiedSql ? 'SQL Tersalin!' : `1. Salin Skema SQL Supabase (v${CURRENT_SYNC_SUPABASE_SCHEMA_VERSION})`}
                        </button>
                    </div>
                    <p className="text-[11px] text-emerald-900/90 leading-relaxed">
                        Skrip SQL ini idempotent (aman dijalankan ulang saat pembaruan), mengaktifkan Row Level Security (RLS), menonaktifkan seluruh akses <code>anon</code> ke data pondok, serta mendaftarkan publikasi Realtime WebSocket otomatis.
                    </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="md:col-span-2">
                        <label className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-gray-700">
                            Project URL Supabase <span className="text-red-500">*</span>
                        </label>
                        <input
                            type="text"
                            value={config.supabaseUrl || ''}
                            onChange={(e) => onSyncConfigChange('supabaseUrl', e.target.value)}
                            placeholder="https://xyzabcdefghijklmn.supabase.co"
                            className="app-input text-xs font-mono"
                        />
                        <span className="text-[10px] text-gray-500 mt-1 block">
                            Temukan di Supabase Console &gt; Project Settings &gt; Data API / API.
                        </span>
                    </div>

                    <div>
                        <label className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-gray-700">
                            Publishable / Anon Public Key <span className="text-red-500">*</span>
                        </label>
                        <SensitiveInput
                            value={config.supabaseAnonKey || ''}
                            onChange={(val) => onSyncConfigChange('supabaseAnonKey', val)}
                            placeholder={
                                savedCloudConfig.supabaseAnonKey
                                    ? 'Tersimpan lokal (kosongkan bila tidak diubah)'
                                    : 'sb_publishable_... atau eyJhbGci...'
                            }
                        />
                        <span className="text-[10px] text-gray-500 mt-1 block">
                            Gunakan kunci publik browser (<code>sb_publishable_</code> atau <code>anon public</code>).
                        </span>
                    </div>

                    <div>
                        <label className="block mb-1.5 text-xs font-bold uppercase tracking-wider text-gray-700">
                            Tenant ID Pondok
                        </label>
                        <input
                            type="text"
                            value={config.supabasePairedTenantId || ''}
                            onChange={(e) => onSyncConfigChange('supabasePairedTenantId', e.target.value)}
                            placeholder="default"
                            className="app-input text-xs font-mono"
                        />
                        <span className="text-[10px] text-gray-500 mt-1 block">
                            Sync v1 memakai tabel tetap <code>esantri_*</code> dengan isolasi kolom <code>tenant_id</code>
                            {config.supabaseTablePrefix?.trim() ? ` (nilai Table Prefix lama "${config.supabaseTablePrefix}" diabaikan oleh Sync v1)` : '.'}
                        </span>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                        type="button"
                        onClick={() => { void handleTestConnection(); }}
                        disabled={isTesting || !effectiveUrl || !effectiveAnonKey || hasSecretKeyError}
                        className="px-4 py-2 rounded-xl bg-white border border-emerald-300 hover:bg-emerald-50 text-emerald-900 text-xs font-bold flex items-center gap-1.5 shadow-2xs disabled:opacity-50"
                    >
                        <i className={`bi ${isTesting ? 'bi-arrow-repeat animate-spin' : 'bi-plug-fill'}`}></i>
                        {isTesting ? 'Menguji Koneksi...' : '2. Uji Koneksi & Versi Skema'}
                    </button>
                    <p className="text-[11px] text-gray-500">
                        Klik <strong>&ldquo;Simpan Perubahan&rdquo;</strong> di bawah untuk menyimpan URL, Key, dan Tenant ID.
                    </p>
                </div>

                {testResult && !testResult.isOutdated && (
                    <div
                        className={`rounded-xl border p-3 text-xs ${
                            testResult.ok
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                : 'border-red-300 bg-red-50 text-red-900'
                        }`}
                    >
                        <i className={`bi ${testResult.ok ? 'bi-check-circle-fill text-emerald-600' : 'bi-x-circle-fill text-red-600'} mr-1.5`}></i>
                        {testResult.message}
                    </div>
                )}
            </div>

            {/* KARTU AUTENTIKASI & KEANGGOTAAN TENANT SUPABASE */}
            {isConfigured && (
                <div className="app-panel-soft rounded-[24px] p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h5 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                                <i className="bi bi-person-badge-fill text-emerald-600"></i>
                                Sesi Akun Supabase (Autentikasi RLS)
                            </h5>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                                Setiap admin/staf masuk dengan akun Supabase masing-masing agar RLS PostgreSQL memvalidasi perannya secara aman.
                            </p>
                        </div>
                        {authSession && effectiveRole && (
                            <span className="text-[11px] font-bold uppercase px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-200">
                                Role: {effectiveRole}
                            </span>
                        )}
                    </div>

                    {authSession ? (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-xs space-y-0.5">
                                    <div className="font-bold text-emerald-950">
                                        {authSession.displayName || authSession.email || 'Pengguna Supabase'}
                                    </div>
                                    <div className="text-emerald-800 font-mono text-[11px]">
                                        {authSession.email ? `${authSession.email} • ` : ''}UID: {authSession.userId}
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        onClick={() => { void handleRefreshMembers(); }}
                                        disabled={isLoadingMembers}
                                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1"
                                    >
                                        <i className={`bi bi-arrow-clockwise ${isLoadingMembers ? 'animate-spin' : ''}`}></i>
                                        Verifikasi Peran
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => { void handleSignOut(); }}
                                        disabled={isAuthBusy}
                                        className="px-3 py-1.5 rounded-lg bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 text-xs font-semibold"
                                    >
                                        Keluar Supabase
                                    </button>
                                </div>
                            </div>

                            {/* Bootstrap Owner */}
                            {!isOwner && (
                                <div className="pt-2 border-t border-emerald-200/80 space-y-3">
                                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                                        <input
                                            type="text"
                                            value={bootstrapLabel}
                                            onChange={(e) => setBootstrapLabel(e.target.value)}
                                            placeholder="Label perangkat Owner (mis: Admin Pusat)"
                                            className="app-input text-xs flex-1"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => { void handleBootstrapOwner(); }}
                                            disabled={isBootstrapping}
                                            className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold whitespace-nowrap disabled:opacity-50"
                                        >
                                            {isBootstrapping ? 'Memproses...' : 'Inisialisasi Tenant Sebagai Pemilik (Owner)'}
                                        </button>
                                    </div>

                                    {allowlistError && (
                                        <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3.5 text-xs text-red-950 space-y-2">
                                            <div className="font-bold flex items-center gap-2 text-red-900">
                                                <i className="bi bi-shield-x text-red-600 text-base shrink-0"></i>
                                                Izin Membuat Tenant Ditolak (NOT_ALLOWED_TO_CREATE_TENANT)
                                            </div>
                                            <p className="text-[11px] leading-relaxed">
                                                Akun Anda (<code>{allowlistError.userId || authSession?.userId}</code>) belum terdaftar di allowlist pemilik tenant (<code>public.esantri_tenant_owners</code>). Ini mencegah pengambilalihan tenant atau penghabisan kuota saat pendaftaran Supabase Auth dibuka.
                                            </p>
                                            <div className="bg-red-950/10 rounded-lg p-2 font-mono text-[11px] text-red-950 select-all break-all">
                                                INSERT INTO public.esantri_tenant_owners (user_id) VALUES (&apos;{allowlistError.userId || authSession?.userId}&apos;);
                                            </div>
                                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                                                <span className="text-red-800">
                                                    Jalankan SQL di atas di <strong>Supabase Dashboard &gt; SQL Editor</strong>. Peringatan: Matikan opsi <em>&ldquo;Allow new users to sign up&rdquo;</em> di Auth Settings bila pendaftaran bebas tidak diperlukan.
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        navigator.clipboard.writeText(`INSERT INTO public.esantri_tenant_owners (user_id) VALUES ('${allowlistError.userId || authSession?.userId}');`);
                                                        showToast('Perintah SQL pendaftaran allowlist disalin!', 'success');
                                                    }}
                                                    className="px-2.5 py-1 bg-red-700 text-white font-bold rounded-lg hover:bg-red-800 transition-colors"
                                                >
                                                    Salin SQL Pendaftaran
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="flex gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setAuthMode('login')}
                                        className={`px-3 py-1.5 rounded-lg font-bold ${
                                            authMode === 'login' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
                                        }`}
                                    >
                                        Masuk Akun (Email &amp; Sandi)
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setAuthMode('signup')}
                                        className={`px-3 py-1.5 rounded-lg font-bold ${
                                            authMode === 'signup' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
                                        }`}
                                    >
                                        Daftar Akun Baru
                                    </button>
                                </div>
                                <span className="text-[11px] font-medium text-emerald-700">
                                    Disarankan untuk Staff/Admin (tanpa setup Redirect OAuth)
                                </span>
                            </div>

                            <form onSubmit={handleAuthSubmit} className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                                {authMode === 'signup' && (
                                    <input
                                        type="text"
                                        value={authFullName}
                                        onChange={(e) => setAuthFullName(e.target.value)}
                                        placeholder="Nama Lengkap (opsional)"
                                        className="app-input text-xs"
                                    />
                                )}
                                <input
                                    type="email"
                                    value={authEmail}
                                    onChange={(e) => setAuthEmail(e.target.value)}
                                    placeholder="Email Supabase"
                                    className="app-input text-xs"
                                    required
                                />
                                <input
                                    type="password"
                                    value={authPassword}
                                    onChange={(e) => setAuthPassword(e.target.value)}
                                    placeholder="Kata sandi (min. 6 karakter)"
                                    className="app-input text-xs"
                                    required
                                />
                                <button
                                    type="submit"
                                    disabled={isAuthBusy}
                                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                                >
                                    {isAuthBusy
                                        ? 'Memproses...'
                                        : authMode === 'login'
                                        ? 'Masuk Supabase'
                                        : 'Daftar Akun Supabase'}
                                </button>
                            </form>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                                <button
                                    type="button"
                                    onClick={() => { void handleGoogleOAuth(); }}
                                    disabled={isAuthBusy}
                                    className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-2"
                                >
                                    <i className="bi bi-google text-red-500"></i>
                                    Login Google (OAuth Supabase)
                                </button>
                                <span className="text-[10px] text-slate-500">
                                    Jika memakai Google OAuth, pastikan Google provider &amp; Redirect URL diaktifkan di Supabase Auth.
                                </span>
                            </div>
                        </div>
                    )}

                    {/* MANAJEMEN UNDANGAN PAIRING & ANGGOTA TENANT */}
                    {authSession && canManageInvites && (
                        <div className="border-t border-slate-200 pt-4 space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h6 className="font-bold text-slate-800 text-xs uppercase tracking-wider">
                                    Bagikan Akses &amp; Manajemen Anggota ({effectiveTenantId})
                                </h6>
                                <button
                                    type="button"
                                    onClick={() => { void handleCleanupInvites(); }}
                                    disabled={isCleaningInvites}
                                    className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 underline"
                                >
                                    {isCleaningInvites ? 'Membersihkan...' : 'Bersihkan Undangan Kedaluwarsa'}
                                </button>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                                <div>
                                    <label className="block text-[11px] font-bold text-slate-600 mb-1">Role Perangkat</label>
                                    <select
                                        value={inviteRole}
                                        onChange={(e) => setInviteRole(e.target.value as 'admin' | 'staff' | 'viewer')}
                                        className="app-input text-xs"
                                    >
                                        <option value="staff">Staff (Operasional Terbatas)</option>
                                        <option value="admin">Admin (Penuh kecuali Owner)</option>
                                        <option value="viewer">Viewer (Hanya Baca)</option>
                                    </select>
                                </div>
                                <div className="sm:col-span-2">
                                    <label className="block text-[11px] font-bold text-slate-600 mb-1">Label / Nama Staf (Opsional)</label>
                                    <input
                                        type="text"
                                        value={inviteLabel}
                                        onChange={(e) => setInviteLabel(e.target.value)}
                                        placeholder="mis: Laptop Bendahara"
                                        className="app-input text-xs"
                                    />
                                </div>
                                <button
                                    type="button"
                                    onClick={() => { void handleCreateInvitePairing(); }}
                                    className="px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs"
                                >
                                    <i className="bi bi-qr-code"></i>
                                    Buat Kode Pairing (≤24j)
                                </button>
                            </div>

                            <p className="text-[11px] text-slate-500">
                                Kode Pairing v2 Supabase hanya membawa token undangan sekali pakai (kedaluwarsa ≤24 jam) + URL/Key publik. Sesi login admin tidak pernah dibagikan.
                            </p>

                            {members.length > 0 && (
                                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                                    <table className="w-full text-xs text-left">
                                        <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                                            <tr>
                                                <th className="px-3 py-2">Anggota</th>
                                                <th className="px-3 py-2">Role</th>
                                                <th className="px-3 py-2 text-right">Aksi</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {members.map((m) => (
                                                <tr key={m.userId}>
                                                    <td className="px-3 py-2">
                                                        <div className="font-semibold text-slate-800">{m.label || m.email || m.userId}</div>
                                                        <div className="text-[10px] text-slate-500 font-mono">
                                                            {m.email ? `${m.email} • ` : ''}{m.userId.slice(0, 12)}...
                                                        </div>
                                                    </td>
                                                    <td className="px-3 py-2">
                                                        {m.role === 'owner' || !isOwner ? (
                                                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 font-bold uppercase text-[10px]">
                                                                {m.role}
                                                            </span>
                                                        ) : (
                                                            <select
                                                                value={m.role}
                                                                disabled={updatingUserId === m.userId}
                                                                onChange={(e) => {
                                                                    void handleChangeMemberRole(
                                                                        m.userId,
                                                                        e.target.value as 'admin' | 'staff' | 'viewer'
                                                                    );
                                                                }}
                                                                className="border border-slate-300 rounded-lg px-2 py-1 text-xs bg-white"
                                                            >
                                                                <option value="admin">admin</option>
                                                                <option value="staff">staff</option>
                                                                <option value="viewer">viewer</option>
                                                            </select>
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-2 text-right">
                                                        {m.role !== 'owner' && isOwner && (
                                                            <button
                                                                type="button"
                                                                disabled={revokingUserId === m.userId}
                                                                onClick={() => handleRevokeMember(m)}
                                                                className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 font-semibold text-[11px] border border-red-200"
                                                            >
                                                                {revokingUserId === m.userId ? '...' : 'Cabut'}
                                                            </button>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
