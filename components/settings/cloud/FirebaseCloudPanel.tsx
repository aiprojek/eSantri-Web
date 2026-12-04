import React from 'react';
import type { PondokSettings, User } from '../../../types';
import {
    ROLE_ENFORCEMENT_ACTIVE,
    TENANT_MEMBER_ROLES,
    TENANT_ROLE_HELP_TEXT,
    type TenantMemberInfo,
    type TenantMemberRole,
} from '../../../services/firebasePairingRuntime';
import type { FirebaseEffectiveRole } from '../../../services/firebaseRolePolicy';

interface FirebaseCloudPanelProps {
    currentUser: User | null;
    fbUser: {
        uid: string;
        email: string | null;
        displayName: string | null;
        photoURL: string | null;
    } | null;
    isFbLoading: boolean;
    currentMemberRole: FirebaseEffectiveRole | null;
    memberRoleError?: string | null;
    localSettings: PondokSettings;
    showCustomFirebase: boolean;
    selectedInviteRole: TenantMemberRole;
    isCleaningInvites: boolean;
    lastCleanupDeletedCount: number | null;
    tenantMembers: TenantMemberInfo[];
    isLoadingMembers: boolean;
    updatingMemberUid: string | null;
    revokingMemberUid: string | null;
    onSelectedInviteRoleChange: (role: TenantMemberRole) => void;
    onFirebaseLogin: () => Promise<void>;
    onFirebaseLogout: () => Promise<void>;
    onGeneratePairingCode: () => Promise<void>;
    onCleanupInvites: () => Promise<void>;
    onRefreshMembers: () => Promise<void>;
    onChangeMemberRole: (targetUid: string, newRole: TenantMemberRole) => Promise<void>;
    onRevokeMember: (targetUid: string) => void;
    onLinkEmail: () => Promise<void>;
    onUploadAllData: () => void;
    onDownloadAllData?: () => void;
    onToggleCustomFirebase: () => void;
    onSyncConfigChange: (field: string, value: unknown) => void;
}

const ROLE_BADGE_CLASS: Record<TenantMemberRole, string> = {
    admin: 'bg-purple-100 text-purple-800 border-purple-200',
    staff: 'bg-teal-100 text-teal-800 border-teal-200',
    viewer: 'bg-slate-100 text-slate-700 border-slate-200',
};

export const FirebaseCloudPanel: React.FC<FirebaseCloudPanelProps> = ({
    currentUser,
    fbUser,
    isFbLoading,
    currentMemberRole,
    memberRoleError,
    localSettings,
    showCustomFirebase,
    selectedInviteRole,
    isCleaningInvites,
    lastCleanupDeletedCount,
    tenantMembers,
    isLoadingMembers,
    updatingMemberUid,
    revokingMemberUid,
    onSelectedInviteRoleChange,
    onFirebaseLogin,
    onFirebaseLogout,
    onGeneratePairingCode,
    onCleanupInvites,
    onRefreshMembers,
    onChangeMemberRole,
    onRevokeMember,
    onLinkEmail,
    onUploadAllData,
    onDownloadAllData,
    onToggleCustomFirebase,
    onSyncConfigChange,
}) => {
    const pairedTenantId = localSettings.cloudSyncConfig.firebasePairedTenantId?.trim();
    const isOwner = Boolean(fbUser && (!pairedTenantId || pairedTenantId === fbUser.uid));
    const isPushDisabled = !isOwner && (currentMemberRole === 'viewer' || Boolean(memberRoleError));

    return (
        <div className="space-y-6">
            <div className="app-panel-soft grid grid-cols-1 gap-4 rounded-[24px] p-5 sm:p-6">
                <div className="flex justify-between items-center">
                    <h4 className="font-bold text-teal-800 text-sm">Setup Firebase Realtime</h4>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => window.dispatchEvent(new CustomEvent('open-panduan', { detail: 'firebase' }))}
                            className="text-xs text-teal-600 hover:underline flex items-center gap-1"
                        >
                            <i className="bi bi-question-circle"></i> Panduan
                        </button>
                        {fbUser && (
                            <span className="text-green-600 text-xs font-bold bg-green-100 px-2 py-1 rounded border border-green-200">
                                <i className="bi bi-check-circle-fill"></i> Terhubung
                            </span>
                        )}
                    </div>
                </div>

                {!fbUser ? (
                    <div className="text-center py-4">
                        <p className="text-sm text-gray-600 mb-4">
                            Gunakan akun Google untuk mengaktifkan sinkronisasi real-time dan multi-user.
                        </p>
                        <button
                            onClick={() => { void onFirebaseLogin(); }}
                            disabled={isFbLoading}
                            className="app-button-secondary mx-auto px-6 py-2.5 text-sm"
                        >
                            <img src="https://www.gstatic.com/firebase/anonymous-scan.png" alt="Google" className="w-5 h-5 hidden" />
                            <i className="bi bi-google text-red-500"></i>
                            Login dengan Google
                        </button>
                    </div>
                ) : (
                    <div className="space-y-4">
                        <div className="flex items-center gap-3 rounded-[18px] border border-teal-100 bg-white p-3">
                            <img src={fbUser.photoURL || ''} alt="Avatar" className="h-10 w-10 rounded-full border border-teal-100 object-cover" />
                            <div>
                                <p className="text-sm font-bold text-gray-800">{fbUser.displayName}</p>
                                <p className="text-xs text-gray-500">{fbUser.email}</p>
                            </div>
                            <button onClick={() => { void onFirebaseLogout(); }} className="ml-auto text-xs text-red-600 hover:text-red-800 font-medium">
                                Logout
                            </button>
                        </div>

                        {fbUser && !currentUser?.email && (
                            <div className="flex items-center justify-between rounded-[18px] border border-blue-200 bg-blue-50 p-3">
                                <div className="text-xs text-blue-800">
                                    <i className="bi bi-link-45deg mr-1"></i>
                                    Hubungkan email <strong>{fbUser.email}</strong> ke akun lokal Anda agar bisa login via Google nanti.
                                </div>
                                <button onClick={() => { void onLinkEmail(); }} className="rounded-[12px] bg-blue-600 px-2 py-1 text-[10px] text-white hover:bg-blue-700">
                                    Hubungkan
                                </button>
                            </div>
                        )}

                        <div className="rounded-[18px] border border-yellow-200 bg-yellow-50 p-3 text-xs text-yellow-800">
                            <strong>Info:</strong> Data akan disinkronkan secara real-time antar perangkat yang login dengan akun ini.
                            {!isOwner ? (
                                <div className="mt-1 space-y-1">
                                    <p className="text-teal-700 font-bold">
                                        <i className="bi bi-people-fill mr-1"></i>
                                        Anda terhubung sebagai anggota ke tenant lain (Role:{' '}
                                        <span className="uppercase underline">{currentMemberRole || 'memeriksa...'}</span>).
                                    </p>
                                    {memberRoleError && (
                                        <p className="text-red-700 font-semibold">{memberRoleError}</p>
                                    )}
                                </div>
                            ) : (
                                <p className="mt-1">
                                    Anda adalah <strong>Pemilik Tenant (Owner)</strong>. Gunakan fitur &quot;Bagikan Sesi&quot; di bawah agar staff lain bisa mengakses database ini menggunakan akun Google mereka sendiri.
                                </p>
                            )}
                        </div>

                        <div className="flex flex-col sm:flex-row gap-2">
                            <button
                                onClick={onUploadAllData}
                                disabled={isPushDisabled}
                                className="app-button-primary flex-1 px-4 py-2.5 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                                title={
                                    isPushDisabled
                                        ? 'Role viewer atau sesi belum terverifikasi tidak dapat mengunggah data ke Cloud Hub'
                                        : 'Unggah semua data lokal ke Cloud Hub'
                                }
                            >
                                <i className="bi bi-cloud-upload"></i> Upload Data
                            </button>

                            {onDownloadAllData && (
                                <button
                                    onClick={onDownloadAllData}
                                    className="app-button-secondary flex-1 px-4 py-2.5 text-sm"
                                    title="Tarik pembaruan data terbaru dari Cloud Hub"
                                >
                                    <i className="bi bi-cloud-download"></i> Tarik Data Cloud
                                </button>
                            )}

                            {isOwner && (
                                <button
                                    onClick={() => { void onGeneratePairingCode(); }}
                                    className="flex flex-1 items-center justify-center gap-2 rounded-[16px] bg-purple-600 px-4 py-2.5 text-sm font-medium text-white shadow-soft transition-colors hover:bg-purple-700"
                                >
                                    <i className="bi bi-qr-code"></i> Bagikan Sesi
                                </button>
                            )}
                        </div>

                        {isOwner && (
                            <div className="space-y-3 rounded-[18px] border border-purple-200 bg-purple-50/50 p-4">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                    <div>
                                        <h5 className="text-xs font-bold text-purple-900">Pengaturan Undangan &amp; Pembersihan</h5>
                                        <p className="text-[11px] text-purple-800/80">
                                            {ROLE_ENFORCEMENT_ACTIVE
                                                ? 'Role undangan membatasi hak akses anggota sesuai aturan Firestore yang aktif.'
                                                : 'Role undangan dicatat pada tautan anggota sebagai label persiapan (penegakan akses di Firestore belum diaktifkan).'}
                                        </p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <label htmlFor="fb-invite-role" className="text-[11px] font-semibold text-purple-900">
                                            Role Undangan:
                                        </label>
                                        <select
                                            id="fb-invite-role"
                                            value={selectedInviteRole}
                                            onChange={(e) => onSelectedInviteRoleChange(e.target.value as TenantMemberRole)}
                                            className="app-input py-1.5 px-2.5 text-xs bg-white"
                                        >
                                            <option value="admin">admin (Default)</option>
                                            <option value="staff">
                                                {ROLE_ENFORCEMENT_ACTIVE ? 'staff' : 'staff — belum membatasi akses'}
                                            </option>
                                            <option value="viewer">
                                                {ROLE_ENFORCEMENT_ACTIVE ? 'viewer' : 'viewer — belum membatasi akses'}
                                            </option>
                                        </select>
                                        <button
                                            type="button"
                                            onClick={() => { void onCleanupInvites(); }}
                                            disabled={isCleaningInvites}
                                            className="rounded-[12px] border border-purple-300 bg-white px-3 py-1.5 text-xs font-semibold text-purple-800 hover:bg-purple-100 disabled:opacity-50"
                                        >
                                            <i className="bi bi-broom mr-1"></i>
                                            {isCleaningInvites ? 'Membersihkan...' : 'Bersihkan undangan lama'}
                                        </button>
                                    </div>
                                </div>

                                <div className="rounded-xl border border-purple-200/80 bg-white/80 px-3 py-2 text-[11px] text-slate-700 space-y-1">
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                                        <div>
                                            <span className="font-bold text-purple-800">admin:</span> {TENANT_ROLE_HELP_TEXT.admin}
                                        </div>
                                        <div>
                                            <span className="font-bold text-teal-800">staff:</span> {TENANT_ROLE_HELP_TEXT.staff}
                                        </div>
                                        <div>
                                            <span className="font-bold text-slate-700">viewer:</span> {TENANT_ROLE_HELP_TEXT.viewer}
                                        </div>
                                    </div>
                                    {!ROLE_ENFORCEMENT_ACTIVE && selectedInviteRole !== 'admin' && (
                                        <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-1">
                                            <i className="bi bi-exclamation-triangle-fill mr-1"></i>
                                            Perhatian: role <strong>{selectedInviteRole}</strong> saat ini <strong>belum membatasi akses</strong>. Anggota dengan role ini tetap memiliki akses sinkronisasi penuh sampai penegakan klien &amp; rules Firestore diaktifkan.
                                        </p>
                                    )}
                                </div>
                                {lastCleanupDeletedCount !== null && (
                                    <p className="text-[11px] font-medium text-purple-900">
                                        Pembersihan terakhir: {lastCleanupDeletedCount} undangan terpakai/kedaluwarsa dihapus.
                                    </p>
                                )}

                                <div className="border-t border-purple-200/80 pt-3">
                                    <div className="flex items-center justify-between gap-2 mb-2">
                                        <h5 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                            <i className="bi bi-people text-purple-700"></i>
                                            Anggota Tenant Terhubung ({tenantMembers.length})
                                        </h5>
                                        <button
                                            type="button"
                                            onClick={() => { void onRefreshMembers(); }}
                                            disabled={isLoadingMembers}
                                            className="text-[11px] font-semibold text-purple-700 hover:underline disabled:opacity-50"
                                        >
                                            {isLoadingMembers ? 'Memuat...' : 'Muat ulang'}
                                        </button>
                                    </div>

                                    {tenantMembers.length === 0 ? (
                                        <p className="text-[11px] text-slate-500">
                                            Belum ada anggota lain yang bergabung melalui pairing Firebase.
                                        </p>
                                    ) : (
                                        <div className="space-y-2">
                                            {tenantMembers.map((member) => (
                                                <div
                                                    key={member.uid}
                                                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                                                >
                                                    <div className="min-w-0">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <code className="font-mono text-[11px] text-slate-800 break-all">{member.uid}</code>
                                                            <span className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${ROLE_BADGE_CLASS[member.role]}`}>
                                                                {member.role}{member.isLegacyDefaultRole ? ' (bawaan)' : ''}
                                                            </span>
                                                            {!ROLE_ENFORCEMENT_ACTIVE && member.role !== 'admin' && (
                                                                <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                                                    belum membatasi akses
                                                                </span>
                                                            )}
                                                        </div>
                                                        {member.joinedAt && (
                                                            <p className="text-[10px] text-slate-500 mt-0.5">
                                                                Bergabung: {new Date(member.joinedAt).toLocaleString('id-ID')}
                                                            </p>
                                                        )}
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                                                        <label className="sr-only" htmlFor={`member-role-${member.uid}`}>
                                                            Ubah role anggota {member.uid}
                                                        </label>
                                                        <select
                                                            id={`member-role-${member.uid}`}
                                                            value={member.role}
                                                            disabled={updatingMemberUid === member.uid || revokingMemberUid === member.uid}
                                                            onChange={(e) => {
                                                                void onChangeMemberRole(member.uid, e.target.value as TenantMemberRole);
                                                            }}
                                                            className="app-input py-1 px-2 text-[11px] bg-white"
                                                            title="Ubah role anggota"
                                                        >
                                                            {TENANT_MEMBER_ROLES.map((r) => (
                                                                <option key={r} value={r}>
                                                                    Ubah role: {r}
                                                                </option>
                                                            ))}
                                                        </select>
                                                        <button
                                                            type="button"
                                                            onClick={() => onRevokeMember(member.uid)}
                                                            disabled={revokingMemberUid === member.uid || updatingMemberUid === member.uid}
                                                            className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                                                        >
                                                            {revokingMemberUid === member.uid ? 'Mencabut...' : 'Cabut akses anggota'}
                                                        </button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                <div className="mt-4 border-t pt-4">
                    <button
                        type="button"
                        onClick={onToggleCustomFirebase}
                        className="text-xs text-teal-600 hover:text-teal-800 font-medium flex items-center gap-1"
                    >
                        <i className={`bi ${showCustomFirebase ? 'bi-chevron-up' : 'bi-chevron-down'}`}></i>
                        {showCustomFirebase ? 'Sembunyikan Konfigurasi Kustom' : 'Gunakan Project Firebase Sendiri (Advanced)'}
                    </button>

                    {showCustomFirebase && (
                        <div className="mt-3 space-y-3 rounded-[18px] border border-gray-200 bg-white p-4">
                            <p className="text-[10px] text-gray-500 italic">
                                Gunakan ini jika Anda ingin menggunakan project Firebase Anda sendiri (misal untuk versi build mandiri).
                                Dapatkan nilai ini dari Firebase Console &gt; Project Settings.
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-[10px] font-bold text-gray-700 uppercase">API Key</label>
                                    <input
                                        type="password"
                                        value={localSettings.cloudSyncConfig.firebaseApiKey || ''}
                                        onChange={(e) => onSyncConfigChange('firebaseApiKey', e.target.value)}
                                        className="app-input mt-1 text-xs"
                                        placeholder="AIzaSy..."
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-gray-700 uppercase">Project ID</label>
                                    <input
                                        type="text"
                                        value={localSettings.cloudSyncConfig.firebaseProjectId || ''}
                                        onChange={(e) => onSyncConfigChange('firebaseProjectId', e.target.value)}
                                        className="app-input mt-1 text-xs"
                                        placeholder="my-project-id"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-gray-700 uppercase">Auth Domain</label>
                                    <input
                                        type="text"
                                        value={localSettings.cloudSyncConfig.firebaseAuthDomain || ''}
                                        onChange={(e) => onSyncConfigChange('firebaseAuthDomain', e.target.value)}
                                        className="app-input mt-1 text-xs"
                                        placeholder="my-project.firebaseapp.com"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-gray-700 uppercase">App ID</label>
                                    <input
                                        type="text"
                                        value={localSettings.cloudSyncConfig.firebaseAppId || ''}
                                        onChange={(e) => onSyncConfigChange('firebaseAppId', e.target.value)}
                                        className="app-input mt-1 text-xs"
                                        placeholder="1:123456789:web:..."
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-gray-700 uppercase">Database ID (Optional)</label>
                                    <input
                                        type="text"
                                        value={localSettings.cloudSyncConfig.firebaseDatabaseId || ''}
                                        onChange={(e) => onSyncConfigChange('firebaseDatabaseId', e.target.value)}
                                        className="app-input mt-1 text-xs"
                                        placeholder="(default)"
                                    />
                                </div>
                            </div>
                            <div className="bg-blue-50 p-2 rounded text-[10px] text-blue-800">
                                <i className="bi bi-info-circle mr-1"></i> Perubahan konfigurasi memerlukan <strong>Simpan &amp; Refresh Halaman</strong> untuk diterapkan.
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
