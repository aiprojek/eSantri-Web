
import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { User } from '../types';
import { db } from '../db';
import { useLiveQuery } from "dexie-react-hooks";
import { ADMIN_PERMISSIONS } from '../services/authService';
import { CURRENT_PERMISSION_VERSION, normalizeUserPermissions } from '../services/permissionMigrationService';
import { useFirebase } from './FirebaseContext';
import { FirebaseEffectiveRole } from '../services/firebaseRolePolicy';
import { buildFirebaseRoleUser } from '../services/firebaseRoleUser';

export interface LoginOptions {
    authSource?: 'local' | 'firebase_role';
    firebaseUid?: string;
    firebaseRole?: FirebaseEffectiveRole;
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
    authSource?: 'local' | 'firebase_role';
    firebaseUid?: string;
    firebaseRole?: FirebaseEffectiveRole;
    fullName?: string;
    email?: string;
}

export const AUTH_STORAGE_KEY = 'eSantriCurrentUser';
const AUTH_SESSION_VERSION = 2;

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
    const isFirebaseRole = options?.authSource === 'firebase_role' || user.id < 0;
    const session: StoredAuthSession = {
        userId: user.id,
        username: user.username,
        sessionVersion: AUTH_SESSION_VERSION,
        issuedAt: user.lastLogin || new Date().toISOString(),
        authSource: isFirebaseRole ? 'firebase_role' : 'local',
        ...(isFirebaseRole
            ? {
                  firebaseUid: options?.firebaseUid,
                  firebaseRole: options?.firebaseRole,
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

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [currentUser, setCurrentUser] = useState<User | null>(null);
    const [isAuthReady, setIsAuthReady] = useState(false);
    const settingsList = useLiveQuery(() => db.settings.toArray(), []);
    const usersList = useLiveQuery(() => db.users.toArray(), []);
    const settings = settingsList?.[0];
    const { fbUser, isFbLoading, currentMemberRole, memberRoleDetails, isLoadingMemberRole, initializeAuthState } = useFirebase();

    // Sync Current User with Multi-User Mode, Users table & Firebase role session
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
            setCurrentUser(null);
            setIsAuthReady(true);
            return;
        }

        // Branch 1: Firebase Role Fallback Session (staff/viewer without local db.users record)
        if (storedSession.authSource === 'firebase_role' || storedSession.userId < 0) {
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
        usersList,
        fbUser,
        isFbLoading,
        currentMemberRole,
        memberRoleDetails,
        isLoadingMemberRole,
        isAuthReady,
        initializeAuthState,
    ]);

    const login = useCallback((user: User, options?: LoginOptions) => {
        if (settings?.multiUserMode) {
            writeStoredSession(user, options);
        }
        setCurrentUser(user);
        setIsAuthReady(true);
    }, [settings?.multiUserMode]);

    const logout = useCallback(() => {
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
