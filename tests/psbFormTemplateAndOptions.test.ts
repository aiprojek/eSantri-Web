import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { initialSettings } from '../data/mock';
import {
    applyPsbTemplateToConfig,
    escapePsbHtml,
    formatPsbDeadlineLabel,
    formatPsbWaNumber,
    parsePsbDeadlineDateTime,
    parsePsbGelombangNumber,
    resolvePendaftarGelombang,
    syncActivePsbTemplateInConfig,
} from '../components/psb/utils/psbUtils';
import { CustomFieldEditor } from '../components/psb/common/CustomFieldEditor';
import { buildPsbStandaloneCloudHelperJs } from '../services/psbCloudService';
import { sanitizePsbTemplateForPublic } from '../utils/secretSanitizer';
import type { PsbConfig, PsbCustomField, PsbFormTemplate } from '../types';

describe('PSB Form Builder: per-template deadline, admin WA, and choice options', () => {
    const templateA: PsbFormTemplate = {
        id: 'tpl-gel-1',
        name: 'Gelombang 1 MTs',
        tahunAjaranAktif: '2026/2027',
        targetJenjangId: 1,
        activeFields: ['namaLengkap', 'nik'],
        requiredStandardFields: ['namaLengkap'],
        requiredDocuments: ['Kartu Keluarga'],
        customFields: [],
        submissionMethod: 'hybrid',
        registrationDeadline: '2026-06-30',
        registrationDeadlineTime: '15:30',
        nomorHpAdmin: '081111111111',
        cloudApiKey: 'SECRET_API_KEY',
        cloudAdminKey: 'SECRET_ADMIN_KEY_12345678901234567890123456789012',
    };

    const templateBNoDeadline: PsbFormTemplate = {
        id: 'tpl-gel-2',
        name: 'Gelombang 2 MA',
        tahunAjaranAktif: '2026/2027',
        targetJenjangId: 2,
        activeFields: ['namaLengkap'],
        requiredStandardFields: ['namaLengkap'],
        requiredDocuments: [],
        customFields: [],
        submissionMethod: 'whatsapp',
    };

    it('applyPsbTemplateToConfig isolates registrationDeadline per template and avoids leaking previous deadline', () => {
        const baseConfig: PsbConfig = {
            ...initialSettings.psbConfig,
            registrationDeadline: '2026-05-01',
            nomorHpAdmin: '08123456789',
            templates: [templateA, templateBNoDeadline],
        };

        const loadedA = applyPsbTemplateToConfig(baseConfig, templateA);
        expect(loadedA.registrationDeadline).toBe('2026-06-30');
        expect(loadedA.registrationDeadlineTime).toBe('15:30');
        expect(loadedA.nomorHpAdmin).toBe('081111111111');

        // Switching to template without a deadline MUST clear previous deadline & time
        const loadedB = applyPsbTemplateToConfig(loadedA, templateBNoDeadline);
        expect(loadedB.registrationDeadline).toBe('');
        expect(loadedB.registrationDeadlineTime).toBe('');
        // Legacy template with undefined nomorHpAdmin keeps existing nomorHpAdmin safely
        expect(loadedB.nomorHpAdmin).toBe('081111111111');
    });

    it('syncActivePsbTemplateInConfig updates only the active template deadline & WA without mutating other templates', () => {
        const currentConfig: PsbConfig = {
            ...initialSettings.psbConfig,
            registrationDeadline: '2026-07-15',
            registrationDeadlineTime: '17:00',
            nomorHpAdmin: '+62 822-3344-5566',
            templates: [templateA, templateBNoDeadline],
        };

        const synced = syncActivePsbTemplateInConfig(currentConfig, templateBNoDeadline.id);
        expect(synced).toBeDefined();
        expect(synced![0].registrationDeadline).toBe('2026-06-30');
        expect(synced![0].registrationDeadlineTime).toBe('15:30');
        expect(synced![0].nomorHpAdmin).toBe('081111111111');
        expect(synced![1].registrationDeadline).toBe('2026-07-15');
        expect(synced![1].registrationDeadlineTime).toBe('17:00');
        expect(synced![1].nomorHpAdmin).toBe('+62 822-3344-5566');
    });

    it('sanitizePsbTemplateForPublic preserves registrationDeadline and nomorHpAdmin while stripping private keys', () => {
        const sanitized = sanitizePsbTemplateForPublic(templateA);
        expect(sanitized.registrationDeadline).toBe('2026-06-30');
        expect(sanitized.registrationDeadlineTime).toBe('15:30');
        expect(sanitized.nomorHpAdmin).toBe('081111111111');
        expect((sanitized as any).cloudApiKey).toBeUndefined();
        expect((sanitized as any).cloudAdminKey).toBeUndefined();
    });

    it('parsePsbDeadlineDateTime and formatPsbDeadlineLabel handle explicit closing times and end-of-day fallback', () => {
        const withTime = parsePsbDeadlineDateTime('2026-06-30', '15:30');
        expect(withTime).not.toBeNull();
        expect(withTime!.getHours()).toBe(15);
        expect(withTime!.getMinutes()).toBe(30);
        expect(withTime!.getSeconds()).toBe(0);

        const dateOnly = parsePsbDeadlineDateTime('2026-06-30', '');
        expect(dateOnly).not.toBeNull();
        expect(dateOnly!.getHours()).toBe(23);
        expect(dateOnly!.getMinutes()).toBe(59);
        expect(dateOnly!.getSeconds()).toBe(59);

        expect(parsePsbDeadlineDateTime('', '15:30')).toBeNull();
        expect(formatPsbDeadlineLabel('2026-06-30', '15:30')).toBe('2026-06-30 15:30');
        expect(formatPsbDeadlineLabel('2026-06-30', '')).toBe('2026-06-30');
        expect(formatPsbDeadlineLabel('2026-06-30', '9:05')).toBe('2026-06-30 09:05');
    });

    it('formatPsbWaNumber normalizes Indonesian phone variants and falls back to pondok phone', () => {
        expect(formatPsbWaNumber('0812-3456-7890')).toBe('6281234567890');
        expect(formatPsbWaNumber('+62 812 3456 7890')).toBe('6281234567890');
        expect(formatPsbWaNumber('81234567890')).toBe('6281234567890');
        expect(formatPsbWaNumber('', '085611122233')).toBe('6285611122233');
        expect(formatPsbWaNumber('123', '')).toBe('');
    });

    it('escapePsbHtml escapes special characters in option strings containing commas and quotes', () => {
        expect(escapePsbHtml('Program A, Kelas "Unggulan" & Tahfizh')).toBe(
            'Program A, Kelas &quot;Unggulan&quot; &amp; Tahfizh'
        );
    });

    it('CustomFieldEditor renders per-option add/remove controls and preserves commas within a single option', () => {
        const fields: PsbCustomField[] = [
            {
                id: 'field_program',
                type: 'select',
                label: 'Pilih Program',
                required: true,
                options: ['Tahfizh 30 Juz, Gratis Asrama', 'Reguler, Non-Asrama'],
            },
        ];

        const html = renderToStaticMarkup(
            React.createElement(CustomFieldEditor, {
                fields,
                onChange: () => {},
            })
        );

        expect(html).toContain('Tambah Opsi');
        expect(html).toContain('Hapus opsi 1');
        expect(html).toContain('Hapus opsi 2');
        expect(html).toContain('value="Tahfizh 30 Juz, Gratis Asrama"');
        expect(html).toContain('value="Reguler, Non-Asrama"');
        expect(html).not.toContain('pisahkan dengan tanda koma');
    });

    it('buildPsbStandaloneCloudHelperJs produces syntax-valid JS with timeout & escaped regex across all cloud providers', () => {
        for (const provider of ['gas', 'supabase', 'cloudflare_d1', 'cloudflare_r2'] as const) {
            const js = buildPsbStandaloneCloudHelperJs({
                provider,
                endpointObfuscatedExpr: '"https://example.supabase.co"',
                apiKey: 'sb_publishable_demo',
                publicKey: 'pub_demo',
                sheetName: 'Pendaftar Baru',
                fieldLabelMapJson: '{}',
                e2eePublicKey: 'AAAA',
                e2eeKeyId: 'kid_demo',
            });
            expect(() => new Function(js)).not.toThrow();
            expect(js).toContain('/\\/rest\\/v1\\//i.test(_SEC_TARGET_EP)');
            expect(js).not.toContain('//rest/v1//i.test');
            expect(js).toContain('psbFetchWithTimeout');
            expect(js).toContain('AbortController');
        }
    });

    it('parses, resolves, preserves, and injects per-template Gelombang across config, sanitizer, and standalone helper JS', () => {
        expect(parsePsbGelombangNumber(2, 1)).toBe(2);
        expect(parsePsbGelombangNumber('Gelombang 3', 1)).toBe(3);
        expect(parsePsbGelombangNumber('', 2)).toBe(2);

        expect(resolvePendaftarGelombang({ gelombang: 2 }, 1)).toBe(2);
        expect(resolvePendaftarGelombang({ gelombang: 'Gelombang 3' as unknown as number }, 1)).toBe(3);
        expect(resolvePendaftarGelombang({ customData: JSON.stringify({ gelombang: 'Gel. 2' }) }, 1)).toBe(2);
        expect(resolvePendaftarGelombang({}, 2)).toBe(2);

        const tplWave1: PsbFormTemplate = { ...templateA, gelombang: 1 };
        const tplWave2: PsbFormTemplate = { ...templateBNoDeadline, gelombang: 2 };
        const baseConfig: PsbConfig = {
            ...initialSettings.psbConfig,
            activeGelombang: 1,
            templates: [tplWave1, tplWave2],
        };

        const loaded2 = applyPsbTemplateToConfig(baseConfig, tplWave2);
        expect(loaded2.activeGelombang).toBe(2);

        const synced = syncActivePsbTemplateInConfig({ ...loaded2, activeGelombang: 3 }, tplWave2.id);
        expect(synced![0].gelombang).toBe(1);
        expect(synced![1].gelombang).toBe(3);

        const sanitized = sanitizePsbTemplateForPublic(tplWave2);
        expect(sanitized.gelombang).toBe(2);

        const js = buildPsbStandaloneCloudHelperJs({
            provider: 'gas',
            endpointObfuscatedExpr: '"https://script.google.com/macros/s/demo/exec"',
            apiKey: 'pub_demo',
            publicKey: '',
            sheetName: 'Pendaftar Baru',
            fieldLabelMapJson: '{}',
            gelombang: 2,
        });
        expect(() => new Function(js)).not.toThrow();
        expect(js).toContain('const PSB_GELOMBANG = 2;');
        expect(js).toContain('if(!data.gelombang) data.gelombang = PSB_GELOMBANG;');
    });
});
