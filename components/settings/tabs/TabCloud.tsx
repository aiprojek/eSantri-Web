import React, { Suspense, useState, useEffect } from 'react';
import { AuditLogSyncIntervalMinutes, CloudSyncConfig, PondokSettings, SyncProvider, SyncModelType, StorageStats } from '../../../types';
import { useAppContext } from '../../../AppContext';
import {
    clearPendingInitialCloudSync,
    markPendingInitialCloudSync,
    setPairingAuthDeferral,
} from '../../../contexts/AuthContext';
import { db } from '../../../db';
import { useFirebase } from '../../../contexts/FirebaseContext';
import type { TenantMemberInfo, TenantMemberRole } from '../../../services/firebasePairingRuntime';
import type { FullCloudSyncResult } from '../../../services/syncService';
import { resolveAuditLogSyncIntervalMinutes } from '../../../services/auditLogBatchUtils';
import { formatBytes } from '../../../utils/formatters';
import { loadSyncService } from '../../../utils/lazyCloudServices';
import { loadFirebaseRealtimeRuntime } from '../../../utils/lazyFirebaseRuntimes';
import {
    getDefaultProviderForModel,
    getSyncModelForProvider,
    getSyncProviderLabel,
    getUnsupportedSyncProviderMessage,
    isDataSyncSupportedProvider,
    isHubSpokeProvider,
} from '../../../services/syncProviderRegistry';
import {
    CLOCK_SKEW_UPDATED_EVENT,
    getClockSkewStatus,
    type ClockSkewStatus,
} from '../../../utils/clockSkewMonitor';
import { decodePairingCode, encodePairingCodeV2, generateRandomPassphrase } from '../../../utils/pairingCodeCodec';
import { LoadingFallback } from '../../common/LoadingFallback';
import { SectionCard } from '../../common/SectionCard';
import {
    evaluateEmptyDevicePublishGuard,
    evaluateProviderSwitchRisk,
    getSyncModelLabel,
    prepareCloudSyncConfigForSwitch,
    type ProviderSwitchAssessment,
} from '../../../services/syncProviderSwitchGuard';

const FirebaseCloudPanel = React.lazy(() => import('../cloud/FirebaseCloudPanel').then((module) => ({ default: module.FirebaseCloudPanel })));
import type { SupabasePairingOverride } from '../cloud/SupabaseCloudPanel';
const SupabaseCloudPanel = React.lazy(() => import('../cloud/SupabaseCloudPanel').then((module) => ({ default: module.SupabaseCloudPanel })));
import type { D1PairingOverride } from '../cloud/CloudflareD1Panel';
const CloudflareD1Panel = React.lazy(() => import('../cloud/CloudflareD1Panel').then((module) => ({ default: module.CloudflareD1Panel })));
const R2CloudPanel = React.lazy(() => import('../cloud/R2CloudPanel').then((module) => ({ default: module.R2CloudPanel })));
const DropboxCloudPanel = React.lazy(() => import('../cloud/DropboxCloudPanel').then((module) => ({ default: module.DropboxCloudPanel })));
const WebDavCloudPanel = React.lazy(() => import('../cloud/WebDavCloudPanel').then((module) => ({ default: module.WebDavCloudPanel })));
const CloudPairingPanel = React.lazy(() => import('../cloud/CloudPairingPanel').then((module) => ({ default: module.CloudPairingPanel })));
const CloudPairingModals = React.lazy(() => import('../cloud/CloudPairingModals').then((module) => ({ default: module.CloudPairingModals })));

const StorageIndicator: React.FC<{ stats: StorageStats | null, isLoading: boolean, provider: SyncProvider }> = ({ stats, isLoading, provider }) => {
    if (isLoading) return <div className="mt-2 animate-pulse text-xs text-slate-500">Memuat data kapasitas penyimpanan cloud...</div>;
    if (!stats) return null;

    const percent = stats.percent || 0;
    let colorClass = 'bg-blue-600';
    if (percent > 75) colorClass = 'bg-yellow-500';
    if (percent > 90) colorClass = 'bg-red-600';

    // Estimate remaining files (average master file size is ~500KB compressed)
    const avgFileSize = 512 * 1024; 
    const remainingSpace = (stats.total || 0) - (stats.used || 0);
    const estimatedFiles = stats.total ? Math.floor(remainingSpace / avgFileSize) : '∞';

    return (
        <div className="mt-3 rounded-xl border border-app-border bg-app-subtle p-4">
            <div className="flex justify-between items-center mb-3">
                <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700">
                    <i className="bi bi-cloud-check text-blue-500"></i> Kesehatan Cloud ({provider})
                </h4>
                <span className="text-[10px] text-slate-500">Cek: {new Date().toLocaleTimeString()}</span>
            </div>

            <div className="space-y-3">
                <div>
                    <div className="flex justify-between mb-1">
                        <span className="text-xs font-medium text-slate-700">Kapasitas Cloud</span>
                        <span className="text-xs font-medium text-slate-700">{formatBytes(stats.used)} / {stats.total ? formatBytes(stats.total) : 'Unlimited'}</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200">
                        <div className={`${colorClass} h-2 rounded-full transition-all duration-500`} style={{ width: `${Math.min(percent, 100)}%` }}></div>
                    </div>
                    <div className="flex justify-between mt-1">
                        <span className="text-[10px] text-slate-500">{percent.toFixed(1)}% Terpakai</span>
                        <span className="text-[10px] text-slate-500">Sisa: {stats.total ? formatBytes(remainingSpace) : 'Unlimited'}</span>
                    </div>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-app-border pt-2">
                    <div className="rounded-lg border border-slate-100 bg-white p-2">
                        <p className="text-[9px] font-bold uppercase text-slate-500">Estimasi Sisa File</p>
                        <p className="text-sm font-bold text-slate-800">± {estimatedFiles} Backup</p>
                    </div>
                    <div className="rounded-lg border border-slate-100 bg-white p-2">
                        <p className="text-[9px] font-bold uppercase text-slate-500">Status Koneksi</p>
                        <p className="flex items-center gap-1 text-sm font-bold text-green-600">
                            <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></span> Aktif
                        </p>
                    </div>
                </div>

                {provider === 'dropbox' && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-2.5 text-[11px] text-amber-900 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-amber-800">
                            <i className="bi bi-info-circle-fill text-amber-600"></i>
                            <span>Batasan Dropbox Basic (3 Perangkat):</span>
                        </div>
                        <p className="text-[10px] text-amber-950 leading-relaxed">
                            Kebijakan resmi Dropbox membatasi akun gratis maksimal terhubung ke 3 perangkat aktif. Jika pesantren memiliki lebih dari 3 staf/admin, beralihlah ke <strong>Cloudflare R2</strong> (10 GB gratis, tanpa batas perangkat, $0 biaya egress) atau <strong>WebDAV</strong>.
                        </p>
                    </div>
                )}
            </div>
        </div>
    );
};

interface TabCloudProps {
    localSettings: PondokSettings;
    setLocalSettings: React.Dispatch<React.SetStateAction<PondokSettings>>;
    onSaveSettings: (settings: PondokSettings) => Promise<void>;
}

export const TabCloud: React.FC<TabCloudProps> = ({ localSettings, setLocalSettings, onSaveSettings }) => {
    const { settings, showToast, showConfirmation, currentUser } = useAppContext();
    const {
        fbUser,
        login,
        logout,
        isFbLoading,
        currentMemberRole,
        memberRoleDetails,
        initializeAuthState,
        joinTenant,
        createTenantInvite,
        cleanupTenantInvites,
        listTenantMembers,
        updateTenantMemberRole,
        revokeTenantMemberAccess,
    } = useFirebase();
    const [isConnectingDropbox, setIsConnectingDropbox] = useState(false);
    const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
    const [isLoadingStats, setIsLoadingStats] = useState(false);
    const [isTestingWebDav, setIsTestingWebDav] = useState(false);
    
    // Manual Auth Flow State
    const [manualAuthCode, setManualAuthCode] = useState('');
    const [showCustomFirebase, setShowCustomFirebase] = useState(false);
    
    // Pairing States
    const [generatedCode, setGeneratedCode] = useState('');
    const [generatedPassphrase, setGeneratedPassphrase] = useState('');
    const [passphraseModalOpen, setPassphraseModalOpen] = useState(false);
    const [pendingPairingPayload, setPendingPairingPayload] = useState<{ mode: 'session' | 'invite'; data: any } | null>(null);
    const [adminPassphraseInput, setAdminPassphraseInput] = useState('');
    const [generatedCodeMode, setGeneratedCodeMode] = useState<'session' | 'invite'>('session');
    const [generatedPairingProvider, setGeneratedPairingProvider] = useState<string>('');
    const [generatedPairingRole, setGeneratedPairingRole] = useState<string>('');
    const [generatedPairingLabel, setGeneratedPairingLabel] = useState<string>('');
    const [selectedInviteRole, setSelectedInviteRole] = useState<TenantMemberRole>('admin');
    const [isCleaningInvites, setIsCleaningInvites] = useState(false);
    const [lastCleanupDeletedCount, setLastCleanupDeletedCount] = useState<number | null>(null);
    const [tenantMembers, setTenantMembers] = useState<TenantMemberInfo[]>([]);
    const [isLoadingMembers, setIsLoadingMembers] = useState(false);
    const [updatingMemberUid, setUpdatingMemberUid] = useState<string | null>(null);
    const [revokingMemberUid, setRevokingMemberUid] = useState<string | null>(null);
    const [inputPairingCode, setInputPairingCode] = useState('');
    const [pairingPassphrase, setPairingPassphrase] = useState('');
    const [isProcessingPairing, setIsProcessingPairing] = useState(false);
    const [pairingStep, setPairingStep] = useState('');
    const [clockSkew, setClockSkew] = useState<ClockSkewStatus>(() => getClockSkewStatus());
    const [pendingSwitchAssessment, setPendingSwitchAssessment] = useState<ProviderSwitchAssessment | null>(null);

    useEffect(() => {
        const handler = (event: Event) => {
            const detail = (event as CustomEvent<ClockSkewStatus>).detail;
            setClockSkew(detail || getClockSkewStatus());
        };
        window.addEventListener(CLOCK_SKEW_UPDATED_EVENT, handler);
        return () => window.removeEventListener(CLOCK_SKEW_UPDATED_EVENT, handler);
    }, []);

    useEffect(() => () => setPairingAuthDeferral(false), []);

    const announceFullCloudSyncWarnings = (syncRes: FullCloudSyncResult, provider: SyncProvider) => {
        const providerLabel = getSyncProviderLabel(provider);
        if (syncRes.status === 'no_master') {
            showToast(
                `Terhubung ke ${providerLabel}, namun belum ada Master Data di cloud. Jika ini PC utama, publikasikan Master Data terlebih dahulu.`,
                'info'
            );
            return;
        }
        if ((syncRes.quarantinedCount ?? 0) > 0) {
            showToast(
                `Sinkronisasi ${providerLabel} selesai, namun ${syncRes.quarantinedCount} data tidak valid dilewati (dikarantina).`,
                'info'
            );
        }
        if (!syncRes.includesUsers && (provider === 'firebase' || provider === 'cloudflare_d1' || provider === 'supabase')) {
            const loginHint =
                provider === 'firebase'
                    ? 'akun Google Firebase'
                    : provider === 'cloudflare_d1'
                        ? 'Kunci Perangkat Cloudflare D1'
                        : 'akun Supabase';
            showToast(
                `Data master dari ${providerLabel} berhasil diunduh (role: ${syncRes.role || 'anggota'}). Sesuai aturan role, daftar pengguna lokal tidak ikut ditarik; gunakan ${loginHint} saat masuk.`,
                'info'
            );
            return;
        }
        if ((syncRes.missingPasswordUserCount ?? 0) > 0) {
            showToast(
                `Master data & akun berhasil ditarik, tetapi ${syncRes.missingPasswordUserCount} akun belum memiliki hash password modern. Login sekali di PC utama lalu publikasikan ulang Master Data.`,
                'info'
            );
        }
    };

    const offerInitialCloudPull = (savedConfig: CloudSyncConfig) => {
        if (!savedConfig.provider || savedConfig.provider === 'none' || !isDataSyncSupportedProvider(savedConfig.provider)) {
            return;
        }
        const providerLabel = getSyncProviderLabel(savedConfig.provider);
        showConfirmation(
            `Tarik Master Data & Akun dari ${providerLabel}?`,
            `Koneksi ${providerLabel} berhasil disimpan. Ingin langsung mengunduh seluruh Master Data, pengaturan, dan akun terbaru dari cloud ke perangkat ini? Jika ini PC utama yang hendak mengunggah data, klik "Batal".`,
            async () => {
                setIsProcessingPairing(true);
                setPairingStep('downloading_account');
                setPairingAuthDeferral(true);
                markPendingInitialCloudSync();
                try {
                    const latestSettings = (await db.settings.toArray())[0] || localSettings;
                    const freshConfig: CloudSyncConfig = {
                        ...latestSettings.cloudSyncConfig,
                        ...savedConfig,
                        lastSync: undefined,
                        lastPushAt: undefined,
                        lastPullAt: undefined,
                        masterVersionTag: undefined,
                        masterVersionTimestamp: undefined,
                    };
                    await saveSettingsSafely({ ...latestSettings, cloudSyncConfig: freshConfig });
                    setLocalSettings((prev) => ({ ...prev, cloudSyncConfig: freshConfig }));

                    const { syncFullCloudDataForDevice } = await loadSyncService();
                    const syncRes = await syncFullCloudDataForDevice(freshConfig, {
                        firebaseTenantId: freshConfig.firebasePairedTenantId || fbUser?.uid,
                        resetCursor: true,
                        onStep: (step) => setPairingStep(step),
                    });
                    clearPendingInitialCloudSync();
                    announceFullCloudSyncWarnings(syncRes, freshConfig.provider);

                    if (syncRes.status === 'synced') {
                        showToast(`Master data & akun dari ${providerLabel} berhasil disinkronkan!`, 'success');
                        const syncedConfig = (await db.settings.toArray())[0];
                        if (syncedConfig?.multiUserMode) {
                            localStorage.removeItem('eSantriCurrentUser');
                            setPairingAuthDeferral(false);
                            window.location.href = '/login';
                        } else {
                            setPairingAuthDeferral(false);
                            window.location.reload();
                        }
                    }
                } catch (err) {
                    const errMsg = (err as Error)?.message || '';
                    if (errMsg.includes('E2EE_PLAINTEXT_REJECTED')) {
                        try {
                            sessionStorage.setItem('esantri_sync_plaintext_master_rejected', '1');
                        } catch {
                            // ignore
                        }
                        showToast(
                            'Data Cloud masih plaintext sedangkan E2EE modul Sync aktif (tidak ditimpa/dihapus). Buka Pusat Sinkronisasi Cloud untuk "Terima & enkripsi ulang".',
                            'error'
                        );
                    } else if (errMsg.includes('E2EE_LOCKED')) {
                        showToast(
                            'Data Cloud terenkripsi E2EE dan brankas perangkat ini masih terkunci. Buka kunci E2EE di Pengaturan Keamanan terlebih dahulu.',
                            'error'
                        );
                    } else {
                        showToast(`Gagal menarik data dari ${providerLabel}: ${errMsg}`, 'error');
                    }
                } finally {
                    setPairingAuthDeferral(false);
                    clearPendingInitialCloudSync();
                    setIsProcessingPairing(false);
                    setPairingStep('');
                }
            },
            { confirmText: 'Ya, Tarik Sekarang', confirmColor: 'blue' }
        );
    };

    const saveSettingsSafely = async (candidate: PondokSettings) => {
        const dataToSave = { ...candidate };
        if (!dataToSave.cloudSyncConfig.dropboxAppKey && settings.cloudSyncConfig.dropboxAppKey) {
            dataToSave.cloudSyncConfig.dropboxAppKey = settings.cloudSyncConfig.dropboxAppKey;
        }
        if (!dataToSave.cloudSyncConfig.dropboxAppSecret && settings.cloudSyncConfig.dropboxAppSecret) {
            dataToSave.cloudSyncConfig.dropboxAppSecret = settings.cloudSyncConfig.dropboxAppSecret;
        }
        if (!dataToSave.cloudSyncConfig.webdavPassword && settings.cloudSyncConfig.webdavPassword) {
            dataToSave.cloudSyncConfig.webdavPassword = settings.cloudSyncConfig.webdavPassword;
        }
        if (!dataToSave.cloudSyncConfig.r2StaffKey && settings.cloudSyncConfig.r2StaffKey) {
            dataToSave.cloudSyncConfig.r2StaffKey = settings.cloudSyncConfig.r2StaffKey;
        }
        if (!dataToSave.cloudSyncConfig.r2AdminKey && settings.cloudSyncConfig.r2AdminKey) {
            dataToSave.cloudSyncConfig.r2AdminKey = settings.cloudSyncConfig.r2AdminKey;
        }
        if (!dataToSave.cloudSyncConfig.r2AccessKeyId && settings.cloudSyncConfig.r2AccessKeyId) {
            dataToSave.cloudSyncConfig.r2AccessKeyId = settings.cloudSyncConfig.r2AccessKeyId;
        }
        if (!dataToSave.cloudSyncConfig.r2SecretAccessKey && settings.cloudSyncConfig.r2SecretAccessKey) {
            dataToSave.cloudSyncConfig.r2SecretAccessKey = settings.cloudSyncConfig.r2SecretAccessKey;
        }
        if (!dataToSave.cloudSyncConfig.supabaseAnonKey && settings.cloudSyncConfig.supabaseAnonKey) {
            dataToSave.cloudSyncConfig.supabaseAnonKey = settings.cloudSyncConfig.supabaseAnonKey;
        }
        if (!dataToSave.cloudSyncConfig.d1OwnerKey && settings.cloudSyncConfig.d1OwnerKey) {
            dataToSave.cloudSyncConfig.d1OwnerKey = settings.cloudSyncConfig.d1OwnerKey;
        }
        if (!dataToSave.cloudSyncConfig.d1MemberKey && settings.cloudSyncConfig.d1MemberKey) {
            dataToSave.cloudSyncConfig.d1MemberKey = settings.cloudSyncConfig.d1MemberKey;
        }
        if (!dataToSave.cloudSyncConfig.d1ApiToken && settings.cloudSyncConfig.d1ApiToken) {
            dataToSave.cloudSyncConfig.d1ApiToken = settings.cloudSyncConfig.d1ApiToken;
        }
        await onSaveSettings(dataToSave);
    };

    useEffect(() => {
        const fetchStats = async () => {
            const config = settings.cloudSyncConfig;
            if (!config || !isHubSpokeProvider(config.provider) || !isDataSyncSupportedProvider(config.provider)) {
                setStorageStats(null);
                return;
            }

            setIsLoadingStats(true);
            try {
                const { getCloudStorageStats } = await loadSyncService();
                if (config.provider === 'dropbox' && config.dropboxRefreshToken) {
                    const stats = await getCloudStorageStats(config);
                    setStorageStats(stats);
                } else if (config.provider === 'webdav' && config.webdavUrl) {
                    const stats = await getCloudStorageStats(config);
                    setStorageStats(stats);
                } else if (config.provider === 'cloudflare_r2' && config.r2WorkerUrl && config.r2AdminKey) {
                    const stats = await getCloudStorageStats(config);
                    setStorageStats(stats);
                }
            } catch (error) {
                console.error("Cloud stats failed", error);
            } finally {
                setIsLoadingStats(false);
            }
        };
        fetchStats();
    }, [settings.cloudSyncConfig]);

    useEffect(() => {
        if (localSettings.cloudSyncConfig?.provider === 'firebase') {
            void initializeAuthState();
        }
    }, [initializeAuthState, localSettings.cloudSyncConfig?.provider]);

    const handleRefreshFirebaseMembers = React.useCallback(async () => {
        const pairedTenantId = localSettings.cloudSyncConfig?.firebasePairedTenantId?.trim();
        if (!fbUser || (pairedTenantId && pairedTenantId !== fbUser.uid)) {
            setTenantMembers([]);
            return;
        }
        setIsLoadingMembers(true);
        try {
            const members = await listTenantMembers(pairedTenantId);
            setTenantMembers(members);
        } catch (err) {
            console.warn('Gagal memuat daftar anggota tenant Firebase:', err);
        } finally {
            setIsLoadingMembers(false);
        }
    }, [fbUser, listTenantMembers, localSettings.cloudSyncConfig?.firebasePairedTenantId]);

    useEffect(() => {
        if (localSettings.cloudSyncConfig?.provider === 'firebase' && fbUser) {
            void handleRefreshFirebaseMembers();
        } else {
            setTenantMembers([]);
        }
    }, [fbUser, handleRefreshFirebaseMembers, localSettings.cloudSyncConfig?.provider]);

    // Current state resolution
    const currentProvider = localSettings.cloudSyncConfig?.provider || 'none';
    const currentModel: SyncModelType =
        localSettings.cloudSyncConfig?.syncModel || getSyncModelForProvider(currentProvider);
    const isCurrentProviderSupported =
        currentProvider === 'none' || isDataSyncSupportedProvider(currentProvider);

    const applyConfirmedProviderSwitch = (targetProvider: SyncProvider, modelOverride?: SyncModelType) => {
        try {
            sessionStorage.removeItem('esantri_sync_plaintext_master_rejected');
        } catch {
            // ignore
        }
        setLocalSettings((prev) => {
            const nextCloudConfig = prepareCloudSyncConfigForSwitch(prev.cloudSyncConfig, targetProvider);
            if (modelOverride) {
                nextCloudConfig.syncModel = modelOverride;
            }
            return {
                ...prev,
                cloudSyncConfig: nextCloudConfig,
            };
        });
        setStorageStats(null);
        setPendingSwitchAssessment(null);
    };

    const requestProviderSwitch = async (
        targetProvider: SyncProvider,
        modelOverride?: SyncModelType,
        isModelSwitch: boolean = false
    ) => {
        const assessment = await evaluateProviderSwitchRisk({
            savedConfig: settings.cloudSyncConfig,
            currentDraftProvider: currentProvider,
            targetProvider,
            targetModel: modelOverride,
            isModelSwitch,
        });

        if (assessment.requiresConfirmation) {
            setPendingSwitchAssessment(assessment);
            return;
        }

        applyConfirmedProviderSwitch(targetProvider, modelOverride);
        if (assessment.localDataset.isEmpty && targetProvider !== 'none') {
            showToast(
                'Perangkat lokal masih kosong (0 data). Setelah tersambung ke penyedia ini, gunakan "Tarik Data / Ambil Master" lebih dahulu agar tidak menimpa data di Cloud.',
                'info'
            );
        }
    };

    const handleModelChange = (model: SyncModelType) => {
        let newProvider: SyncProvider = 'none';
        if (model === 'realtime') {
            newProvider =
                getSyncModelForProvider(currentProvider) === 'realtime' &&
                isDataSyncSupportedProvider(currentProvider)
                    ? currentProvider
                    : getDefaultProviderForModel('realtime');
        } else if (model === 'hub_spoke') {
            newProvider =
                getSyncModelForProvider(currentProvider) === 'hub_spoke' &&
                isDataSyncSupportedProvider(currentProvider)
                    ? currentProvider
                    : getDefaultProviderForModel('hub_spoke');
        } else {
            newProvider = 'none';
        }
        if (newProvider === currentProvider && model === currentModel) {
            return;
        }
        void requestProviderSwitch(newProvider, model, true);
    };

    const handleSyncProviderChange = (provider: SyncProvider) => {
        if (provider !== 'none' && !isDataSyncSupportedProvider(provider)) {
            showToast(getUnsupportedSyncProviderMessage(provider), 'info');
            return;
        }
        if (provider === currentProvider) {
            return;
        }
        void requestProviderSwitch(provider, undefined, false);
    };

    const handleSyncConfigChange = (field: string, value: unknown) => {
        setLocalSettings(prev => ({
            ...prev,
            cloudSyncConfig: { ...prev.cloudSyncConfig, [field]: value }
        }));
    };

    const handleOpenDropboxAuth = () => {
        const appKey = localSettings.cloudSyncConfig.dropboxAppKey || settings.cloudSyncConfig.dropboxAppKey;
        if (!appKey) {
            showToast('Harap isi App Key terlebih dahulu.', 'error');
            return;
        }
        
        const redirectUri = window.location.origin;
        showConfirmation(
            'Pembaruan Keamanan Dropbox',
            `Dropbox telah menghapus fitur "Tampilkan Kode" (OOB). Sekarang Anda WAJIB mendaftarkan Redirect URI.\n\n1. Buka App Console Dropbox Anda.\n2. Tambahkan URL ini ke kolom Redirect URIs:\n   ${redirectUri}\n3. Klik Lanjutkan di bawah ini. Saat di-redirect kembali ke aplikasi web ini, silakan copy tulisan setelah "?code=" dari URL (Address Bar) browser Anda, lalu paste di langkah ke-2.`,
            () => {
                const authUrl = `https://www.dropbox.com/oauth2/authorize?client_id=${appKey}&response_type=code&token_access_type=offline&redirect_uri=${encodeURIComponent(redirectUri)}`;
                window.open(authUrl, '_blank', 'width=800,height=700');
            }
        );
    };

    const handleVerifyDropboxCode = async () => {
        const { dropboxAppKey, dropboxAppSecret } = localSettings.cloudSyncConfig;
        if (!dropboxAppKey || !dropboxAppSecret || !manualAuthCode) {
            showToast('App Key, App Secret, dan Kode Otorisasi wajib diisi.', 'error');
            return;
        }

        setIsConnectingDropbox(true);
        try {
            const redirectUri = window.location.origin;
            const { exchangeCodeForToken } = await loadSyncService();
            const result = await exchangeCodeForToken(dropboxAppKey, dropboxAppSecret, manualAuthCode, redirectUri);
            const updatedConfig = {
                ...settings.cloudSyncConfig,
                dropboxAppKey,
                dropboxAppSecret,
                dropboxToken: result.access_token,
                dropboxRefreshToken: result.refresh_token,
                dropboxTokenExpiresAt: Date.now() + (result.expires_in * 1000),
                provider: 'dropbox' as SyncProvider,
                syncModel: 'hub_spoke' as SyncModelType
            };
            
            const fullyUpdatedConfig = {
                ...localSettings.cloudSyncConfig,
                ...updatedConfig
            };
            await saveSettingsSafely({ ...localSettings, cloudSyncConfig: fullyUpdatedConfig });
            setManualAuthCode('');
            
            showToast('Berhasil terhubung dengan Dropbox! Kredensial telah disembunyikan demi keamanan.', 'success');
            offerInitialCloudPull(fullyUpdatedConfig);
        } catch (error) {
            showToast(`Verifikasi Gagal: ${(error as Error).message}`, 'error');
        } finally {
            setIsConnectingDropbox(false);
        }
    };

    const handleTestWebDav = async () => {
        const { webdavUrl, webdavUsername, webdavPassword } = localSettings.cloudSyncConfig;
        if (!webdavUrl || !webdavUsername || !webdavPassword) {
            showToast('Harap lengkapi URL, Username, dan Password WebDAV.', 'error');
            return;
        }
        setIsTestingWebDav(true);
        try {
            const { getCloudStorageStats } = await loadSyncService();
            const stats = await getCloudStorageStats(localSettings.cloudSyncConfig);
            if (stats) setStorageStats(stats);
            await saveSettingsSafely(localSettings);
            showToast('Koneksi WebDAV Berhasil!', 'success');
            offerInitialCloudPull(localSettings.cloudSyncConfig);
        } catch (e) {
            showToast(`Gagal koneksi WebDAV: ${(e as Error).message}. Pastikan CORS diaktifkan di server Anda.`, 'error');
        } finally {
            setIsTestingWebDav(false);
        }
    };

    // --- PAIRING LOGIC (Universal: Real-Time & Hub & Spoke) ---

    const handleGeneratePairingCode = async (override?: D1PairingOverride | SupabasePairingOverride) => {
        const config = localSettings.cloudSyncConfig;
        const d1Override = config.provider === 'cloudflare_d1' ? (override as D1PairingOverride | undefined) : undefined;
        const sbOverride = config.provider === 'supabase' ? (override as SupabasePairingOverride | undefined) : undefined;

        if (!config.provider || config.provider === 'none') {
            showToast('Pilih penyedia cloud terlebih dahulu sebelum membagikan sesi.', 'error');
            return;
        }
        if (!isDataSyncSupportedProvider(config.provider)) {
            showToast(getUnsupportedSyncProviderMessage(config.provider), 'error');
            return;
        }

        const effectiveDropboxKey = config.dropboxAppKey || settings.cloudSyncConfig.dropboxAppKey;
        const effectiveDropboxSecret = config.dropboxAppSecret || settings.cloudSyncConfig.dropboxAppSecret;
        const effectiveWebdavPassword = config.webdavPassword || settings.cloudSyncConfig.webdavPassword;

        let payloadData: any = null;
        let mode: 'session' | 'invite' = 'session';
        let modalRole = '';
        let modalLabel = '';

        if (config.provider === 'dropbox') {
            if (!config.dropboxRefreshToken) {
                showToast('Dropbox belum terhubung. Pastikan status sudah "Terhubung" sebelum membagikan akses.', 'error');
                return;
            }
            if (!effectiveDropboxKey || !effectiveDropboxSecret) {
                showToast('App Key atau App Secret belum diisi. Keduanya wajib ada bagi Admin untuk membagikan akses.', 'error');
                return;
            }
            payloadData = {
                p: 'dropbox',
                k: effectiveDropboxKey,
                s: effectiveDropboxSecret,
                r: config.dropboxRefreshToken,
            };
        } else if (config.provider === 'webdav') {
            if (!config.webdavUrl || !config.webdavUsername || !effectiveWebdavPassword) {
                showToast('Konfigurasi WebDAV belum lengkap. Harap isi URL, Username, dan Password.', 'error');
                return;
            }
            payloadData = {
                p: 'webdav',
                u: config.webdavUrl,
                n: config.webdavUsername,
                w: effectiveWebdavPassword,
            };
        } else if (config.provider === 'cloudflare_r2') {
            const effectiveR2WorkerUrl = (config.r2WorkerUrl || settings.cloudSyncConfig.r2WorkerUrl || '').trim();
            const effectiveR2StaffKey = (config.r2StaffKey || settings.cloudSyncConfig.r2StaffKey || '').trim();
            if (!effectiveR2WorkerUrl || !effectiveR2StaffKey) {
                showToast('Konfigurasi Cloudflare R2 belum lengkap. Harap isi Worker URL dan Staff Key.', 'error');
                return;
            }
            // KRITIS: HANYA kirim URL Worker dan Staff Key. Admin Key TIDAK PERNAH disertakan dalam kode pairing!
            payloadData = {
                p: 'cloudflare_r2',
                u: effectiveR2WorkerUrl,
                s: effectiveR2StaffKey,
            };
        } else if (config.provider === 'cloudflare_d1') {
            const effectiveD1WorkerUrl = (
                d1Override?.workerUrl ||
                config.d1WorkerUrl ||
                settings.cloudSyncConfig.d1WorkerUrl ||
                ''
            ).trim();
            const effectiveD1MemberKey = (
                d1Override?.memberKey ||
                config.d1MemberKey ||
                settings.cloudSyncConfig.d1MemberKey ||
                ''
            ).trim();
            const effectiveD1TenantId = (
                d1Override?.tenantId ||
                config.d1TenantId ||
                settings.cloudSyncConfig.d1TenantId ||
                'default'
            ).trim() || 'default';

            if (!effectiveD1WorkerUrl || !effectiveD1MemberKey) {
                showToast(
                    'Konfigurasi pairing Cloudflare D1 membutuhkan Worker URL dan Member Key (OWNER_KEY tidak pernah disertakan dalam kode pairing).',
                    'error'
                );
                return;
            }

            modalRole = d1Override?.role || config.d1MemberRole || settings.cloudSyncConfig.d1MemberRole || '';
            modalLabel = d1Override?.label || config.d1MemberLabel || settings.cloudSyncConfig.d1MemberLabel || '';

            // KRITIS: HANYA kirim Worker URL, Member Key, dan Tenant ID. d1OwnerKey TIDAK PERNAH disertakan!
            payloadData = {
                p: 'cloudflare_d1',
                u: effectiveD1WorkerUrl,
                k: effectiveD1MemberKey,
                t: effectiveD1TenantId,
                a: resolveAuditLogSyncIntervalMinutes(config),
                ...(modalRole ? { r: modalRole } : {}),
                ...(modalLabel ? { l: modalLabel } : {}),
            };
        } else if (config.provider === 'supabase') {
            const [{ extractSupabaseBaseUrl, getSupabaseSyncSession, isSupabaseSecretKey }, { SupabaseRecordStoreAdapter }] = await Promise.all([
                import('../../../services/supabaseClient'),
                import('../../../services/syncProviders/supabaseAdapter'),
            ]);
            const effectiveSbUrl = extractSupabaseBaseUrl(
                sbOverride?.supabaseUrl || config.supabaseUrl || settings.cloudSyncConfig.supabaseUrl || ''
            );
            const effectiveSbAnonKey = (
                sbOverride?.anonKey || config.supabaseAnonKey || settings.cloudSyncConfig.supabaseAnonKey || ''
            ).trim();
            const effectiveSbTenantId = (
                sbOverride?.tenantId ||
                config.supabasePairedTenantId ||
                settings.cloudSyncConfig.supabasePairedTenantId ||
                'default'
            ).trim() || 'default';

            if (!effectiveSbUrl || !effectiveSbAnonKey || isSupabaseSecretKey(effectiveSbAnonKey)) {
                showToast('Project URL dan Publishable/Anon Public Key Supabase wajib valid sebelum membuat kode pairing.', 'error');
                return;
            }
            if (!getSupabaseSyncSession(effectiveSbUrl)) {
                showToast('Silakan login ke akun Supabase di panel di bawah terlebih dahulu sebelum membuat undangan pairing.', 'error');
                return;
            }
            const adapter = new SupabaseRecordStoreAdapter({
                supabaseUrl: effectiveSbUrl,
                anonKey: effectiveSbAnonKey,
                tenantId: effectiveSbTenantId,
            });
            try {
                await adapter.cleanupInvites();
            } catch {
                // best-effort cleanup
            }
            const targetRole = sbOverride?.role || selectedInviteRole || 'staff';
            const targetLabel = sbOverride?.label || '';
            const invite = await adapter.createInvite(targetRole, targetLabel || undefined, 24);

            // KRITIS: HANYA token undangan sekali pakai (<=24 jam) + endpoint publik. Session JWT TIDAK PERNAH disertakan!
            payloadData = {
                p: 'supabase',
                u: effectiveSbUrl,
                k: effectiveSbAnonKey,
                t: invite.tenantId || effectiveSbTenantId,
                i: invite.inviteToken,
                r: invite.role,
                a: resolveAuditLogSyncIntervalMinutes(config),
                ...(invite.label ? { l: invite.label } : {}),
            };
            mode = 'invite';
            modalRole = invite.role;
            modalLabel = invite.label || targetLabel;
        } else if (config.provider === 'firebase' && fbUser) {
            const pairedTenantId = config.firebasePairedTenantId?.trim();
            if (pairedTenantId && pairedTenantId !== fbUser.uid) {
                showToast('Hanya pemilik tenant Firebase yang dapat membuat kode undangan baru.', 'error');
                return;
            }
            // Best-effort cleanup undangan terpakai/kedaluwarsa sebelum membuat undangan baru
            try {
                const cleanupRes = await cleanupTenantInvites(pairedTenantId);
                if (cleanupRes.deletedCount > 0) {
                    setLastCleanupDeletedCount(cleanupRes.deletedCount);
                }
            } catch (cleanupErr) {
                console.warn('Auto-cleanup undangan Firebase dilewati:', cleanupErr);
            }
            const inviteId = await createTenantInvite(selectedInviteRole);
            payloadData = {
                p: 'firebase',
                i: inviteId,
                a: resolveAuditLogSyncIntervalMinutes(config),
            };
            mode = 'invite';
            modalRole = selectedInviteRole;
        } else if (config.provider === 'firebase') {
            showToast('Silakan login dengan Google terlebih dahulu.', 'error');
            return;
        } else {
            showToast('Pilih penyedia cloud terlebih dahulu sebelum membagikan sesi.', 'error');
            return;
        }

        setGeneratedPairingProvider(config.provider);
        setGeneratedPairingRole(modalRole);
        setGeneratedPairingLabel(modalLabel);
        setPendingPairingPayload({ mode, data: payloadData });
        setAdminPassphraseInput(generateRandomPassphrase());
        setPassphraseModalOpen(true);
    };

    const handleConfirmCreateEncryptedCode = async () => {
        if (!pendingPairingPayload) return;
        const cleanPass = adminPassphraseInput.trim();
        if (cleanPass.length < 6) {
            showToast('Passphrase pairing minimal 6 karakter demi keamanan.', 'error');
            return;
        }
        try {
            const v2Code = await encodePairingCodeV2(pendingPairingPayload.data, cleanPass);
            setGeneratedCode(v2Code);
            setGeneratedPassphrase(cleanPass);
            setGeneratedCodeMode(pendingPairingPayload.mode);
            setPassphraseModalOpen(false);
            setPendingPairingPayload(null);
            showToast('Kode pairing terenkripsi (v2) berhasil dibuat.', 'success');
        } catch (err) {
            showToast(`Gagal membuat kode pairing: ${(err as Error).message}`, 'error');
        }
    };

    const handleCleanupFirebaseInvites = async () => {
        if (!fbUser) {
            showToast('Silakan login dengan Google terlebih dahulu.', 'error');
            return;
        }
        const pairedTenantId = localSettings.cloudSyncConfig.firebasePairedTenantId?.trim();
        if (pairedTenantId && pairedTenantId !== fbUser.uid) {
            showToast('Hanya pemilik tenant yang dapat membersihkan undangan.', 'error');
            return;
        }
        setIsCleaningInvites(true);
        try {
            const res = await cleanupTenantInvites(pairedTenantId);
            setLastCleanupDeletedCount(res.deletedCount);
            if (res.deletedCount > 0) {
                showToast(`Berhasil menghapus ${res.deletedCount} undangan terpakai/kedaluwarsa.`, 'success');
            } else {
                showToast('Tidak ada undangan terpakai atau kedaluwarsa yang perlu dibersihkan.', 'info');
            }
        } catch (err) {
            showToast(`Gagal membersihkan undangan lama: ${(err as Error).message}`, 'error');
        } finally {
            setIsCleaningInvites(false);
        }
    };

    const handleChangeFirebaseMemberRole = async (targetUid: string, newRole: TenantMemberRole) => {
        const pairedTenantId = localSettings.cloudSyncConfig.firebasePairedTenantId?.trim();
        setUpdatingMemberUid(targetUid);
        try {
            const updated = await updateTenantMemberRole(targetUid, newRole, pairedTenantId);
            setTenantMembers((prev) => prev.map((item) => (item.uid === targetUid ? updated : item)));
            showToast(`Role anggota "${targetUid}" berhasil diubah menjadi ${newRole}.`, 'success');
        } catch (err) {
            showToast(`Gagal mengubah role anggota: ${(err as Error).message}`, 'error');
        } finally {
            setUpdatingMemberUid(null);
        }
    };

    const handleRevokeFirebaseMember = (targetUid: string) => {
        const pairedTenantId = localSettings.cloudSyncConfig.firebasePairedTenantId?.trim();
        showConfirmation(
            'Cabut Akses Anggota Firebase',
            `Yakin ingin mencabut akses tenant untuk akun "${targetUid}"? Setelah dicabut, akun ini tidak lagi dapat menyinkronkan data tenant.`,
            async () => {
                setRevokingMemberUid(targetUid);
                try {
                    await revokeTenantMemberAccess(targetUid, pairedTenantId);
                    setTenantMembers((prev) => prev.filter((item) => item.uid !== targetUid));
                    showToast('Akses anggota berhasil dicabut.', 'success');
                } catch (err) {
                    showToast(`Gagal mencabut akses anggota: ${(err as Error).message}`, 'error');
                } finally {
                    setRevokingMemberUid(null);
                }
            }
        );
    };

    const handleConnectViaPairing = async () => {
        if (!inputPairingCode.trim()) return;
        
        setPairingStep('connecting');
        setIsProcessingPairing(true);
        
        try {
            const decodedPairing = await decodePairingCode<any>(inputPairingCode, pairingPassphrase || undefined);
            const data = decodedPairing.payload;

            if (!data || !data.p) {
                throw new Error("Format kode tidak dikenali.");
            }
            if (!isDataSyncSupportedProvider(data.p)) {
                throw new Error(getUnsupportedSyncProviderMessage(data.p));
            }
            if (decodedPairing.legacyWarning) {
                showToast(decodedPairing.legacyWarning, 'info');
            }

            let updatedConfig: CloudSyncConfig = {
                ...settings.cloudSyncConfig,
                lastSync: undefined,
                lastPushAt: undefined,
                lastPullAt: undefined,
                masterVersionTag: undefined,
                masterVersionTimestamp: undefined,
            };
            const pairedAuditInterval = [0, 10, 15, 30].includes(Number(data.a))
                ? (Number(data.a) as AuditLogSyncIntervalMinutes)
                : undefined;

            if (data.p === 'dropbox') {
                updatedConfig = {
                    ...updatedConfig,
                    provider: 'dropbox',
                    syncModel: 'hub_spoke',
                    dropboxAppKey: data.k,
                    dropboxAppSecret: data.s,
                    dropboxRefreshToken: data.r,
                    dropboxToken: '',
                    dropboxTokenExpiresAt: 0
                };
            } else if (data.p === 'webdav') {
                updatedConfig = {
                    ...updatedConfig,
                    provider: 'webdav',
                    syncModel: 'hub_spoke',
                    webdavUrl: data.u,
                    webdavUsername: data.n,
                    webdavPassword: data.w
                };
            } else if (data.p === 'cloudflare_r2') {
                updatedConfig = {
                    ...updatedConfig,
                    provider: 'cloudflare_r2',
                    syncModel: 'hub_spoke',
                    r2WorkerUrl: data.u,
                    r2StaffKey: data.s,
                    r2AdminKey: '',
                };
            } else if (data.p === 'cloudflare_d1') {
                if (!data.u || !data.k) {
                    throw new Error('Kode pairing Cloudflare D1 tidak lengkap (Worker URL atau Member Key kosong).');
                }
                const { D1RecordStoreAdapter } = await import('../../../services/syncProviders/d1Adapter');
                const probeAdapter = new D1RecordStoreAdapter({
                    workerUrl: String(data.u).trim(),
                    memberKey: String(data.k).trim(),
                    tenantId: String(data.t || 'default').trim() || 'default',
                });
                setPairingStep('validating');
                const ver = await probeAdapter.checkVersion();
                if (ver.isOutdated) {
                    showToast(`Peringatan: Skrip Worker D1 versi lama (v${ver.scriptVersion}). Admin disarankan memperbarui ke v${ver.expectedVersion}.`, 'info');
                }
                const who = await probeAdapter.whoami();
                updatedConfig = {
                    ...updatedConfig,
                    provider: 'cloudflare_d1',
                    syncModel: 'realtime',
                    d1WorkerUrl: String(data.u).trim(),
                    d1MemberKey: String(data.k).trim(),
                    d1OwnerKey: '',
                    d1TenantId: who.tenantId || String(data.t || 'default').trim() || 'default',
                    d1MemberRole: who.role,
                    d1MemberLabel: who.label || String(data.l || ''),
                    ...(pairedAuditInterval !== undefined ? { auditLogSyncIntervalMinutes: pairedAuditInterval } : {}),
                };
            } else if (data.p === 'supabase') {
                if (!data.u || !data.k || !data.i) {
                    throw new Error('Kode pairing Supabase tidak lengkap (URL, Key publik, atau token undangan kosong).');
                }
                const [{ extractSupabaseBaseUrl, getSupabaseSyncSession, isSupabaseSecretKey }, { SupabaseRecordStoreAdapter }] = await Promise.all([
                    import('../../../services/supabaseClient'),
                    import('../../../services/syncProviders/supabaseAdapter'),
                ]);
                const cleanUrl = extractSupabaseBaseUrl(String(data.u));
                const cleanKey = String(data.k).trim();
                const targetTenantId = String(data.t || 'default').trim() || 'default';
                if (!cleanUrl || isSupabaseSecretKey(cleanKey)) {
                    throw new Error('Konfigurasi Supabase pada kode pairing tidak valid atau memakai kunci secret.');
                }

                const probeAdapter = new SupabaseRecordStoreAdapter({
                    supabaseUrl: cleanUrl,
                    anonKey: cleanKey,
                    tenantId: targetTenantId,
                });
                const ver = await probeAdapter.checkSchemaVersion();
                if (ver.isOutdated) {
                    showToast(`Peringatan: Skema SQL Supabase belum terpasang atau versi lama (${ver.schemaVersion ?? 'kosong'}). Admin disarankan menjalankan Skema SQL v${ver.expectedVersion}.`, 'info');
                }

                if (!getSupabaseSyncSession(cleanUrl)) {
                    const prefillConfig = {
                        ...settings.cloudSyncConfig,
                        provider: 'supabase' as SyncProvider,
                        syncModel: 'realtime' as SyncModelType,
                        supabaseUrl: cleanUrl,
                        supabaseAnonKey: cleanKey,
                        supabasePairedTenantId: targetTenantId,
                        ...(pairedAuditInterval !== undefined ? { auditLogSyncIntervalMinutes: pairedAuditInterval } : {}),
                    };
                    await saveSettingsSafely({ ...settings, cloudSyncConfig: prefillConfig });
                    setLocalSettings((prev) => ({ ...prev, cloudSyncConfig: prefillConfig }));
                    showToast(
                        'Konfigurasi Supabase disimpan. Silakan login akun Supabase Anda di panel di bawah, lalu klik "Hubungkan" sekali lagi untuk menukar undangan.',
                        'info'
                    );
                    setIsProcessingPairing(false);
                    setPairingStep('');
                    return;
                }

                setPairingStep('validating');
                const accepted = await probeAdapter.acceptInvite(String(data.i).trim());
                const authedAdapter = new SupabaseRecordStoreAdapter({
                    supabaseUrl: cleanUrl,
                    anonKey: cleanKey,
                    tenantId: accepted.tenantId || targetTenantId,
                });
                const who = await authedAdapter.whoami();
                updatedConfig = {
                    ...updatedConfig,
                    provider: 'supabase',
                    syncModel: 'realtime',
                    supabaseUrl: cleanUrl,
                    supabaseAnonKey: cleanKey,
                    supabasePairedTenantId: who.tenantId || accepted.tenantId || targetTenantId,
                    supabaseMemberRole: who.role,
                    supabaseMemberLabel: who.label || accepted.label || String(data.l || ''),
                    ...(pairedAuditInterval !== undefined ? { auditLogSyncIntervalMinutes: pairedAuditInterval } : {}),
                };
            } else if (data.p === 'firebase') {
                if (!fbUser) {
                    showToast('Silakan login dengan Google terlebih dahulu sebelum memasukkan Pairing Code.', 'info');
                    setIsProcessingPairing(false);
                    setPairingStep('idle');
                    return;
                }
                if (!data.i) {
                    throw new Error("Pairing code Firebase tidak valid.");
                }
                
                setPairingStep('validating');
                try {
                    const joinedTenantId = await joinTenant(data.i);
                    data.t = joinedTenantId;
                } catch (e) {
                    console.error("Join Tenant Error:", e);
                    throw e;
                }

                updatedConfig = {
                    ...updatedConfig,
                    provider: 'firebase',
                    syncModel: 'realtime',
                    firebasePairedTenantId: data.t,
                    ...(pairedAuditInterval !== undefined ? { auditLogSyncIntervalMinutes: pairedAuditInterval } : {}),
                };
            } else {
                throw new Error("Format kode tidak dikenali.");
            }
            
            // 1. Save Config Locally
            await saveSettingsSafely({ ...settings, cloudSyncConfig: updatedConfig });
            
            // 2. Validate Session immediately (for supported providers)
            setPairingStep('validating');
            try {
                if (updatedConfig.provider === 'dropbox' || updatedConfig.provider === 'webdav') {
                    const { getCloudStorageStats } = await loadSyncService();
                    await getCloudStorageStats(updatedConfig);
                } else if (updatedConfig.provider === 'cloudflare_r2') {
                    const baseWorkerUrl = (updatedConfig.r2WorkerUrl || '').trim().replace(/\/+$/, '');
                    const vRes = await fetch(`${baseWorkerUrl}/version`);
                    if (!vRes.ok) {
                        throw new Error("Worker R2 tidak dapat diakses.");
                    }
                    const headRes = await fetch(`${baseWorkerUrl}/obj/eSantri_Cloud/master_data.json`, {
                        method: 'HEAD',
                        headers: {
                            'X-Staff-Key': updatedConfig.r2StaffKey || '',
                        },
                    });
                    if (headRes.status === 401 || headRes.status === 403) {
                        throw new Error("Staff Key Worker R2 ditolak oleh server.");
                    }
                    if (!headRes.ok && headRes.status !== 404) {
                        throw new Error(`Worker R2 mengembalikan HTTP ${headRes.status}.`);
                    }
                }
            } catch (err) {
                const detail = (err as Error)?.message;
                throw new Error(detail || "Kode valid, tapi gagal terhubung ke Cloud. Sesi mungkin kadaluarsa atau internet bermasalah.");
            }

            // 3. Download Data Akun & Pengaturan (Config / Users) + Master Data (seragam untuk seluruh 6 provider)
            setPairingAuthDeferral(true);
            markPendingInitialCloudSync();
            setPairingStep('downloading_account');
            const { syncFullCloudDataForDevice } = await loadSyncService();
            const syncRes = await syncFullCloudDataForDevice(updatedConfig, {
                firebaseTenantId: updatedConfig.firebasePairedTenantId || fbUser?.uid,
                resetCursor: true,
                onStep: (step) => setPairingStep(step),
            });
            clearPendingInitialCloudSync();
            announceFullCloudSyncWarnings(syncRes, updatedConfig.provider);
            
            // 5. Success
            setPairingStep('success');

        } catch (e) {
            setPairingAuthDeferral(false);
            clearPendingInitialCloudSync();
            const errMsg = (e as Error).message || '';
            if (errMsg.includes('E2EE_PLAINTEXT_REJECTED')) {
                try {
                    sessionStorage.setItem('esantri_sync_plaintext_master_rejected', '1');
                } catch {}
                showToast('Gagal Pairing: Data Cloud masih plaintext sedangkan E2EE modul Sync aktif (tidak ditimpa/dihapus). Buka Pusat Sinkronisasi Cloud untuk "Terima & enkripsi ulang".', 'error');
            } else if (errMsg.includes('E2EE_LOCKED')) {
                showToast('Gagal Pairing: Data Cloud terenkripsi E2EE dan brankas perangkat ini masih terkunci. Buka kunci E2EE terlebih dahulu.', 'error');
            } else {
                showToast('Gagal Pairing: ' + errMsg, 'error');
            }
            setIsProcessingPairing(false);
            setPairingStep('');
        }
    };

    const handleFinishPairing = () => {
        const checkAndRedirect = async () => {
            clearPendingInitialCloudSync();
            try {
                const settingsList = await db.settings.toArray();
                const syncedConfig = settingsList[0];
                
                if (syncedConfig?.multiUserMode) {
                    localStorage.removeItem('eSantriCurrentUser');
                    setPairingAuthDeferral(false);
                    window.location.href = '/login';
                } else {
                    setPairingAuthDeferral(false);
                    window.location.reload();
                }
            } finally {
                setPairingAuthDeferral(false);
            }
        };

        void checkAndRedirect();
    };

    const handleFirebaseLogin = async () => {
        try {
            await login();
            showToast('Berhasil login ke Firebase!', 'success');
        } catch (err) {
            showToast('Gagal login ke Firebase.', 'error');
        }
    };

    const handleFirebaseLogout = async () => {
        await logout();
    };

    const handleLinkFirebaseEmail = async () => {
        try {
            await db.users.update(currentUser!.id, { email: fbUser?.email || undefined, lastModified: Date.now() });
            showToast('Email berhasil dihubungkan!', 'success');
            window.location.reload();
        } catch (err) {
            showToast('Gagal menghubungkan email.', 'error');
        }
    };

    const handleUploadAllFirebaseData = () => {
        if (currentMemberRole === 'viewer' || memberRoleDetails?.readFailed || memberRoleDetails?.isRevoked) {
            showToast(
                memberRoleDetails?.errorMessage ||
                'Akun dengan role viewer (hanya baca) atau status belum terverifikasi tidak dapat mengunggah data ke Firebase.',
                'error'
            );
            return;
        }
        void (async () => {
            const guard = await evaluateEmptyDevicePublishGuard('push_all_realtime', 'Firebase');
            showConfirmation(
                guard.isEmptyDevice ? guard.warningTitle : 'Upload Semua Data',
                guard.isEmptyDevice
                    ? guard.warningMessage
                    : 'Apakah Anda yakin ingin mengunggah semua data lokal ke Firebase? Ini akan menimpa data di cloud jika sudah ada.',
                async () => {
                    try {
                        const { pushAllToFirebase } = await loadFirebaseRealtimeRuntime();
                        const targetTenantId = localSettings.cloudSyncConfig.firebasePairedTenantId || fbUser!.uid;
                        await pushAllToFirebase(targetTenantId);
                        showToast('Semua data berhasil diunggah ke Firebase!', 'success');
                    } catch (err) {
                        showToast('Gagal mengunggah data: ' + (err as Error).message, 'error');
                    }
                },
                {
                    confirmColor: guard.isEmptyDevice ? 'red' : 'teal',
                    confirmText: guard.isEmptyDevice ? 'Tetap Unggah (Saya Yakin)' : 'Ya, Unggah Semua',
                }
            );
        })();
    };

    const handleDownloadAllFirebaseData = () => {
        showConfirmation(
            'Tarik Data dari Cloud Hub',
            'Sistem akan mengunduh seluruh data terbaru dari Firebase Hub dan menggabungkannya ke penyimpanan lokal perangkat ini. Lanjutkan?',
            async () => {
                try {
                    const { downloadAllFromFirebase, syncPsbWithFirebaseHub, getFirebasePlaintextQuarantine } = await loadFirebaseRealtimeRuntime();
                    const targetTenantId = localSettings.cloudSyncConfig.firebasePairedTenantId || fbUser!.uid;
                    await downloadAllFromFirebase(targetTenantId);
                    const psbRes = await syncPsbWithFirebaseHub(targetTenantId);
                    const quarantinedCount = getFirebasePlaintextQuarantine().length + (psbRes.plaintextRejectedCount || 0);
                    if (quarantinedCount > 0) {
                        showToast(`Sinkronisasi selesai, namun ${quarantinedCount} dokumen plaintext ditolak (tidak dihapus). Buka Pusat Sinkronisasi Cloud / PSB untuk "Terima & enkripsi ulang".`, 'error');
                    } else {
                        showToast('Semua data berhasil disinkronkan dari Firebase!', 'success');
                    }
                } catch (err) {
                    showToast('Gagal mengunduh data: ' + (err as Error).message, 'error');
                }
            }
        );
    };

    return (
        <SectionCard
            title="Konfigurasi Sinkronisasi Multi-Admin & Cloud"
            description="Pilih arsitektur kerja tim (Real-Time vs Hub & Spoke) dan penyedia cloud untuk sinkronisasi data santri antar admin."
            contentClassName="space-y-6 p-5 sm:p-6"
        >
            {clockSkew.isWarning && clockSkew.message && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 flex items-start gap-3">
                    <i className="bi bi-clock-fill text-amber-600 text-base mt-0.5 shrink-0"></i>
                    <div>
                        <div className="font-bold text-amber-900">Peringatan Selisih Jam Perangkat (&gt; 2 Menit)</div>
                        <p className="mt-0.5 leading-relaxed">{clockSkew.message}</p>
                    </div>
                </div>
            )}

            {currentProvider !== 'none' && !isCurrentProviderSupported && (
                <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 flex items-start gap-3">
                    <i className="bi bi-exclamation-triangle-fill text-amber-600 text-lg mt-0.5 shrink-0"></i>
                    <div className="space-y-1">
                        <div className="font-bold text-amber-900">
                            Penyedia &ldquo;{getSyncProviderLabel(currentProvider)}&rdquo; Belum Mendukung Sinkronisasi Data (Segera Hadir)
                        </div>
                        <p className="leading-relaxed">
                            Konfigurasi {getSyncProviderLabel(currentProvider)} Anda yang sudah tersimpan tidak diubah atau dihapus. Untuk menjaga keamanan agar tidak terjadi sukses palsu, sinkronisasi manual, Auto Sync, dan kode pairing untuk penyedia ini dinonaktifkan sementara. Silakan beralih ke <strong>Firebase</strong>, <strong>Supabase</strong>, <strong>Cloudflare D1</strong>, <strong>Cloudflare R2</strong>, <strong>Dropbox</strong>, atau <strong>WebDAV</strong> untuk sinkronisasi aktif.
                        </p>
                    </div>
                </div>
            )}

            <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-3.5 text-xs text-slate-700 flex items-start gap-3">
                <i className="bi bi-shield-lock-fill text-teal-700 text-base mt-0.5 shrink-0"></i>
                <div className="leading-relaxed">
                    <div className="font-bold text-slate-900">Catatan Kunci Rahasia Saat Pindah PC / Tarik Master</div>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                        URL endpoint &amp; pengaturan umum PSB, Portal Wali, serta konfigurasi Cloud Rapor ikut tersinkron bersama Master Data. Namun demi keamanan, <strong>kunci rahasia admin</strong> (<code>ADMIN_KEY</code> &amp; <code>API_KEY</code> PSB, <code>ADMIN_KEY</code> GAS &amp; Cloudflare Portal Wali, API key AI, serta sesi login admin Supabase PSB/Portal) <strong>sengaja tidak ikut disinkronkan ke cloud maupun backup JSON biasa</strong> (walau E2EE aktif). Atur ulang manual di menu fitur masing-masing, atau pindahkan sekaligus lewat <strong>Pengaturan &gt; Backup &amp; Restore &gt; Cadangan Terenkripsi (dengan password)</strong>.
                    </p>
                </div>
            </div>

            {/* LANGKAH 1: PILIH MODEL KERJA SAMA MULTI-ADMIN */}
            <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                            <span className="w-6 h-6 rounded-full bg-teal-700 text-white flex items-center justify-center text-xs font-bold shadow-xs">1</span>
                            Pilih Model Kolaborasi Tim (Multi-Admin)
                        </h4>
                        <p className="text-xs text-slate-500 mt-0.5">
                            Tentukan bagaimana admin &amp; staff di pondok Anda berkolaborasi mengelola data santri.
                        </p>
                    </div>
                    {currentModel !== 'none' && (
                        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-teal-50 text-teal-800 border border-teal-200 flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full ${currentModel === 'realtime' ? 'bg-emerald-500 animate-pulse' : 'bg-indigo-500'}`}></span>
                            Model Aktif: {currentModel === 'realtime' ? 'Real-Time Live Sync' : 'Hub & Spoke (Offline-First)'}
                        </span>
                    )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {/* Card 1: Real-Time */}
                    <div
                        onClick={() => handleModelChange('realtime')}
                        className={`cursor-pointer rounded-2xl border p-4 transition-all relative ${
                            currentModel === 'realtime'
                                ? 'bg-gradient-to-br from-emerald-50 via-teal-50 to-white border-teal-500 ring-2 ring-teal-500/20 shadow-sm'
                                : 'bg-white hover:bg-slate-50 border-slate-200 hover:border-slate-300'
                        }`}
                    >
                        <div className="flex items-start justify-between">
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-lg ${
                                currentModel === 'realtime' ? 'bg-teal-600 text-white shadow-xs' : 'bg-slate-100 text-slate-600'
                            }`}>
                                <i className="bi bi-broadcast"></i>
                            </div>
                            {currentModel === 'realtime' && (
                                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                            )}
                        </div>
                        <h5 className="font-bold text-slate-900 text-sm mt-3">Mode Real-Time</h5>
                        <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                            Sinkronisasi data otomatis seketika via WebSocket &amp; Cloud DB. Sangat pas jika seluruh admin bekerja bersamaan secara serentak online.
                        </p>
                        <div className="mt-3 pt-2.5 border-t border-slate-100 text-[10px] text-teal-800 font-medium flex items-center gap-1">
                            <i className="bi bi-check2"></i> Aktif: Firebase, Supabase, Cloudflare D1
                        </div>
                    </div>

                    {/* Card 2: Hub & Spoke */}
                    <div
                        onClick={() => handleModelChange('hub_spoke')}
                        className={`cursor-pointer rounded-2xl border p-4 transition-all relative ${
                            currentModel === 'hub_spoke'
                                ? 'bg-gradient-to-br from-blue-50 via-indigo-50 to-white border-indigo-500 ring-2 ring-indigo-500/20 shadow-sm'
                                : 'bg-white hover:bg-slate-50 border-slate-200 hover:border-slate-300'
                        }`}
                    >
                        <div className="flex items-start justify-between">
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-lg ${
                                currentModel === 'hub_spoke' ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-100 text-slate-600'
                            }`}>
                                <i className="bi bi-diagram-3"></i>
                            </div>
                            {currentModel === 'hub_spoke' && (
                                <span className="w-2.5 h-2.5 rounded-full bg-indigo-500"></span>
                            )}
                        </div>
                        <h5 className="font-bold text-slate-900 text-sm mt-3">Mode Hub & Spoke</h5>
                        <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                            Offline-First: Admin bekerja offline mandiri, lalu setor (Push) & unduh (Pull) data ke cloud terpusat. Kuota hemat & kebal mati lampu/sinyal.
                        </p>
                        <div className="mt-3 pt-2.5 border-t border-slate-100 text-[10px] text-indigo-800 font-medium flex items-center gap-1">
                            <i className="bi bi-check2"></i> Aktif: Cloudflare R2, Dropbox, WebDAV
                        </div>
                    </div>

                    {/* Card 3: Mandiri / Non-Aktif */}
                    <div
                        onClick={() => handleModelChange('none')}
                        className={`cursor-pointer rounded-2xl border p-4 transition-all relative ${
                            currentModel === 'none'
                                ? 'bg-gradient-to-br from-slate-100 to-white border-slate-400 ring-2 ring-slate-400/20 shadow-sm'
                                : 'bg-white hover:bg-slate-50 border-slate-200 hover:border-slate-300'
                        }`}
                    >
                        <div className="flex items-start justify-between">
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-lg ${
                                currentModel === 'none' ? 'bg-slate-700 text-white shadow-xs' : 'bg-slate-100 text-slate-600'
                            }`}>
                                <i className="bi bi-laptop"></i>
                            </div>
                        </div>
                        <h5 className="font-bold text-slate-900 text-sm mt-3">Offline Mandiri</h5>
                        <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                            Aplikasi berjalan mandiri di satu perangkat saja tanpa sinkronisasi antar admin. Backup dapat diunduh manual berkala.
                        </p>
                        <div className="mt-3 pt-2.5 border-t border-slate-100 text-[10px] text-slate-500 font-medium flex items-center gap-1">
                            <i className="bi bi-shield-check"></i> Penyimpanan Lokal (IndexedDB)
                        </div>
                    </div>
                </div>
            </div>

            {/* LANGKAH 2: PILIH PENYEDIA LAYANAN CLOUD */}
            {currentModel !== 'none' && (
                <div className="space-y-4 pt-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-200 pt-5">
                        <div>
                            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                                <span className="w-6 h-6 rounded-full bg-teal-700 text-white flex items-center justify-center text-xs font-bold shadow-xs">2</span>
                                Pilih Penyedia Cloud ({currentModel === 'realtime' ? 'Real-Time Database' : 'Hub & Spoke Storage'})
                            </h4>
                            <p className="text-xs text-slate-500 mt-0.5">
                                Klik salah satu opsi di bawah untuk membuka form konfigurasi penyedia layanan.
                            </p>
                        </div>

                        {/* Auto Sync Toggle (Hub & Spoke) atau Jadwal Kirim Audit Log (Real-Time) */}
                        {currentModel === 'hub_spoke' ? (
                            <div className={`flex items-center rounded-xl border border-app-border bg-app-subtle px-3.5 py-2 self-start sm:self-auto ${!isCurrentProviderSupported ? 'opacity-60' : ''}`}>
                                <label className={`inline-flex items-center ${!isCurrentProviderSupported ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                                    <input 
                                        type="checkbox" 
                                        checked={isCurrentProviderSupported && (localSettings.cloudSyncConfig?.autoSync || false)} 
                                        disabled={!isCurrentProviderSupported}
                                        onChange={(e) => handleSyncConfigChange('autoSync', e.target.checked)}
                                        className="sr-only peer"
                                    />
                                    <div className="relative w-9 h-5 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-teal-600"></div>
                                    <span className="ms-2.5 text-xs font-semibold text-slate-700">
                                        Auto Sync Tiap 5 Menit
                                    </span>
                                </label>
                            </div>
                        ) : (
                            <div className="flex flex-col sm:items-end gap-1 self-start sm:self-auto">
                                <div className="flex items-center gap-2 rounded-xl border border-app-border bg-app-subtle px-3 py-1.5">
                                    <i className="bi bi-journal-check text-teal-700 text-sm"></i>
                                    <label htmlFor="auditLogSyncIntervalSelect" className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                                        Kirim Log Audit:
                                    </label>
                                    <select
                                        id="auditLogSyncIntervalSelect"
                                        value={resolveAuditLogSyncIntervalMinutes(localSettings.cloudSyncConfig)}
                                        onChange={(e) =>
                                            handleSyncConfigChange(
                                                'auditLogSyncIntervalMinutes',
                                                Number(e.target.value) as AuditLogSyncIntervalMinutes
                                            )
                                        }
                                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-800 focus:border-teal-600 focus:outline-none"
                                    >
                                        <option value={15}>Tiap 15 Menit (Hemat Kuota)</option>
                                        <option value={10}>Tiap 10 Menit</option>
                                        <option value={30}>Tiap 30 Menit</option>
                                        <option value={0}>Real-Time Langsung</option>
                                    </select>
                                </div>
                                <span className="text-[11px] text-slate-500">
                                    Data transaksi tetap sinkron seketika; log aktivitas dikirim per bundel.
                                </span>
                            </div>
                        )}
                    </div>

                    {/* Providers Pill Tabs */}
                    <div className="flex flex-wrap gap-2">
                        {currentModel === 'realtime' ? (
                            <>
                                <button
                                    type="button"
                                    onClick={() => handleSyncProviderChange('firebase')}
                                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all ${
                                        currentProvider === 'firebase'
                                            ? 'bg-amber-500 text-white border-amber-600 shadow-sm'
                                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                    }`}
                                >
                                    <i className="bi bi-fire text-sm"></i>
                                    <span>Firebase Firestore (Google)</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleSyncProviderChange('supabase')}
                                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all ${
                                        currentProvider === 'supabase'
                                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                    }`}
                                >
                                    <i className="bi bi-database-check text-sm"></i>
                                    <span>Supabase (PostgreSQL Realtime)</span>
                                    <span className={`text-[10px] px-1.5 py-0.5 rounded ${currentProvider === 'supabase' ? 'bg-emerald-800/30 text-emerald-100' : 'bg-emerald-100 text-emerald-800'}`}>500MB Free</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleSyncProviderChange('cloudflare_d1')}
                                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all ${
                                        currentProvider === 'cloudflare_d1'
                                            ? 'bg-cyan-600 text-white border-cyan-700 shadow-sm'
                                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                    }`}
                                >
                                    <i className="bi bi-hdd-stack text-sm"></i>
                                    <span>Cloudflare D1 + Workers</span>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-800/30 text-cyan-100">Edge SQLite</span>
                                </button>
                            </>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    onClick={() => handleSyncProviderChange('cloudflare_r2')}
                                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all ${
                                        currentProvider === 'cloudflare_r2'
                                            ? 'bg-orange-600 text-white border-orange-700 shadow-sm'
                                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                    }`}
                                >
                                    <i className="bi bi-box-seam text-sm"></i>
                                    <span>Cloudflare R2 (Worker API)</span>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-orange-800/30 text-orange-100">10GB Free</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleSyncProviderChange('dropbox')}
                                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all ${
                                        currentProvider === 'dropbox'
                                            ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                    }`}
                                >
                                    <i className="bi bi-dropbox text-sm"></i>
                                    <span>Dropbox Cloud</span>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-800/40 text-blue-100">2GB Free</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleSyncProviderChange('webdav')}
                                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all ${
                                        currentProvider === 'webdav'
                                            ? 'bg-amber-600 text-white border-amber-700 shadow-sm'
                                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                    }`}
                                >
                                    <i className="bi bi-hdd-network text-sm"></i>
                                    <span>WebDAV / Nextcloud</span>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-800/40 text-amber-100">Self-Hosted</span>
                                </button>
                            </>
                        )}
                    </div>

                    <StorageIndicator stats={storageStats} isLoading={isLoadingStats} provider={currentProvider} />
                </div>
            )}

            {/* NOTIFIKASI ADMIN INTI */}
            {currentModel !== 'none' && (
                <div className="rounded-xl border border-app-border bg-app-subtle p-4">
                    <h4 className="mb-3 text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                        <i className="bi bi-bell-fill text-teal-600"></i>
                        Kontak Admin Inti (Notifikasi Setelah Staff Setor Data)
                    </h4>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        <input
                            type="text"
                            value={localSettings.cloudSyncConfig.adminNotifyName || ''}
                            onChange={(e) => handleSyncConfigChange('adminNotifyName', e.target.value)}
                            className="app-input w-full p-2.5 text-xs"
                            placeholder="Nama admin inti (opsional)"
                        />
                        <input
                            type="text"
                            value={localSettings.cloudSyncConfig.adminNotifyWhatsapp || ''}
                            onChange={(e) => handleSyncConfigChange('adminNotifyWhatsapp', e.target.value)}
                            className="app-input w-full p-2.5 text-xs"
                            placeholder="WhatsApp admin, contoh 62812xxxx"
                        />
                        <input
                            type="text"
                            value={localSettings.cloudSyncConfig.adminNotifyTelegram || ''}
                            onChange={(e) => handleSyncConfigChange('adminNotifyTelegram', e.target.value)}
                            className="app-input w-full p-2.5 text-xs"
                            placeholder="Telegram @username atau https://t.me/..."
                        />
                    </div>
                    <p className="mt-2 text-xs text-slate-500">
                        Setelah staff berhasil setor data (sync upload), sistem akan menyediakan opsi cepat kirim konfirmasi WhatsApp/Telegram ke admin inti.
                    </p>
                </div>
            )}

            {/* RENDER FORM SESUAI PROVIDER */}
            <div className="grid grid-cols-1 gap-6">
                <Suspense fallback={<LoadingFallback />}>
                    {currentProvider === 'firebase' && (
                        <FirebaseCloudPanel
                            currentUser={currentUser}
                            fbUser={fbUser}
                            isFbLoading={isFbLoading}
                            currentMemberRole={currentMemberRole}
                            memberRoleError={memberRoleDetails?.errorMessage}
                            localSettings={localSettings}
                            showCustomFirebase={showCustomFirebase}
                            selectedInviteRole={selectedInviteRole}
                            isCleaningInvites={isCleaningInvites}
                            lastCleanupDeletedCount={lastCleanupDeletedCount}
                            tenantMembers={tenantMembers}
                            isLoadingMembers={isLoadingMembers}
                            updatingMemberUid={updatingMemberUid}
                            revokingMemberUid={revokingMemberUid}
                            onSelectedInviteRoleChange={setSelectedInviteRole}
                            onFirebaseLogin={handleFirebaseLogin}
                            onFirebaseLogout={handleFirebaseLogout}
                            onGeneratePairingCode={handleGeneratePairingCode}
                            onCleanupInvites={handleCleanupFirebaseInvites}
                            onRefreshMembers={handleRefreshFirebaseMembers}
                            onChangeMemberRole={handleChangeFirebaseMemberRole}
                            onRevokeMember={handleRevokeFirebaseMember}
                            onLinkEmail={handleLinkFirebaseEmail}
                            onUploadAllData={handleUploadAllFirebaseData}
                            onDownloadAllData={handleDownloadAllFirebaseData}
                            onToggleCustomFirebase={() => setShowCustomFirebase(!showCustomFirebase)}
                            onSyncConfigChange={handleSyncConfigChange}
                        />
                    )}

                    {currentProvider === 'supabase' && (
                        <SupabaseCloudPanel
                            localSettings={localSettings}
                            savedCloudConfig={settings.cloudSyncConfig}
                            onSyncConfigChange={handleSyncConfigChange}
                            onGeneratePairingCode={handleGeneratePairingCode}
                        />
                    )}

                    {currentProvider === 'cloudflare_d1' && (
                        <CloudflareD1Panel
                            localSettings={localSettings}
                            savedCloudConfig={settings.cloudSyncConfig}
                            onSyncConfigChange={handleSyncConfigChange}
                            onGeneratePairingCode={handleGeneratePairingCode}
                        />
                    )}

                    {currentProvider === 'cloudflare_r2' && (
                        <R2CloudPanel
                            localSettings={localSettings}
                            savedCloudConfig={settings.cloudSyncConfig}
                            onSyncConfigChange={handleSyncConfigChange}
                            onGeneratePairingCode={handleGeneratePairingCode}
                        />
                    )}

                    {currentProvider === 'dropbox' && (
                        <DropboxCloudPanel
                            localSettings={localSettings}
                            savedCloudConfig={settings.cloudSyncConfig}
                            manualAuthCode={manualAuthCode}
                            isConnectingDropbox={isConnectingDropbox}
                            onManualAuthCodeChange={setManualAuthCode}
                            onSyncConfigChange={handleSyncConfigChange}
                            onOpenDropboxAuth={handleOpenDropboxAuth}
                            onVerifyDropboxCode={handleVerifyDropboxCode}
                            onGeneratePairingCode={handleGeneratePairingCode}
                        />
                    )}

                    {currentProvider === 'webdav' && (
                        <WebDavCloudPanel
                            localSettings={localSettings}
                            storageStats={storageStats}
                            isTestingWebDav={isTestingWebDav}
                            onSyncConfigChange={handleSyncConfigChange}
                            onTestWebDav={handleTestWebDav}
                            onGeneratePairingCode={handleGeneratePairingCode}
                        />
                    )}

                    {/* SETUP CEPAT VIA PAIRING CODE (UNTUK STAFF) */}
                    <CloudPairingPanel
                        inputPairingCode={inputPairingCode}
                        pairingPassphrase={pairingPassphrase}
                        isProcessingPairing={isProcessingPairing}
                        pairingStep={pairingStep}
                        onInputPairingCodeChange={setInputPairingCode}
                        onPairingPassphraseChange={setPairingPassphrase}
                        onConnectViaPairing={handleConnectViaPairing}
                    />
                </Suspense>
            </div>

            {/* MODAL PASSPHRASE PROMPT (BAGIAN 6.1) */}
            {passphraseModalOpen && (
                <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4 backdrop-blur-xs">
                    <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-5 sm:p-6 border border-slate-200 animate-fade-in-down">
                        <div className="flex items-center gap-2 mb-2 text-teal-800">
                            <i className="bi bi-shield-lock-fill text-xl"></i>
                            <h3 className="text-base font-bold text-slate-800">
                                Buat Passphrase Pelindung Pairing (v2)
                            </h3>
                        </div>
                        <p className="text-xs text-slate-600 mb-4 leading-relaxed">
                            Kode pairing akan dienkripsi dengan <strong>PBKDF2-SHA256 (600.000 iterasi) + AES-256-GCM</strong>.
                            Staff wajib memasukkan passphrase ini saat menghubungkan perangkat.
                        </p>

                        <div className="space-y-3">
                            <div>
                                <div className="flex items-center justify-between mb-1">
                                    <label className="text-[11px] font-bold text-slate-700">
                                        Passphrase (Minimal 6 karakter):
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => setAdminPassphraseInput(generateRandomPassphrase())}
                                        className="text-[11px] font-semibold text-teal-600 hover:text-teal-800 flex items-center gap-1"
                                    >
                                        <i className="bi bi-arrow-clockwise"></i> Acak Ulang
                                    </button>
                                </div>
                                <input
                                    type="text"
                                    value={adminPassphraseInput}
                                    onChange={(e) => setAdminPassphraseInput(e.target.value)}
                                    placeholder="Contoh: k9Xm-7Wp2"
                                    className="app-input w-full font-mono font-bold tracking-wider text-sm p-2.5"
                                    autoFocus
                                />
                            </div>

                            <div className="p-3 bg-teal-50/70 text-teal-900 text-xs rounded-xl border border-teal-200">
                                <span className="font-bold">Tips Keamanan:</span> Kirim passphrase ini lewat kanal terpisah dari Kode Pairing (misalnya via SMS, telepon, atau langsung).
                            </div>
                        </div>

                        <div className="mt-5 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setPassphraseModalOpen(false);
                                    setPendingPairingPayload(null);
                                }}
                                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 rounded-xl text-xs font-bold text-slate-700 transition-colors"
                            >
                                Batal
                            </button>
                            <button
                                type="button"
                                onClick={() => { void handleConfirmCreateEncryptedCode(); }}
                                className="px-5 py-2 bg-teal-600 hover:bg-teal-700 rounded-xl text-xs font-bold text-white shadow-sm transition-colors flex items-center gap-1.5"
                            >
                                <i className="bi bi-lock-fill"></i> Enkripsi &amp; Buat Kode
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL KONFIRMASI PINDAH PENYEDIA SINKRONISASI (FASE T / T3) */}
            {pendingSwitchAssessment && (
                <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4 backdrop-blur-xs">
                    <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden border border-slate-200 animate-fade-in-down">
                        <div className="px-6 py-4 bg-amber-50 border-b border-amber-200 flex items-start gap-3">
                            <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 text-base">
                                <i className="bi bi-arrow-left-right"></i>
                            </div>
                            <div>
                                <h3 className="text-base font-bold text-amber-950">
                                    {pendingSwitchAssessment.isModelLevelSwitch
                                        ? 'Konfirmasi Pindah Model Sinkronisasi'
                                        : 'Konfirmasi Pindah Penyedia Sinkronisasi'}
                                </h3>
                                <p className="text-xs text-amber-900 mt-0.5">
                                    {pendingSwitchAssessment.isModelLevelSwitch ? (
                                        <>
                                            <strong>
                                                {getSyncModelLabel(getSyncModelForProvider(pendingSwitchAssessment.fromProvider))}
                                            </strong>{' '}
                                            ({getSyncProviderLabel(pendingSwitchAssessment.fromProvider)}) →{' '}
                                            <strong>{getSyncModelLabel(pendingSwitchAssessment.targetModel)}</strong>
                                        </>
                                    ) : (
                                        <>
                                            <strong>{getSyncProviderLabel(pendingSwitchAssessment.fromProvider)}</strong>
                                            {' '}→{' '}
                                            <strong>{getSyncProviderLabel(pendingSwitchAssessment.toProvider)}</strong>
                                        </>
                                    )}
                                </p>
                            </div>
                        </div>

                        <div className="p-6 space-y-4 text-xs text-slate-700 max-h-[65vh] overflow-y-auto">
                            {pendingSwitchAssessment.pendingChangesCount > 0 && (
                                <div className="rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-rose-950">
                                    <div className="font-bold flex items-center gap-1.5">
                                        <i className="bi bi-exclamation-octagon-fill text-rose-600"></i>
                                        <span>
                                            {pendingSwitchAssessment.pendingChangesCount} Perubahan Lokal Belum Terkirim!
                                        </span>
                                    </div>
                                    <p className="mt-1 leading-relaxed">
                                        Disarankan tekan <strong>Batal</strong> lalu setor/kirim antrean di{' '}
                                        <strong>{getSyncProviderLabel(pendingSwitchAssessment.fromProvider)}</strong> terlebih dahulu sebelum berpindah agar perubahan tidak tertinggal.
                                    </p>
                                </div>
                            )}

                            {pendingSwitchAssessment.localDataset.isEmpty ? (
                                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-950">
                                    <div className="font-bold flex items-center gap-1.5">
                                        <i className="bi bi-database-exclamation text-amber-600"></i>
                                        <span>Perangkat Lokal Masih Kosong (0 Catatan Inti)</span>
                                    </div>
                                    <p className="mt-1 leading-relaxed">
                                        Setelah terhubung ke penyedia baru, selalu jalankan{' '}
                                        <strong>Tarik Data / Ambil Master</strong> lebih dulu dan hindari menekan unggah paksa agar master di Cloud tidak tertimpa.
                                    </p>
                                </div>
                            ) : (
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                                    <div className="font-bold text-slate-800">
                                        Database Lokal Aman ({pendingSwitchAssessment.localDataset.activeCoreCount.toLocaleString('id-ID')} catatan inti aktif)
                                    </div>
                                    <p className="mt-1 text-slate-600 leading-relaxed">
                                        Data santri, tagihan, pembayaran, dan kas di perangkat ini tetap utuh. Kursor dan ETag/watermark penyedia lama dipisahkan otomatis.
                                    </p>
                                </div>
                            )}

                            {pendingSwitchAssessment.recommendedSteps.length > 0 && (
                                <div>
                                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                        Alur Aman yang Disarankan:
                                    </div>
                                    <ol className="list-decimal pl-4 space-y-1 text-slate-600 leading-relaxed">
                                        {pendingSwitchAssessment.recommendedSteps.map((step, idx) => (
                                            <li key={idx}>{step}</li>
                                        ))}
                                    </ol>
                                </div>
                            )}
                        </div>

                        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setPendingSwitchAssessment(null)}
                                className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl text-xs font-bold text-slate-700 transition-colors"
                            >
                                Batal (Pertahankan Penyedia Lama)
                            </button>
                            <button
                                type="button"
                                onClick={() =>
                                    applyConfirmedProviderSwitch(
                                        pendingSwitchAssessment.toProvider,
                                        pendingSwitchAssessment.isModelLevelSwitch
                                            ? pendingSwitchAssessment.targetModel
                                            : getSyncModelForProvider(pendingSwitchAssessment.toProvider)
                                    )
                                }
                                className="px-4 py-2 bg-teal-600 hover:bg-teal-700 rounded-xl text-xs font-bold text-white shadow-sm transition-colors"
                            >
                                {pendingSwitchAssessment.isModelLevelSwitch
                                    ? `Lanjutkan Pindah ke ${getSyncModelLabel(pendingSwitchAssessment.targetModel)}`
                                    : `Lanjutkan Pindah ke ${getSyncProviderLabel(pendingSwitchAssessment.toProvider)}`}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODALS PAIRING */}
            <Suspense fallback={null}>
                {(generatedCode || pairingStep === 'success') && (
                    <CloudPairingModals
                        generatedCode={generatedCode}
                        generatedCodeMode={generatedCodeMode}
                        generatedProvider={generatedPairingProvider || currentProvider}
                        generatedInviteRole={generatedPairingRole || selectedInviteRole}
                        generatedInviteLabel={generatedPairingLabel}
                        generatedPassphrase={generatedPassphrase}
                        pairingStep={pairingStep}
                        onClosePairingModal={() => { setGeneratedCode(''); setGeneratedPassphrase(''); }}
                        onCopyCode={() => { navigator.clipboard.writeText(generatedCode); showToast('Kode disalin!', 'success'); }}
                        onFinishPairing={handleFinishPairing}
                    />
                )}
            </Suspense>
        </SectionCard>
    );
};
