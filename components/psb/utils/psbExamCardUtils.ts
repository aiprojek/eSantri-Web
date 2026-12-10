import { PondokSettings } from '../../../types';

export type PsbExamCardColorMode = 'color' | 'bw';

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

export interface PsbExamCardDefaults {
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

    const tanggal = cfg?.examCardTanggalDefault?.trim() || getTodayIsoDateLocal(now);
    const colorMode: PsbExamCardColorMode = cfg?.examCardColorModeDefault === 'bw' ? 'bw' : 'color';
    const tataTertib =
        typeof cfg?.examCardTataTertibDefault === 'string' && cfg.examCardTataTertibDefault.trim().length > 0
            ? cfg.examCardTataTertibDefault
            : DEFAULT_PSB_EXAM_CARD_RULES;

    return {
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
