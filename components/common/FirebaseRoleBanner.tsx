import React, { useEffect, useState } from 'react';
import { useAppContext } from '../../AppContext';
import { useFirebase } from '../../contexts/FirebaseContext';
import {
    clearFirebaseSyncNotices,
    ESANTRI_FB_ROLE_STATE_EVENT,
    ESANTRI_FB_SYNC_NOTICE_EVENT,
    ESANTRI_FB_WRITE_BLOCKED_EVENT,
    getFirebaseSyncNotices,
    getFirebaseSyncRoleState,
    type FirebaseRuntimeRoleState,
    type FirebaseSyncNotice,
} from '../../services/firebaseRolePolicy';

export const FirebaseRoleBanner: React.FC = () => {
    const { settings, showToast } = useAppContext();
    const { fbUser, currentMemberRole, memberRoleDetails, isLoadingMemberRole, refreshMemberRole } = useFirebase();
    const [notices, setNotices] = useState<FirebaseSyncNotice[]>(() => getFirebaseSyncNotices());
    const [runtimeRoleState, setRuntimeRoleState] = useState<FirebaseRuntimeRoleState>(() => getFirebaseSyncRoleState());

    useEffect(() => {
        const onNotice = () => {
            setNotices(getFirebaseSyncNotices());
        };
        const onRoleState = () => {
            setRuntimeRoleState(getFirebaseSyncRoleState());
        };
        const onWriteBlocked = (ev: Event) => {
            const msg = (ev as CustomEvent)?.detail?.message;
            if (msg) {
                showToast(msg, 'error');
            }
        };
        window.addEventListener(ESANTRI_FB_SYNC_NOTICE_EVENT, onNotice);
        window.addEventListener(ESANTRI_FB_ROLE_STATE_EVENT, onRoleState);
        window.addEventListener(ESANTRI_FB_WRITE_BLOCKED_EVENT, onWriteBlocked);
        return () => {
            window.removeEventListener(ESANTRI_FB_SYNC_NOTICE_EVENT, onNotice);
            window.removeEventListener(ESANTRI_FB_ROLE_STATE_EVENT, onRoleState);
            window.removeEventListener(ESANTRI_FB_WRITE_BLOCKED_EVENT, onWriteBlocked);
        };
    }, [showToast]);

    const provider = settings.cloudSyncConfig?.provider;
    const isFirebase = provider === 'firebase';
    const isD1 = provider === 'cloudflare_d1';
    const isSupabase = provider === 'supabase';
    const isRecordStore = isD1 || isSupabase;

    if ((!isFirebase || !fbUser) && !isRecordStore) {
        return null;
    }
    if (isRecordStore && !runtimeRoleState.active && notices.length === 0) {
        return null;
    }

    const isRevoked = isFirebase ? Boolean(memberRoleDetails?.isRevoked) : Boolean(runtimeRoleState.isRevoked);
    const isReadFailed = isFirebase ? Boolean(memberRoleDetails?.readFailed) : Boolean(runtimeRoleState.readFailed);
    const effectiveRole = isFirebase ? currentMemberRole : runtimeRoleState.role;
    const isViewer = effectiveRole === 'viewer' && !isRevoked && !isReadFailed;
    const errorMessage = isFirebase ? memberRoleDetails?.errorMessage : runtimeRoleState.errorMessage;
    const providerLabel = isSupabase ? 'Supabase' : isD1 ? 'Cloudflare D1' : 'Firebase';

    return (
        <div className="space-y-2 mb-4 no-print">
            {(isRevoked || isReadFailed) && (
                <div className={`rounded-2xl border px-4 py-3 shadow-xs ${
                    isRevoked
                        ? 'border-red-300 bg-red-50 text-red-900'
                        : 'border-amber-300 bg-amber-50 text-amber-950'
                }`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-3">
                            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white ${
                                isRevoked ? 'bg-red-600' : 'bg-amber-500'
                            }`}>
                                <i className={`bi ${isRevoked ? 'bi-shield-x' : 'bi-exclamation-triangle-fill'} text-base`}></i>
                            </div>
                            <div>
                                <div className="text-xs sm:text-sm font-bold">
                                    {isRevoked
                                        ? `Akses Anggota ${providerLabel} Dicabut / Tidak Terdaftar`
                                        : `Verifikasi Role ${providerLabel} Gagal — Mode Konservatif Aktif`}
                                </div>
                                <p className="text-xs mt-0.5 opacity-90">
                                    {errorMessage ||
                                        'Sinkronisasi push diblokir demi keamanan sampai akses anggota dapat diverifikasi ulang.'}
                                </p>
                            </div>
                        </div>
                        {isFirebase && (
                            <button
                                type="button"
                                onClick={() => { void refreshMemberRole(); }}
                                disabled={isLoadingMemberRole}
                                className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-800 disabled:opacity-50"
                            >
                                <i className="bi bi-arrow-clockwise"></i>
                                {isLoadingMemberRole ? 'Memeriksa...' : 'Muat Ulang Role'}
                            </button>
                        )}
                    </div>
                </div>
            )}

            {isViewer && (
                <div className="rounded-2xl border border-slate-300 bg-slate-100 px-4 py-3 shadow-xs text-slate-900">
                    <div className="flex items-start gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-700 text-white">
                            <i className="bi bi-eye-fill text-base"></i>
                        </div>
                        <div>
                            <div className="text-xs sm:text-sm font-bold">
                                Mode Hanya Baca (Role: Viewer)
                            </div>
                            <p className="text-xs text-slate-700 mt-0.5">
                                Anda hanya dapat melihat data; perubahan lokal diblokir dan tidak disinkronkan.
                            </p>
                        </div>
                    </div>
                </div>
            )}

            {notices.length > 0 && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-950">
                    <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-bold flex items-center gap-1.5">
                            <i className="bi bi-info-circle-fill text-amber-600"></i>
                            Info Pembatasan Sinkronisasi ({notices.length})
                        </span>
                        <button
                            type="button"
                            onClick={() => clearFirebaseSyncNotices()}
                            className="text-[11px] font-semibold text-amber-800 hover:underline"
                        >
                            Tutup
                        </button>
                    </div>
                    <ul className="list-disc pl-5 space-y-0.5 max-h-28 overflow-y-auto text-[11px]">
                        {notices.map((n) => (
                            <li key={n.key}>{n.message}</li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
};
