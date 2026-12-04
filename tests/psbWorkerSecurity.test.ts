import { describe, expect, it } from 'vitest';
import {
    PSB_CLOUDFLARE_D1_WORKER_SCRIPT,
    PSB_CLOUDFLARE_R2_WORKER_SCRIPT,
} from '../services/psbCloudService';

type WorkerModule = {
    fetch: (request: Request, env: any) => Promise<Response>;
};

function instantiateWorker(script: string): WorkerModule {
    const transformed = script.replace(/\bexport\s+default\s+/, 'return ');
    const factory = new Function(transformed);
    return factory() as WorkerModule;
}

function makeMockR2Bucket(initialObjects?: Record<string, { body: Uint8Array | string; contentType?: string }>) {
    const store = new Map<string, { body: Uint8Array; httpMetadata: { contentType?: string } }>();
    if (initialObjects) {
        for (const [k, v] of Object.entries(initialObjects)) {
            const bytes = typeof v.body === 'string' ? new TextEncoder().encode(v.body) : v.body;
            store.set(k, { body: bytes, httpMetadata: { contentType: v.contentType } });
        }
    }

    return {
        store,
        async get(key: string) {
            const entry = store.get(key);
            if (!entry) return null;
            return {
                key,
                body: entry.body,
                httpMetadata: entry.httpMetadata,
                writeHttpMetadata(headers: Headers) {
                    if (entry.httpMetadata?.contentType) {
                        headers.set('Content-Type', entry.httpMetadata.contentType);
                    }
                },
                async json() {
                    return JSON.parse(new TextDecoder().decode(entry.body));
                },
            };
        },
        async put(key: string, value: any, options?: { httpMetadata?: { contentType?: string } }) {
            let bytes: Uint8Array;
            if (value instanceof Uint8Array) {
                bytes = value;
            } else if (typeof value === 'string') {
                bytes = new TextEncoder().encode(value);
            } else if (value instanceof ArrayBuffer) {
                bytes = new Uint8Array(value);
            } else {
                bytes = new TextEncoder().encode(String(value));
            }
            store.set(key, {
                body: bytes,
                httpMetadata: options?.httpMetadata || {},
            });
        },
        async delete(key: string) {
            store.delete(key);
        },
        async list(options?: { prefix?: string; cursor?: string; limit?: number }) {
            const prefix = options?.prefix || '';
            const limit = options?.limit || 1000;
            const start = options?.cursor ? parseInt(options.cursor, 10) : 0;
            const matchingKeys = Array.from(store.keys())
                .filter((k) => k.startsWith(prefix))
                .sort();
            const slice = matchingKeys.slice(start, start + limit);
            const hasMore = start + slice.length < matchingKeys.length;
            return {
                objects: slice.map((key) => ({ key })),
                truncated: hasMore,
                cursor: hasMore ? String(start + slice.length) : undefined,
            };
        },
    };
}

function makeMockD1() {
    const rows: Array<Record<string, any>> = [];
    return {
        rows,
        prepare(sql: string) {
            let bound: any[] = [];
            const stmt = {
                bind(...args: any[]) {
                    bound = args;
                    return stmt;
                },
                async run() {
                    if (/^INSERT INTO psb_submissions/i.test(sql)) {
                        rows.push({
                            id: bound[0],
                            tahun_ajaran: bound[1],
                            jenjang_id: bound[2],
                            sheet_name: bound[3],
                            nama_lengkap: bound[4],
                            data_json: bound[5],
                            created_at: bound[6],
                        });
                    }
                    return { success: true };
                },
                async all() {
                    let filtered = rows.slice();
                    let limit: number | null = null;
                    let offset = 0;
                    if (sql.includes('WHERE tahun_ajaran = ?')) {
                        const ta = bound[0];
                        filtered = filtered.filter((r) => r.tahun_ajaran === ta);
                        if (sql.includes('LIMIT ? OFFSET ?')) {
                            limit = Number(bound[1]);
                            offset = Number(bound[2]);
                        }
                    } else if (sql.includes('LIMIT ? OFFSET ?')) {
                        limit = Number(bound[0]);
                        offset = Number(bound[1]);
                    }
                    filtered.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
                    if (limit !== null) {
                        filtered = filtered.slice(offset, offset + limit);
                    }
                    return { results: filtered };
                },
            };
            return stmt;
        },
    };
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
const HTML_BYTES = new TextEncoder().encode('<html><script>alert(1)</script></html>');

function toBase64(bytes: Uint8Array): string {
    return Buffer.from(bytes).toString('base64');
}

describe('PSB Cloudflare Workers security hardening (Fase C)', () => {
    const PUB = 'cf_pub_write_key_1234567890';
    const ADM = 'cf_adm_secret_key_9876543210_diff';

    const workerCases = [
        { name: 'Cloudflare D1+R2', service: 'esantri-psb-cf-d1', script: PSB_CLOUDFLARE_D1_WORKER_SCRIPT, hasDb: true },
        { name: 'Cloudflare R2-only', service: 'esantri-psb-cf-r2', script: PSB_CLOUDFLARE_R2_WORKER_SCRIPT, hasDb: false },
    ];

    it.each(workerCases)('$name static guarantees: SCRIPT_VERSION=2, dual keys, no Math.random, no env.API_KEY', ({ script }) => {
        expect(script).toContain('SCRIPT_VERSION = 2');
        expect(script).toContain('PUBLIC_WRITE_KEY');
        expect(script).toContain('ADMIN_KEY');
        expect(script).not.toContain('env.API_KEY');
        expect(script).not.toContain('Math.random');
        expect(script).not.toContain('slugify(namaLengkap)');
        expect(script).not.toContain('public, max-age=86400');
    });

    it.each(workerCases)('$name enforces CORS allow-headers, public version without leaks, and fail-closed dual-key auth', async ({ service, script, hasDb }) => {
        const worker = instantiateWorker(script);
        const r2 = makeMockR2Bucket({
            'berkas/2026-2027/PSB-2026-REG-ABCDEF_AF_kk-1234.pdf': { body: PDF_BYTES, contentType: 'application/pdf' },
        });
        const db = hasDb ? makeMockD1() : undefined;

        const preflight = await worker.fetch(new Request('https://psb.example.workers.dev', { method: 'OPTIONS' }), { R2_BUCKET: r2, DB: db });
        expect(preflight.status).toBe(204);
        const allowHeaders = preflight.headers.get('Access-Control-Allow-Headers') || '';
        expect(allowHeaders).toContain('X-Public-Key');
        expect(allowHeaders).toContain('X-Admin-Key');

        // Public version needs no auth and never leaks config status
        const verRes = await worker.fetch(new Request('https://psb.example.workers.dev?action=version'), {});
        expect(verRes.status).toBe(200);
        const verJson: any = await verRes.json();
        expect(verJson).toEqual({
            result: 'success',
            success: true,
            scriptVersion: 2,
            service,
        });

        // Missing keys -> fail closed (401 UNAUTHORIZED)
        const noEnvList = await worker.fetch(new Request('https://psb.example.workers.dev'), { R2_BUCKET: r2, DB: db });
        expect(noEnvList.status).toBe(401);
        expect((await noEnvList.json()).errorCode).toBe('UNAUTHORIZED');

        const noEnvFile = await worker.fetch(
            new Request('https://psb.example.workers.dev?action=file&key=' + encodeURIComponent('berkas/2026-2027/PSB-2026-REG-ABCDEF_AF_kk-1234.pdf')),
            { R2_BUCKET: r2, DB: db }
        );
        expect(noEnvFile.status).toBe(401);

        // Identical ADMIN_KEY and PUBLIC_WRITE_KEY -> fail closed for both
        const sameKeyEnv = { PUBLIC_WRITE_KEY: PUB, ADMIN_KEY: PUB, R2_BUCKET: r2, DB: db };
        const sameAdminRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', { headers: { 'X-Admin-Key': PUB } }),
            sameKeyEnv
        );
        expect(sameAdminRes.status).toBe(401);

        const samePubRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Public-Key': PUB },
                body: JSON.stringify({ namaLengkap: 'Test' }),
            }),
            sameKeyEnv
        );
        expect(samePubRes.status).toBe(401);

        // Normal dual-key env
        const env = { PUBLIC_WRITE_KEY: PUB, ADMIN_KEY: ADM, R2_BUCKET: r2, DB: db };

        // PUBLIC_WRITE_KEY cannot read list, get file, diagnose, or deleteFile
        expect((await worker.fetch(new Request('https://psb.example.workers.dev', { headers: { 'X-Public-Key': PUB } }), env)).status).toBe(401);
        expect((await worker.fetch(new Request('https://psb.example.workers.dev', { headers: { Authorization: `Bearer ${PUB}` } }), env)).status).toBe(401);
        expect((await worker.fetch(
            new Request('https://psb.example.workers.dev?action=file&key=' + encodeURIComponent('berkas/2026-2027/PSB-2026-REG-ABCDEF_AF_kk-1234.pdf'), {
                headers: { 'X-Admin-Key': PUB },
            }),
            env
        )).status).toBe(401);
        expect((await worker.fetch(
            new Request('https://psb.example.workers.dev?action=diagnose', {
                method: 'POST',
                headers: { 'X-Public-Key': PUB },
            }),
            env
        )).status).toBe(401);
        expect((await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Public-Key': PUB },
                body: JSON.stringify({ action: 'diagnose' }),
            }),
            env
        )).status).toBe(401);

        // ADMIN_KEY cannot be used on public submission POST
        const adminSubmitAttempt = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Admin-Key': ADM },
                body: JSON.stringify({ namaLengkap: 'Ahmad' }),
            }),
            env
        );
        expect(adminSubmitAttempt.status).toBe(401);

        // ADMIN_KEY succeeds on diagnose
        const diagRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Admin-Key': ADM },
                body: JSON.stringify({ action: 'diagnose' }),
            }),
            env
        );
        expect(diagRes.status).toBe(200);
        const diagJson: any = await diagRes.json();
        expect(diagJson.diagnostics.hasPublicWriteKey).toBe(true);
        expect(diagJson.diagnostics.hasAdminKey).toBe(true);
        expect(diagJson.diagnostics.keysEqual).toBe(false);
        expect(diagJson.diagnostics.hasR2Binding).toBe(true);

        // Private file download requires ADMIN_KEY + validates key safety + returns private headers
        const badPathRes = await worker.fetch(
            new Request('https://psb.example.workers.dev?action=file&key=' + encodeURIComponent('berkas/../secret.txt'), {
                headers: { 'X-Admin-Key': ADM },
            }),
            env
        );
        expect(badPathRes.status).toBe(400);

        const goodFileRes = await worker.fetch(
            new Request('https://psb.example.workers.dev?action=file&key=' + encodeURIComponent('berkas/2026-2027/PSB-2026-REG-ABCDEF_AF_kk-1234.pdf'), {
                headers: { 'X-Admin-Key': ADM },
            }),
            env
        );
        expect(goodFileRes.status).toBe(200);
        expect(goodFileRes.headers.get('Cache-Control')).toBe('private, no-store');
        expect(goodFileRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

        // ADMIN_KEY can delete file using stored ?action=file&key=... URL
        const delRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Admin-Key': ADM },
                body: JSON.stringify({
                    action: 'deleteFile',
                    fileUrl: 'https://psb.example.workers.dev?action=file&key=' + encodeURIComponent('berkas/2026-2027/PSB-2026-REG-ABCDEF_AF_kk-1234.pdf'),
                }),
            }),
            env
        );
        expect(delRes.status).toBe(200);
        expect(r2.store.has('berkas/2026-2027/PSB-2026-REG-ABCDEF_AF_kk-1234.pdf')).toBe(false);
    });

    it.each(workerCases)('$name handles multipart/form-data primary + bounded JSON compat, sanitizes fields without quote prefix, blocks honeypot/bad MIME/spoofed magic bytes/rate limit, and strips PII from R2 keys', async ({ script, hasDb }) => {
        const worker = instantiateWorker(script);
        const r2 = makeMockR2Bucket();
        const db = hasDb ? makeMockD1() : undefined;
        const env = { PUBLIC_WRITE_KEY: PUB, ADMIN_KEY: ADM, R2_BUCKET: r2, DB: db };

        // 1. Multipart upload with spoofed client extension (.exe) but genuine PNG bytes
        const fd = new FormData();
        fd.append('payload', JSON.stringify({
            namaLengkap: '=CMD|Ahmad\x00Fulan',
            tahunAjaranAktif: '2026/2027',
            nomorRegistrasi: 'PSB-2026-REG-TEST99',
            _hp: '',
        }));
        fd.append('fieldLabels', JSON.stringify({ fileFoto: 'Pas Foto Santri' }));
        fd.append('fileFoto', new File([PNG_BYTES], 'virus.exe', { type: 'image/png' }));

        const mpRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'X-Public-Key': PUB },
                body: fd,
            }),
            env
        );
        expect(mpRes.status).toBe(200);
        const mpJson: any = await mpRes.json();
        expect(mpJson.success).toBe(true);
        expect(mpJson.id).toMatch(/^[0-9a-f-]{36}$/i);

        // Verify R2 berkas key has no full name slug and derives .png extension strictly from MIME
        const berkasKeys = Array.from(r2.store.keys()).filter((k) => k.startsWith('berkas/'));
        expect(berkasKeys.length).toBe(1);
        expect(berkasKeys[0]).toMatch(/^berkas\/2026-2027\/PSB-2026-REG-TEST99_CA_foto-[A-Z0-9]{4}\.png$/);
        expect(berkasKeys[0].toLowerCase()).not.toContain('ahmad');
        expect(berkasKeys[0].toLowerCase()).not.toContain('fulan');
        expect(berkasKeys[0]).not.toContain('.exe');

        // Verify stored record preserves '=...' without spreadsheet "'" prefix and strips control byte \x00
        const listRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', { headers: { 'X-Admin-Key': ADM } }),
            env
        );
        expect(listRes.status).toBe(200);
        const listJson: any = await listRes.json();
        expect(listJson.records.length).toBe(1);
        expect(listJson.records[0].namaLengkap).toBe('=CMD|AhmadFulan');

        // 2. Legacy JSON+base64 compat (via X-API-Key transition header)
        const legacyRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-API-Key': PUB },
                body: JSON.stringify({
                    namaLengkap: 'Budi Santoso',
                    tahunAjaranAktif: '2026/2027',
                    fileKk: {
                        isFile: true,
                        name: 'kk.pdf',
                        mime: 'application/pdf',
                        data: 'data:application/pdf;base64,' + toBase64(PDF_BYTES),
                        fieldLabel: 'Kartu Keluarga',
                    },
                }),
            }),
            env
        );
        expect(legacyRes.status).toBe(200);

        // 3. Honeypot (_hp dan website_hp) mengembalikan sukses palsu 200 tanpa menulis ke D1 maupun R2
        const r2SizeBeforeHp = r2.store.size;
        const dbRowsBeforeHp = db ? db.rows.length : 0;

        const hpRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Public-Key': PUB },
                body: JSON.stringify({
                    namaLengkap: 'Bot JSON',
                    tahunAjaranAktif: '2026/2027',
                    _hp: 'http://spam.example',
                    fileFoto: { isFile: true, name: 'bot.png', mime: 'image/png', data: toBase64(PNG_BYTES) },
                }),
            }),
            env
        );
        expect(hpRes.status).toBe(200);
        expect(await hpRes.json()).toEqual({ result: 'success', success: true });
        expect(r2.store.size).toBe(r2SizeBeforeHp);
        if (db) expect(db.rows.length).toBe(dbRowsBeforeHp);

        const hpFd = new FormData();
        hpFd.append('payload', JSON.stringify({
            namaLengkap: 'Bot Multipart',
            tahunAjaranAktif: '2026/2027',
            website_hp: 'promo-slot',
        }));
        hpFd.append('fileFoto', new File([PNG_BYTES], 'bot.png', { type: 'image/png' }));
        const hpMpRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'X-Public-Key': PUB },
                body: hpFd,
            }),
            env
        );
        expect(hpMpRes.status).toBe(200);
        expect(await hpMpRes.json()).toEqual({ result: 'success', success: true });
        expect(r2.store.size).toBe(r2SizeBeforeHp);
        if (db) expect(db.rows.length).toBe(dbRowsBeforeHp);

        // 4. Reject SVG MIME
        const svgRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Public-Key': PUB },
                body: JSON.stringify({
                    namaLengkap: 'XSS',
                    fileFoto: { isFile: true, name: 'x.svg', mime: 'image/svg+xml', data: toBase64(HTML_BYTES) },
                }),
            }),
            env
        );
        expect(svgRes.status).toBe(400);

        // 5. Reject magic-bytes mismatch (HTML disguised as image/png)
        const spoofRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Public-Key': PUB },
                body: JSON.stringify({
                    namaLengkap: 'Spoof',
                    fileFoto: { isFile: true, name: 'x.png', mime: 'image/png', data: toBase64(HTML_BYTES) },
                }),
            }),
            env
        );
        expect(spoofRes.status).toBe(400);

        // 6. Rate limiter berjalan SEBELUM parseSubmissionRequest untuk permintaan publik (JSON invalid/multipart -> 429, bukan 400) dan admin bebas rate limit
        let rateLimiterCalls = 0;
        const rlEnv = {
            ...env,
            RATE_LIMITER: {
                async limit() {
                    rateLimiterCalls += 1;
                    return { success: false };
                },
            },
        };
        const rlRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Public-Key': PUB, 'CF-Connecting-IP': '1.2.3.4' },
                body: JSON.stringify({ namaLengkap: 'Flood' }),
            }),
            rlEnv
        );
        expect(rlRes.status).toBe(429);

        // Body JSON tidak valid tetap ditolak 429 sebelum parse (bukan 400 INVALID_REQUEST)
        const rlInvalidJsonRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Public-Key': PUB, 'CF-Connecting-IP': '1.2.3.4' },
                body: '{invalid-json',
            }),
            rlEnv
        );
        expect(rlInvalidJsonRes.status).toBe(429);

        // Multipart publik juga ditolak 429 sebelum parse
        const rlInvalidMpRes = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'multipart/form-data; boundary=---broken', 'X-Public-Key': PUB, 'CF-Connecting-IP': '1.2.3.4' },
                body: 'not-valid-multipart',
            }),
            rlEnv
        );
        expect(rlInvalidMpRes.status).toBe(429);

        // Admin request (action dalam JSON body) tidak terkena rate limit
        const callsBeforeAdmin = rateLimiterCalls;
        const adminDiagLimitedEnv = await worker.fetch(
            new Request('https://psb.example.workers.dev', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Admin-Key': ADM, 'CF-Connecting-IP': '1.2.3.4' },
                body: JSON.stringify({ action: 'diagnose' }),
            }),
            rlEnv
        );
        expect(adminDiagLimitedEnv.status).toBe(200);
        expect(rateLimiterCalls).toBe(callsBeforeAdmin);
    });

    it('R2-only Worker writes per-submission objects without overwriting concurrent submits and paginates with read-only legacy index fallback', async () => {
        const worker = instantiateWorker(PSB_CLOUDFLARE_R2_WORKER_SCRIPT);
        const r2 = makeMockR2Bucket();
        await r2.put(
            'psb_submissions_index.json',
            JSON.stringify([
                { namaLengkap: 'Legacy 2025', tahunAjaranAktif: '2025/2026' },
                { namaLengkap: 'Legacy 2026', tahunAjaranAktif: '2026/2027' },
            ]),
            { httpMetadata: { contentType: 'application/json' } }
        );

        const env = { PUBLIC_WRITE_KEY: PUB, ADMIN_KEY: ADM, R2_BUCKET: r2 };

        // Concurrent submissions should NOT overwrite each other and MUST NOT overwrite psb_submissions_index.json
        await Promise.all([
            worker.fetch(
                new Request('https://psb.example.workers.dev', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-Public-Key': PUB },
                    body: JSON.stringify({ namaLengkap: 'Santri Satu', tahunAjaranAktif: '2026/2027' }),
                }),
                env
            ),
            worker.fetch(
                new Request('https://psb.example.workers.dev', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-Public-Key': PUB },
                    body: JSON.stringify({ namaLengkap: 'Santri Dua', tahunAjaranAktif: '2026/2027' }),
                }),
                env
            ),
        ]);

        const subKeys = Array.from(r2.store.keys()).filter((k) => k.startsWith('submissions/2026-2027/'));
        expect(subKeys.length).toBe(2);

        // Legacy index remains untouched (read-only)
        const legacyRaw = await (await r2.get('psb_submissions_index.json'))!.json();
        expect(legacyRaw.length).toBe(2);

        // Paginated GET with limit=1 and tahunAjaran=2026/2027
        const page1Res = await worker.fetch(
            new Request('https://psb.example.workers.dev?tahunAjaran=2026%2F2027&limit=1', {
                headers: { 'X-Admin-Key': ADM },
            }),
            env
        );
        const page1: any = await page1Res.json();
        expect(page1.truncated).toBe(true);
        expect(page1.nextCursor).toBeTruthy();
        // Page 1 includes filtered legacy record + 1 submission record
        expect(page1.records.map((r: any) => r.namaLengkap)).toContain('Legacy 2026');
        expect(page1.records.length).toBe(2);

        const page2Res = await worker.fetch(
            new Request('https://psb.example.workers.dev?tahunAjaran=2026%2F2027&limit=1&cursor=' + encodeURIComponent(page1.nextCursor), {
                headers: { 'X-Admin-Key': ADM },
            }),
            env
        );
        const page2: any = await page2Res.json();
        expect(page2.truncated).toBe(false);
        expect(page2.nextCursor).toBeNull();
        expect(page2.records.length).toBe(1);
    });
});
