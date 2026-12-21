import { describe, expect, it } from 'vitest';
import { buildPsbStandaloneCloudHelperJs } from '../services/psbCloudService';

describe('PSB Upload Resilience and Anti-Leakage on Failure', () => {
    it('buildPsbStandaloneCloudHelperJs includes compressPsbImageFileIfNeeded and statusCallback support', () => {
        const helperJs = buildPsbStandaloneCloudHelperJs({
            provider: 'gas',
            endpointObfuscatedExpr: '"aHR0cHM6Ly9zY3JpcHQuZ29vZ2xlLmNvbQ=="',
            driveFolderObfuscatedExpr: '"Zm9sZGVyLTEyMw=="',
            tahunAjaranAktif: '2026/2027',
            jenjangId: 1,
            sheetName: 'PSB_2026_2027',
            fieldLabelMapJson: '{}',
        });

        expect(helperJs).toContain('compressPsbImageFileIfNeeded');
        expect(helperJs).toContain('collectPsbFormPayload(form, statusCallback)');
        expect(helperJs).toContain('dispatchPsbToCloud(form, existingPayload, statusCallback)');
        expect(helperJs).toContain('canvas.toBlob');
        expect(helperJs).toContain('image/jpeg');
    });

    it('buildPsbStandaloneCloudHelperJs handles Supabase with status callbacks and compression', () => {
        const helperJs = buildPsbStandaloneCloudHelperJs({
            provider: 'supabase',
            endpointObfuscatedExpr: '"aHR0cHM6Ly9leGFtcGxlLnN1cGFiYXNlLmNv"',
            supabaseBucket: 'santri-berkas',
            apiKey: 'sb_pub_test',
            tahunAjaranAktif: '2026/2027',
            jenjangId: 1,
            sheetName: 'PSB_2026_2027',
            fieldLabelMapJson: '{}',
        });

        expect(helperJs).toContain('compressPsbImageFileIfNeeded');
        expect(helperJs).toContain('uploadFileToSupabaseStorage');
        expect(helperJs).toContain('statusCallback');
    });

    it('buildPsbStandaloneCloudHelperJs handles Cloudflare R2 with multipart and status reporting', () => {
        const helperJs = buildPsbStandaloneCloudHelperJs({
            provider: 'cloudflare_r2',
            endpointObfuscatedExpr: '"aHR0cHM6Ly93b3JrZXIuZXhhbXBsZS5jb20="',
            publicKey: 'pub_test_123',
            tahunAjaranAktif: '2026/2027',
            jenjangId: 1,
            sheetName: 'PSB_2026_2027',
            fieldLabelMapJson: '{}',
        });

        expect(helperJs).toContain('compressPsbImageFileIfNeeded');
        expect(helperJs).toContain('statusCallback');
        expect(helperJs).toContain('multipart.append');
    });

    it('buildPsbStandaloneCloudHelperJs handles Cloudflare D1+R2 with multipart and status reporting', () => {
        const helperJs = buildPsbStandaloneCloudHelperJs({
            provider: 'cloudflare_d1',
            endpointObfuscatedExpr: '"aHR0cHM6Ly93b3JrZXIuZXhhbXBsZS5jb20="',
            publicKey: 'pub_test_123',
            tahunAjaranAktif: '2026/2027',
            jenjangId: 1,
            sheetName: 'PSB_2026_2027',
            fieldLabelMapJson: '{}',
        });

        expect(helperJs).toContain('compressPsbImageFileIfNeeded');
        expect(helperJs).toContain('statusCallback');
        expect(helperJs).toContain('multipart.append');
    });

    const loadGasHelper = (fetchImpl: any) => {
        const reversedEndpoint = Buffer.from(encodeURIComponent('https://script.google.com/macros/s/test/exec'), 'utf8')
            .toString('base64')
            .split('')
            .reverse()
            .join('');
        const helperJs = buildPsbStandaloneCloudHelperJs({
            provider: 'gas',
            endpointObfuscatedExpr: JSON.stringify(reversedEndpoint),
            driveFolderObfuscatedExpr: '""',
            publicKey: 'pub_test_key',
            tahunAjaranAktif: '2026/2027',
            jenjangId: 1,
            sheetName: 'PSB_2026_2027',
            fieldLabelMapJson: '{"uploadKk":"Kartu Keluarga"}',
        });

        const fn = new Function(
            'fetch',
            'atob',
            'btoa',
            'window',
            'document',
            'FormData',
            'File',
            'FileReader',
            'alert',
            'console',
            `${helperJs}\nreturn { dispatchPsbToCloud, collectPsbFormPayload };`
        );

        class FakeFileReader {
            result: any = null;
            onload: any = null;
            onerror: any = null;
            readAsDataURL() {
                this.result = 'data:application/pdf;base64,JVBERi0xLjQK';
                if (this.onload) this.onload();
            }
        }

        const mockWindow = { location: { href: 'https://psb.example.com' } };
        const mockDoc = { querySelector: () => null };
        return fn(
            fetchImpl,
            (s: string) => Buffer.from(s, 'base64').toString('utf8'),
            (s: string) => Buffer.from(s, 'utf8').toString('base64'),
            mockWindow,
            mockDoc,
            FormData,
            File,
            FakeFileReader,
            () => {},
            console
        );
    };

    const makeSamplePayload = (withFile = true) => ({
        data: { namaLengkap: 'Santri Uji', nomorRegistrasi: 'REG-001' },
        pendingFiles: withFile
            ? [{ targetKey: 'uploadKk', fieldLabel: 'Kartu Keluarga', file: new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'kk.pdf', { type: 'application/pdf' }) }]
            : [],
    });

    it('rejects GAS JSON errors instead of swallowing them silently', async () => {
        const fakeFetch = async () => ({
            ok: true,
            type: 'cors',
            status: 200,
            text: async () => JSON.stringify({ result: 'error', success: false, message: 'Tipe berkas tidak diizinkan (text/plain).' }),
        });
        const { dispatchPsbToCloud } = loadGasHelper(fakeFetch);
        await expect(dispatchPsbToCloud({}, makeSamplePayload(true))).rejects.toThrow(/Tipe berkas tidak diizinkan/);
    });

    it('rejects GAS non-JSON HTML error pages and empty responses', async () => {
        const htmlFetch = async () => ({
            ok: true,
            type: 'cors',
            status: 200,
            text: async () => '<html><body>Google Drive Quota Exceeded</body></html>',
        });
        const emptyFetch = async () => ({
            ok: true,
            type: 'cors',
            status: 200,
            text: async () => '   ',
        });

        await expect(loadGasHelper(htmlFetch).dispatchPsbToCloud({}, makeSamplePayload(true))).rejects.toThrow(/bukan JSON/i);
        await expect(loadGasHelper(emptyFetch).dispatchPsbToCloud({}, makeSamplePayload(true))).rejects.toThrow(/kosong/i);
    });

    it('does not fall back to no-cors and fails closed on network TypeError', async () => {
        let calls = 0;
        const modes: string[] = [];
        const netFailFetch = async (_url: string, init: any) => {
            calls++;
            modes.push(init?.mode || 'default');
            const err = new TypeError('Failed to fetch');
            throw err;
        };
        const { dispatchPsbToCloud } = loadGasHelper(netFailFetch);
        await expect(dispatchPsbToCloud({}, makeSamplePayload(true))).rejects.toThrow(/belum tersimpan/i);
        expect(calls).toBe(1);
        expect(modes).not.toContain('no-cors');
    });

    it('rejects GAS response when uploadedFilesCount is lower than pendingFiles length and accepts valid success', async () => {
        const partialFetch = async () => ({
            ok: true,
            type: 'cors',
            status: 200,
            text: async () => JSON.stringify({ result: 'success', success: true, uploadedFilesCount: 0 }),
        });
        await expect(loadGasHelper(partialFetch).dispatchPsbToCloud({}, makeSamplePayload(true))).rejects.toThrow(/Sebagian berkas gagal/);

        const okFetch = async () => ({
            ok: true,
            type: 'cors',
            status: 200,
            text: async () => JSON.stringify({ result: 'success', success: true, uploadedFilesCount: 1 }),
        });
        const res = await loadGasHelper(okFetch).dispatchPsbToCloud({}, makeSamplePayload(true));
        expect(res.success).toBe(true);
    });

    it('rejects opaque responses from GAS fetch', async () => {
        const opaqueFetch = async () => ({ ok: false, type: 'opaque', status: 0, text: async () => '' });
        await expect(loadGasHelper(opaqueFetch).dispatchPsbToCloud({}, makeSamplePayload(true))).rejects.toThrow(/tidak dapat diverifikasi/i);
    });
});

