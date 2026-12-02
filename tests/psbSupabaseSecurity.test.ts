import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
    PSB_SUPABASE_SQL_SETUP,
    CURRENT_PSB_SUPABASE_SCHEMA_VERSION,
    buildSupabaseHeaders,
    buildPsbStandaloneCloudHelperJs,
    probePsbSupabaseSchema,
    clearPsbSupabaseProbeCache,
    signInPsbSupabaseAdmin,
    signOutPsbSupabaseAdmin,
    getPsbSupabaseAdminSession,
    clearPsbSupabaseAdminSession,
    fetchPsbFromCloudWithMeta,
    testPsbCloudConnection,
} from '../services/psbCloudService';

const makeJwt = (label: string) =>
    `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${Buffer.from(JSON.stringify({ role: label })).toString('base64url')}.sig_${label}`;

describe('Fase D — Keamanan Supabase PSB (SQL RLS, Header, Bucket Privat, Sesi Admin)', () => {
    beforeEach(() => {
        clearPsbSupabaseProbeCache();
        clearPsbSupabaseAdminSession();
        vi.restoreAllMocks();
    });

    it('D1: PSB_SUPABASE_SQL_SETUP mengaktifkan RLS ketat, rate limit, schema version v2, dan bucket privat psb-berkas', () => {
        expect(PSB_SUPABASE_SQL_SETUP).toContain('DROP POLICY IF EXISTS "psb_submissions_public_all"');
        expect(PSB_SUPABASE_SQL_SETUP).not.toMatch(/CREATE POLICY\s+"psb_submissions_public_all"/i);

        // Anon hanya boleh INSERT tervalidasi, admin authenticated untuk SELECT/UPDATE/DELETE
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE POLICY "psb_submissions_anon_insert"');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('FOR INSERT');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('pg_column_size(data_json) <= 262144');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE POLICY "psb_submissions_admin_select"');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE POLICY "psb_submissions_admin_update"');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE POLICY "psb_submissions_admin_delete"');

        // Rate limit trigger
        expect(PSB_SUPABASE_SQL_SETUP).toContain('psb_submission_rate_limits');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('enforce_psb_insert_rate_limit');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('trg_psb_submissions_rate_limit');

        // Penanda versi skema
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE OR REPLACE FUNCTION public.psb_schema_version()');
        expect(PSB_SUPABASE_SQL_SETUP).toContain(`'schemaVersion', ${CURRENT_PSB_SUPABASE_SCHEMA_VERSION}`);

        // Bucket privat 5MB + MIME allowlist, tanpa public select/update
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(/VALUES\s*\(\s*'psb-berkas'\s*,\s*'psb-berkas'\s*,\s*false\s*,\s*5242880/i);
        expect(PSB_SUPABASE_SQL_SETUP).toContain("ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']");
        expect(PSB_SUPABASE_SQL_SETUP).toContain('DROP POLICY IF EXISTS "psb_berkas_public_select"');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('DROP POLICY IF EXISTS "psb_berkas_public_update"');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE POLICY "psb_berkas_anon_insert"');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE POLICY "psb_berkas_admin_select"');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE POLICY "psb_berkas_admin_delete"');
    });

    it('D2: buildSupabaseHeaders selalu kirim apikey dan hanya kirim Bearer bila nilai diawali eyJ', () => {
        const legacyAnon = makeJwt('anon');
        const adminJwt = makeJwt('authenticated');
        const publishable = 'sb_publishable_abc123_demo';
        const secretKey = 'sb_secret_xyz999_danger';

        // Publishable key saja -> apikey tanpa Authorization Bearer
        const pubOnly = buildSupabaseHeaders(publishable);
        expect(pubOnly).toEqual({ apikey: publishable });
        expect(pubOnly.Authorization).toBeUndefined();

        // Publishable key + Admin JWT -> apikey + Bearer Admin JWT
        const pubWithAdmin = buildSupabaseHeaders(publishable, adminJwt);
        expect(pubWithAdmin).toEqual({
            apikey: publishable,
            Authorization: `Bearer ${adminJwt}`,
        });

        // Legacy anon JWT tanpa admin JWT -> apikey + Bearer anon JWT
        const legacyOnly = buildSupabaseHeaders(legacyAnon);
        expect(legacyOnly).toEqual({
            apikey: legacyAnon,
            Authorization: `Bearer ${legacyAnon}`,
        });

        // Secret key yang dipaksa masuk bearer tetap TIDAK dikirim sebagai Bearer
        const blockedSecretBearer = buildSupabaseHeaders(publishable, secretKey);
        expect(blockedSecretBearer).toEqual({ apikey: publishable });
        expect(blockedSecretBearer.Authorization).toBeUndefined();
    });

    it('D2: Helper formulir standalone Supabase tidak memakai x-upsert, tidak memakai URL public, dan menghormati sb_publishable_', () => {
        const js = buildPsbStandaloneCloudHelperJs({
            provider: 'supabase',
            endpointObfuscatedExpr: 'atob("aHR0cHM6Ly9kZW1vLnN1cGFiYXNlLmNv")',
            apiKey: 'sb_publishable_test_key_123',
            supabaseBucket: 'psb-berkas',
            tahunAjaranAktif: '2026/2027',
            sheetName: 'Gelombang 1',
            fieldLabelMapJson: '{}',
        });

        expect(js).not.toContain("'x-upsert'");
        expect(js).not.toContain('"x-upsert"');
        expect(js).not.toContain('/storage/v1/object/public/');
        expect(js).toContain('/storage/v1/object/authenticated/');
        expect(js).toContain("if(_SEC_API_KEY.indexOf('eyJ') === 0)");
    });

    it('D3: probePsbSupabaseSchema mendeteksi skema v2 vs legacy, menolak sb_secret_, dan wajib login admin untuk baca data v2', async () => {
        const adminJwt = makeJwt('admin_user');
        const publishable = 'sb_publishable_client_key';
        const ep = 'https://pondokdemo.supabase.co';

        // Tolak sb_secret_ sebelum mengirim request jaringan
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        await expect(
            testPsbCloudConnection({
                endpointUrl: ep,
                backendProvider: 'supabase',
                apiKey: 'sb_secret_forbidden',
            })
        ).rejects.toThrow(/sb_secret_/i);
        expect(fetchSpy).not.toHaveBeenCalled();

        // Probe v2 berhasil tanpa sesi admin -> fetchPsbFromCloudWithMeta wajib menolak karena belum login
        fetchSpy.mockImplementation(async (input: any, init?: any) => {
            const url = String(input);
            if (url.endsWith('/rest/v1/rpc/psb_schema_version')) {
                return new Response(
                    JSON.stringify({ service: 'esantri-psb-supabase', schemaVersion: 2 }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url.endsWith('/auth/v1/token?grant_type=password')) {
                const headers = (init?.headers || {}) as Record<string, string>;
                expect(headers.apikey).toBe(publishable);
                expect(headers.Authorization).toBeUndefined();
                return new Response(
                    JSON.stringify({
                        access_token: adminJwt,
                        refresh_token: 'ref_tok_1',
                        expires_in: 3600,
                        user: { email: 'panitia@pondok.id' },
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url.includes('/rest/v1/psb_submissions')) {
                const headers = (init?.headers || {}) as Record<string, string>;
                expect(headers.apikey).toBe(publishable);
                expect(headers.Authorization).toBe(`Bearer ${adminJwt}`);
                return new Response(
                    JSON.stringify([{ id: 'psb_1', nama_lengkap: 'Ahmad', data_json: { namaLengkap: 'Ahmad' }, created_at: '2026-01-01T00:00:00Z' }]),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            return new Response('Not found', { status: 404 });
        });

        await expect(
            fetchPsbFromCloudWithMeta({
                endpointUrl: ep,
                backendProvider: 'supabase',
                apiKey: publishable,
            })
        ).rejects.toThrow(/Sesi Admin Supabase belum login/i);

        // Login admin lalu tarik data berhasil
        const session = await signInPsbSupabaseAdmin({
            endpointUrl: ep,
            apiKey: publishable,
            email: 'panitia@pondok.id',
            password: 'rahasia-panitia',
        });
        expect(session.email).toBe('panitia@pondok.id');
        expect(getPsbSupabaseAdminSession(ep)?.accessToken).toBe(adminJwt);

        const res = await fetchPsbFromCloudWithMeta({
            endpointUrl: ep,
            backendProvider: 'supabase',
            apiKey: publishable,
        });
        expect(res.isLegacySchema).toBe(false);
        expect(res.scriptVersion).toBe(2);
        expect(res.rows).toHaveLength(1);
        expect(res.rows[0].namaLengkap).toBe('Ahmad');

        await signOutPsbSupabaseAdmin(ep, publishable);
        expect(getPsbSupabaseAdminSession(ep)).toBeNull();
    });

    it('D3: Skema Supabase lama (RPC 404 PGRST202) ditandai isLegacySchema = true dan memberi peringatan', async () => {
        const legacyAnonJwt = makeJwt('legacy_anon');
        const ep = 'https://legacydemo.supabase.co';

        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any) => {
            const url = String(input);
            if (url.endsWith('/rest/v1/rpc/psb_schema_version')) {
                return new Response(
                    JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.psb_schema_version' }),
                    { status: 404, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url.includes('/rest/v1/psb_submissions')) {
                return new Response(JSON.stringify([]), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            return new Response('', { status: 404 });
        });

        const probe = await probePsbSupabaseSchema(ep, legacyAnonJwt);
        expect(probe.isLegacySchema).toBe(true);
        expect(probe.schemaVersion).toBeNull();

        const conn = await testPsbCloudConnection({
            endpointUrl: ep,
            backendProvider: 'supabase',
            apiKey: legacyAnonJwt,
        });
        expect(conn.isLegacySchema).toBe(true);
        expect(conn.message).toMatch(/Skrip SQL Supabase masih versi lama/i);
    });
});
