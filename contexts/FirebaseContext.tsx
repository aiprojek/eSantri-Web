import React, { createContext, useContext, useState, useEffect } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { useSettingsContext } from './SettingsContext';
import { loadFirebasePairingRuntime, loadFirebaseRealtimeRuntime } from '../utils/lazyFirebaseRuntimes';
import { isFirebaseClientConfigReady } from '../firebaseApp';
import {
    ESANTRI_FB_ROLE_STATE_EVENT,
    type FirebaseEffectiveRole,
} from '../services/firebaseRolePolicy';
import { ESANTRI_FB_RUNTIME_ROLE_CHANGED_EVENT } from '../services/firebaseRealtimeRuntime';

import type {
    CleanupTenantInvitesResult,
    ResolvedMemberRoleDetails,
    TenantMemberInfo,
    TenantMemberRole,
} from '../services/firebasePairingRuntime';

const FIREBASE_AUTH_HINT_KEY = 'esantri_firebase_auth_hint';

interface FirebaseContextType {
    fbUser: FirebaseUser | null;
    isFbLoading: boolean;
    currentMemberRole: FirebaseEffectiveRole | null;
    memberRoleDetails: ResolvedMemberRoleDetails | null;
    isLoadingMemberRole: boolean;
    refreshMemberRole: () => Promise<ResolvedMemberRoleDetails | null>;
    initializeAuthState: () => Promise<void>;
    login: () => Promise<any>;
    logout: () => Promise<void>;
    createTenantInvite: (role?: TenantMemberRole) => Promise<string>;
    joinTenant: (inviteId: string) => Promise<string>;
    cleanupTenantInvites: (pairedTenantId?: string | null) => Promise<CleanupTenantInvitesResult>;
    listTenantMembers: (pairedTenantId?: string | null) => Promise<TenantMemberInfo[]>;
    updateTenantMemberRole: (targetUid: string, newRole: TenantMemberRole, pairedTenantId?: string | null) => Promise<TenantMemberInfo>;
    revokeTenantMemberAccess: (targetUid: string, pairedTenantId?: string | null) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextType | null>(null);

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
    const [isFbLoading, setIsFbLoading] = useState(true);
    const [currentMemberRole, setCurrentMemberRole] = useState<FirebaseEffectiveRole | null>(null);
    const [memberRoleDetails, setMemberRoleDetails] = useState<ResolvedMemberRoleDetails | null>(null);
    const [isLoadingMemberRole, setIsLoadingMemberRole] = useState(false);
    const { settings } = useSettingsContext();
    const authInitRef = React.useRef<Promise<void> | null>(null);
    const authUnsubscribeRef = React.useRef<(() => void) | null>(null);

    const pairedTenantId = settings.cloudSyncConfig?.firebasePairedTenantId?.trim() || null;

    const refreshMemberRole = React.useCallback(async (): Promise<ResolvedMemberRoleDetails | null> => {
        if (!fbUser || settings.cloudSyncConfig?.provider !== 'firebase') {
            setCurrentMemberRole(null);
            setMemberRoleDetails(null);
            setIsLoadingMemberRole(false);
            return null;
        }
        setIsLoadingMemberRole(true);
        try {
            const pairingRuntime = await loadFirebasePairingRuntime();
            const details = await pairingRuntime.resolveCurrentMemberRoleDetails(pairedTenantId);
            setCurrentMemberRole(details.role);
            setMemberRoleDetails(details);
            return details;
        } catch {
            const fallback: ResolvedMemberRoleDetails = {
                role: 'viewer',
                effectiveTenantId: pairedTenantId || fbUser.uid,
                isOwner: false,
                isMember: false,
                isLegacyDefaultRole: false,
                readFailed: true,
                isRevoked: false,
                errorMessage: 'Gagal memverifikasi role anggota Firebase.',
            };
            setCurrentMemberRole('viewer');
            setMemberRoleDetails(fallback);
            return fallback;
        } finally {
            setIsLoadingMemberRole(false);
        }
    }, [fbUser, pairedTenantId, settings.cloudSyncConfig?.provider]);

    const initializeAuthState = React.useCallback(async () => {
        if (settings.cloudSyncConfig?.provider !== 'firebase') {
            setFbUser(null);
            setIsFbLoading(false);
            return;
        }

        if (!isFirebaseClientConfigReady) {
            setFbUser(null);
            setIsFbLoading(false);
            return;
        }

        if (authInitRef.current) {
            return authInitRef.current;
        }

        setIsFbLoading(true);
        authInitRef.current = Promise.all([
            import('../firebaseAuth'),
            import('firebase/auth'),
        ]).then(([{ auth }, { onAuthStateChanged }]) => (
            new Promise<void>((resolve) => {
                let resolved = false;
                authUnsubscribeRef.current?.();
                authUnsubscribeRef.current = onAuthStateChanged(auth, (user) => {
                    setFbUser(user);
                    setIsFbLoading(false);
                    if (user) {
                        localStorage.setItem(FIREBASE_AUTH_HINT_KEY, 'true');
                    } else {
                        localStorage.removeItem(FIREBASE_AUTH_HINT_KEY);
                    }
                    if (!resolved) {
                        resolved = true;
                        resolve();
                    }
                });
            })
        )).finally(() => {
            authInitRef.current = null;
        });

        return authInitRef.current;
    }, [settings.cloudSyncConfig?.provider]);

    useEffect(() => {
        void refreshMemberRole();
    }, [refreshMemberRole]);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const onRoleEvent = () => {
            void refreshMemberRole();
        };
        const onRoleStateEvent = (ev: Event) => {
            const detail = (ev as CustomEvent)?.detail;
            if (!detail || !detail.active) return;
            setCurrentMemberRole(detail.role ?? null);
            setMemberRoleDetails((prev) => ({
                role: detail.role || prev?.role || 'viewer',
                effectiveTenantId: detail.tenantId || prev?.effectiveTenantId || '',
                isOwner: detail.role === 'owner',
                isMember: detail.role !== 'owner' && !detail.isRevoked && !detail.readFailed,
                isLegacyDefaultRole: prev?.isLegacyDefaultRole ?? false,
                readFailed: Boolean(detail.readFailed),
                isRevoked: Boolean(detail.isRevoked),
                errorMessage: detail.errorMessage,
            }));
        };
        window.addEventListener(ESANTRI_FB_RUNTIME_ROLE_CHANGED_EVENT, onRoleEvent);
        window.addEventListener(ESANTRI_FB_ROLE_STATE_EVENT, onRoleStateEvent);
        return () => {
            window.removeEventListener(ESANTRI_FB_RUNTIME_ROLE_CHANGED_EVENT, onRoleEvent);
            window.removeEventListener(ESANTRI_FB_ROLE_STATE_EVENT, onRoleStateEvent);
        };
    }, [refreshMemberRole]);

    useEffect(() => {
        let stopSync: (() => void) | null = null;

        const syncIfNeeded = async () => {
            if (fbUser && settings.cloudSyncConfig?.provider === 'firebase') {
                const { startFirebaseSync, stopFirebaseSync } = await loadFirebaseRealtimeRuntime();
                stopSync = stopFirebaseSync;
                startFirebaseSync(fbUser.uid);
            } else if (stopSync) {
                stopSync();
            }
        };

        if (settings.cloudSyncConfig?.provider === 'firebase' && isFirebaseClientConfigReady) {
            const hasAuthHint = localStorage.getItem(FIREBASE_AUTH_HINT_KEY) === 'true';
            if (hasAuthHint) {
                void initializeAuthState();
            } else {
                setIsFbLoading(false);
            }
        } else {
            setFbUser(null);
            setIsFbLoading(false);
        }

        void syncIfNeeded();

        return () => {
            if (stopSync) {
                stopSync();
            }
            if (settings.cloudSyncConfig?.provider !== 'firebase') {
                authUnsubscribeRef.current?.();
                authUnsubscribeRef.current = null;
            }
        };
    }, [fbUser, initializeAuthState, settings.cloudSyncConfig?.provider, settings.cloudSyncConfig?.firebasePairedTenantId]);

    const login = React.useCallback(async () => {
        try {
            if (!isFirebaseClientConfigReady) {
                throw new Error('Konfigurasi Firebase belum valid. Isi API Key, Project ID, Auth Domain, dan App ID terlebih dahulu.');
            }
            await initializeAuthState();
            const { loginWithGoogle } = await import('../firebaseAuth');
            const result = await loginWithGoogle();
            return result;
        } catch (error) {
            console.error("Firebase Login Error:", error);
            throw error;
        }
    }, [initializeAuthState]);

    const logout = React.useCallback(async () => {
        const { flushActiveFirebaseAuditLogs, stopFirebaseSync } = await loadFirebaseRealtimeRuntime();
        await flushActiveFirebaseAuditLogs().catch(() => undefined);
        const { logout: firebaseLogout } = await import('../firebaseAuth');
        await firebaseLogout();
        localStorage.removeItem(FIREBASE_AUTH_HINT_KEY);
        stopFirebaseSync();
        setCurrentMemberRole(null);
        setMemberRoleDetails(null);
    }, []);

    const createTenantInvite = React.useCallback(async (role: TenantMemberRole = 'admin') => {
        if (!fbUser) throw new Error("User must be logged in to join a tenant");
        const pairingRuntime = await loadFirebasePairingRuntime();
        return pairingRuntime.createTenantInvite(role);
    }, [fbUser]);

    const joinTenant = React.useCallback(async (inviteId: string) => {
        if (!fbUser) throw new Error("User must be logged in to join a tenant");
        const pairingRuntime = await loadFirebasePairingRuntime();
        const tid = await pairingRuntime.joinTenant(inviteId);
        await refreshMemberRole();
        return tid;
    }, [fbUser, refreshMemberRole]);

    const cleanupTenantInvites = React.useCallback(async (targetPairedTenantId?: string | null) => {
        if (!fbUser) return { deletedCount: 0, skippedActiveCount: 0 };
        const pairingRuntime = await loadFirebasePairingRuntime();
        return pairingRuntime.cleanupTenantInvites({ pairedTenantId: targetPairedTenantId });
    }, [fbUser]);

    const listTenantMembers = React.useCallback(async (targetPairedTenantId?: string | null) => {
        if (!fbUser) return [];
        const pairingRuntime = await loadFirebasePairingRuntime();
        return pairingRuntime.listTenantMembers(targetPairedTenantId);
    }, [fbUser]);

    const updateTenantMemberRole = React.useCallback(async (
        targetUid: string,
        newRole: TenantMemberRole,
        targetPairedTenantId?: string | null
    ) => {
        if (!fbUser) throw new Error("User must be logged in");
        const pairingRuntime = await loadFirebasePairingRuntime();
        return pairingRuntime.updateTenantMemberRole(targetUid, newRole, targetPairedTenantId);
    }, [fbUser]);

    const revokeTenantMemberAccess = React.useCallback(async (targetUid: string, targetPairedTenantId?: string | null) => {
        if (!fbUser) throw new Error("User must be logged in");
        const pairingRuntime = await loadFirebasePairingRuntime();
        return pairingRuntime.revokeTenantMemberAccess(targetUid, targetPairedTenantId);
    }, [fbUser]);

    const value = React.useMemo<FirebaseContextType>(() => ({
        fbUser,
        isFbLoading,
        currentMemberRole,
        memberRoleDetails,
        isLoadingMemberRole,
        refreshMemberRole,
        initializeAuthState,
        login,
        logout,
        createTenantInvite,
        joinTenant,
        cleanupTenantInvites,
        listTenantMembers,
        updateTenantMemberRole,
        revokeTenantMemberAccess,
    }), [
        fbUser,
        isFbLoading,
        currentMemberRole,
        memberRoleDetails,
        isLoadingMemberRole,
        refreshMemberRole,
        initializeAuthState,
        login,
        logout,
        createTenantInvite,
        joinTenant,
        cleanupTenantInvites,
        listTenantMembers,
        updateTenantMemberRole,
        revokeTenantMemberAccess,
    ]);

    return (
        <FirebaseContext.Provider value={value}>
            {children}
        </FirebaseContext.Provider>
    );
};

export const useFirebase = () => {
    const context = useContext(FirebaseContext);
    if (!context) throw new Error('useFirebase must be used within a FirebaseProvider');
    return context;
};
