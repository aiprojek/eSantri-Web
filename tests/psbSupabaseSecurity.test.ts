import fs from 'fs';
import path from 'path';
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

    it('D1: PSB_SUPABASE_SQL_SETUP v3 memeriksa daftar psb_admins via is_psb_admin(), tanpa auth.role() = authenticated, dan bucket privat psb-berkas', () => {
        expect(CURRENT_PSB_SUPABASE_SCHEMA_VERSION).toBe(3);
        expect(PSB_SUPABASE_SQL_SETUP).toContain('PERINGATAN MIGRASI (v3)');
        expect(PSB_SUPABASE_SQL_SETUP).toContain("insert into public.psb_admins (user_id, email)");

        // Tidak boleh tersisa auth.role() = 'authenticated' pada policy admin
        expect(PSB_SUPABASE_SQL_SETUP).not.toContain("auth.role() = 'authenticated'");
        expect(PSB_SUPABASE_SQL_SETUP).toContain('DROP POLICY IF EXISTS "psb_submissions_public_all"');
        expect(PSB_SUPABASE_SQL_SETUP).not.toMatch(/CREATE POLICY\s+"psb_submissions_public_all"/i);

        // Tabel daftar admin psb_admins terkunci (RLS aktif tanpa policy, REVOKE dari PUBLIC/anon/authenticated)
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE TABLE IF NOT EXISTS public.psb_admins');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('ALTER TABLE public.psb_admins ENABLE ROW LEVEL SECURITY;');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('REVOKE ALL ON TABLE public.psb_admins FROM PUBLIC, anon, authenticated;');
        expect(PSB_SUPABASE_SQL_SETUP).not.toMatch(/CREATE POLICY[\s\S]*?ON\s+public\.psb_admins/i);

        // Fungsi helper SECURITY DEFINER + fixed search_path + hak eksekusi hanya authenticated
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(
            /CREATE OR REPLACE FUNCTION public\.is_psb_admin\(\)[\s\S]*?RETURNS boolean[\s\S]*?LANGUAGE sql[\s\S]*?SECURITY DEFINER[\s\S]*?STABLE[\s\S]*?SET search_path = public/i
        );
        expect(PSB_SUPABASE_SQL_SETUP).toContain('REVOKE ALL ON FUNCTION public.is_psb_admin() FROM PUBLIC, anon;');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('GRANT EXECUTE ON FUNCTION public.is_psb_admin() TO authenticated;');
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(
            /CREATE OR REPLACE FUNCTION public\.psb_is_admin_session\(\)[\s\S]*?RETURNS boolean[\s\S]*?SECURITY DEFINER[\s\S]*?SET search_path = public/i
        );
        expect(PSB_SUPABASE_SQL_SETUP).toContain('REVOKE ALL ON FUNCTION public.psb_is_admin_session() FROM PUBLIC, anon;');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('GRANT EXECUTE ON FUNCTION public.psb_is_admin_session() TO authenticated;');

        // Anon hanya boleh INSERT tervalidasi; semua policy SELECT/UPDATE/DELETE memakai public.is_psb_admin()
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE POLICY "psb_submissions_anon_insert"');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('pg_column_size(data_json) <= 262144');
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(
            /CREATE POLICY "psb_submissions_admin_select"[\s\S]*?FOR SELECT[\s\S]*?TO authenticated[\s\S]*?USING \(public\.is_psb_admin\(\)\)/i
        );
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(
            /CREATE POLICY "psb_submissions_admin_update"[\s\S]*?FOR UPDATE[\s\S]*?TO authenticated[\s\S]*?USING \(public\.is_psb_admin\(\)\)[\s\S]*?WITH CHECK \(public\.is_psb_admin\(\)\)/i
        );
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(
            /CREATE POLICY "psb_submissions_admin_delete"[\s\S]*?FOR DELETE[\s\S]*?TO authenticated[\s\S]*?USING \(public\.is_psb_admin\(\)\)/i
        );

        // Rate limit trigger
        expect(PSB_SUPABASE_SQL_SETUP).toContain('psb_submission_rate_limits');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('enforce_psb_insert_rate_limit');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('trg_psb_submissions_rate_limit');

        // Penanda versi skema v3
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE OR REPLACE FUNCTION public.psb_schema_version()');
        expect(PSB_SUPABASE_SQL_SETUP).toContain(`'schemaVersion', ${CURRENT_PSB_SUPABASE_SCHEMA_VERSION}`);

        // Bucket privat 5MB + MIME allowlist, policy admin storage pakai public.is_psb_admin()
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(/VALUES\s*\(\s*'psb-berkas'\s*,\s*'psb-berkas'\s*,\s*false\s*,\s*5242880/i);
        expect(PSB_SUPABASE_SQL_SETUP).toContain("ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']");
        expect(PSB_SUPABASE_SQL_SETUP).toContain('DROP POLICY IF EXISTS "psb_berkas_public_select"');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('DROP POLICY IF EXISTS "psb_berkas_public_update"');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('CREATE POLICY "psb_berkas_anon_insert"');
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(
            /CREATE POLICY "psb_berkas_admin_select"[\s\S]*?FOR SELECT[\s\S]*?TO authenticated[\s\S]*?USING \(bucket_id = 'psb-berkas' AND public\.is_psb_admin\(\)\)/i
        );
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(
            /CREATE POLICY "psb_berkas_admin_delete"[\s\S]*?FOR DELETE[\s\S]*?TO authenticated[\s\S]*?USING \(bucket_id = 'psb-berkas' AND public\.is_psb_admin\(\)\)/i
        );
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

    it('D3: probePsbSupabaseSchema mendeteksi skema v3, menolak akun non-psb_admins, dan wajib login admin untuk baca data v3', async () => {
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

        // Probe v3 berhasil tanpa sesi admin -> fetchPsbFromCloudWithMeta wajib menolak karena belum login
        fetchSpy.mockImplementation(async (input: any, init?: any) => {
            const url = String(input);
            if (url.endsWith('/rest/v1/rpc/psb_schema_version')) {
                return new Response(
                    JSON.stringify({ service: 'esantri-psb-supabase', schemaVersion: 3 }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url.endsWith('/rest/v1/rpc/psb_is_admin_session')) {
                return new Response('true', { status: 200, headers: { 'Content-Type': 'application/json' } });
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

        // Login admin terdaftar di psb_admins lalu tarik data berhasil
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
        expect(res.scriptVersion).toBe(3);
        expect(res.rows).toHaveLength(1);
        expect(res.rows[0].namaLengkap).toBe('Ahmad');

        await signOutPsbSupabaseAdmin(ep, publishable);
        expect(getPsbSupabaseAdminSession(ep)).toBeNull();
    });

    it('Butir 1: sesi dengan psb_is_admin_session = false ditolak dengan pesan belum terdaftar admin, bukan daftar kosong', async () => {
        const nonAdminJwt = makeJwt('non_admin_user');
        const publishable = 'sb_publishable_client_key';
        const ep = 'https://pondoknonadmin.supabase.co';

        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
            const url = String(input);
            if (url.endsWith('/auth/v1/token?grant_type=password')) {
                return new Response(
                    JSON.stringify({
                        access_token: nonAdminJwt,
                        refresh_token: 'ref_non_admin',
                        expires_in: 3600,
                        user: { email: 'userbiasa@pondok.id' },
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url.endsWith('/rest/v1/rpc/psb_schema_version')) {
                return new Response(
                    JSON.stringify({ service: 'esantri-psb-supabase', schemaVersion: 3 }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url.endsWith('/rest/v1/rpc/psb_is_admin_session')) {
                const headers = (init?.headers || {}) as Record<string, string>;
                expect(headers.Authorization).toBe(`Bearer ${nonAdminJwt}`);
                return new Response('false', { status: 200, headers: { 'Content-Type': 'application/json' } });
            }
            if (url.includes('/rest/v1/psb_submissions')) {
                throw new Error('Tidak boleh mengembalikan daftar kosong dari psb_submissions saat psb_is_admin_session = false');
            }
            return new Response('Not found', { status: 404 });
        });

        await expect(
            signInPsbSupabaseAdmin({
                endpointUrl: ep,
                apiKey: publishable,
                email: 'userbiasa@pondok.id',
                password: 'password-123',
            })
        ).rejects.toThrow(/belum terdaftar sebagai admin PSB di Supabase/i);
        expect(getPsbSupabaseAdminSession(ep)).toBeNull();

        await expect(
            fetchPsbFromCloudWithMeta({
                endpointUrl: ep,
                backendProvider: 'supabase',
                apiKey: publishable,
                adminKey: nonAdminJwt,
            })
        ).rejects.toThrow(/belum terdaftar sebagai admin PSB di Supabase/i);
    });

    it('D3 & Butir 1: Skema Supabase lama (v2 < 3 maupun 404 PGRST202) menandai isLegacySchema = true, tetap baca data, dan memicu banner tegas', async () => {
        const legacyAnonJwt = makeJwt('legacy_anon');
        const epLegacy = 'https://legacydemo.supabase.co';

        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any) => {
            const url = String(input);
            if (url.endsWith('/rest/v1/rpc/psb_schema_version')) {
                return new Response(
                    JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.psb_schema_version' }),
                    { status: 404, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url.includes('/rest/v1/psb_submissions')) {
                return new Response(
                    JSON.stringify([{ id: 'psb_legacy_1', nama_lengkap: 'Santri Legacy', data_json: { namaLengkap: 'Santri Legacy' }, created_at: '2026-01-01T00:00:00Z' }]),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            return new Response('', { status: 404 });
        });

        const probeLegacy = await probePsbSupabaseSchema(epLegacy, legacyAnonJwt);
        expect(probeLegacy.isLegacySchema).toBe(true);
        expect(probeLegacy.schemaVersion).toBeNull();

        const connLegacy = await testPsbCloudConnection({
            endpointUrl: epLegacy,
            backendProvider: 'supabase',
            apiKey: legacyAnonJwt,
        });
        expect(connLegacy.isLegacySchema).toBe(true);
        expect(connLegacy.message).toMatch(/Skrip SQL Supabase masih versi lama/i);
        expect(connLegacy.message).toContain('Policy admin Supabase Anda belum membatasi akun');

        // Skema v2 (< 3) juga harus memicu isLegacySchema = true dan tetap mengembalikan data
        const epV2 = 'https://v2demo.supabase.co';
        const v2Jwt = makeJwt('v2_admin');
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any) => {
            const url = String(input);
            if (url.endsWith('/rest/v1/rpc/psb_schema_version')) {
                return new Response(
                    JSON.stringify({ service: 'esantri-psb-supabase', schemaVersion: 2 }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url.includes('/rest/v1/psb_submissions')) {
                return new Response(
                    JSON.stringify([{ id: 'psb_v2_1', nama_lengkap: 'Santri V2', data_json: { namaLengkap: 'Santri V2' }, created_at: '2026-01-02T00:00:00Z' }]),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            return new Response('', { status: 404 });
        });

        const v2Fetch = await fetchPsbFromCloudWithMeta({
            endpointUrl: epV2,
            backendProvider: 'supabase',
            apiKey: 'sb_publishable_v2',
            adminKey: v2Jwt,
        });
        expect(v2Fetch.isLegacySchema).toBe(true);
        expect(v2Fetch.scriptVersion).toBe(2);
        expect(v2Fetch.rows).toHaveLength(1);
        expect(v2Fetch.rows[0].namaLengkap).toBe('Santri V2');

        // Pastikan komponen PsbRekap memiliki banner & tombol Salin SQL Terbaru untuk isLegacySchema
        const psbRekapSrc = fs.readFileSync(path.resolve(__dirname, '../components/psb/PsbRekap.tsx'), 'utf8');
        expect(psbRekapSrc).toContain('Policy admin Supabase Anda belum membatasi akun');
        expect(psbRekapSrc).toContain('Salin SQL Terbaru');
    });

    it('Butir 2: psb_berkas_anon_insert membatasi laju unggahan via psb_storage_insert_allowed() dan menjaga regex jalur normal', () => {
        // Tetap di schemaVersion 3 (digabung dengan Butir 1)
        expect(CURRENT_PSB_SUPABASE_SCHEMA_VERSION).toBe(3);
        expect(PSB_SUPABASE_SQL_SETUP).toContain("'schemaVersion', 3");

        // Fungsi psb_storage_insert_allowed() SECURITY DEFINER + search_path + bucket 'file:' || md5(v_ip) + <= 60
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(
            /CREATE OR REPLACE FUNCTION public\.psb_storage_insert_allowed\(\)[\s\S]*?RETURNS boolean[\s\S]*?LANGUAGE plpgsql[\s\S]*?SECURITY DEFINER[\s\S]*?SET search_path = public/i
        );
        expect(PSB_SUPABASE_SQL_SETUP).toContain("v_bucket := 'file:' || md5(v_ip);");
        expect(PSB_SUPABASE_SQL_SETUP).toContain('RETURN v_count <= 60;');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('REVOKE ALL ON FUNCTION public.psb_storage_insert_allowed() FROM PUBLIC;');
        expect(PSB_SUPABASE_SQL_SETUP).toContain('GRANT EXECUTE ON FUNCTION public.psb_storage_insert_allowed() TO anon, authenticated;');

        // WITH CHECK psb_berkas_anon_insert memuat bucket, traversal guard, regex, dan psb_storage_insert_allowed()
        expect(PSB_SUPABASE_SQL_SETUP).toMatch(
            /CREATE POLICY "psb_berkas_anon_insert"[\s\S]*?FOR INSERT[\s\S]*?TO anon, authenticated[\s\S]*?WITH CHECK \(\s*bucket_id = 'psb-berkas'[\s\S]*?name NOT LIKE '%\.\.%'[\s\S]*?name ~ '([^']+)'[\s\S]*?public\.psb_storage_insert_allowed\(\)\s*\)/i
        );

        const regexMatch = PSB_SUPABASE_SQL_SETUP.match(/AND name ~ '([^']+)'/);
        expect(regexMatch).not.toBeNull();
        const pathRegex = new RegExp(regexMatch![1]);

        // Jalur unggahan normal tetap lolos
        expect(pathRegex.test('2026-2027/PSB-2026-REG-ABCDEF_AF_kk-1234.pdf')).toBe(true);
        expect(pathRegex.test('2026-2027/PSB_001_Ahmad_foto.jpg')).toBe(true);
        expect(pathRegex.test('2026/DOC_99.jpeg')).toBe(true);
        expect(pathRegex.test('2026-gelombang-1/AKTA-01.png')).toBe(true);
        expect(pathRegex.test('ta-2026-2027/ijazah_123.webp')).toBe(true);

        // Jalur tidak valid / berisiko tetap ditolak
        expect(pathRegex.test('../2026-2027/kk.pdf')).toBe(false);
        expect(pathRegex.test('2026-2027/sub/kk.pdf')).toBe(false);
        expect(pathRegex.test('2026-2027/kk.svg')).toBe(false);
        expect(pathRegex.test('kk.pdf')).toBe(false);
    });
});
