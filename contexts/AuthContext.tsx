
import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { CloudSyncConfig, User } from '../types';
import { db } from '../db';
import { useLiveQuery } from "dexie-react-hooks";
import { ADMIN_PERMISSIONS } from '../services/authService';
import { CURRENT_PERMISSION_VERSION, normalizeUserPermissions } from '../services/permissionMigrationService';
import { useFirebase } from './FirebaseContext';
import {
    ESANTRI_FB_ROLE_STATE_EVENT,
    FirebaseEffectiveRole,
    getFirebaseSyncRoleState,
} from '../services/firebaseRolePolicy';
import { buildFirebaseRoleUser, formatRemoteRoleUsername } from '../services/firebaseRoleUser';
import { D1RecordStoreAdapter, D1WhoAmIResult, D1WorkerHttpError } from '../services/syncProviders/d1Adapter';
import {
    SupabaseHttpError,
    SupabaseRecordStoreAdapter,
    SupabaseWhoAmIResult,
} from '../services/syncProviders/supabaseAdapter';
import {
    completeSupabaseOAuthCallbackIfPresent,
    ESANTRI_SUPABASE_SESSION_CHANGED_EVENT,
    extractSupabaseBaseUrl,
    getSupabaseSyncSession,
    isSupabaseSecretKey,
} from '../services/supabaseClient';

export interface LoginOptions {
    authSource?: 'local' | 'firebase_role' | 'remote_role';
    firebaseUid?: string;
    firebaseRole?: FirebaseEffectiveRole;
    remoteProvider?: 'firebase' | 'cloudflare_d1' | 'supabase';
    remoteMemberId?: string;
    remoteTenantId?: string;
}

interface AuthContextType {
    currentUser: User | null;
    isAuthReady: boolean;
    login: (user: User, options?: LoginOptions) => void;
    logout: () => void;
}

export interface StoredAuthSession {
    userId: number;
    username: string;
    sessionVersion: number;
    issuedAt: string;
    authSource?: 'local' | 'firebase_role' | 'remote_role';
    firebaseUid?: string;
    firebaseRole?: FirebaseEffectiveRole;
    remoteProvider?: 'firebase' | 'cloudflare_d1' | 'supabase';
    remoteMemberId?: string;
    remoteTenantId?: string;
    fullName?: string;
    email?: string;
}

export const AUTH_STORAGE_KEY = 'eSantriCurrentUser';
const AUTH_SESSION_VERSION = 2;
export const PENDING_INITIAL_CLOUD_SYNC_KEY = 'esantri_pending_initial_cloud_sync';

// In-memory only (starts false on every page load) so an unauthenticated visitor on LoginScreen
// can never forge it via storage. Prevents TabCloud from unmounting mid-pairing when incoming
// settings flip `multiUserMode` from false to true before master data finishes downloading.
let pairingAuthDeferralActive = false;
const pairingDeferralListeners = new Set<() => void>();

export const setPairingAuthDeferral = (active: boolean) => {
    const next = Boolean(active);
    if (pairingAuthDeferralActive === next) return;
    pairingAuthDeferralActive = next;
    pairingDeferralListeners.forEach((listener) => {
        try {
            listener();
        } catch {
            // ignore
        }
    });
};

export const markPendingInitialCloudSync = () => {
    try {
        sessionStorage.setItem(PENDING_INITIAL_CLOUD_SYNC_KEY, '1');
    } catch {
        // ignore
    }
};

export const clearPendingInitialCloudSync = () => {
    try {
        sessionStorage.removeItem(PENDING_INITIAL_CLOUD_SYNC_KEY);
    } catch {
        // ignore
    }
};

export const hasPendingInitialCloudSync = (): boolean => {
    try {
        return sessionStorage.getItem(PENDING_INITIAL_CLOUD_SYNC_KEY) === '1';
    } catch {
        return false;
    }
};

const VALID_FB_ROLES: ReadonlySet<string> = new Set(['owner', 'admin', 'staff', 'viewer']);

const VIRTUAL_ADMIN: User = {
    id: 0,
    username: 'admin',
    passwordHash: '',
    fullName: 'Administrator Inti',
    role: 'admin',
    permissions: ADMIN_PERMISSIONS as any,
    permissionVersion: CURRENT_PERMISSION_VERSION,
    securityQuestion: '',
    securityAnswerHash: '',
};

const AuthContext = createContext<AuthContextType | null>(null);

export const readStoredSession = (): StoredAuthSession | null => {
    const saved = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!saved) return null;

    try {
        const parsed = JSON.parse(saved);

        // Backward compatibility: older versions stored the whole user object.
        if (typeof parsed?.id === 'number' && typeof parsed?.username === 'string') {
            return {
                userId: parsed.id,
                username: parsed.username,
                sessionVersion: AUTH_SESSION_VERSION,
                issuedAt: parsed.lastLogin || new Date().toISOString(),
                authSource: parsed.id < 0 ? 'firebase_role' : 'local',
                email: typeof parsed.email === 'string' ? parsed.email : undefined,
                fullName: typeof parsed.fullName === 'string' ? parsed.fullName : undefined,
            };
        }

        if (
            typeof parsed?.userId === 'number' &&
            typeof parsed?.username === 'string' &&
            typeof parsed?.sessionVersion === 'number'
        ) {
            return parsed as StoredAuthSession;
        }
    } catch (e) {
        console.warn('Failed to parse stored auth session:', e);
    }

    localStorage.removeItem(AUTH_STORAGE_KEY);
    return null;
};

export const writeStoredSession = (user: User, options?: LoginOptions) => {
    const isRemoteRole =
        options?.authSource === 'remote_role' ||
        options?.authSource === 'firebase_role' ||
        user.id < 0;
    const authSource: StoredAuthSession['authSource'] =
        options?.authSource === 'remote_role'
            ? 'remote_role'
            : isRemoteRole
            ? 'firebase_role'
            : 'local';

    const session: StoredAuthSession = {
        userId: user.id,
        username: user.username,
        sessionVersion: AUTH_SESSION_VERSION,
        issuedAt: user.lastLogin || new Date().toISOString(),
        authSource,
        ...(isRemoteRole
            ? {
                  firebaseUid: options?.firebaseUid,
                  firebaseRole: options?.firebaseRole,
                  remoteProvider: options?.remoteProvider || (options?.firebaseUid ? 'firebase' : undefined),
                  remoteMemberId: options?.remoteMemberId,
                  remoteTenantId: options?.remoteTenantId,
                  fullName: user.fullName,
                  email: user.email,
              }
            : {}),
    };
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
};

const isSameUserIdentityAndRole = (a: User | null, b: User): boolean => {
    if (!a) return false;
    return (
        a.id === b.id &&
        a.username === b.username &&
        a.role === b.role &&
        a.fullName === b.fullName &&
        a.email === b.email &&
        JSON.stringify(a.permissions) === JSON.stringify(b.permissions) &&
        a.permissionVersion === b.permissionVersion &&
        a.mustChangePassword === b.mustChangePassword &&
        a.mustSetupSecurity === b.mustSetupSecurity
    );
};

export const hasD1RoleCredentials = (cloudSyncConfig?: CloudSyncConfig | null): boolean => {
    if (!cloudSyncConfig || cloudSyncConfig.provider !== 'cloudflare_d1') return false;
    return Boolean(
        cloudSyncConfig.d1WorkerUrl?.trim() &&
            (cloudSyncConfig.d1OwnerKey?.trim() ||
                cloudSyncConfig.d1MemberKey?.trim() ||
                cloudSyncConfig.d1ApiToken?.trim())
    );
};

const hashNonSecretString = (raw: string): string => {
    let h = 2166136261;
    for (let i = 0; i < raw.length; i++) {
        h ^= raw.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
};

const computeD1CredentialScopeKey = (
    cloudSyncConfig: CloudSyncConfig | undefined,
    storedSession: StoredAuthSession | null
): string => {
    if (!hasD1RoleCredentials(cloudSyncConfig) || !storedSession) return '';
    const keyFingerprint = hashNonSecretString(
        `${cloudSyncConfig?.d1OwnerKey || ''}|${cloudSyncConfig?.d1MemberKey || ''}|${cloudSyncConfig?.d1ApiToken || ''}`
    );
    return [
        cloudSyncConfig?.d1WorkerUrl?.trim() || '',
        cloudSyncConfig?.d1TenantId?.trim() || 'default',
        storedSession.remoteMemberId || storedSession.userId,
        keyFingerprint,
    ].join('|');
};

export interface D1VerifyState {
    key: string;
    status: 'idle' | 'verifying' | 'verified' | 'revoked' | 'error';
    who?: D1WhoAmIResult;
}

export type ResolveD1SessionOutcome =
    | { action: 'wait' }
    | { action: 'invalidate' }
    | {
          action: 'allow';
          user: User;
          resolvedRole: FirebaseEffectiveRole;
          resolvedMemberId: string;
          resolvedTenantId: string;
          shouldUpdateSession: boolean;
      };

export const resolveD1SessionUser = ({
    storedSession,
    cloudSyncConfig,
    verifyState,
    currentScopeKey,
    runtimeRevoked,
    isBootReady,
}: {
    storedSession: StoredAuthSession;
    cloudSyncConfig?: CloudSyncConfig | null;
    verifyState: D1VerifyState;
    currentScopeKey: string;
    runtimeRevoked: boolean;
    isBootReady: boolean;
}): ResolveD1SessionOutcome => {
    if (!hasD1RoleCredentials(cloudSyncConfig) || !currentScopeKey) {
        return { action: 'invalidate' };
    }

    if (runtimeRevoked) {
        return { action: 'invalidate' };
    }

    const matchingVerify = verifyState.key === currentScopeKey ? verifyState : null;
    if (matchingVerify?.status === 'revoked') {
        return { action: 'invalidate' };
    }

    if (!isBootReady && (!matchingVerify || matchingVerify.status === 'idle' || matchingVerify.status === 'verifying')) {
        return { action: 'wait' };
    }

    if (matchingVerify?.status === 'verified' && matchingVerify.who) {
        const who = matchingVerify.who;
        if (storedSession.remoteMemberId && storedSession.remoteMemberId !== who.memberId) {
            return { action: 'invalidate' };
        }
        if (!VALID_FB_ROLES.has(who.role)) {
            return { action: 'invalidate' };
        }
        const tenantId = who.tenantId || cloudSyncConfig?.d1TenantId?.trim() || 'default';
        const displayName =
            who.label || (who.isOwner ? 'Pemilik Utama D1' : `Anggota D1 (${who.role})`);
        const user = buildFirebaseRoleUser({
            uid: `d1:${tenantId}:${who.memberId}`,
            displayName,
            role: who.role,
            username: formatRemoteRoleUsername('cloudflare_d1', who.label, who.memberId),
            lastLogin: storedSession.issuedAt,
        });
        const shouldUpdateSession =
            storedSession.firebaseRole !== who.role ||
            storedSession.remoteMemberId !== who.memberId ||
            storedSession.remoteTenantId !== tenantId ||
            storedSession.fullName !== user.fullName ||
            storedSession.remoteProvider !== 'cloudflare_d1' ||
            storedSession.authSource !== 'remote_role';
        return {
            action: 'allow',
            user,
            resolvedRole: who.role,
            resolvedMemberId: who.memberId,
            resolvedTenantId: tenantId,
            shouldUpdateSession,
        };
    }

    // Offline / temporary network outage grace fallback only for previously verified D1 role sessions
    if (
        storedSession.remoteMemberId &&
        storedSession.firebaseRole &&
        VALID_FB_ROLES.has(storedSession.firebaseRole)
    ) {
        const tenantId = storedSession.remoteTenantId || cloudSyncConfig?.d1TenantId?.trim() || 'default';
        const user = buildFirebaseRoleUser({
            uid: `d1:${tenantId}:${storedSession.remoteMemberId}`,
            displayName: storedSession.fullName || `Anggota D1 (${storedSession.firebaseRole})`,
            role: storedSession.firebaseRole,
            username:
                storedSession.username ||
                formatRemoteRoleUsername('cloudflare_d1', storedSession.fullName, storedSession.remoteMemberId),
            lastLogin: storedSession.issuedAt,
        });
        return {
            action: 'allow',
            user,
            resolvedRole: storedSession.firebaseRole,
            resolvedMemberId: storedSession.remoteMemberId,
            resolvedTenantId: tenantId,
            shouldUpdateSession: false,
        };
    }

    if (matchingVerify && matchingVerify.status === 'error') {
        return { action: 'invalidate' };
    }

    return { action: 'wait' };
};

export const hasSupabaseRoleCredentials = (cloudSyncConfig?: CloudSyncConfig | null): boolean => {
    if (!cloudSyncConfig || cloudSyncConfig.provider !== 'supabase') return false;
    const base = extractSupabaseBaseUrl(cloudSyncConfig.supabaseUrl);
    const key = String(cloudSyncConfig.supabaseAnonKey || '').trim();
    return Boolean(base && key && !isSupabaseSecretKey(key));
};

const computeSupabaseCredentialScopeKey = (
    cloudSyncConfig: CloudSyncConfig | undefined,
    storedSession: StoredAuthSession | null,
    supabaseSessionUserId?: string
): string => {
    if (!hasSupabaseRoleCredentials(cloudSyncConfig) || !storedSession) return '';
    return [
        extractSupabaseBaseUrl(cloudSyncConfig?.supabaseUrl),
        cloudSyncConfig?.supabasePairedTenantId?.trim() || 'default',
        storedSession.remoteMemberId || storedSession.userId,
        supabaseSessionUserId || '',
    ].join('|');
};

export interface SupabaseVerifyState {
    key: string;
    status: 'idle' | 'verifying' | 'verified' | 'revoked' | 'error';
    who?: SupabaseWhoAmIResult;
}

export type ResolveSupabaseSessionOutcome =
    | { action: 'wait' }
    | { action: 'invalidate' }
    | {
          action: 'allow';
          user: User;
          resolvedRole: FirebaseEffectiveRole;
          resolvedMemberId: string;
          resolvedTenantId: string;
          shouldUpdateSession: boolean;
      };

export const resolveSupabaseSessionUser = ({
    storedSession,
    cloudSyncConfig,
    verifyState,
    currentScopeKey,
    hasActiveSupabaseSession,
    runtimeRevoked,
    isBootReady,
}: {
    storedSession: StoredAuthSession;
    cloudSyncConfig?: CloudSyncConfig | null;
    verifyState: SupabaseVerifyState;
    currentScopeKey: string;
    hasActiveSupabaseSession: boolean;
    runtimeRevoked: boolean;
    isBootReady: boolean;
}): ResolveSupabaseSessionOutcome => {
    if (!hasSupabaseRoleCredentials(cloudSyncConfig) || !hasActiveSupabaseSession || !currentScopeKey) {
        return { action: 'invalidate' };
    }

    if (runtimeRevoked) {
        return { action: 'invalidate' };
    }

    const matchingVerify = verifyState.key === currentScopeKey ? verifyState : null;
    if (matchingVerify?.status === 'revoked') {
        return { action: 'invalidate' };
    }

    if (!isBootReady && (!matchingVerify || matchingVerify.status === 'idle' || matchingVerify.status === 'verifying')) {
        return { action: 'wait' };
    }

    if (matchingVerify?.status === 'verified' && matchingVerify.who) {
        const who = matchingVerify.who;
        if (storedSession.remoteMemberId && storedSession.remoteMemberId !== who.userId) {
            return { action: 'invalidate' };
        }
        if (!VALID_FB_ROLES.has(who.role)) {
            return { action: 'invalidate' };
        }
        const tenantId = who.tenantId || cloudSyncConfig?.supabasePairedTenantId?.trim() || 'default';
        const displayName =
            who.label || who.email || (who.isOwner ? 'Pemilik Utama Supabase' : `Anggota Supabase (${who.role})`);
        const user = buildFirebaseRoleUser({
            uid: `sb:${tenantId}:${who.userId}`,
            email: who.email || storedSession.email,
            displayName,
            role: who.role,
            username: formatRemoteRoleUsername('supabase', who.label || who.email, who.userId),
            lastLogin: storedSession.issuedAt,
        });
        const shouldUpdateSession =
            storedSession.firebaseRole !== who.role ||
            storedSession.remoteMemberId !== who.userId ||
            storedSession.remoteTenantId !== tenantId ||
            storedSession.fullName !== user.fullName ||
            storedSession.email !== (who.email || storedSession.email) ||
            storedSession.remoteProvider !== 'supabase' ||
            storedSession.authSource !== 'remote_role';
        return {
            action: 'allow',
            user,
            resolvedRole: who.role,
            resolvedMemberId: who.userId,
            resolvedTenantId: tenantId,
            shouldUpdateSession,
        };
    }

    // Offline / temporary network outage grace fallback only for previously verified Supabase role sessions
    if (
        storedSession.remoteMemberId &&
        storedSession.firebaseRole &&
        VALID_FB_ROLES.has(storedSession.firebaseRole)
    ) {
        const tenantId =
            storedSession.remoteTenantId || cloudSyncConfig?.supabasePairedTenantId?.trim() || 'default';
        const user = buildFirebaseRoleUser({
            uid: `sb:${tenantId}:${storedSession.remoteMemberId}`,
            email: storedSession.email,
            displayName: storedSession.fullName || storedSession.email || `Anggota Supabase (${storedSession.firebaseRole})`,
            role: storedSession.firebaseRole,
            username:
                storedSession.username ||
                formatRemoteRoleUsername('supabase', storedSession.fullName || storedSession.email, storedSession.remoteMemberId),
            lastLogin: storedSession.issuedAt,
        });
        return {
            action: 'allow',
            user,
            resolvedRole: storedSession.firebaseRole,
            resolvedMemberId: storedSession.remoteMemberId,
            resolvedTenantId: tenantId,
            shouldUpdateSession: false,
        };
    }

    if (matchingVerify && matchingVerify.status === 'error') {
        return { action: 'invalidate' };
    }

    return { action: 'wait' };
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [currentUser, setCurrentUser] = useState<User | null>(null);
    const [isAuthReady, setIsAuthReady] = useState(false);
    const [pairingDeferralTick, setPairingDeferralTick] = useState(0);

    useEffect(() => {
        const listener = () => setPairingDeferralTick((t) => t + 1);
        pairingDeferralListeners.add(listener);
        return () => {
            pairingDeferralListeners.delete(listener);
        };
    }, []);
    const [d1VerifyState, setD1VerifyState] = useState<D1VerifyState>({ key: '', status: 'idle' });
    const [supabaseVerifyState, setSupabaseVerifyState] = useState<SupabaseVerifyState>({ key: '', status: 'idle' });
    const [supabaseSessionRev, setSupabaseSessionRev] = useState(0);
    const [runtimeRevoked, setRuntimeRevoked] = useState<boolean>(() => Boolean(getFirebaseSyncRoleState().isRevoked));
    const settingsList = useLiveQuery(() => db.settings.toArray(), []);
    const usersList = useLiveQuery(() => db.users.toArray(), []);
    const settings = settingsList?.[0];
    const { fbUser, isFbLoading, currentMemberRole, memberRoleDetails, isLoadingMemberRole, initializeAuthState } = useFirebase();

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const onRoleStateChange = () => {
            setRuntimeRevoked(Boolean(getFirebaseSyncRoleState().isRevoked));
        };
        const onSupabaseSessionChange = () => {
            setSupabaseSessionRev((prev) => prev + 1);
        };
        window.addEventListener(ESANTRI_FB_ROLE_STATE_EVENT, onRoleStateChange);
        window.addEventListener(ESANTRI_SUPABASE_SESSION_CHANGED_EVENT, onSupabaseSessionChange);
        return () => {
            window.removeEventListener(ESANTRI_FB_ROLE_STATE_EVENT, onRoleStateChange);
            window.removeEventListener(ESANTRI_SUPABASE_SESSION_CHANGED_EVENT, onSupabaseSessionChange);
        };
    }, []);

    // Selesaikan OAuth PKCE callback Supabase bila ada ?code= / #access_token=
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const cfg = settings?.cloudSyncConfig;
        if (!hasSupabaseRoleCredentials(cfg)) return;
        const hasOAuthParams =
            window.location.search.includes('code=') || window.location.hash.includes('access_token=');
        if (!hasOAuthParams) return;
        void completeSupabaseOAuthCallbackIfPresent({
            supabaseUrl: cfg!.supabaseUrl!,
            anonKey: cfg!.supabaseAnonKey!,
        }).catch((err) => {
            console.warn('[SupabaseAuth] Callback OAuth diabaikan:', err);
        });
    }, [settings?.cloudSyncConfig?.provider, settings?.cloudSyncConfig?.supabaseUrl, settings?.cloudSyncConfig?.supabaseAnonKey]);

    const storedSessionSnapshot = readStoredSession();
    const isD1RemoteRoleSession = Boolean(
        storedSessionSnapshot &&
            (storedSessionSnapshot.authSource === 'remote_role' ||
                storedSessionSnapshot.authSource === 'firebase_role' ||
                storedSessionSnapshot.userId < 0) &&
            (storedSessionSnapshot.remoteProvider === 'cloudflare_d1' ||
                (!storedSessionSnapshot.remoteProvider &&
                    !storedSessionSnapshot.firebaseUid &&
                    settings?.cloudSyncConfig?.provider === 'cloudflare_d1'))
    );

    const d1ScopeKey = useMemo(() => {
        if (!settings?.multiUserMode || !isD1RemoteRoleSession) return '';
        return computeD1CredentialScopeKey(settings.cloudSyncConfig, storedSessionSnapshot);
    }, [
        settings?.multiUserMode,
        settings?.cloudSyncConfig?.provider,
        settings?.cloudSyncConfig?.d1WorkerUrl,
        settings?.cloudSyncConfig?.d1TenantId,
        settings?.cloudSyncConfig?.d1OwnerKey,
        settings?.cloudSyncConfig?.d1MemberKey,
        settings?.cloudSyncConfig?.d1ApiToken,
        isD1RemoteRoleSession,
        storedSessionSnapshot?.userId,
        storedSessionSnapshot?.remoteMemberId,
    ]);

    // Verifikasi server-side D1 (/whoami) saat boot / rotasi kredensial
    useEffect(() => {
        if (!d1ScopeKey || !settings?.cloudSyncConfig) {
            return;
        }
        let cancelled = false;
        setD1VerifyState({ key: d1ScopeKey, status: 'verifying' });
        void (async () => {
            try {
                const adapter = D1RecordStoreAdapter.fromCloudConfig(settings.cloudSyncConfig!);
                const who = await adapter.whoami();
                if (!cancelled) {
                    setD1VerifyState({ key: d1ScopeKey, status: 'verified', who });
                }
            } catch (err) {
                if (cancelled) return;
                if (err instanceof D1WorkerHttpError && (err.status === 401 || err.status === 403 || err.code === 'UNAUTHORIZED')) {
                    setD1VerifyState({ key: d1ScopeKey, status: 'revoked' });
                } else {
                    setD1VerifyState({ key: d1ScopeKey, status: 'error' });
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [d1ScopeKey, settings?.cloudSyncConfig]);

    const supabaseSyncSession = useMemo(() => {
        if (!settings?.cloudSyncConfig?.supabaseUrl) return null;
        return getSupabaseSyncSession(settings.cloudSyncConfig.supabaseUrl);
    }, [settings?.cloudSyncConfig?.supabaseUrl, supabaseSessionRev]);

    const isSupabaseRemoteRoleSession = Boolean(
        storedSessionSnapshot &&
            (storedSessionSnapshot.authSource === 'remote_role' ||
                storedSessionSnapshot.authSource === 'firebase_role' ||
                storedSessionSnapshot.userId < 0) &&
            (storedSessionSnapshot.remoteProvider === 'supabase' ||
                (!storedSessionSnapshot.remoteProvider &&
                    !storedSessionSnapshot.firebaseUid &&
                    settings?.cloudSyncConfig?.provider === 'supabase'))
    );

    const supabaseScopeKey = useMemo(() => {
        if (!settings?.multiUserMode || !isSupabaseRemoteRoleSession) return '';
        return computeSupabaseCredentialScopeKey(
            settings.cloudSyncConfig,
            storedSessionSnapshot,
            supabaseSyncSession?.userId
        );
    }, [
        settings?.multiUserMode,
        settings?.cloudSyncConfig?.provider,
        settings?.cloudSyncConfig?.supabaseUrl,
        settings?.cloudSyncConfig?.supabaseAnonKey,
        settings?.cloudSyncConfig?.supabasePairedTenantId,
        isSupabaseRemoteRoleSession,
        storedSessionSnapshot?.userId,
        storedSessionSnapshot?.remoteMemberId,
        supabaseSyncSession?.userId,
    ]);

    // Verifikasi server-side Supabase (sync_whoami) saat boot / perubahan sesi Auth
    useEffect(() => {
        if (!supabaseScopeKey || !settings?.cloudSyncConfig || !supabaseSyncSession?.accessToken) {
            return;
        }
        let cancelled = false;
        setSupabaseVerifyState({ key: supabaseScopeKey, status: 'verifying' });
        void (async () => {
            try {
                const adapter = SupabaseRecordStoreAdapter.fromCloudConfig(settings.cloudSyncConfig!);
                const who = await adapter.whoami();
                if (!cancelled) {
                    setSupabaseVerifyState({ key: supabaseScopeKey, status: 'verified', who });
                }
            } catch (err) {
                if (cancelled) return;
                if (err instanceof SupabaseHttpError && (err.status === 401 || err.status === 403 || err.code === 'UNAUTHORIZED')) {
                    setSupabaseVerifyState({ key: supabaseScopeKey, status: 'revoked' });
                } else {
                    setSupabaseVerifyState({ key: supabaseScopeKey, status: 'error' });
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [supabaseScopeKey, settings?.cloudSyncConfig, supabaseSyncSession?.accessToken]);

    // Sync Current User with Multi-User Mode, Users table, Firebase & D1 Remote Role Session
    useEffect(() => {
        if (settingsList === undefined || usersList === undefined) return;

        if (!settings || !settings.multiUserMode) {
            localStorage.removeItem(AUTH_STORAGE_KEY);
            setCurrentUser(prev => (prev?.id === 0 ? prev : VIRTUAL_ADMIN));
            setIsAuthReady(true);
            return;
        }

        const storedSession = readStoredSession();
        if (!storedSession) {
            if (pairingAuthDeferralActive) {
                setCurrentUser(prev => (prev ? prev : null));
                setIsAuthReady(true);
                return;
            }
            setCurrentUser(null);
            setIsAuthReady(true);
            return;
        }

        const isRemoteRole =
            storedSession.authSource === 'remote_role' ||
            storedSession.authSource === 'firebase_role' ||
            storedSession.userId < 0;

        // Branch 1A: Cloudflare D1 Remote Role Session (tanpa mengunduh tabel `users`)
        if (
            isRemoteRole &&
            (storedSession.remoteProvider === 'cloudflare_d1' ||
                (!storedSession.remoteProvider &&
                    !storedSession.firebaseUid &&
                    settings.cloudSyncConfig?.provider === 'cloudflare_d1'))
        ) {
            if (settings.cloudSyncConfig?.provider !== 'cloudflare_d1') {
                localStorage.removeItem(AUTH_STORAGE_KEY);
                setCurrentUser(null);
                setIsAuthReady(true);
                return;
            }

            const outcome = resolveD1SessionUser({
                storedSession,
                cloudSyncConfig: settings.cloudSyncConfig,
                verifyState: d1VerifyState,
                currentScopeKey: d1ScopeKey,
                runtimeRevoked,
                isBootReady: isAuthReady,
            });

            if (outcome.action === 'wait') {
                return;
            }
            if (outcome.action === 'invalidate') {
                localStorage.removeItem(AUTH_STORAGE_KEY);
                setCurrentUser(null);
                setIsAuthReady(true);
                return;
            }

            if (outcome.shouldUpdateSession) {
                writeStoredSession(outcome.user, {
                    authSource: 'remote_role',
                    remoteProvider: 'cloudflare_d1',
                    remoteMemberId: outcome.resolvedMemberId,
                    remoteTenantId: outcome.resolvedTenantId,
                    firebaseRole: outcome.resolvedRole,
                });
            }

            setCurrentUser(prev => (isSameUserIdentityAndRole(prev, outcome.user) ? prev : outcome.user));
            setIsAuthReady(true);
            return;
        }

        // Branch 1B: Supabase Remote Role Session (tanpa mengunduh tabel `users`)
        if (
            isRemoteRole &&
            (storedSession.remoteProvider === 'supabase' ||
                (!storedSession.remoteProvider &&
                    !storedSession.firebaseUid &&
                    settings.cloudSyncConfig?.provider === 'supabase'))
        ) {
            if (settings.cloudSyncConfig?.provider !== 'supabase') {
                localStorage.removeItem(AUTH_STORAGE_KEY);
                setCurrentUser(null);
                setIsAuthReady(true);
                return;
            }

            const outcome = resolveSupabaseSessionUser({
                storedSession,
                cloudSyncConfig: settings.cloudSyncConfig,
                verifyState: supabaseVerifyState,
                currentScopeKey: supabaseScopeKey,
                hasActiveSupabaseSession: Boolean(supabaseSyncSession?.accessToken),
                runtimeRevoked,
                isBootReady: isAuthReady,
            });

            if (outcome.action === 'wait') {
                return;
            }
            if (outcome.action === 'invalidate') {
                localStorage.removeItem(AUTH_STORAGE_KEY);
                setCurrentUser(null);
                setIsAuthReady(true);
                return;
            }

            if (outcome.shouldUpdateSession) {
                writeStoredSession(outcome.user, {
                    authSource: 'remote_role',
                    remoteProvider: 'supabase',
                    remoteMemberId: outcome.resolvedMemberId,
                    remoteTenantId: outcome.resolvedTenantId,
                    firebaseRole: outcome.resolvedRole,
                });
            }

            setCurrentUser(prev => (isSameUserIdentityAndRole(prev, outcome.user) ? prev : outcome.user));
            setIsAuthReady(true);
            return;
        }

        // Branch 1C: Firebase Role Fallback Session (staff/viewer without local db.users record)
        if (isRemoteRole) {
            if (settings.cloudSyncConfig?.provider !== 'firebase') {
                localStorage.removeItem(AUTH_STORAGE_KEY);
                setCurrentUser(null);
                setIsAuthReady(true);
                return;
            }

            // If Firebase auth hint wasn't cached yet, ensure auth observer is initialized before rejecting session
            if (!fbUser && !isFbLoading) {
                if (localStorage.getItem('esantri_firebase_auth_hint') === 'true') {
                    void initializeAuthState();
                    return;
                }
                localStorage.removeItem(AUTH_STORAGE_KEY);
                setCurrentUser(null);
                setIsAuthReady(true);
                return;
            }

            // Wait for Firebase Auth & initial role verification before deciding on boot
            if (isFbLoading || !fbUser) {
                return;
            }

            // Prevent cross-UID session fixation
            if (storedSession.firebaseUid && fbUser.uid !== storedSession.firebaseUid) {
                localStorage.removeItem(AUTH_STORAGE_KEY);
                setCurrentUser(null);
                setIsAuthReady(true);
                return;
            }

            // Wait for initial role verification on boot so revoked accounts cannot briefly enter the app
            if (!isAuthReady && !memberRoleDetails) {
                return;
            }

            // If user was explicitly revoked by tenant owner, immediately invalidate session
            if (memberRoleDetails?.isRevoked) {
                localStorage.removeItem(AUTH_STORAGE_KEY);
                setCurrentUser(null);
                setIsAuthReady(true);
                return;
            }

            // While role refresh is actively loading with no details yet, keep waiting
            if (isLoadingMemberRole && !memberRoleDetails) {
                return;
            }

            // If admin later created a matching local user record, promote cleanly unless viewer/staff restriction applies
            const emailToMatch = fbUser.email || storedSession.email;
            if (emailToMatch) {
                const matchedLocal = usersList.find((u) => !u.deleted && u.email && u.email === emailToMatch);
                if (matchedLocal) {
                    const hydratedLocal: User =
                        (matchedLocal.permissionVersion ?? 0) < CURRENT_PERMISSION_VERSION
                            ? { ...matchedLocal, permissions: normalizeUserPermissions(matchedLocal) }
                            : matchedLocal;
                    writeStoredSession(hydratedLocal, { authSource: 'local' });
                    setCurrentUser(prev => (isSameUserIdentityAndRole(prev, hydratedLocal) ? prev : hydratedLocal));
                    setIsAuthReady(true);
                    return;
                }
            }

            let resolvedRole: FirebaseEffectiveRole | null = null;
            if (memberRoleDetails && !memberRoleDetails.readFailed) {
                resolvedRole = memberRoleDetails.role;
            } else if (currentMemberRole && VALID_FB_ROLES.has(currentMemberRole) && !memberRoleDetails?.readFailed) {
                resolvedRole = currentMemberRole;
            } else if (storedSession.firebaseRole && VALID_FB_ROLES.has(storedSession.firebaseRole)) {
                // Offline / temporary readFailed fallback: preserve verified session role (writes remain blocked in runtime)
                resolvedRole = storedSession.firebaseRole;
            }

            if (!resolvedRole) {
                if (isLoadingMemberRole) return;
                localStorage.removeItem(AUTH_STORAGE_KEY);
                setCurrentUser(null);
                setIsAuthReady(true);
                return;
            }

            const hydratedRoleUser = buildFirebaseRoleUser({
                uid: fbUser.uid,
                email: fbUser.email || storedSession.email,
                displayName: fbUser.displayName || storedSession.fullName,
                role: resolvedRole,
                lastLogin: storedSession.issuedAt,
            });

            if (storedSession.firebaseRole !== resolvedRole || storedSession.firebaseUid !== fbUser.uid) {
                writeStoredSession(hydratedRoleUser, {
                    authSource: 'firebase_role',
                    firebaseUid: fbUser.uid,
                    firebaseRole: resolvedRole,
                });
            }

            setCurrentUser(prev => (isSameUserIdentityAndRole(prev, hydratedRoleUser) ? prev : hydratedRoleUser));
            setIsAuthReady(true);
            return;
        }

        // Branch 2: Standard Local DB User Session
        const user = usersList.find(u => u.id === storedSession.userId && !u.deleted);
        const isValidSession = !!user && user.username === storedSession.username;

        if (isValidSession && user) {
            const hydratedUser: User =
                (user.permissionVersion ?? 0) < CURRENT_PERMISSION_VERSION
                    ? { ...user, permissions: normalizeUserPermissions(user) }
                    : user;
            setCurrentUser(prev => (isSameUserIdentityAndRole(prev, hydratedUser) ? prev : hydratedUser));
        } else if (pairingAuthDeferralActive) {
            setCurrentUser(prev => (prev ? prev : null));
        } else {
            localStorage.removeItem(AUTH_STORAGE_KEY);
            setCurrentUser(null);
        }

        setIsAuthReady(true);
    }, [
        settingsList === undefined,
        usersList === undefined,
        settings?.multiUserMode,
        settings?.cloudSyncConfig?.provider,
        settings?.cloudSyncConfig?.d1WorkerUrl,
        settings?.cloudSyncConfig?.d1TenantId,
        usersList,
        fbUser,
        isFbLoading,
        currentMemberRole,
        memberRoleDetails,
        isLoadingMemberRole,
        isAuthReady,
        initializeAuthState,
        d1VerifyState,
        d1ScopeKey,
        supabaseVerifyState,
        supabaseScopeKey,
        supabaseSyncSession?.accessToken,
        settings?.cloudSyncConfig?.supabaseUrl,
        settings?.cloudSyncConfig?.supabasePairedTenantId,
        runtimeRevoked,
        pairingDeferralTick,
    ]);

    const login = useCallback((user: User, options?: LoginOptions) => {
        setRuntimeRevoked(false);
        if (settings?.multiUserMode) {
            writeStoredSession(user, options);
        }
        setCurrentUser(user);
        setIsAuthReady(true);
    }, [settings?.multiUserMode]);

    const logout = useCallback(() => {
        void import('../services/recordStoreSync')
            .then(({ flushActiveRecordStoreAuditLogs }) => flushActiveRecordStoreAuditLogs())
            .catch(() => undefined);
        void import('../utils/lazyFirebaseRuntimes')
            .then(({ loadFirebaseRealtimeRuntime }) =>
                loadFirebaseRealtimeRuntime().then((rt) => rt.flushActiveFirebaseAuditLogs())
            )
            .catch(() => undefined);
        setRuntimeRevoked(false);
        setD1VerifyState({ key: '', status: 'idle' });
        setSupabaseVerifyState({ key: '', status: 'idle' });
        localStorage.removeItem(AUTH_STORAGE_KEY);
        setCurrentUser(null);
    }, []);

    const value = useMemo<AuthContextType>(() => ({
        currentUser,
        isAuthReady,
        login,
        logout,
    }), [currentUser, isAuthReady, login, logout]);

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuthContext = () => {
    const context = useContext(AuthContext);
    if (!context) throw new Error('useAuthContext must be used within an AuthProvider');
    return context;
};

