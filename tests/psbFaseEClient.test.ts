import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import {
    buildPsbStandaloneCloudHelperJs,
    clearPsbGasProbeCache,
    clearPsbSupabaseAdminSession,
    clearPsbSupabaseProbeCache,
    clearPsbWorkerProbeCache,
    fetchPsbFromCloudWithMeta,
    probePsbWorkerVersion,
    testPsbCloudConnection,
} from '../services/psbCloudService';
import { obfuscateSecretToCodeArray } from '../services/raporCloudService';
import { openPsbBerkasPreviewSafe } from '../services/santriBerkasService';
import type { PondokSettings, User } from '../types';

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

const createMemoryStorage = (): Storage => {
    const store = new Map<string, string>();
    return {
        get length() {
            return store.size;
        },
        clear() {
            store.clear();
        },
        getItem(key: string) {
            return store.has(key) ? store.get(key)! : null;
        },
        key(index: number) {
            return Array.from(store.keys())[index] ?? null;
        },
        removeItem(key: string) {
            store.delete(key);
        },
        setItem(key: string, value: string) {
            store.set(String(key), String(value));
        },
    };
};

const makeAdmin = (): User => ({
    id: 1,
    username: 'admin-fase-e',
    passwordHash: 'hash',
    fullName: 'Admin Fase E',
    role: 'admin',
    permissions: {},
});

const makeSettings = (overrides: Partial<PondokSettings['psbConfig']> = {}): PondokSettings =>
    ({
        namaPonpes: 'Ponpes Pengujian Fase E',
        alamat: 'Jl. Uji No. 5',
        jenjang: [{ id: 1, nama: 'MTs' }],
        kelas: [{ id: 1, nama: 'VII', jenjangId: 1 }],
        rombel: [{ id: 1, nama: 'VII-A', kelasId: 1 }],
        gedungAsrama: [],
        kamar: [],
        psbConfig: {
            tahunAjaranAktif: '2026/2027',
            targetKuota: 100,
            nomorHpAdmin: '081234567890',
            pesanSukses: 'Sukses',
            activeGelombang: 1,
            biayaPendaftaran: 0,
            infoRekening: '-',
            activeFields: [],
            requiredDocuments: [],
            backendProvider: 'cloudflare_r2',
            googleScriptUrl: 'https://psb-r2.ponpes.workers.dev',
            cloudPublicKey: 'pub_cf_r2_public_only_12345',
            cloudAdminKey: 'adm_cf_r2_admin_secret_minimum_32_chars',
            ...overrides,
        },
    }) as unknown as PondokSettings;

describe('PSB Fase E Client Integration (CF Dual-Key, Pagination, Multipart & Safe Preview)', () => {
    const originalFetch = globalThis.fetch;

    beforeAll(() => {
        const ls = createMemoryStorage();
        const ss = createMemoryStorage();
        (globalThis as any).localStorage = ls;
        (globalThis as any).sessionStorage = ss;
        (globalThis as any).CustomEvent = class CustomEventShim {
            type: string;
            detail: any;
            constructor(type: string, init?: { detail?: any }) {
                this.type = type;
                this.detail = init?.detail;
            }
        };
        (globalThis as any).window = {
            crypto: webcrypto,
            localStorage: ls,
            sessionStorage: ss,
            indexedDB: globalThis.indexedDB,
            dispatchEvent: () => true,
        };
        if (!(globalThis as any).crypto?.subtle) {
            (globalThis as any).crypto = webcrypto;
        }
    });

    beforeEach(async () => {
        clearPsbWorkerProbeCache();
        clearPsbGasProbeCache();
        clearPsbSupabaseProbeCache();
        clearPsbSupabaseAdminSession();
        await db.open();
        await db.santriBerkas.clear();
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        vi.restoreAllMocks();
        clearPsbWorkerProbeCache();
        clearPsbSupabaseProbeCache();
        clearPsbSupabaseAdminSession();
    });

    it('probes Cloudflare Worker version with caching and detects legacy (< v2) vs v2 Worker', async () => {
        const endpoint = 'https://worker-probe.ponpes.workers.dev';
        const mockFetch = vi.fn(async (url: string) => {
            expect(url).toBe(`${endpoint}/?action=version`);
            return new Response(
                JSON.stringify({
                    result: 'success',
                    scriptVersion: 2,
                    service: 'esantri-psb-r2',
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
        });
        globalThis.fetch = mockFetch as unknown as typeof fetch;

        const first = await probePsbWorkerVersion(endpoint);
        expect(first.isLegacyWorker).toBe(false);
        expect(first.scriptVersion).toBe(2);
        expect(first.service).toBe('esantri-psb-r2');

        // Cached hit does not call fetch again
        const second = await probePsbWorkerVersion(endpoint);
        expect(second).toEqual(first);
        expect(mockFetch).toHaveBeenCalledTimes(1);

        // Worker v1 (< v2) sets isLegacyWorker: true while retaining scriptVersion: 1
        clearPsbWorkerProbeCache(endpoint);
        const v1Fetch = vi.fn(async () => new Response(JSON.stringify({ result: 'success', scriptVersion: 1 }), { status: 200 }));
        globalThis.fetch = v1Fetch as unknown as typeof fetch;

        const v1Res = await probePsbWorkerVersion(endpoint);
        expect(v1Res.isLegacyWorker).toBe(true);
        expect(v1Res.scriptVersion).toBe(1);

        // Clearing cache forces fresh probe (pre-v1 Worker returning 400)
        clearPsbWorkerProbeCache(endpoint);
        const legacyFetch = vi.fn(async () => new Response('Bad Request', { status: 400 }));
        globalThis.fetch = legacyFetch as unknown as typeof fetch;

        const legacy = await probePsbWorkerVersion(endpoint);
        expect(legacy.isLegacyWorker).toBe(true);
        expect(legacy.scriptVersion).toBeNull();
    });

    it('fetches paginated Cloudflare R2 records, falls back cleanly on legacy Worker, and rejects ADMIN_KEY === PUBLIC_WRITE_KEY', async () => {
        const endpoint = 'https://worker-paginated.ponpes.workers.dev';
        const pubKey = 'pub_worker_form_key_2026';
        const admKey = 'adm_worker_secret_admin_key_32chars_min';

        const paginatedFetch = vi.fn(async (url: string, init?: RequestInit) => {
            const u = new URL(url);
            if (u.searchParams.get('action') === 'version') {
                return new Response(JSON.stringify({ result: 'success', scriptVersion: 2 }), { status: 200 });
            }
            const headers = (init?.headers || {}) as Record<string, string>;
            expect(headers['X-Admin-Key']).toBe(admKey);
            const cursor = u.searchParams.get('cursor');
            if (!cursor) {
                return new Response(
                    JSON.stringify({
                        result: 'success',
                        records: [{ id: '1', nama_lengkap: 'Santri Satu', tahun_ajaran: '2026/2027' }],
                        truncated: true,
                        nextCursor: 'cursor_page_2',
                    }),
                    { status: 200 }
                );
            }
            expect(cursor).toBe('cursor_page_2');
            return new Response(
                JSON.stringify({
                    result: 'success',
                    records: [{ id: '2', nama_lengkap: 'Santri Dua', tahun_ajaran: '2026/2027' }],
                    truncated: false,
                }),
                { status: 200 }
            );
        });
        globalThis.fetch = paginatedFetch as unknown as typeof fetch;

        const paged = await fetchPsbFromCloudWithMeta({
            endpointUrl: endpoint,
            backendProvider: 'cloudflare_r2',
            publicKey: pubKey,
            adminKey: admKey,
        });
        expect(paged.isLegacyWorker).toBe(false);
        expect(paged.scriptVersion).toBe(2);
        expect(paged.rows.map((r) => r.namaLengkap)).toEqual(['Santri Satu', 'Santri Dua']);
        expect(paginatedFetch).toHaveBeenCalledTimes(3);

        // Worker v1 (< v2) still fetches cleanly with Dual-Key while signaling isLegacyWorker: true for v2 upgrade banner
        clearPsbWorkerProbeCache(endpoint);
        const v1DualKeyFetch = vi.fn(async (url: string, init?: RequestInit) => {
            const u = new URL(url);
            if (u.searchParams.get('action') === 'version') {
                return new Response(JSON.stringify({ result: 'success', scriptVersion: 1 }), { status: 200 });
            }
            if (u.searchParams.get('action') === 'diagnose') {
                return new Response(JSON.stringify({ result: 'success', diagnostics: { hasPublicWriteKey: true, hasAdminKey: true, hasR2Binding: true } }), { status: 200 });
            }
            const headers = (init?.headers || {}) as Record<string, string>;
            expect(headers['X-Admin-Key']).toBe(admKey);
            return new Response(JSON.stringify({ result: 'success', records: [{ id: 'v1_1', nama_lengkap: 'Santri V1', tahun_ajaran: '2026/2027' }], truncated: false }), { status: 200 });
        });
        globalThis.fetch = v1DualKeyFetch as unknown as typeof fetch;

        const v1Conn = await testPsbCloudConnection({
            endpointUrl: endpoint,
            backendProvider: 'cloudflare_r2',
            publicKey: pubKey,
            adminKey: admKey,
        });
        expect(v1Conn.ok).toBe(true);
        expect(v1Conn.isLegacyWorker).toBe(true);
        expect(v1Conn.scriptVersion).toBe(1);
        expect(v1Conn.rowCount).toBe(1);
        expect(v1Conn.message).toMatch(/masih v1 \(belum v2/i);

        // Equal-key rejection: probePsbWorkerVersion runs first, then admin GET must NOT be called
        clearPsbWorkerProbeCache(endpoint);
        const equalKeyFetch = vi.fn(async (url: string) => {
            if (url.includes('action=version')) {
                return new Response(JSON.stringify({ result: 'success', scriptVersion: 2 }), { status: 200 });
            }
            throw new Error(`Admin endpoint should NOT be reached when keys match: ${url}`);
        });
        globalThis.fetch = equalKeyFetch as unknown as typeof fetch;

        await expect(
            fetchPsbFromCloudWithMeta({
                endpointUrl: endpoint,
                backendProvider: 'cloudflare_d1',
                publicKey: admKey,
                adminKey: admKey,
            })
        ).rejects.toThrow(/ADMIN_KEY tidak boleh sama/i);
        expect(equalKeyFetch).toHaveBeenCalledTimes(1);

        // Legacy fallback sets isLegacyWorker: true
        clearPsbWorkerProbeCache(endpoint);
        const legacyFallbackFetch = vi.fn(async (url: string) => {
            if (url.includes('action=version')) {
                return new Response(JSON.stringify({ error: 'unknown' }), { status: 400 });
            }
            return new Response(JSON.stringify([{ namaLengkap: 'Santri Lama' }]), { status: 200 });
        });
        globalThis.fetch = legacyFallbackFetch as unknown as typeof fetch;

        const legacyRes = await fetchPsbFromCloudWithMeta({
            endpointUrl: endpoint,
            backendProvider: 'cloudflare_r2',
            apiKey: 'legacy_token_only',
        });
        expect(legacyRes.isLegacyWorker).toBe(true);
        expect(legacyRes.rows).toHaveLength(1);
    });

    it('surfaces Cloudflare diagnostic warnings and Supabase legacy/secret-key protections in testPsbCloudConnection', async () => {
        const endpoint = 'https://cf-diag.ponpes.workers.dev';
        globalThis.fetch = vi.fn(async (url: string) => {
            if (url.includes('action=version')) {
                return new Response(JSON.stringify({ result: 'success', scriptVersion: 2 }), { status: 200 });
            }
            if (url.includes('action=diagnose')) {
                return new Response(
                    JSON.stringify({
                        result: 'success',
                        diagnostics: {
                            hasPublicWriteKey: false,
                            hasAdminKey: true,
                            hasR2Binding: true,
                            hasRateLimiter: false,
                        },
                    }),
                    { status: 200 }
                );
            }
            return new Response(JSON.stringify({ result: 'success', records: [], truncated: false }), { status: 200 });
        }) as unknown as typeof fetch;

        const cfDiagRes = await testPsbCloudConnection({
            endpointUrl: endpoint,
            backendProvider: 'cloudflare_r2',
            publicKey: 'pub_test_123',
            adminKey: 'adm_test_secret_32_characters_minimum',
        });
        expect(cfDiagRes.ok).toBe(true);
        expect(cfDiagRes.isLegacyWorker).toBe(false);
        expect(cfDiagRes.message).toMatch(/PUBLIC_WRITE_KEY/);
        expect(cfDiagRes.message).toMatch(/RATE_LIMITER/);

        // Supabase blocks sb_secret_ and does not send sb_publishable_ as Authorization Bearer
        await expect(
            testPsbCloudConnection({
                endpointUrl: 'https://demo.supabase.co',
                backendProvider: 'supabase',
                apiKey: 'sb_secret_never_allow_on_client',
            })
        ).rejects.toThrow(/sb_secret_/i);

        const sbCalls: Array<{ url: string; headers: Record<string, string> }> = [];
        globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
            sbCalls.push({
                url,
                headers: (init?.headers || {}) as Record<string, string>,
            });
            if (url.includes('/rpc/psb_schema_version')) {
                return new Response(JSON.stringify({ code: 'PGRST202' }), { status: 404 });
            }
            return new Response(JSON.stringify([]), { status: 200 });
        }) as unknown as typeof fetch;

        const sbTestRes = await testPsbCloudConnection({
            endpointUrl: 'https://demo.supabase.co',
            backendProvider: 'supabase',
            apiKey: 'sb_publishable_safe_public_key',
        });
        expect(sbTestRes.ok).toBe(true);
        expect(sbTestRes.isLegacySchema).toBe(true);
        expect(sbTestRes.message).toMatch(/Skrip SQL Supabase masih versi lama/i);
        expect(sbCalls.length).toBe(2);
        for (const call of sbCalls) {
            expect(call.headers['apikey']).toBe('sb_publishable_safe_public_key');
            expect(call.headers['Authorization']).toBeUndefined();
        }
    });

    it('generates Cloudflare standalone helper with obfuscated publicKey only, multipart FormData, and _hp honeypot handling', () => {
        const publicKey = 'pub_standalone_form_only_key';
        const adminSecretNeverEmbedded = 'adm_top_secret_never_embed_in_html_32ch';

        const helperJs = buildPsbStandaloneCloudHelperJs({
            provider: 'cloudflare_r2',
            endpointObfuscatedExpr: '"dev.workers.ponpes//:sptth"',
            publicKey,
            sheetName: 'Gelombang 1',
            fieldLabelMapJson: '{"namaLengkap":"namaLengkap"}',
        });

        const obfuscatedBytes = JSON.stringify(obfuscateSecretToCodeArray(publicKey));
        expect(helperJs).toContain(obfuscatedBytes);
        expect(helperJs).not.toContain(publicKey);
        expect(helperJs).not.toContain(adminSecretNeverEmbedded);
        expect(helperJs).toContain('new FormData()');
        expect(helperJs).toContain("workerHeaders['X-Public-Key'] = _SEC_API_KEY");
        expect(helperJs).not.toContain("workerHeaders['Content-Type'] = 'application/json'");
        expect(helperJs).toContain("key === '_hp' || key === 'website_hp'");
        expect(helperJs).toContain("'_hp', 'website_hp'");

        const sbHelperJs = buildPsbStandaloneCloudHelperJs({
            provider: 'supabase',
            endpointObfuscatedExpr: '"oc.esabapus.ome//:sptth"',
            apiKey: 'sb_publishable_standalone_key',
            supabaseBucket: 'psb-berkas',
            sheetName: 'Gelombang 1',
            fieldLabelMapJson: '{}',
        });
        expect(sbHelperJs).toContain("if(_SEC_API_KEY.indexOf('eyJ') === 0)");
        expect(sbHelperJs).toContain('/storage/v1/object/authenticated/');
    });

    it('opens PSB attachments safely via local_cache blob, authenticated cloud fetch, or safe external URL', async () => {
        const admin = makeAdmin();
        const settings = makeSettings();
        const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview-safe-123');
        const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

        // 1. Local cache fast-path (offline, zero network fetch)
        const cachedRef = 'https://psb-r2.ponpes.workers.dev/?action=file&key=berkas/2026/cached.pdf';
        await db.santriBerkas.add({
            pendaftarId: 77,
            jenis: 'kk',
            fieldId: 'uploadKk',
            fieldLabel: 'Kartu Keluarga',
            mime: 'application/pdf',
            ukuran: PDF_BYTES.byteLength,
            sha256: 'a'.repeat(64),
            blob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
            sumber: 'cloudflare_r2',
            sumberRef: cachedRef,
            statusUnduh: 'tersimpan',
            terenkripsi: false,
            createdAt: new Date().toISOString(),
            lastModified: Date.now(),
        });

        const opened: string[] = [];
        const offlineFetch = vi.fn() as unknown as typeof fetch;
        const localRes = await openPsbBerkasPreviewSafe(cachedRef, {
            settings,
            currentUser: admin,
            pendaftarId: 77,
            fetcherConfig: { fetchImpl: offlineFetch },
            openUrl: (u) => opened.push(u),
        });
        expect(localRes).toEqual({ source: 'local_cache', mime: 'application/pdf' });
        expect(offlineFetch).not.toHaveBeenCalled();
        expect(opened).toEqual(['blob:preview-safe-123']);

        // 2. Cloud fetch path for uncached Cloudflare R2 attachment
        const cloudRef = 'https://psb-r2.ponpes.workers.dev/?action=file&key=berkas/2026/remote.pdf';
        const cfFetch = vi.fn(async (_url: string, init?: RequestInit) => {
            const headers = (init?.headers || {}) as Record<string, string>;
            expect(headers['X-Admin-Key']).toBe('adm_cf_r2_admin_secret_minimum_32_chars');
            return new Response(PDF_BYTES, { status: 200, headers: { 'Content-Type': 'application/pdf' } });
        }) as unknown as typeof fetch;

        const cloudRes = await openPsbBerkasPreviewSafe(cloudRef, {
            settings,
            currentUser: admin,
            pendaftarId: 77,
            fetcherConfig: { fetchImpl: cfFetch, baseBackoffMs: 0 },
            openUrl: (u) => opened.push(u),
        });
        expect(cloudRes).toEqual({ source: 'cloud_fetch', mime: 'application/pdf' });
        expect(cfFetch).toHaveBeenCalledTimes(1);

        // 3. Safe external non-cloud URL opens directly; unsafe javascript: URL is rejected
        const extRes = await openPsbBerkasPreviewSafe('https://ponpes.sch.id/panduan', {
            settings,
            currentUser: admin,
            openUrl: (u) => opened.push(u),
        });
        expect(extRes).toEqual({ source: 'external_url' });
        expect(opened).toContain('https://ponpes.sch.id/panduan');

        await expect(
            openPsbBerkasPreviewSafe('javascript:alert(1)', {
                settings,
                currentUser: admin,
                openUrl: (u) => opened.push(u),
            })
        ).rejects.toThrow(/tidak valid atau tidak aman/i);

        createUrlSpy.mockRestore();
        revokeSpy.mockRestore();
    });
});
