import { describe, expect, it } from 'vitest';
import { PondokSettings } from '../types';
import {
    DEFAULT_PSB_EXAM_CARD_RULES,
    DEFAULT_PSB_EXAM_CARD_VENUE,
    PSB_EXAM_CARD_FOOTER_CREDIT,
    extractLocalIsoDate,
    formatIndonesianDateSafe,
    formatPsbExamCardFooterText,
    formatPsbExamCardTitimangsa,
    getPsbExamCardDefaults,
    getPsbPrintFormDefaults,
    getTodayIsoDateLocal,
    getTomorrowIsoDateLocal,
    parsePsbExamCardRules,
} from '../components/psb/utils/psbExamCardUtils';
import { parsePsbCustomDataSafe } from '../components/psb/utils/psbUtils';

const createBaseSettings = (overrides: Partial<PondokSettings> = {}): PondokSettings =>
    ({
        namaYayasan: 'Yayasan Darussalam',
        namaPonpes: 'Pesantren Darussalam',
        alamat: 'Jl. Raya Pesantren No. 1, Banyumas',
        jenjang: [],
        kelas: [],
        rombel: [],
        biaya: [],
        ...overrides,
    }) as unknown as PondokSettings;

describe('psbExamCardUtils', () => {
    it('resolves saved exam card defaults when configured in psbConfig', () => {
        const settings = createBaseSettings({
            kabupatenKota: 'Purwokerto',
            psbConfig: {
                tahunAjaranAktif: '2026/2027',
                printTempatTtdDefault: 'Sokaraja',
                examCardPaperSizeDefault: 'A5',
                examCardScaleModeDefault: '90',
                examCardTanggalUjianDefault: '2026-07-18',
                examCardRuangUjianDefault: 'Aula Utama Lt. 2',
                examCardTempatDefault: 'Banyumas',
                examCardTanggalDefault: '2026-07-15',
                examCardColorModeDefault: 'bw',
                examCardTataTertibDefault: 'Datang tepat waktu\nBawa alat tulis',
            } as unknown as PondokSettings['psbConfig'],
        });

        const defaults = getPsbExamCardDefaults(settings, new Date(2026, 5, 1));
        expect(defaults.paperSize).toBe('A5');
        expect(defaults.scaleMode).toBe('90');
        expect(defaults.tanggalUjian).toBe('2026-07-18');
        expect(defaults.ruangUjian).toBe('Aula Utama Lt. 2');
        expect(defaults.hasSavedTanggalUjian).toBe(true);
        expect(defaults.hasSavedRuangUjian).toBe(true);
        expect(defaults.tempat).toBe('Banyumas');
        expect(defaults.tanggal).toBe('2026-07-15');
        expect(defaults.colorMode).toBe('bw');
        expect(defaults.tataTertib).toBe('Datang tepat waktu\nBawa alat tulis');
    });

    it('falls back gracefully for all exam card defaults when unset', () => {
        const now = new Date(2026, 3, 9);
        const settingsWithTtdPlace = createBaseSettings({
            kabupatenKota: 'Kab. Jombang',
            psbConfig: {
                tahunAjaranAktif: '2026/2027',
                printTempatTtdDefault: 'Diwek, Jombang',
            } as unknown as PondokSettings['psbConfig'],
        });

        const defaults1 = getPsbExamCardDefaults(settingsWithTtdPlace, now);
        expect(defaults1.paperSize).toBe('A4');
        expect(defaults1.scaleMode).toBe('fit_1_page');
        expect(defaults1.tanggalUjian).toBe(getTomorrowIsoDateLocal(now));
        expect(defaults1.ruangUjian).toBe(DEFAULT_PSB_EXAM_CARD_VENUE);
        expect(defaults1.hasSavedTanggalUjian).toBe(false);
        expect(defaults1.hasSavedRuangUjian).toBe(false);
        expect(defaults1.tempat).toBe('Diwek, Jombang');
        expect(defaults1.tanggal).toBe(getTodayIsoDateLocal(now));
        expect(defaults1.colorMode).toBe('color');
        expect(defaults1.tataTertib).toBe(DEFAULT_PSB_EXAM_CARD_RULES);

        const minimalSettings = createBaseSettings({ alamat: '' });
        const defaults2 = getPsbExamCardDefaults(minimalSettings, now);
        expect(defaults2.tempat).toBe('Posko Panitia');
    });

    it('resolves saved and fallback F-PSB print form defaults cleanly', () => {
        const configured = createBaseSettings({
            psbConfig: {
                tahunAjaranAktif: '2026/2027',
                printPaperSizeDefault: 'A5',
                printScaleModeDefault: '85',
                printTempatTtdDefault: 'Sumpiuh, Banyumas',
                printColorModeDefault: 'bw',
            } as unknown as PondokSettings['psbConfig'],
        });
        expect(getPsbPrintFormDefaults(configured)).toEqual({
            paperSize: 'A5',
            scaleMode: '85',
            tempatTtd: 'Sumpiuh, Banyumas',
            colorMode: 'bw',
        });

        const unconfigured = createBaseSettings({ kabupatenKota: 'Purwokerto' });
        expect(getPsbPrintFormDefaults(unconfigured)).toEqual({
            paperSize: 'A4',
            scaleMode: 'fit_1_page',
            tempatTtd: 'Purwokerto',
            colorMode: 'color',
        });
    });

    it('parses editable exam card rules line by line and ignores blank lines', () => {
        const rules = parsePsbExamCardRules('  Poin pertama \n\n  Poin kedua  \n   \nPoin ketiga');
        expect(rules).toEqual(['Poin pertama', 'Poin kedua', 'Poin ketiga']);
        expect(parsePsbExamCardRules('   \n  ')).toEqual([]);
    });

    it('formats Indonesian dates and titimangsa accurately without timezone drift', () => {
        expect(formatIndonesianDateSafe('2026-08-17', false)).toBe('17 Agustus 2026');
        expect(formatIndonesianDateSafe('', false)).toBe('-');
        expect(formatPsbExamCardTitimangsa('Banyumas', '2026-08-17')).toBe('Banyumas, 17 Agustus 2026');
        expect(formatPsbExamCardTitimangsa('', '2026-08-17')).toBe('17 Agustus 2026');
    });

    it('extracts local YYYY-MM-DD dates safely across strings, Date objects, and invalid inputs', () => {
        expect(extractLocalIsoDate('2026-08-17')).toBe('2026-08-17');
        const sampleDate = new Date(2026, 6, 20, 23, 45, 0);
        expect(extractLocalIsoDate(sampleDate)).toBe('2026-07-20');
        expect(extractLocalIsoDate(sampleDate.toISOString())).toBe(getTodayIsoDateLocal(sampleDate));
        expect(extractLocalIsoDate(null)).toBe('');
        expect(extractLocalIsoDate('')).toBe('');
        expect(extractLocalIsoDate('not-a-date')).toBe('');
    });

    it('parses customData JSON safely and falls back to empty object on malformed or non-object values', () => {
        expect(parsePsbCustomDataSafe('{"prestasi":"Juara 1"}')).toEqual({ prestasi: 'Juara 1' });
        expect(parsePsbCustomDataSafe({ ukuran: 'XL' })).toEqual({ ukuran: 'XL' });
        expect(parsePsbCustomDataSafe('{broken json')).toEqual({});
        expect(parsePsbCustomDataSafe('[1, 2, 3]')).toEqual({});
        expect(parsePsbCustomDataSafe(null)).toEqual({});
        expect(parsePsbCustomDataSafe('')).toEqual({});
    });

    it('formats exam card footer with eSantri Web credit followed by Tanggal Cetak', () => {
        const printedAt = new Date(2026, 6, 20, 9, 30, 0);
        const footer = formatPsbExamCardFooterText(printedAt);
        expect(footer.startsWith(PSB_EXAM_CARD_FOOTER_CREDIT)).toBe(true);
        expect(footer).toContain('dicetak dari eSantri Web by AI Projek | aiprojek01.my.id');
        expect(footer).toContain('Tanggal Cetak:');
        expect(footer.indexOf(PSB_EXAM_CARD_FOOTER_CREDIT)).toBeLessThan(footer.indexOf('Tanggal Cetak:'));
    });
});
