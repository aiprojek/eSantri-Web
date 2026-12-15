import { PondokSettings } from '../../../types';

export type PsbExamCardColorMode = 'color' | 'bw';
export type PsbExamCardPaperSize = 'A4' | 'F4' | 'A5';
export type PsbFormPaperSize = 'A4' | 'F4' | 'A5';
export type PsbPrintScaleMode = 'fit_1_page' | 'auto' | '95' | '90' | '85' | '80' | '75';

export const VALID_PSB_SCALE_MODES: readonly PsbPrintScaleMode[] = [
    'fit_1_page',
    'auto',
    '95',
    '90',
    '85',
    '80',
    '75',
];

export const DEFAULT_PSB_EXAM_CARD_VENUE = 'Ruang Seleksi Posko 1';

export const DEFAULT_PSB_EXAM_CARD_RULES = [
    'Wajib membawa kartu peserta ujian fisik ini saat hadir di posko pesantren.',
    'Membawa fotokopi berkas fisik (KK, Akta Kelahiran, SKL/Ijazah, dan Surat Sehat).',
    'Berpakaian rapi, bersih, sopan, dan menutup aurat (busana muslim/muslimah).',
    'Hadir minimal 15 menit sebelum pelaksanaan ujian dimulai.',
].join('\n');

export const PSB_EXAM_CARD_FOOTER_CREDIT = 'dicetak dari eSantri Web by AI Projek | aiprojek01.my.id';

export const getTodayIsoDateLocal = (now: Date = new Date()): string => {
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

export const getTomorrowIsoDateLocal = (now: Date = new Date()): string => {
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return getTodayIsoDateLocal(tomorrow);
};

export const extractLocalIsoDate = (dateValue?: string | Date | null): string => {
    if (!dateValue) return '';
    if (dateValue instanceof Date) {
        return Number.isNaN(dateValue.getTime()) ? '' : getTodayIsoDateLocal(dateValue);
    }
    const raw = String(dateValue).trim();
    if (!raw) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        return raw;
    }
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
        return getTodayIsoDateLocal(parsed);
    }
    const prefixMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    return prefixMatch ? prefixMatch[1] : '';
};

export const normalizePsbScaleMode = (value?: string): PsbPrintScaleMode => {
    return VALID_PSB_SCALE_MODES.includes(value as PsbPrintScaleMode)
        ? (value as PsbPrintScaleMode)
        : 'fit_1_page';
};

export const normalizeFormPaperSize = (value?: string): PsbFormPaperSize => {
    if (value === 'F4' || value === 'A5') return value;
    return 'A4';
};

export const normalizeExamCardPaperSize = (value?: string): PsbExamCardPaperSize => {
    if (value === 'F4' || value === 'A5') return value;
    return 'A4';
};

export const formatIndonesianDateSafe = (
    dateValue?: string,
    includeWeekday: boolean = false
): string => {
    const raw = (dateValue || '').trim();
    if (!raw) return '-';

    const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const parsed = isoMatch
        ? new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
        : new Date(raw);

    if (Number.isNaN(parsed.getTime())) return raw;

    return parsed.toLocaleDateString('id-ID', {
        ...(includeWeekday ? { weekday: 'long' } : {}),
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    });
};

export interface PsbPrintFormDefaults {
    paperSize: PsbFormPaperSize;
    scaleMode: PsbPrintScaleMode;
    tempatTtd: string;
    colorMode: PsbExamCardColorMode;
}

export const getPsbPrintFormDefaults = (settings: PondokSettings): PsbPrintFormDefaults => {
    const cfg = settings.psbConfig;
    const tempatTtd =
        cfg?.printTempatTtdDefault?.trim() ||
        settings.kabupatenKota?.trim() ||
        settings.alamat?.split(',')[0]?.trim() ||
        'Posko Panitia';
    return {
        paperSize: normalizeFormPaperSize(cfg?.printPaperSizeDefault),
        scaleMode: normalizePsbScaleMode(cfg?.printScaleModeDefault),
        tempatTtd,
        colorMode: cfg?.printColorModeDefault === 'bw' ? 'bw' : 'color',
    };
};

export interface PsbExamCardDefaults {
    paperSize: PsbExamCardPaperSize;
    scaleMode: PsbPrintScaleMode;
    tanggalUjian: string;
    ruangUjian: string;
    hasSavedTanggalUjian: boolean;
    hasSavedRuangUjian: boolean;
    tempat: string;
    tanggal: string;
    colorMode: PsbExamCardColorMode;
    tataTertib: string;
}

export const getPsbExamCardDefaults = (
    settings: PondokSettings,
    now: Date = new Date()
): PsbExamCardDefaults => {
    const cfg = settings.psbConfig;
    const tempat =
        cfg?.examCardTempatDefault?.trim() ||
        cfg?.printTempatTtdDefault?.trim() ||
        settings.kabupatenKota?.trim() ||
        settings.alamat?.split(',')[0]?.trim() ||
        'Posko Panitia';

    const savedTanggalUjian = cfg?.examCardTanggalUjianDefault?.trim() || '';
    const savedRuangUjian = cfg?.examCardRuangUjianDefault?.trim() || '';
    const tanggal = cfg?.examCardTanggalDefault?.trim() || getTodayIsoDateLocal(now);
    const colorMode: PsbExamCardColorMode = cfg?.examCardColorModeDefault === 'bw' ? 'bw' : 'color';
    const tataTertib =
        typeof cfg?.examCardTataTertibDefault === 'string' && cfg.examCardTataTertibDefault.trim().length > 0
            ? cfg.examCardTataTertibDefault
            : DEFAULT_PSB_EXAM_CARD_RULES;

    return {
        paperSize: normalizeExamCardPaperSize(cfg?.examCardPaperSizeDefault),
        scaleMode: normalizePsbScaleMode(cfg?.examCardScaleModeDefault),
        tanggalUjian: savedTanggalUjian || getTomorrowIsoDateLocal(now),
        ruangUjian: savedRuangUjian || DEFAULT_PSB_EXAM_CARD_VENUE,
        hasSavedTanggalUjian: savedTanggalUjian.length > 0,
        hasSavedRuangUjian: savedRuangUjian.length > 0,
        tempat,
        tanggal,
        colorMode,
        tataTertib,
    };
};

export const parsePsbExamCardRules = (rawRules: string): string[] => {
    return (rawRules || '')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);
};

export const formatPsbExamCardTitimangsa = (tempat?: string, tanggal?: string): string => {
    const cleanPlace = (tempat || '').trim();
    const formattedDate = tanggal ? formatIndonesianDateSafe(tanggal, false) : '';
    if (cleanPlace && formattedDate && formattedDate !== '-') {
        return `${cleanPlace}, ${formattedDate}`;
    }
    if (formattedDate && formattedDate !== '-') {
        return formattedDate;
    }
    return cleanPlace || formatIndonesianDateSafe(getTodayIsoDateLocal(), false);
};

export const formatPsbExamCardFooterText = (printedAt: Date = new Date()): string => {
    return `${PSB_EXAM_CARD_FOOTER_CREDIT} • Tanggal Cetak: ${printedAt.toLocaleString('id-ID')}`;
};
