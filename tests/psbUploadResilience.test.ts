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
});
