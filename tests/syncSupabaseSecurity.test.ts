import { beforeAll, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { initialSettings } from '../data/mock';
import { exportSyncRoleMatrix, FIREBASE_SYNC_TABLES, SYNC_EFFECTIVE_ROLES } from '../services/firebaseRolePolicy';
import {
    CURRENT_SYNC_SUPABASE_SCHEMA_VERSION,
    SYNC_SUPABASE_MIGRATION_V1_TO_V2_SQL,
    SYNC_SUPABASE_SQL_SETUP,
} from '../services/syncSupabaseScripts';
import {
    assertValidSupabasePublicKey,
    buildSupabaseHeaders,
    createSupabaseSyncSdkClient,
    getSupabaseClient,
    isSupabaseSecretKey,
} from '../services/supabaseClient';
import {
    SUPABASE_DEFAULT_MAX_RECORD_BYTES,
    SupabaseHttpError,
    SupabaseRecordStoreAdapter,
    type SupabaseWebSocketLike,
} from '../services/syncProviders/supabaseAdapter';
import { decodePairingCode, encodePairingCodeV2 } from '../utils/pairingCodeCodec';
import {
    mergeSettingsPreservingLocalSecrets,
    redactSecretsForAudit,
    sanitizePortalConfigForPublic,
    sanitizeSettingsForExternalSync,
    sanitizeSettingsForPlainBackup,
} from '../utils/secretSanitizer';
import { resolveSupabaseSessionUser } from '../contexts/AuthContext';
import type { CloudSyncConfig, PondokSettings } from '../types';

const makeFakeJwt = (payloadObj: Record<string, any>): string => {
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
    return `${h}.${p}.sig_dummy`;
};

const PUBLISHABLE_KEY = 'sb_publishable_demo_public_key_12345';
const SECRET_KEY = 'sb_secret_forbidden_superadmin_key_999';
const SERVICE_ROLE_JWT = makeFakeJwt({ role: 'service_role', iss: 'supabase' });
const USER_JWT = makeFakeJwt({ sub: '11111111-1111-4111-8111-111111111111', email: 'admin@pondok.id', role: 'authenticated' });
const SB_URL = 'https://contohpondok.supabase.co';

describe('Fase S: Audit Keamanan SQL Supabase, Klien Auth, Sanitizer & Adapter', () => {
    beforeAll(() => {
        if (!globalThis.crypto?.subtle) {
            Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
        }
    });

    describe('1. Audit Statis Skema SQL SYNC_SUPABASE_SQL_SETUP', () => {
        it('Setiap tabel public.esantri_* mengaktifkan RLS dan mencabut penuh akses anon', () => {
            const tables = ['esantri_tenant_seq', 'esantri_records', 'esantri_members', 'esantri_invites'];
            for (const tbl of tables) {
                expect(SYNC_SUPABASE_SQL_SETUP).toMatch(
                    new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`, 'i')
                );
                expect(SYNC_SUPABASE_SQL_SETUP).toMatch(
                    new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY`, 'i')
                );
                expect(SYNC_SUPABASE_SQL_SETUP).toMatch(
                    new RegExp(`REVOKE ALL ON TABLE public\\.${tbl} FROM PUBLIC, anon`, 'i')
                );
            }
        });

        it('Melarang policy permisif bermodal auth.role() = authenticated tanpa cek esantri_members', () => {
            expect(SYNC_SUPABASE_SQL_SETUP).not.toMatch(/auth\.role\(\)\s*=\s*'authenticated'/i);
            expect(SYNC_SUPABASE_SQL_SETUP).not.toMatch(/TO\s+anon\s+USING\s*\(\s*true\s*\)/i);
        });

        it('Setiap fungsi SECURITY DEFINER menetapkan search_path aman dan mencabut PUBLIC, anon', () => {
            const sqlNoComments = SYNC_SUPABASE_SQL_SETUP.replace(/^\s*--.*$/gm, '');
            const definerMatches = sqlNoComments.match(/SECURITY DEFINER[\s\S]{0,120}/g) || [];
            expect(definerMatches.length).toBeGreaterThanOrEqual(10);
            for (const snippet of definerMatches) {
                expect(snippet).toMatch(/SET search_path = public, pg_temp/);
            }
            const rpcNames = [
                'sync_bootstrap_tenant',
                'sync_whoami',
                'sync_list_members',
                'sync_update_member_role',
                'sync_revoke_member',
                'sync_create_invite',
                'sync_accept_invite',
                'sync_cleanup_invites',
                'sync_pull_changes',
                'sync_upsert_batch',
            ];
            for (const fn of rpcNames) {
                expect(SYNC_SUPABASE_SQL_SETUP).toMatch(
                    new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}[\\s\\S]*?FROM PUBLIC, anon`, 'i')
                );
            }
        });

        it('Matriks peran tertanam di fungsi esantri_role_matrix() 100% identik dengan exportSyncRoleMatrix()', () => {
            const match = SYNC_SUPABASE_SQL_SETUP.match(
                /CREATE OR REPLACE FUNCTION public\.esantri_role_matrix\(\)[\s\S]*?SELECT\s+'(\{[\s\S]*?\})'::jsonb;/
            );
            expect(match).not.toBeNull();
            const sqlMatrix = JSON.parse(match![1]);
            const canonical = exportSyncRoleMatrix();

            expect(Object.keys(sqlMatrix).sort()).toEqual([...SYNC_EFFECTIVE_ROLES].sort());
            for (const role of SYNC_EFFECTIVE_ROLES) {
                expect(Object.keys(sqlMatrix[role]).sort()).toEqual([...FIREBASE_SYNC_TABLES].sort());
                for (const tbl of FIREBASE_SYNC_TABLES) {
                    expect(sqlMatrix[role][tbl]).toEqual(canonical.roles[role][tbl]);
                }
            }
            expect(sqlMatrix).toEqual(canonical.roles);
        });

        it('Memakai generator sekuens terkunci FOR UPDATE, batas undangan <= 24 jam, dan batas payload trigger 900 KB', () => {
            expect(SYNC_SUPABASE_SQL_SETUP).toMatch(/SELECT last_seq INTO v_seq[\s\S]*?FROM public\.esantri_tenant_seq[\s\S]*?FOR UPDATE/);
            expect(SYNC_SUPABASE_SQL_SETUP).toMatch(/LEAST\(GREATEST\(COALESCE\(p_ttl_hours, 24\), 1\), 24\)/);
            expect(SYNC_SUPABASE_SQL_SETUP).toMatch(/WHERE token_hash = v_hash[\s\S]*?AND used_at IS NULL[\s\S]*?AND expires_at > NOW\(\)/);
            expect(SYNC_SUPABASE_SQL_SETUP).toMatch(/900000/);
            expect(SYNC_SUPABASE_SQL_SETUP).toMatch(new RegExp(`'schemaVersion',\\s*${CURRENT_SYNC_SUPABASE_SCHEMA_VERSION}`));
        });

        it('Mengamankan bootstrap tenant dengan allowlist esantri_tenant_owners (v2) dan membatasi kuota tenant', () => {
            expect(CURRENT_SYNC_SUPABASE_SCHEMA_VERSION).toBe(2);
            expect(SYNC_SUPABASE_SQL_SETUP).toMatch(/CREATE TABLE IF NOT EXISTS public\.esantri_tenant_owners/);
            expect(SYNC_SUPABASE_SQL_SETUP).toMatch(/ALTER TABLE public\.esantri_tenant_owners ENABLE ROW LEVEL SECURITY/);
            expect(SYNC_SUPABASE_SQL_SETUP).toMatch(/REVOKE ALL ON TABLE public\.esantri_tenant_owners FROM PUBLIC, anon, authenticated/);
            expect(SYNC_SUPABASE_SQL_SETUP).toMatch(/NOT_ALLOWED_TO_CREATE_TENANT/);
            expect(SYNC_SUPABASE_SQL_SETUP).toMatch(/LIMIT_EXCEEDED: Jumlah undangan aktif/);
        });

        it('Skrip migrasi v1->v2 idempoten, memuat allowlist, backfill owner/admin yang ada, dan menaikkan versi skema', () => {
            expect(SYNC_SUPABASE_MIGRATION_V1_TO_V2_SQL).toContain('public.esantri_tenant_owners');
            expect(SYNC_SUPABASE_MIGRATION_V1_TO_V2_SQL).toContain('NOT_ALLOWED_TO_CREATE_TENANT');
            expect(SYNC_SUPABASE_MIGRATION_V1_TO_V2_SQL).toContain("'schemaVersion', 2");
            expect(SYNC_SUPABASE_MIGRATION_V1_TO_V2_SQL).toContain("FROM public.esantri_members m\nWHERE m.role IN ('owner', 'admin')");
            expect(SYNC_SUPABASE_MIGRATION_V1_TO_V2_SQL).toMatch(/LIMIT_EXCEEDED/);
        });
    });

    describe('2. Validasi Key Browser, Header Auth, & Pencegahan Kebocoran Kunci', () => {
        it('Menolak sb_secret_ dan JWT service_role secara keras di browser', () => {
            expect(isSupabaseSecretKey(SECRET_KEY)).toBe(true);
            expect(isSupabaseSecretKey(SERVICE_ROLE_JWT)).toBe(true);
            expect(isSupabaseSecretKey(PUBLISHABLE_KEY)).toBe(false);
            expect(isSupabaseSecretKey(USER_JWT)).toBe(false);

            expect(() => assertValidSupabasePublicKey(SECRET_KEY)).toThrow(/Dilarang/i);
            expect(() => assertValidSupabasePublicKey(SERVICE_ROLE_JWT)).toThrow(/Dilarang/i);
            expect(assertValidSupabasePublicKey(PUBLISHABLE_KEY)).toBe(PUBLISHABLE_KEY);
        });

        it('sb_publishable_ HANYA dikirim di header apikey (tidak di Authorization Bearer); hanya JWT dikirim sebagai Bearer', async () => {
            const anonHeaders = buildSupabaseHeaders(PUBLISHABLE_KEY);
            expect(anonHeaders['apikey']).toBe(PUBLISHABLE_KEY);
            expect(anonHeaders['Authorization']).toBeUndefined();

            const authedHeaders = buildSupabaseHeaders(PUBLISHABLE_KEY, USER_JWT);
            expect(authedHeaders['apikey']).toBe(PUBLISHABLE_KEY);
            expect(authedHeaders['Authorization']).toBe(`Bearer ${USER_JWT}`);

            expect(() => buildSupabaseHeaders(SECRET_KEY, USER_JWT)).toThrow();
            expect(() => buildSupabaseHeaders(PUBLISHABLE_KEY, SERVICE_ROLE_JWT)).toThrow();

            // Pastikan wrapper fetch SDK @supabase/supabase-js juga menghapus Bearer sb_publishable_* dan menolak secret key
            const seenHeaders: Array<Record<string, string>> = [];
            const sdk = createSupabaseSyncSdkClient({
                supabaseUrl: SB_URL,
                anonKey: PUBLISHABLE_KEY,
                fetchFn: (async (_url: RequestInfo | URL, init?: RequestInit) => {
                    const h = new Headers(init?.headers || {});
                    seenHeaders.push(Object.fromEntries(h.entries()));
                    return new Response(
                        JSON.stringify({ service: 'esantri-sync-supabase', schemaVersion: 1, serverTime: Date.now() }),
                        { status: 200, headers: { 'content-type': 'application/json' } }
                    );
                }) as typeof fetch,
            });
            await sdk.rpc('sync_schema_version');
            expect(seenHeaders[0]?.apikey).toBe(PUBLISHABLE_KEY);
            expect(seenHeaders[0]?.authorization).toBeUndefined();

            expect(() => createSupabaseSyncSdkClient({ supabaseUrl: SB_URL, anonKey: SECRET_KEY })).toThrow(/Dilarang/i);
            const liveClient = getSupabaseClient({ supabaseUrl: SB_URL, supabaseAnonKey: PUBLISHABLE_KEY });
            expect(liveClient).not.toBeNull();
            expect(typeof liveClient?.rpc).toBe('function');
            expect(typeof liveClient?.channel).toBe('function');
        });

        it('sanitizeSettingsForPlainBackup, sanitizeSettingsForExternalSync, dan redactSecretsForAudit menyaring supabaseAnonKey; Portal tetap kompatibel', async () => {
            const sampleSettings: PondokSettings = {
                ...initialSettings,
                namaPonpes: 'Ponpes Uji Supabase',
                cloudSyncConfig: {
                    provider: 'supabase',
                    syncModel: 'realtime',
                    supabaseUrl: SB_URL,
                    supabaseAnonKey: PUBLISHABLE_KEY,
                    supabasePairedTenantId: 'pondok-a',
                    supabaseMemberRole: 'owner',
                    supabaseMemberLabel: 'Laptop Pusat',
                },
                portalConfig: {
                    ...initialSettings.portalConfig!,
                    enabled: true,
                    theme: initialSettings.portalConfig?.theme ?? 'teal',
                    provider: 'supabase',
                    supabaseUrl: SB_URL,
                    supabaseAnonKey: PUBLISHABLE_KEY,
                    supabaseTable: 'portal_wali',
                },
            };

            const plainBackup = sanitizeSettingsForPlainBackup(sampleSettings);
            expect(plainBackup.cloudSyncConfig.supabaseAnonKey).toBeUndefined();
            expect(plainBackup.cloudSyncConfig.supabaseUrl).toBe(SB_URL);

            const externalSync = sanitizeSettingsForExternalSync(sampleSettings);
            expect(externalSync.cloudSyncConfig).toBeUndefined();

            const redactedAudit = redactSecretsForAudit({ newData: sampleSettings });
            expect(redactedAudit.newData.cloudSyncConfig.supabaseAnonKey).toBe('[REDACTED]');

            const portalPublic = sanitizePortalConfigForPublic(sampleSettings.portalConfig);
            expect(portalPublic?.supabaseAnonKey).toBe(PUBLISHABLE_KEY);

            // Merge backup polos mempertahankan kunci lokal yang sudah tersimpan
            const merged = mergeSettingsPreservingLocalSecrets(plainBackup, sampleSettings);
            expect(merged.cloudSyncConfig.supabaseAnonKey).toBe(PUBLISHABLE_KEY);
            expect(merged.cloudSyncConfig.supabasePairedTenantId).toBe('pondok-a');

            // Kode pairing v2 hanya membawa token undangan sekali pakai + publik key, bukan session token admin
            const v2 = await encodePairingCodeV2(
                {
                    p: 'supabase',
                    u: SB_URL,
                    k: PUBLISHABLE_KEY,
                    t: 'pondok-a',
                    i: 'sb_inv_onetime_token_123',
                    r: 'staff',
                    l: 'Bendahara',
                },
                'rahasia-123'
            );
            const decoded = await decodePairingCode<any>(v2, 'rahasia-123');
            expect(decoded.payload.accessToken).toBeUndefined();
            expect(decoded.payload.refreshToken).toBeUndefined();
            expect(decoded.payload.i).toBe('sb_inv_onetime_token_123');
        });
    });

    describe('3. SupabaseRecordStoreAdapter (Schema Check, 401 Revoke, 900 KB Guard, Phoenix WS)', () => {
        it('checkSchemaVersion mendeteksi skema terbaru, versi lama, dan fungsi RPC hilang (PGRST202)', async () => {
            const okAdapter = new SupabaseRecordStoreAdapter({
                supabaseUrl: SB_URL,
                anonKey: PUBLISHABLE_KEY,
                accessToken: USER_JWT,
                fetchFn: vi.fn(async () =>
                    new Response(
                        JSON.stringify({
                            service: 'esantri-sync-supabase',
                            schemaVersion: CURRENT_SYNC_SUPABASE_SCHEMA_VERSION,
                            protocolVersion: 1,
                        }),
                        { status: 200 }
                    )
                ) as any,
            });
            const okRes = await okAdapter.checkSchemaVersion();
            expect(okRes.isOutdated).toBe(false);
            expect(okRes.schemaVersion).toBe(CURRENT_SYNC_SUPABASE_SCHEMA_VERSION);

            const missingAdapter = new SupabaseRecordStoreAdapter({
                supabaseUrl: SB_URL,
                anonKey: PUBLISHABLE_KEY,
                accessToken: USER_JWT,
                fetchFn: vi.fn(async () =>
                    new Response(
                        JSON.stringify({
                            code: 'PGRST202',
                            message: 'Could not find the function public.sync_schema_version in the schema cache',
                        }),
                        { status: 404 }
                    )
                ) as any,
            });
            const missRes = await missingAdapter.checkSchemaVersion();
            expect(missRes.isOutdated).toBe(true);
            expect(missRes.schemaVersion).toBeNull();
        });

        it('Anggota yang dicabut mendapat SupabaseHttpError status 401 UNAUTHORIZED', async () => {
            const revokedAdapter = new SupabaseRecordStoreAdapter({
                supabaseUrl: SB_URL,
                anonKey: PUBLISHABLE_KEY,
                accessToken: USER_JWT,
                fetchFn: vi.fn(async () =>
                    new Response(
                        JSON.stringify({
                            message: 'UNAUTHORIZED: Pengguna bukan anggota tenant atau akses telah dicabut',
                        }),
                        { status: 400 }
                    )
                ) as any,
            });

            await expect(revokedAdapter.whoami()).rejects.toMatchObject({
                name: 'SupabaseHttpError',
                status: 401,
                code: 'UNAUTHORIZED',
            });
        });

        it('pushBatch menolak rekaman > 900 KB dengan error eksplisit sebelum mengirim request besar', async () => {
            const fetchSpy = vi.fn();
            const adapter = new SupabaseRecordStoreAdapter({
                supabaseUrl: SB_URL,
                anonKey: PUBLISHABLE_KEY,
                accessToken: USER_JWT,
                fetchFn: fetchSpy as any,
            });

            const huge = 'X'.repeat(SUPABASE_DEFAULT_MAX_RECORD_BYTES + 1000);
            const res = await adapter.pushBatch([
                {
                    table: 'santri',
                    id: 99,
                    data: { id: 99, namaLengkap: huge },
                    deleted: false,
                    lastModified: 1000,
                },
            ]);
            expect(res[0].status).toBe('rejected');
            if (res[0].status === 'rejected') {
                expect(res[0].reason).toBe('validation_error');
            }
            expect(fetchSpy).not.toHaveBeenCalled();
        });

        it('Phoenix WebSocket subscribe mengirim phx_join, access_token, dan memicu onChanges saat postgres_changes masuk', async () => {
            const sentFrames: any[] = [];
            let activeWs: SupabaseWebSocketLike | null = null;
            const adapter = new SupabaseRecordStoreAdapter({
                supabaseUrl: SB_URL,
                anonKey: PUBLISHABLE_KEY,
                tenantId: 'pondok-a',
                accessToken: USER_JWT,
                webSocketFactory: (url) => {
                    expect(url).toContain('wss://contohpondok.supabase.co/realtime/v1/websocket');
                    expect(url).toContain(`apikey=${encodeURIComponent(PUBLISHABLE_KEY)}`);
                    const sock: SupabaseWebSocketLike = {
                        readyState: 1,
                        onopen: null,
                        onmessage: null,
                        onerror: null,
                        onclose: null,
                        send: (raw) => sentFrames.push(JSON.parse(raw)),
                        close: () => {
                            sock.readyState = 3;
                        },
                    };
                    activeWs = sock;
                    return sock;
                },
            });

            const received: any[] = [];
            const unsub = adapter.subscribe((ev) => received.push(ev));
            await Promise.resolve();
            await Promise.resolve();
            expect(activeWs).not.toBeNull();
            activeWs!.onopen?.({});

            expect(sentFrames.some((f) => f.event === 'phx_join')).toBe(true);
            expect(sentFrames.some((f) => f.event === 'phx_join' && f.payload?.access_token === USER_JWT)).toBe(true);

            activeWs!.onmessage?.({
                data: JSON.stringify({
                    topic: 'realtime:public:esantri_records:pondok-a',
                    event: 'postgres_changes',
                    payload: {
                        data: {
                            type: 'UPDATE',
                            table: 'esantri_records',
                            record: { tenant_id: 'pondok-a', server_seq: 42 },
                        },
                    },
                    ref: null,
                }),
            });

            expect(received).toHaveLength(1);
            expect(received[0].cursor).toBe(42);
            unsub();
        });
    });

    describe('4. Keputusan D5 AuthContext: resolveSupabaseSessionUser', () => {
        const cfg: CloudSyncConfig = {
            provider: 'supabase',
            syncModel: 'realtime',
            supabaseUrl: SB_URL,
            supabaseAnonKey: PUBLISHABLE_KEY,
            supabasePairedTenantId: 'pondok-a',
        };
        const baseSession = {
            userId: -123,
            username: 'bendahara',
            sessionVersion: 2,
            issuedAt: '2026-05-01T00:00:00.000Z',
            authSource: 'remote_role' as const,
            remoteProvider: 'supabase' as const,
            remoteMemberId: 'uid-staff-1',
            remoteTenantId: 'pondok-a',
            firebaseRole: 'staff' as const,
            fullName: 'Bendahara',
        };

        it('Menunggu selama boot jika belum selesai verifikasi whoami', () => {
            const scopeKey = 'https://contohpondok.supabase.co|pondok-a|uid-staff-1|uid-staff-1';
            const out = resolveSupabaseSessionUser({
                storedSession: baseSession,
                cloudSyncConfig: cfg,
                verifyState: { key: scopeKey, status: 'verifying' },
                currentScopeKey: scopeKey,
                hasActiveSupabaseSession: true,
                runtimeRevoked: false,
                isBootReady: false,
            });
            expect(out.action).toBe('wait');
        });

        it('Membatalkan sesi seketika bila dicabut atau sesi Supabase Auth hilang', () => {
            const scopeKey = 'https://contohpondok.supabase.co|pondok-a|uid-staff-1|uid-staff-1';
            expect(
                resolveSupabaseSessionUser({
                    storedSession: baseSession,
                    cloudSyncConfig: cfg,
                    verifyState: { key: scopeKey, status: 'revoked' },
                    currentScopeKey: scopeKey,
                    hasActiveSupabaseSession: true,
                    runtimeRevoked: false,
                    isBootReady: true,
                }).action
            ).toBe('invalidate');

            expect(
                resolveSupabaseSessionUser({
                    storedSession: baseSession,
                    cloudSyncConfig: cfg,
                    verifyState: { key: scopeKey, status: 'verified' },
                    currentScopeKey: scopeKey,
                    hasActiveSupabaseSession: false,
                    runtimeRevoked: false,
                    isBootReady: true,
                }).action
            ).toBe('invalidate');
        });

        it('Mengizinkan sesi terverifikasi dan menerapkan role terbaru dari server', () => {
            const scopeKey = 'https://contohpondok.supabase.co|pondok-a|uid-staff-1|uid-staff-1';
            const out = resolveSupabaseSessionUser({
                storedSession: baseSession,
                cloudSyncConfig: cfg,
                verifyState: {
                    key: scopeKey,
                    status: 'verified',
                    who: {
                        isOwner: false,
                        userId: 'uid-staff-1',
                        email: 'bendahara@pondok.id',
                        role: 'admin',
                        label: 'Bendahara Senior',
                        tenantId: 'pondok-a',
                        serverTime: Date.now(),
                    },
                },
                currentScopeKey: scopeKey,
                hasActiveSupabaseSession: true,
                runtimeRevoked: false,
                isBootReady: true,
            });
            expect(out.action).toBe('allow');
            if (out.action === 'allow') {
                expect(out.resolvedRole).toBe('admin');
                expect(out.user.role).toBe('admin');
                expect(out.shouldUpdateSession).toBe(true);
            }
        });
    });
});
