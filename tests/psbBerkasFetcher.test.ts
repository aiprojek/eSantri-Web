import { describe, expect, it, vi } from 'vitest';
import {
    computeSha256Hex,
    deleteCloudBerkas,
    detectBerkasProvider,
    fetchBerkas,
    isBerkasProviderSupported,
    PermanentBerkasFetchError,
    runWithConcurrency,
    UNSUPPORTED_PROVIDER_BERKAS_MESSAGE,
    UnsupportedProviderBerkasError,
} from '../services/psbBerkasFetcher';
import type { PsbConfig } from '../types';

const PNG_BYTES = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

const basePsbConfig = (overrides: Partial<PsbConfig> = {}): PsbConfig => ({
    tahunAjaranAktif: '2026/2027',
    targetKuota: 100,
    nomorHpAdmin: '08123456789',
    pesanSukses: 'OK',
    activeGelombang: 1,
    biayaPendaftaran: 0,
    infoRekening: '-',
    activeFields: [],
    requiredDocuments: [],
    backendProvider: 'gas',
    googleScriptUrl: 'https://script.google.com/macros/s/AKfycbTest123/exec',
    cloudAdminKey: 'super-secret-admin-key-32-chars-minimum',
    ...overrides,
});

describe('psbBerkasFetcher (Butir 3.2)', () => {
    it('fetches GAS getFile via POST ADMIN_KEY, decodes base64, and verifies SHA-256', async () => {
        const expectedSha = await computeSha256Hex(PNG_BYTES);
        const b64 = Buffer.from(PNG_BYTES).toString('base64');

        const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
            expect(init?.method).toBe('POST');
            const parsed = JSON.parse(String(init?.body || '{}'));
            expect(parsed.action).toBe('getFile');
            expect(parsed.adminKey).toBe('super-secret-admin-key-32-chars-minimum');
            expect(parsed.fileId).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
            return new Response(
                JSON.stringify({
                    result: 'success',
                    name: 'kk-santri.png',
                    mime: 'image/png',
                    size: PNG_BYTES.byteLength,
                    sha256: expectedSha,
                    data: b64,
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
        }) as unknown as typeof fetch;

        const res = await fetchBerkas(
            'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view',
            { psbConfig: basePsbConfig(), fetchImpl: mockFetch, baseBackoffMs: 0 }
        );

        expect(res.mime).toBe('image/png');
        expect(res.name).toBe('kk-santri.png');
        expect(res.sha256).toBe(expectedSha);
        expect(res.blob.size).toBe(PNG_BYTES.byteLength);
    });

    it('rejects mismatched SHA-256 from GAS without retrying permanent corruption errors', async () => {
        const b64 = Buffer.from(PNG_BYTES).toString('base64');
        const mockFetch = vi.fn(async () =>
            new Response(
                JSON.stringify({
                    result: 'success',
                    name: 'kk.png',
                    mime: 'image/png',
                    sha256: '0'.repeat(64),
                    data: b64,
                }),
                { status: 200 }
            )
        ) as unknown as typeof fetch;

        await expect(
            fetchBerkas('1AbCdEfGhIjKlMnOpQrStUvWxYz012345', {
                psbConfig: basePsbConfig(),
                fetchImpl: mockFetch,
                baseBackoffMs: 0,
            })
        ).rejects.toThrow(/SHA-256/i);
        expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('rejects disallowed MIME types, magic-byte mismatches (HTML spoofed as PDF), and files > 5 MB', async () => {
        const htmlBytes = Buffer.from('<html><body>Login</body></html>', 'utf8');
        const b64Html = htmlBytes.toString('base64');
        const mockHtmlFetch = vi.fn(async () =>
            new Response(
                JSON.stringify({
                    result: 'success',
                    name: 'doc.pdf',
                    mime: 'application/pdf',
                    data: b64Html,
                }),
                { status: 200 }
            )
        ) as unknown as typeof fetch;

        await expect(
            fetchBerkas('1AbCdEfGhIjKlMnOpQrStUvWxYz012345', {
                psbConfig: basePsbConfig(),
                fetchImpl: mockHtmlFetch,
                baseBackoffMs: 0,
            })
        ).rejects.toBeInstanceOf(PermanentBerkasFetchError);

        const bigBuf = Buffer.alloc(5 * 1024 * 1024 + 10, 0x25);
        bigBuf[0] = 0x25; bigBuf[1] = 0x50; bigBuf[2] = 0x44; bigBuf[3] = 0x46;
        const mockBigFetch = vi.fn(async () =>
            new Response(
                JSON.stringify({
                    result: 'success',
                    name: 'huge.pdf',
                    mime: 'application/pdf',
                    data: bigBuf.toString('base64'),
                }),
                { status: 200 }
            )
        ) as unknown as typeof fetch;

        await expect(
            fetchBerkas('1AbCdEfGhIjKlMnOpQrStUvWxYz012345', {
                psbConfig: basePsbConfig(),
                fetchImpl: mockBigFetch,
                baseBackoffMs: 0,
            })
        ).rejects.toThrow(/5 MB/i);
    });

    it('supports Firebase Storage adapter and retries transient failures up to 3 times', async () => {
        let calls = 0;
        const res = await fetchBerkas(
            'https://firebasestorage.googleapis.com/v0/b/test/o/tenants%2Ft1%2Fpsb%2Fijazah.pdf?alt=media',
            {
                psbConfig: basePsbConfig(),
                sumberOverride: 'firebase',
                baseBackoffMs: 0,
                firebaseAdapter: {
                    getBlobFromRef: async () => {
                        calls++;
                        if (calls < 3) throw new Error('Network temporary error');
                        return { bytes: PDF_BYTES, mime: 'application/pdf', name: 'ijazah.pdf' };
                    },
                },
            }
        );

        expect(calls).toBe(3);
        expect(res.mime).toBe('application/pdf');
        expect(res.sumber).toBe('firebase');
    });

    it('fetches and deletes private Cloudflare R2 files via Worker ADMIN_KEY with strict origin pinning and no 401 retry', async () => {
        expect(isBerkasProviderSupported('cloudflare_d1')).toBe(true);
        expect(isBerkasProviderSupported('cloudflare_r2')).toBe(true);
        expect(isBerkasProviderSupported('supabase')).toBe(true);
        expect(detectBerkasProvider('https://worker.example.com/?action=file&key=berkas/kk.pdf')).toBe('cloudflare_d1');
        expect(detectBerkasProvider('berkas/2026/kk.pdf', { psbConfig: basePsbConfig({ backendProvider: 'cloudflare_r2' }) })).toBe('cloudflare_r2');

        const cfConfig = basePsbConfig({
            backendProvider: 'cloudflare_r2',
            googleScriptUrl: 'https://worker.example.com',
            cloudPublicKey: 'pub_test_key_public_only',
            cloudAdminKey: 'adm_test_secret_admin_key_for_cf_worker_32ch',
        });

        const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
            const headers = (init?.headers || {}) as Record<string, string>;
            expect(headers['X-Admin-Key']).toBe('adm_test_secret_admin_key_for_cf_worker_32ch');
            if (url.includes('action=file')) {
                expect(init?.method).toBe('GET');
                expect(url).toBe('https://worker.example.com?action=file&key=berkas%2F2026%2Fkk.pdf');
                return new Response(PDF_BYTES, {
                    status: 200,
                    headers: { 'Content-Type': 'application/pdf' },
                });
            }
            if (url.includes('action=deleteFile')) {
                expect(init?.method).toBe('POST');
                const parsed = JSON.parse(String(init?.body || '{}'));
                expect(parsed.action).toBe('deleteFile');
                expect(parsed.key).toBe('berkas/2026/kk.pdf');
                return new Response(JSON.stringify({ result: 'success', deletedKey: 'berkas/2026/kk.pdf' }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            throw new Error(`Unexpected URL: ${url}`);
        }) as unknown as typeof fetch;

        const fetched = await fetchBerkas('https://worker.example.com/?action=file&key=berkas/2026/kk.pdf', {
            psbConfig: cfConfig,
            fetchImpl: fetchSpy,
            baseBackoffMs: 0,
        });
        expect(fetched.mime).toBe('application/pdf');
        expect(fetched.sumber).toBe('cloudflare_r2');
        expect(fetched.sha256).toBe(await computeSha256Hex(PDF_BYTES));

        const deleted = await deleteCloudBerkas('berkas/2026/kk.pdf', {
            psbConfig: cfConfig,
            fetchImpl: fetchSpy,
            baseBackoffMs: 0,
        });
        expect(deleted).toEqual({
            deleted: true,
            provider: 'cloudflare_r2',
            fileId: 'berkas/2026/kk.pdf',
        });

        // Origin mismatch MUST fail before calling fetch
        const mismatchFetch = vi.fn() as unknown as typeof fetch;
        await expect(
            fetchBerkas('https://evil.example.com/?action=file&key=berkas/2026/kk.pdf', {
                psbConfig: cfConfig,
                fetchImpl: mismatchFetch,
                baseBackoffMs: 0,
            })
        ).rejects.toSatisfy(
            (err: unknown) => err instanceof PermanentBerkasFetchError && err.code === 'ORIGIN_MISMATCH'
        );
        await expect(
            deleteCloudBerkas('https://evil.example.com/?action=file&key=berkas/2026/kk.pdf', {
                psbConfig: cfConfig,
                fetchImpl: mismatchFetch,
                baseBackoffMs: 0,
            })
        ).rejects.toSatisfy(
            (err: unknown) => err instanceof PermanentBerkasFetchError && err.code === 'ORIGIN_MISMATCH'
        );
        expect(mismatchFetch).not.toHaveBeenCalled();

        // HTTP 401 must throw PermanentBerkasFetchError immediately without retrying 3 times
        const unauthFetch = vi.fn(async () => new Response('Unauthorized', { status: 401 })) as unknown as typeof fetch;
        await expect(
            fetchBerkas('berkas/2026/kk.pdf', {
                psbConfig: cfConfig,
                fetchImpl: unauthFetch,
                baseBackoffMs: 0,
            })
        ).rejects.toSatisfy(
            (err: unknown) => err instanceof PermanentBerkasFetchError && err.code === 'CF_UNAUTHORIZED'
        );
        expect(unauthFetch).toHaveBeenCalledTimes(1);
    });

    it('fetches and deletes private Supabase Storage files using Admin JWT, rewrites /public/ -> /authenticated/, and blocks sb_secret_', async () => {
        expect(
            detectBerkasProvider('https://xyz.supabase.co/storage/v1/object/public/psb-berkas/2026/kk.pdf')
        ).toBe('supabase');

        const sbConfig = basePsbConfig({
            backendProvider: 'supabase',
            googleScriptUrl: 'https://xyz.supabase.co/rest/v1/psb_submissions',
            cloudApiKey: 'sb_publishable_test_key_only',
            cloudAdminKey: undefined,
            supabaseBucket: 'psb-berkas',
        });
        const adminJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYXV0aGVudGljYXRlZCJ9.sig';

        const sbFetch = vi.fn(async (url: string, init?: RequestInit) => {
            const headers = (init?.headers || {}) as Record<string, string>;
            expect(headers['apikey']).toBe('sb_publishable_test_key_only');
            expect(headers['Authorization']).toBe(`Bearer ${adminJwt}`);
            if (init?.method === 'GET') {
                expect(url).toBe('https://xyz.supabase.co/storage/v1/object/authenticated/psb-berkas/2026/kk.pdf');
                return new Response(PNG_BYTES, { status: 200, headers: { 'Content-Type': 'image/png' } });
            }
            if (init?.method === 'DELETE') {
                expect(url).toBe('https://xyz.supabase.co/storage/v1/object/psb-berkas/2026/kk.pdf');
                return new Response(JSON.stringify([{ name: '2026/kk.pdf' }]), { status: 200 });
            }
            throw new Error(`Unexpected Supabase call: ${init?.method} ${url}`);
        }) as unknown as typeof fetch;

        const fetched = await fetchBerkas(
            'https://xyz.supabase.co/storage/v1/object/public/psb-berkas/2026/kk.pdf',
            {
                psbConfig: sbConfig,
                supabaseAdminJwt: adminJwt,
                fetchImpl: sbFetch,
                baseBackoffMs: 0,
            }
        );
        expect(fetched.mime).toBe('image/png');
        expect(fetched.sumber).toBe('supabase');

        const deleted = await deleteCloudBerkas(
            'https://xyz.supabase.co/storage/v1/object/authenticated/psb-berkas/2026/kk.pdf',
            {
                psbConfig: sbConfig,
                supabaseAdminJwt: adminJwt,
                fetchImpl: sbFetch,
                baseBackoffMs: 0,
            }
        );
        expect(deleted).toEqual({
            deleted: true,
            provider: 'supabase',
            fileId: 'psb-berkas/2026/kk.pdf',
        });

        // Block sb_secret_, missing JWT, and origin mismatch before any network call
        const neverCalledFetch = vi.fn() as unknown as typeof fetch;
        await expect(
            fetchBerkas('https://xyz.supabase.co/storage/v1/object/authenticated/psb-berkas/2026/kk.pdf', {
                psbConfig: { ...sbConfig, cloudApiKey: 'sb_secret_forbidden_key' },
                supabaseAdminJwt: adminJwt,
                fetchImpl: neverCalledFetch,
                baseBackoffMs: 0,
            })
        ).rejects.toSatisfy(
            (err: unknown) => err instanceof PermanentBerkasFetchError && err.code === 'SUPABASE_SECRET_KEY_FORBIDDEN'
        );

        await expect(
            fetchBerkas('https://xyz.supabase.co/storage/v1/object/authenticated/psb-berkas/2026/kk.pdf', {
                psbConfig: sbConfig,
                fetchImpl: neverCalledFetch,
                baseBackoffMs: 0,
            })
        ).rejects.toSatisfy(
            (err: unknown) => err instanceof PermanentBerkasFetchError && err.code === 'SUPABASE_AUTH_REQUIRED'
        );

        await expect(
            fetchBerkas('https://attacker.supabase.co/storage/v1/object/authenticated/psb-berkas/2026/kk.pdf', {
                psbConfig: sbConfig,
                supabaseAdminJwt: adminJwt,
                fetchImpl: neverCalledFetch,
                baseBackoffMs: 0,
            })
        ).rejects.toSatisfy(
            (err: unknown) => err instanceof PermanentBerkasFetchError && err.code === 'ORIGIN_MISMATCH'
        );
        expect(neverCalledFetch).not.toHaveBeenCalled();
    });

    it('limits parallel downloads via runWithConcurrency', async () => {
        let active = 0;
        let maxSeen = 0;
        const items = [1, 2, 3, 4, 5, 6, 7];

        const out = await runWithConcurrency(
            items,
            async (n) => {
                active++;
                maxSeen = Math.max(maxSeen, active);
                await new Promise((r) => setTimeout(r, 15));
                active--;
                return n * 2;
            },
            3
        );

        expect(maxSeen).toBeLessThanOrEqual(3);
        expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
    });

    it('deletes GAS cloud file via POST action=deleteFile with ADMIN_KEY and handles Drive errors', async () => {
        const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
            expect(init?.method).toBe('POST');
            const parsed = JSON.parse(String(init?.body || '{}'));
            expect(parsed.action).toBe('deleteFile');
            expect(parsed.adminKey).toBe('super-secret-admin-key-32-chars-minimum');
            expect(parsed.fileId).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
            return new Response(
                JSON.stringify({
                    result: 'success',
                    success: true,
                    trashed: true,
                    fileId: parsed.fileId,
                }),
                { status: 200 }
            );
        }) as unknown as typeof fetch;

        const res = await deleteCloudBerkas(
            'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view',
            { psbConfig: basePsbConfig(), fetchImpl: mockFetch, baseBackoffMs: 0 }
        );
        expect(res).toEqual({
            deleted: true,
            provider: 'gas',
            trashed: true,
            fileId: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
        });

        const deniedFetch = vi.fn(async () =>
            new Response(
                JSON.stringify({
                    result: 'error',
                    message: 'Akses ditolak: berkas berada di luar folder tujuan PSB.',
                }),
                { status: 200 }
            )
        ) as unknown as typeof fetch;

        await expect(
            deleteCloudBerkas('1AbCdEfGhIjKlMnOpQrStUvWxYz012345', {
                psbConfig: basePsbConfig(),
                fetchImpl: deniedFetch,
                baseBackoffMs: 0,
            })
        ).rejects.toBeInstanceOf(PermanentBerkasFetchError);
        expect(deniedFetch).toHaveBeenCalledTimes(1);
    });

    it('deletes Firebase Storage file with retry and rejects unknown providers in deleteCloudBerkas', async () => {
        let attempts = 0;
        const deletedRefs: string[] = [];
        const res = await deleteCloudBerkas(
            'https://firebasestorage.googleapis.com/v0/b/test/o/tenants%2Ft1%2Fpsb%2Fkk.pdf?alt=media',
            {
                psbConfig: basePsbConfig(),
                sumberOverride: 'firebase',
                baseBackoffMs: 0,
                firebaseDeleteAdapter: {
                    deleteFromRef: async (refStr) => {
                        attempts++;
                        if (attempts < 2) throw new Error('Transient network hiccup');
                        deletedRefs.push(refStr);
                    },
                },
            }
        );

        expect(attempts).toBe(2);
        expect(res).toEqual({ deleted: true, provider: 'firebase' });
        expect(deletedRefs).toHaveLength(1);

        await expect(
            deleteCloudBerkas('https://unknown.example.com/file.pdf', {
                psbConfig: basePsbConfig(),
                sumberOverride: 'unknown_provider' as any,
            })
        ).rejects.toSatisfy(
            (err: unknown) =>
                err instanceof UnsupportedProviderBerkasError &&
                err.message === UNSUPPORTED_PROVIDER_BERKAS_MESSAGE
        );
    });
});
