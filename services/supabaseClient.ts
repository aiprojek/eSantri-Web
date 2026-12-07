/**
 * Klien Supabase eSantri-Web berbasis `@supabase/supabase-js` (Auth + PKCE + Header Guard).
 *
 * Aturan header & keamanan:
 * - Menolak keras key rahasia (`sb_secret_` atau JWT dengan claim `"role": "service_role"`).
 * - Key modern `sb_publishable_...` HANYA dikirim di header `apikey` (diblokir dari `Authorization: Bearer`).
 * - Key legacy `eyJ...` dikirim di `apikey` (+ `Authorization: Bearer` bila belum ada JWT pengguna).
 * - Token sesi Auth (`accessToken`, `refreshToken`) disimpan terpisah dari `db.settings` pada
 *   storage sesi khusus sehingga tidak pernah ikut cadangan JSON polos maupun payload sync eksternal.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseSyncAuthSession {
    baseUrl: string;
    userId: string;
    email: string;
    displayName: string;
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
    provider?: 'password' | 'google' | 'oauth';
}

export const SUPABASE_SYNC_SESSION_STORAGE_KEY = 'esantri_sync_supabase_session_v1';
const SUPABASE_PKCE_STORAGE_KEY = 'esantri_sync_supabase_pkce_v1';
export const ESANTRI_SUPABASE_SESSION_CHANGED_EVENT = 'esantri:sync-supabase-session-changed';

const memorySessions = new Map<string, SupabaseSyncAuthSession>();

export const extractSupabaseBaseUrl = (rawUrl?: string | null): string => {
    const clean = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!clean) return '';
    return clean
        .replace(/\/rest\/v1\/.*$/i, '')
        .replace(/\/auth\/v1\/.*$/i, '')
        .replace(/\/realtime\/v1\/.*$/i, '')
        .replace(/\/storage\/v1\/.*$/i, '')
        .replace(/\/+$/, '');
};

export const isSupabaseJwtToken = (token?: string | null): boolean => {
    const clean = String(token || '').trim();
    return Boolean(clean && clean.startsWith('eyJ') && !clean.startsWith('sb_'));
};

export const decodeJwtPayloadUnsafe = (token?: string | null): Record<string, any> | null => {
    const clean = String(token || '').trim();
    if (!clean.startsWith('eyJ')) return null;
    const parts = clean.split('.');
    if (parts.length < 2 || !parts[1]) return null;
    try {
        const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const pad = b64.length % 4 === 0 ? b64 : b64 + '='.repeat(4 - (b64.length % 4));
        const jsonStr =
            typeof atob === 'function'
                ? atob(pad)
                : Buffer.from(pad, 'base64').toString('utf8');
        const parsed = JSON.parse(jsonStr);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
};

export const isSupabaseSecretKey = (key?: string | null): boolean => {
    const clean = String(key || '').trim();
    if (!clean) return false;
    if (clean.startsWith('sb_secret_')) return true;
    const payload = decodeJwtPayloadUnsafe(clean);
    if (payload && String(payload.role || '').toLowerCase() === 'service_role') {
        return true;
    }
    return false;
};

export const assertValidSupabasePublicKey = (apiKey?: string | null): string => {
    const clean = String(apiKey || '').trim();
    if (!clean) {
        throw new Error('Supabase Publishable / Anon Public Key wajib diisi.');
    }
    if (isSupabaseSecretKey(clean)) {
        throw new Error(
            'Dilarang menggunakan sb_secret_ atau service_role key di browser! Gunakan Publishable Key (sb_publishable_...) atau Anon Public Key.'
        );
    }
    return clean;
};

export const buildSupabaseHeaders = (
    apiKey?: string,
    bearerToken?: string,
    extra?: Record<string, string>
): Record<string, string> => {
    const key = String(apiKey || '').trim();
    const bearer = String(bearerToken || '').trim();
    if (isSupabaseSecretKey(key) || isSupabaseSecretKey(bearer)) {
        throw new Error('Kunci secret / service_role Supabase ditolak oleh browser.');
    }
    const headers: Record<string, string> = { ...(extra || {}) };
    if (key) {
        headers['apikey'] = key;
    }
    // Authorization: Bearer HANYA diisi JWT (diawali eyJ); sb_publishable_ tidak valid sebagai Bearer
    if (isSupabaseJwtToken(bearer)) {
        headers['Authorization'] = `Bearer ${bearer}`;
    } else if (!bearer && isSupabaseJwtToken(key)) {
        headers['Authorization'] = `Bearer ${key}`;
    }
    return headers;
};

const createSupabaseSafeFetch = (
    baseFetch: typeof fetch,
    apiKey: string,
    bearerJwt?: string
): typeof fetch => {
    const cleanKey = assertValidSupabasePublicKey(apiKey);
    const cleanBearer = bearerJwt && isSupabaseJwtToken(bearerJwt) ? bearerJwt.trim() : '';

    return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const headers = new Headers(init?.headers || {});
        const hdrApiKey = headers.get('apikey') || cleanKey;
        const rawAuth = headers.get('Authorization') || headers.get('authorization') || '';
        const authToken = rawAuth.replace(/^Bearer\s+/i, '').trim();

        if (isSupabaseSecretKey(hdrApiKey) || isSupabaseSecretKey(authToken)) {
            throw new Error('Kunci secret / service_role Supabase ditolak oleh browser.');
        }

        headers.set('apikey', cleanKey);

        if (cleanBearer) {
            headers.set('Authorization', `Bearer ${cleanBearer}`);
        } else if (authToken && !isSupabaseJwtToken(authToken)) {
            // @supabase/supabase-js default menyalin apiKey ke Bearer; hapus jika bukan JWT (mis: sb_publishable_...)
            headers.delete('Authorization');
            headers.delete('authorization');
        }

        return baseFetch(input, { ...init, headers });
    };
};

export const createSupabaseSyncSdkClient = (params: {
    supabaseUrl: string;
    anonKey: string;
    accessToken?: string;
    fetchFn?: typeof fetch;
}): SupabaseClient => {
    const base = extractSupabaseBaseUrl(params.supabaseUrl);
    if (!base) throw new Error('URL Project Supabase belum valid.');
    const key = assertValidSupabasePublicKey(params.anonKey);
    const bearer = params.accessToken && isSupabaseJwtToken(params.accessToken) ? params.accessToken.trim() : undefined;
    const baseFetch = params.fetchFn ?? fetch.bind(globalThis);

    return createClient(base, key, {
        global: {
            fetch: createSupabaseSafeFetch(baseFetch, key, bearer),
            headers: bearer ? { Authorization: `Bearer ${bearer}` } : undefined,
        },
        auth: {
            flowType: 'pkce',
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
        },
    });
};

const emitSessionChanged = () => {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent(ESANTRI_SUPABASE_SESSION_CHANGED_EVENT));
    }
};

const readStoredSessionsMap = (): Record<string, SupabaseSyncAuthSession> => {
    try {
        if (typeof localStorage === 'undefined') return {};
        const raw = localStorage.getItem(SUPABASE_SYNC_SESSION_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

const writeStoredSessionsMap = (map: Record<string, SupabaseSyncAuthSession>) => {
    try {
        if (typeof localStorage === 'undefined') return;
        if (Object.keys(map).length === 0) {
            localStorage.removeItem(SUPABASE_SYNC_SESSION_STORAGE_KEY);
        } else {
            localStorage.setItem(SUPABASE_SYNC_SESSION_STORAGE_KEY, JSON.stringify(map));
        }
    } catch {
        // ignore storage quota errors
    }
};

export const getSupabaseSyncSession = (supabaseUrl?: string | null): SupabaseSyncAuthSession | null => {
    const base = extractSupabaseBaseUrl(supabaseUrl);
    if (!base) return null;
    const mem = memorySessions.get(base);
    if (mem && mem.accessToken) return mem;
    const stored = readStoredSessionsMap()[base];
    if (stored && stored.accessToken) {
        memorySessions.set(base, stored);
        return stored;
    }
    return null;
};

export const saveSupabaseSyncSession = (session: SupabaseSyncAuthSession): void => {
    const base = extractSupabaseBaseUrl(session.baseUrl);
    if (!base) return;
    const normalized: SupabaseSyncAuthSession = { ...session, baseUrl: base };
    memorySessions.set(base, normalized);
    const map = readStoredSessionsMap();
    map[base] = normalized;
    writeStoredSessionsMap(map);
    emitSessionChanged();
};

export const clearSupabaseSyncSession = (supabaseUrl?: string | null): void => {
    if (!supabaseUrl) {
        memorySessions.clear();
        writeStoredSessionsMap({});
        emitSessionChanged();
        return;
    }
    const base = extractSupabaseBaseUrl(supabaseUrl);
    if (base) {
        memorySessions.delete(base);
        const map = readStoredSessionsMap();
        delete map[base];
        writeStoredSessionsMap(map);
    }
    emitSessionChanged();
};

const sessionFromAuthResponse = (
    base: string,
    body: any,
    fallbackEmail: string = '',
    provider: SupabaseSyncAuthSession['provider'] = 'password'
): SupabaseSyncAuthSession => {
    const accessToken = String(body?.access_token || '').trim();
    if (!isSupabaseJwtToken(accessToken)) {
        throw new Error('Respons autentikasi Supabase tidak menyertakan access token JWT yang valid.');
    }
    const payload = decodeJwtPayloadUnsafe(accessToken);
    const userId = String(body?.user?.id || payload?.sub || '').trim();
    if (!userId) {
        throw new Error('ID pengguna Supabase (sub) tidak ditemukan pada token sesi.');
    }
    const email = String(body?.user?.email || payload?.email || fallbackEmail || '').trim();
    const displayName = String(
        body?.user?.user_metadata?.full_name ||
            body?.user?.user_metadata?.name ||
            email.split('@')[0] ||
            userId
    ).trim();
    const expiresInSec = typeof body?.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600;

    return {
        baseUrl: base,
        userId,
        email,
        displayName,
        accessToken,
        refreshToken: String(body?.refresh_token || '').trim(),
        expiresAt: Date.now() + expiresInSec * 1000,
        provider,
    };
};

export const signInSupabaseSyncWithPassword = async (
    params: {
        supabaseUrl: string;
        anonKey: string;
        email: string;
        password: string;
    },
    fetchFn: typeof fetch = fetch.bind(globalThis)
): Promise<SupabaseSyncAuthSession> => {
    const base = extractSupabaseBaseUrl(params.supabaseUrl);
    if (!base) throw new Error('URL Project Supabase belum valid.');
    const key = assertValidSupabasePublicKey(params.anonKey);
    const email = String(params.email || '').trim();
    const password = String(params.password || '');
    if (!email || !password) {
        throw new Error('Email dan kata sandi Supabase wajib diisi.');
    }

    const sdk = createSupabaseSyncSdkClient({ supabaseUrl: base, anonKey: key, fetchFn });
    const { data, error } = await sdk.auth.signInWithPassword({ email, password });
    if (error || !data.session || !isSupabaseJwtToken(data.session.access_token)) {
        const msg = error?.message || 'Respons autentikasi tidak menyertakan access token JWT yang valid.';
        throw new Error(`Login Supabase gagal: ${msg}`);
    }

    const session = sessionFromAuthResponse(
        base,
        {
            access_token: data.session.access_token,
            refresh_token: data.session.refresh_token,
            expires_in: data.session.expires_in,
            user: data.user || data.session.user,
        },
        email,
        'password'
    );
    saveSupabaseSyncSession(session);
    return session;
};

export const signUpSupabaseSyncWithPassword = async (
    params: {
        supabaseUrl: string;
        anonKey: string;
        email: string;
        password: string;
        fullName?: string;
    },
    fetchFn: typeof fetch = fetch.bind(globalThis)
): Promise<{ session: SupabaseSyncAuthSession | null; needsEmailConfirmation: boolean }> => {
    const base = extractSupabaseBaseUrl(params.supabaseUrl);
    if (!base) throw new Error('URL Project Supabase belum valid.');
    const key = assertValidSupabasePublicKey(params.anonKey);
    const email = String(params.email || '').trim();
    const password = String(params.password || '');
    if (!email || password.length < 6) {
        throw new Error('Email dan kata sandi minimal 6 karakter wajib diisi.');
    }

    const sdk = createSupabaseSyncSdkClient({ supabaseUrl: base, anonKey: key, fetchFn });
    const { data, error } = await sdk.auth.signUp({
        email,
        password,
        ...(params.fullName?.trim() ? { options: { data: { full_name: params.fullName.trim() } } } : {}),
    });
    if (error) {
        throw new Error(`Pendaftaran akun Supabase gagal: ${error.message}`);
    }

    if (data.session && isSupabaseJwtToken(data.session.access_token)) {
        const session = sessionFromAuthResponse(
            base,
            {
                access_token: data.session.access_token,
                refresh_token: data.session.refresh_token,
                expires_in: data.session.expires_in,
                user: data.user || data.session.user,
            },
            email,
            'password'
        );
        saveSupabaseSyncSession(session);
        return { session, needsEmailConfirmation: false };
    }

    return { session: null, needsEmailConfirmation: true };
};

const toBase64Url = (bytes: Uint8Array): string => {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

export const createPkceChallengePair = async (): Promise<{ verifier: string; challenge: string }> => {
    const randomBytes = new Uint8Array(32);
    crypto.getRandomValues(randomBytes);
    const verifier = toBase64Url(randomBytes);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = toBase64Url(new Uint8Array(digest));
    return { verifier, challenge };
};

export const buildSupabaseGoogleOAuthUrl = async (params: {
    supabaseUrl: string;
    redirectTo?: string;
}): Promise<string> => {
    const base = extractSupabaseBaseUrl(params.supabaseUrl);
    if (!base) throw new Error('URL Project Supabase belum valid.');
    const redirectTo =
        params.redirectTo ||
        (typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '');

    const { verifier, challenge } = await createPkceChallengePair();
    try {
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(
                SUPABASE_PKCE_STORAGE_KEY,
                JSON.stringify({
                    baseUrl: base,
                    verifier,
                    createdAt: Date.now(),
                })
            );
        }
    } catch {
        // ignore storage restrictions
    }

    const qs = new URLSearchParams({
        provider: 'google',
        redirect_to: redirectTo,
        code_challenge: challenge,
        code_challenge_method: 's256',
    });
    return `${base}/auth/v1/authorize?${qs.toString()}`;
};

export const completeSupabaseOAuthCallbackIfPresent = async (
    params: { supabaseUrl: string; anonKey: string },
    fetchFn: typeof fetch = fetch.bind(globalThis)
): Promise<SupabaseSyncAuthSession | null> => {
    if (typeof window === 'undefined') return null;
    const base = extractSupabaseBaseUrl(params.supabaseUrl);
    if (!base || !params.anonKey?.trim()) return null;

    const searchParams = new URLSearchParams(window.location.search || '');
    const authCode = searchParams.get('code');

    // Mode PKCE (?code=...)
    if (authCode) {
        let pkceRaw: string | null = null;
        try {
            pkceRaw = sessionStorage.getItem(SUPABASE_PKCE_STORAGE_KEY);
        } catch {
            pkceRaw = null;
        }
        if (pkceRaw) {
            try {
                const pkce = JSON.parse(pkceRaw);
                if (pkce?.baseUrl === base && pkce?.verifier) {
                    const key = assertValidSupabasePublicKey(params.anonKey);
                    const res = await fetchFn(`${base}/auth/v1/token?grant_type=pkce`, {
                        method: 'POST',
                        headers: buildSupabaseHeaders(key, undefined, { 'Content-Type': 'application/json' }),
                        body: JSON.stringify({
                            auth_code: authCode,
                            code_verifier: pkce.verifier,
                        }),
                    });
                    const body = await res.json().catch(() => null);
                    try {
                        sessionStorage.removeItem(SUPABASE_PKCE_STORAGE_KEY);
                    } catch {}
                    try {
                        searchParams.delete('code');
                        const nextQs = searchParams.toString();
                        const cleanUrl = `${window.location.pathname}${nextQs ? `?${nextQs}` : ''}${window.location.hash || ''}`;
                        window.history.replaceState({}, document.title, cleanUrl);
                    } catch {}

                    if (!res.ok || !body || !isSupabaseJwtToken(body.access_token)) {
                        const msg = body?.error_description || body?.msg || body?.error || `HTTP ${res.status}`;
                        throw new Error(`Penukaran kode OAuth Google Supabase gagal: ${msg}`);
                    }
                    const session = sessionFromAuthResponse(base, body, '', 'google');
                    saveSupabaseSyncSession(session);
                    return session;
                }
            } catch (err) {
                throw err;
            }
        }
    }

    // Fallback Implicit hash (#access_token=...)
    const hashStr = String(window.location.hash || '').replace(/^#/, '');
    if (hashStr.includes('access_token=')) {
        const hashParams = new URLSearchParams(hashStr);
        const accessToken = hashParams.get('access_token') || '';
        if (isSupabaseJwtToken(accessToken)) {
            const refreshToken = hashParams.get('refresh_token') || '';
            const expiresIn = Number(hashParams.get('expires_in') || '3600');
            const session = sessionFromAuthResponse(
                base,
                {
                    access_token: accessToken,
                    refresh_token: refreshToken,
                    expires_in: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600,
                },
                '',
                'google'
            );
            saveSupabaseSyncSession(session);
            try {
                window.history.replaceState(
                    {},
                    document.title,
                    `${window.location.pathname}${window.location.search || ''}`
                );
            } catch {}
            return session;
        }
    }

    return null;
};

export const ensureValidSupabaseSyncToken = async (
    supabaseUrl: string,
    anonKey: string,
    fetchFn: typeof fetch = fetch.bind(globalThis)
): Promise<string | null> => {
    const base = extractSupabaseBaseUrl(supabaseUrl);
    if (!base) return null;
    const key = assertValidSupabasePublicKey(anonKey);
    const session = getSupabaseSyncSession(base);
    if (!session) return null;

    if (isSupabaseJwtToken(session.accessToken) && session.expiresAt > Date.now() + 30_000) {
        return session.accessToken;
    }

    if (!session.refreshToken) {
        clearSupabaseSyncSession(base);
        return null;
    }

    try {
        const sdk = createSupabaseSyncSdkClient({ supabaseUrl: base, anonKey: key, fetchFn });
        const { data, error } = await sdk.auth.refreshSession({ refresh_token: session.refreshToken });
        if (error || !data.session || !isSupabaseJwtToken(data.session.access_token)) {
            clearSupabaseSyncSession(base);
            return null;
        }
        const refreshed = sessionFromAuthResponse(
            base,
            {
                access_token: data.session.access_token,
                refresh_token: data.session.refresh_token,
                expires_in: data.session.expires_in,
                user: data.user || data.session.user,
            },
            session.email,
            session.provider || 'password'
        );
        saveSupabaseSyncSession(refreshed);
        return refreshed.accessToken;
    } catch {
        return isSupabaseJwtToken(session.accessToken) ? session.accessToken : null;
    }
};

export const signOutSupabaseSync = async (
    supabaseUrl: string,
    anonKey?: string,
    fetchFn: typeof fetch = fetch.bind(globalThis)
): Promise<void> => {
    const base = extractSupabaseBaseUrl(supabaseUrl);
    const session = getSupabaseSyncSession(base);
    if (base && anonKey && !isSupabaseSecretKey(anonKey) && session?.accessToken) {
        try {
            await fetchFn(`${base}/auth/v1/logout`, {
                method: 'POST',
                headers: buildSupabaseHeaders(anonKey, session.accessToken, { 'Content-Type': 'application/json' }),
            });
        } catch {
            // abaikan kegagalan logout jaringan
        }
    }
    clearSupabaseSyncSession(base);
};

// Kompatibilitas API & instansi SDK resmi `@supabase/supabase-js`
export const isSupabaseConfigured = (config?: { supabaseUrl?: string; supabaseAnonKey?: string } | null): boolean => {
    const base = extractSupabaseBaseUrl(config?.supabaseUrl);
    const key = String(config?.supabaseAnonKey || '').trim();
    return Boolean(base && key && !isSupabaseSecretKey(key));
};

export const getSupabaseClient = (config?: { supabaseUrl?: string; supabaseAnonKey?: string } | null): SupabaseClient | null => {
    if (!isSupabaseConfigured(config)) return null;
    const baseUrl = extractSupabaseBaseUrl(config!.supabaseUrl);
    const anonKey = String(config!.supabaseAnonKey).trim();
    const sessionToken = getSupabaseSyncSession(baseUrl)?.accessToken;
    return createSupabaseSyncSdkClient({
        supabaseUrl: baseUrl,
        anonKey,
        accessToken: sessionToken,
    });
};
