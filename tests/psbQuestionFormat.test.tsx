import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
    FormattedQuestionText,
    formatWrittenTestTextToSafeHtml,
    hasQuestionFormattingSyntax,
} from '../components/psb/utils/psbQuestionFormat';
import {
    buildWrittenTestStandaloneHtml,
    createDefaultWrittenTestTemplate,
} from '../components/psb/utils/psbWrittenTestUtils';
import type { PondokSettings, PsbConfig } from '../types';

const mockSettings: PondokSettings = {
    namaPonpes: 'Pondok Pesantren Uji',
    alamat: 'Jl. Uji No. 1',
    telepon: '08123456789',
    jenjang: [{ id: 'j1', nama: 'SMP' }],
} as unknown as PondokSettings;

const mockConfig: PsbConfig = {
    tahunAjaranAktif: '2026/2027',
    nomorHpAdmin: '08123456789',
} as unknown as PsbConfig;

describe('psbQuestionFormat', () => {
    it('renders standard inline formatting (bold, italic, underline, strike, code)', () => {
        const input = 'Pilih **tebal**, *miring*, <u>garis bawah</u>, ~~coret~~, dan `kode`.';
        expect(hasQuestionFormattingSyntax(input)).toBe(true);

        const html = formatWrittenTestTextToSafeHtml(input, true);
        expect(html).toContain('<strong>tebal</strong>');
        expect(html).toContain('<em>miring</em>');
        expect(html).toContain('<u>garis bawah</u>');
        expect(html).toContain('<s>coret</s>');
        expect(html).toContain('<code class="wt-fmt-code">kode</code>');

        const reactHtml = renderToStaticMarkup(<FormattedQuestionText text={input} inline />);
        expect(reactHtml).toContain('<strong class="font-extrabold">tebal</strong>');
        expect(reactHtml).toContain('<em class="italic">miring</em>');
        expect(reactHtml).toContain('<u>garis bawah</u>'.replace('<u>', '<u class="underline underline-offset-2 decoration-[1.5px]">'));
        expect(reactHtml).toContain('<s class="line-through opacity-80">coret</s>');
        expect(reactHtml).toContain('<code');
    });

    it('renders block formatting (quote, bullet list, numbered list, line breaks)', () => {
        const input = [
            'Perhatikan pernyataan:',
            '> Kutipan **penting**',
            '- Poin pertama',
            '- Poin kedua',
            '1. Langkah satu',
            '2. Langkah dua',
        ].join('\n');

        const html = formatWrittenTestTextToSafeHtml(input);
        expect(html).toContain('<blockquote class="wt-fmt-quote">Kutipan <strong>penting</strong></blockquote>');
        expect(html).toContain('<ul class="wt-fmt-ul"><li>Poin pertama</li><li>Poin kedua</li></ul>');
        expect(html).toContain('<ol class="wt-fmt-ol"><li>Langkah satu</li><li>Langkah dua</li></ol>');

        const reactHtml = renderToStaticMarkup(<FormattedQuestionText text={input} />);
        expect(reactHtml).toContain('<blockquote');
        expect(reactHtml).toContain('<ul');
        expect(reactHtml).toContain('<ol');
        expect(reactHtml).toContain('<strong class="font-extrabold">penting</strong>');
    });

    it('preserves Arabic RTL direction even when formatted with bold/underline tags', () => {
        const input = '> **قواعد النحو** و<u>الصرف</u>';
        const html = formatWrittenTestTextToSafeHtml(input);
        expect(html).toContain('dir="rtl"');
        expect(html).toContain('<strong>قواعد النحو</strong>');
        expect(html).toContain('<u>الصرف</u>');

        const reactHtml = renderToStaticMarkup(<FormattedQuestionText text={input} />);
        expect(reactHtml).toContain('dir="rtl"');
        expect(reactHtml).toContain('قواعد النحو');
        expect(reactHtml).toContain('الصرف');
    });

    it('escapes XSS payloads in both safe HTML formatter and React component', () => {
        const payload = '<script>alert(1)</script> <img src=x onerror=alert(1)> <u onclick="evil()">hi</u>';
        const html = formatWrittenTestTextToSafeHtml(payload);
        expect(html).not.toContain('<script>');
        expect(html).not.toContain('<img');
        expect(html).not.toContain('onclick="evil()"');
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(html).toContain('&lt;u onclick=&quot;evil()&quot;&gt;hi&lt;/u&gt;');

        const reactHtml = renderToStaticMarkup(<FormattedQuestionText text={payload} />);
        expect(reactHtml).not.toContain('<script>');
        expect(reactHtml).not.toContain('<img');
        expect(reactHtml).not.toContain('onclick="evil()"');
        expect(reactHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    });

    it('does not treat code contents or plain unformatted text as formatting', () => {
        expect(hasQuestionFormattingSyntax('Teks biasa tanpa format 2 * 3 = 6')).toBe(false);
        const html = formatWrittenTestTextToSafeHtml('Gunakan `**bukan_tebal**` dan 2 * 3 = 6', true);
        expect(html).toContain('<code class="wt-fmt-code">**bukan_tebal**</code>');
        expect(html).not.toContain('<strong>');
        expect(html).not.toContain('<em>');
    });

    it('keeps standalone HTML inline script valid and includes formatWtRichText', () => {
        const template = createDefaultWrittenTestTemplate('j1', 1);
        template.tahunAjaranAktif = '2026/2027';
        template.instructions = 'Kerjakan dengan **teliti** dan <u>jujur</u>.';
        template.questions = [
            {
                id: 'q1',
                type: 'multiple_choice',
                points: 10,
                prompt: 'Arti kata <u>**sabar**</u> adalah...',
                options: ['**Tenang**', '*Tergesa*'],
                correctOptionIndex: 0,
            },
        ];

        const html = buildWrittenTestStandaloneHtml({
            template,
            config: mockConfig,
            settings: mockSettings,
        });

        expect(html).toContain('<strong>teliti</strong>');
        expect(html).toContain('<u>jujur</u>');
        expect(html).toContain('function formatWtRichText');

        const scriptMatches = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
        const inlineScripts = scriptMatches
            .map((m) => m[1])
            .filter((body) => body.includes('WT_QUESTIONS'));
        expect(inlineScripts.length).toBe(1);
        expect(() => new Function(inlineScripts[0])).not.toThrow();
    });
});
