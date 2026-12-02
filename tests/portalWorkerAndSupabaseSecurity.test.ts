import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
    CURRENT_PORTAL_CLOUDFLARE_SCRIPT_VERSION,
    CURRENT_PORTAL_SUPABASE_SCHEMA_VERSION,
    clearPortalSupabaseProbeCache,
    getPortalCloudflareWorkerScript,
    getPortalSupabaseSchemaSql,
    probePortalSupabaseSchema,
    syncPortalToCloudflare,
    syncPortalToSupabase,
} from '../services/portalGasService';
import {
    clearPsbSupabaseAdminSession,
    signInPsbSupabaseAdmin,
} from '../services/psbCloudService';
import { generateStandalonePortalHtml } from '../utils/portalStandaloneGenerator';
import { sanitizePortalConfigForPublic } from '../utils/secretSanitizer';
import type { PondokSettings, PortalConfig } from '../types';

type WorkerModule = {
    fetch: (request: Request, env: any, ctx?: any) => Promise<Response>;
};

function instantiateWorker(script: string): WorkerModule {
    const transformed = script.replace(/\bexport\s+default\s+/, 'return ');
    const factory = new Function(transformed);
    return factory() as WorkerModule;
}

function makeMockKv(initial?: Record<string, any>) {
    const store = new Map<string, string>();
    if (initial) {
        for (const [k, v] of Object.entries(initial)) {
            store.set(k, typeof v === 'string' ? v : JSON.stringify(v));
        }
    }
    return {
        store,
        async get(key: string, type?: string) {
            const raw = store.get(key);
            if (raw === undefined) return null;
            if (type === 'json') {
                try {
                    return JSON.parse(raw);
                } catch {
                    return null;
                }
            }
            return raw;
        },
        async put(key: string, val: string) {
            store.set(key, String(val));
        },
        async delete(key: string) {
            store.delete(key);
        },
    };
}

const makeJwt = (label: string) =>
    `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${Buffer.from(JSON.stringify({ role: label })).toString('base64url')}.sig_${label}`;

const makeMinimalSettings = (portalOverrides: Partial<PortalConfig>): PondokSettings =>
    ({
        namaPonpes: 'Ponpes Al-Ikhlas Demo',
        alamat: 'Jl. Pesantren No. 1',
        telepon: '08123456789',
        email: 'admin@ponpes.test',
        website: 'https://ponpes.test',
        tahunAjaranAktif: '2026/2027',
        semesterAktif: 'Ganjil',
        jenjang: [],
        kelas: [],
        rombel: [],
        tenagaPengajar: [],
        mataPelajaran: [],
        raporTemplates: [],
        biayaSettings: [],
        cloudSyncConfig: { provider: 'none' },
        psbConfig: { tahunAjaranAktif: '2026/2027' },
        portalConfig: {
            enabled: true,
            provider: 'cloudflare',
            portalId: 'ponpes-demo',
            theme: 'teal',
            showFinance: true,
            showAcademic: true,
            showAttendance: true,
            showTahfizh: true,
            showHealth: true,
            showLibrary: true,
            welcomeMessage: 'Selamat Datang',
            announcement: '',
            contacts: [],
            customLinks: [],
            ...portalOverrides,
        },
    } as unknown as PondokSettings);

describe('Keamanan Portal Wali — Cloudflare Worker v3 & Supabase SQL v2', () => {
    beforeEach(() => {
        clearPortalSupabaseProbeCache();
        clearPsbSupabaseAdminSession();
        vi.restoreAllMocks();
    });

    it('CF-1: Worker Portal v3 bersifat fail-closed jika ADMIN_KEY kosong atau sama dengan PUBLIC_KEY, dan menolak body.apiKey', async () => {
        const script = getPortalCloudflareWorkerScript('ponpes-demo');
        expect(script).toContain(`const SCRIPT_VERSION = ${CURRENT_PORTAL_CLOUDFLARE_SCRIPT_VERSION};`);
        const worker = instantiateWorker(script);
        const kv = makeMockKv();

        const makeUpsertReq = (headers: Record<string, string>, bodyExtra?: Record<string, any>) =>
            new Request('https://portal-worker.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({
                    action: 'upsertPortalConfig',
                    portalId: 'ponpes-demo',
                    ...(bodyExtra || {}),
                    payload: { settings: { namaPonpes: 'Demo' }, santriSummary: [] },
                }),
            });

        // 1. Env tanpa ADMIN_KEY / API_KEY -> wajib ditolak (503 MISSING_ADMIN_KEY), tidak pernah return true!
        const resNoSecret = await worker.fetch(makeUpsertReq({ 'X-Admin-Key': 'anything' }), { PORTAL_KV: kv });
        expect(resNoSecret.status).toBe(503);
        const jsonNoSecret = await resNoSecret.json();
        expect(jsonNoSecret.success).toBe(false);
        expect(jsonNoSecret.errorCode).toBe('MISSING_ADMIN_KEY');

        // 2. ADMIN_KEY === PUBLIC_KEY -> wajib ditolak (500 ADMIN_EQUALS_PUBLIC)
        const resEqual = await worker.fetch(
            makeUpsertReq({ 'X-Admin-Key': 'same-key-value-32chars-minimum-x' }),
            { PORTAL_KV: kv, ADMIN_KEY: 'same-key-value-32chars-minimum-x', PUBLIC_KEY: 'same-key-value-32chars-minimum-x' }
        );
        expect(resEqual.status).toBe(500);
        expect((await resEqual.json()).errorCode).toBe('ADMIN_EQUALS_PUBLIC');

        // 3. Hanya kirim apiKey di body tanpa header -> wajib ditolak 401
        const adminSecret = 'adm_super_rahasia_portal_wali_2026_xxxx';
        const resBodyOnly = await worker.fetch(makeUpsertReq({}, { apiKey: adminSecret }), {
            PORTAL_KV: kv,
            ADMIN_KEY: adminSecret,
        });
        expect(resBodyOnly.status).toBe(401);

        // 4. Header X-Admin-Key valid -> sukses simpan ke PORTAL_KV
        const resOk = await worker.fetch(makeUpsertReq({ 'X-Admin-Key': adminSecret }), {
            PORTAL_KV: kv,
            ADMIN_KEY: adminSecret,
        });
        expect(resOk.status).toBe(200);
        expect((await resOk.json()).success).toBe(true);
        expect(kv.store.has('portal_ponpes-demo')).toBe(true);
    });

    it('CF-2: getPortalPublicInfo mengembalikan 0% santriSummary, tolak getPortalConfig & GET loginSantri, dan POST loginSantri ter-rate-limit', async () => {
        const script = getPortalCloudflareWorkerScript('ponpes-demo');
        const worker = instantiateWorker(script);
        const kv = makeMockKv({
            'portal_ponpes-demo': {
                metadata: { updatedAt: '2026-12-01T10:00:00.000Z' },
                settings: { namaPonpes: 'Ponpes Demo', portalConfig: { theme: 'teal' } },
                santriSummary: [
                    { nis: '2026001', tanggalLahir: '2010-05-12', namaLengkap: 'Ahmad', pinAuthHash: 'hash_pin_valid' },
                    { nis: '2026002', tanggalLahir: '2011-01-01', namaLengkap: 'Budi' },
                ],
            },
        });
        const env = { PORTAL_KV: kv, ADMIN_KEY: 'adm_valid_key_32chars_portal_wali_2026' };

        // Public info 0% santriSummary + mengembalikan updatedAt & syncedAt
        const pubRes = await worker.fetch(
            new Request('https://portal-worker.example.workers.dev/?action=getPortalPublicInfo&portalId=ponpes-demo'),
            env
        );
        expect(pubRes.status).toBe(200);
        const pubJson = await pubRes.json();
        expect(pubJson.success).toBe(true);
        expect(pubJson.santriSummary).toBeUndefined();
        expect(pubJson.santriCount).toBe(2);
        expect(pubJson.updatedAt).toBe('2026-12-01T10:00:00.000Z');
        expect(pubJson.syncedAt).toBe('2026-12-01T10:00:00.000Z');

        // Legacy getPortalConfig ditolak 404
        const legacyRes = await worker.fetch(
            new Request('https://portal-worker.example.workers.dev/?action=getPortalConfig&portalId=ponpes-demo'),
            env
        );
        expect(legacyRes.status).toBe(404);

        // GET loginSantri ditolak 405
        const getLoginRes = await worker.fetch(
            new Request('https://portal-worker.example.workers.dev/?action=loginSantri&portalId=ponpes-demo&nis=2026001&dob=e2ee'),
            env
        );
        expect(getLoginRes.status).toBe(405);

        // POST loginSantri valid -> hanya kembalikan 1 santri yang cocok
        const loginOk = await worker.fetch(
            new Request('https://portal-worker.example.workers.dev/?action=loginSantri&portalId=ponpes-demo', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
                body: JSON.stringify({ portalId: 'ponpes-demo', nis: '2026001', dob: '2010-05-12', pinAuthHash: 'hash_pin_valid' }),
            }),
            env
        );
        expect(loginOk.status).toBe(200);
        const loginOkJson = await loginOk.json();
        expect(loginOkJson.success).toBe(true);
        expect(loginOkJson.santri.namaLengkap).toBe('Ahmad');

        // Rate limit per NIS (5 gagal -> ke-6 jadi 429)
        for (let i = 0; i < 5; i++) {
            const failRes = await worker.fetch(
                new Request('https://portal-worker.example.workers.dev/?action=loginSantri&portalId=ponpes-demo', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '5.6.7.8' },
                    body: JSON.stringify({ portalId: 'ponpes-demo', nis: '2026001', dob: '2010-05-12', pinAuthHash: 'wrong_pin' }),
                }),
                env
            );
            expect(failRes.status).toBe(200);
            expect((await failRes.json()).success).toBe(false);
        }
        const blockedRes = await worker.fetch(
            new Request('https://portal-worker.example.workers.dev/?action=loginSantri&portalId=ponpes-demo', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '5.6.7.8' },
                body: JSON.stringify({ portalId: 'ponpes-demo', nis: '2026001', dob: '2010-05-12', pinAuthHash: 'hash_pin_valid' }),
            }),
            env
        );
        expect(blockedRes.status).toBe(429);
    });

    it('CF-3: syncPortalToCloudflare mewajibkan cloudflareApiKey, kirim lewat header saja (bukan body JSON)', async () => {
        const missingKeySettings = makeMinimalSettings({
            provider: 'cloudflare',
            cloudflareWorkerUrl: 'https://portal-worker.example.workers.dev',
            cloudflareApiKey: '',
        });
        await expect(syncPortalToCloudflare(missingKeySettings)).rejects.toThrow(/ADMIN_KEY/i);

        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        );
        const validSettings = makeMinimalSettings({
            provider: 'cloudflare',
            cloudflareWorkerUrl: 'https://portal-worker.example.workers.dev',
            cloudflareApiKey: 'adm_cf_secret_key_min_32_chars_abc123',
        });
        await syncPortalToCloudflare(validSettings);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const [, reqInit] = fetchSpy.mock.calls[0];
        const hdrs = reqInit?.headers as Record<string, string>;
        expect(hdrs['X-Admin-Key']).toBe('adm_cf_secret_key_min_32_chars_abc123');
        expect(hdrs['Authorization']).toBe('Bearer adm_cf_secret_key_min_32_chars_abc123');
        const sentBody = JSON.parse(String(reqInit?.body || '{}'));
        expect(sentBody.apiKey).toBeUndefined();
        expect(sentBody.adminKey).toBeUndefined();
    });

    it('SB-1: Skema SQL Supabase Portal v2 menutup akses publik langsung ke portal_data & membuat RPC aman + rate limit', () => {
        const sql = getPortalSupabaseSchemaSql();
        expect(sql).toContain('DROP POLICY IF EXISTS "Public Read Portal Data" ON public.portal_data');
        expect(sql).toContain('DROP POLICY IF EXISTS "Admin Upsert Portal Data" ON public.portal_data');
        expect(sql).not.toMatch(/CREATE POLICY\s+"Public Read Portal Data"/i);
        expect(sql).not.toMatch(/CREATE POLICY\s+"Admin Upsert Portal Data"/i);
        expect(sql).toContain('CREATE POLICY "portal_data_admin_all"');
        expect(sql).toContain('TO authenticated');
        expect(sql).toContain('portal_login_rate_limits');
        expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_portal_public_info');
        expect(sql).toContain('CREATE OR REPLACE FUNCTION public.login_santri_portal');
        expect(sql).toContain('CREATE OR REPLACE FUNCTION public.portal_schema_version()');
        expect(sql).toContain(`'schemaVersion', ${CURRENT_PORTAL_SUPABASE_SCHEMA_VERSION}`);
    });

    it('SB-2: syncPortalToSupabase menolak sb_secret_, mewajibkan sesi Admin JWT pada skema v2, dan kirim Bearer hanya saat eyJ', async () => {
        const sbUrl = 'https://pondokportal.supabase.co';
        const publishable = 'sb_publishable_portal_public_123';

        await expect(
            syncPortalToSupabase(
                makeMinimalSettings({
                    provider: 'supabase',
                    supabaseUrl: sbUrl,
                    supabaseAnonKey: 'sb_secret_bahaya_tidak_boleh',
                })
            )
        ).rejects.toThrow(/sb_secret_/i);

        // Skema v2 aktif, belum login Admin -> harus ditolak sebelum POST portal_data
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const url = String(input);
            if (url.endsWith('/rest/v1/rpc/portal_schema_version')) {
                return new Response(
                    JSON.stringify({ service: 'esantri-portal-supabase', schemaVersion: 2 }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            throw new Error(`Unexpected fetch: ${url}`);
        });

        const probe = await probePortalSupabaseSchema(sbUrl, publishable);
        expect(probe.isLegacySchema).toBe(false);
        expect(probe.schemaVersion).toBe(2);

        await expect(
            syncPortalToSupabase(
                makeMinimalSettings({
                    provider: 'supabase',
                    supabaseUrl: sbUrl,
                    supabaseAnonKey: publishable,
                })
            )
        ).rejects.toThrow(/Sesi Admin Supabase belum login/i);

        // Setelah login Admin Supabase -> syncPortalToSupabase memakai Admin JWT di Authorization Bearer
        const adminJwt = makeJwt('portal_admin');
        const seenRequests: Array<{ url: string; headers: Record<string, string> }> = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            const url = String(input);
            seenRequests.push({
                url,
                headers: (init?.headers as Record<string, string>) || {},
            });
            if (url.includes('/auth/v1/token?grant_type=password')) {
                return new Response(
                    JSON.stringify({
                        access_token: adminJwt,
                        refresh_token: 'ref_portal_admin',
                        expires_in: 3600,
                        user: { email: 'admin@ponpes.test' },
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url.endsWith('/rest/v1/rpc/portal_schema_version')) {
                return new Response(
                    JSON.stringify({ service: 'esantri-portal-supabase', schemaVersion: 2 }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
            }
            if (url.endsWith('/rest/v1/portal_data')) {
                return new Response('[]', { status: 201 });
            }
            return new Response('not found', { status: 404 });
        });

        await signInPsbSupabaseAdmin({
            endpointUrl: sbUrl,
            apiKey: publishable,
            email: 'admin@ponpes.test',
            password: 'password-kuat-123',
        });

        await syncPortalToSupabase(
            makeMinimalSettings({
                provider: 'supabase',
                supabaseUrl: sbUrl,
                supabaseAnonKey: publishable,
            })
        );

        const upsertReq = seenRequests.find((r) => r.url.endsWith('/rest/v1/portal_data'));
        expect(upsertReq).toBeDefined();
        expect(upsertReq?.headers['apikey']).toBe(publishable);
        expect(upsertReq?.headers['Authorization']).toBe(`Bearer ${adminJwt}`);
    });

    it('SB-3: HTML Mandiri & sanitizePortalConfigForPublic menolak sb_secret_ dan mendukung Supabase RPC v2', () => {
        const dirtySettings = makeMinimalSettings({
            provider: 'supabase',
            supabaseUrl: 'https://pondokportal.supabase.co',
            supabaseAnonKey: 'sb_secret_tidak_boleh_bocor',
        });
        expect(() =>
            generateStandalonePortalHtml(dirtySettings, dirtySettings.portalConfig!)
        ).toThrow(/sb_secret_/i);

        const sanitizedPublic = sanitizePortalConfigForPublic(dirtySettings.portalConfig);
        expect(sanitizedPublic?.supabaseAnonKey).toBeUndefined();

        const cleanSettings = makeMinimalSettings({
            provider: 'supabase',
            supabaseUrl: 'https://pondokportal.supabase.co',
            supabaseAnonKey: 'sb_publishable_safe_key',
        });
        const html = generateStandalonePortalHtml(cleanSettings, cleanSettings.portalConfig!);
        expect(html).toContain('/rest/v1/rpc/get_portal_public_info');
        expect(html).toContain('/rest/v1/rpc/login_santri_portal');
        expect(html).toContain('k.indexOf("eyJ") === 0');
    });
});
