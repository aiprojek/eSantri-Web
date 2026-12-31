import { PondokSettings, PsbExamCardVerifikasiItem, PsbNilaiUjianScoreKey } from '../../../types';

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

export const DEFAULT_PSB_EXAM_CARD_RULES_TITLE = 'Tata Tertib Peserta Ujian:';

export const DEFAULT_PSB_EXAM_CARD_VERIFIKASI_TITLE = 'Lembar Verifikasi & Nilai Penguji';

export const DEFAULT_PSB_EXAM_CARD_VERIFIKASI_ITEMS: PsbExamCardVerifikasiItem[] = [
    { label: "Tes Baca Al-Qur'an (Tahsin & Tajwid)", scoreKey: 'bacaQuran' },
    { label: "Tes Hafalan Al-Qur'an (Tahfizh)", scoreKey: 'tahfizh' },
    { label: 'Tes Diniyah & Pengetahuan Dasar', scoreKey: 'akademik' },
    { label: 'Wawancara Kesiapan Santri & Wali', scoreKey: 'wawancara' },
];

export const DEFAULT_PSB_EXAM_CARD_RULES = [
    'Wajib membawa kartu peserta ujian fisik ini saat hadir di posko pesantren.',
    'Membawa fotokopi berkas fisik (KK, Akta Kelahiran, SKL/Ijazah, dan Surat Sehat).',
    'Berpakaian rapi, bersih, sopan, dan menutup aurat (busana muslim/muslimah).',
    'Hadir minimal 15 menit sebelum pelaksanaan ujian dimulai.',
].join('\n');

export const PSB_WA_FOOTER_DIVIDER = '--------------------------------------------------';
export const PSB_WA_FOOTER_CREDIT = 'di kirim dari eSantri Web by AI Projek | aiprojek01.my.id';
export const PSB_WA_FOOTER_BLOCK = `${PSB_WA_FOOTER_DIVIDER}\n${PSB_WA_FOOTER_CREDIT}`;

const PSB_WA_FOOTER_REGEX =
    /(?:\r?\n\s*)*(?:-{3,}\s*\r?\n\s*)?di\s*kirim\s+dari\s+eSantri\s+Web\s+by\s+AI\s+Projek\s*\|\s*aiprojek01\.my\.id\s*$/i;

export const stripPsbWaFooter = (rawTemplate?: string | null): string => {
    let text = String(rawTemplate || '').trimEnd();
    // Strip repeatedly in case a legacy template accidentally saved duplicate footers
    while (PSB_WA_FOOTER_REGEX.test(text)) {
        text = text.replace(PSB_WA_FOOTER_REGEX, '').trimEnd();
    }
    return text.trim();
};

export const appendPsbWaFooter = (body?: string | null): string => {
    const cleanBody = stripPsbWaFooter(body);
    return cleanBody ? `${cleanBody}\n\n${PSB_WA_FOOTER_BLOCK}` : PSB_WA_FOOTER_BLOCK;
};

export const DEFAULT_PSB_PRINT_WA_TEMPLATE = `*BUKTI PENDAFTARAN SANTRI BARU*
*{namaPonpes}*

Assalamu'alaikum Warahmatullahi Wabarakatuh,
Berikut bukti data pendaftaran PSB untuk:

• No. Registrasi: *{noReg}*
• Nama Lengkap: *{namaLengkap}*
• Jenjang: *{jenjang}* ({jalur})
• Status: *{status}*
• Tanggal Daftar: {tanggalDaftar}

Lembar formulir fisik telah tercatat di posko penerimaan. Mohon simpan bukti nomor registrasi ini.
Terima kasih.
_Panitia PSB {namaPonpes}_`;

export const DEFAULT_PSB_EXAM_WA_TEMPLATE = `*PEMBERITAHUAN JADWAL UJIAN SELEKSI MASUK*
*{namaPonpesUpper}*
Tahun Ajaran {tahunAjaran}

Assalamu'alaikum Warahmatullahi Wabarakatuh,
Yth. Bapak/Ibu Wali dari Calon Santri:
*{namaLengkap}*

Diberitahukan bahwa berkas pendaftaran calon santri telah terverifikasi. Berikut adalah rincian pelaksanaan Ujian Seleksi Masuk:

📋 *Data Peserta:*
• No. Registrasi: *{noReg}*
• Nama: *{namaLengkap}*
• Jenjang Tujuan: *{jenjang}*
• Jalur: *{jalur}*

🗓️ *Jadwal & Lokasi Ujian:*
• Hari/Tanggal: *{tanggalUjian}*
• Lokasi/Ruang: *{ruangUjian}*
• Materi Ujian:
{materiUjian}

📁 *Kelengkapan Berkas Fisik yang Wajib Dibawa:*
1. Fotokopi Kartu Keluarga (KK)
2. Fotokopi Akta Kelahiran
3. Fotokopi Ijazah / Surat Keterangan Lulus (SKL)
4. Surat Keterangan Sehat Dokter
5. Pas Foto 3x4 (3 Lembar)
6. Membawa Kartu Tanda Peserta Ujian

{catatanBlock}Mohon hadir 15 menit sebelum pelaksanaan dengan berpakaian rapi, sopan, dan menutup aurat.

Wassalamu'alaikum Warahmatullahi Wabarakatuh.
_Panitia PSB {namaPonpes}_`;

export const PSB_EXAM_CARD_FOOTER_CREDIT = 'dicetak dari eSantri Web by AI Projek | aiprojek01.my.id';

const VALID_SCORE_KEYS: readonly PsbNilaiUjianScoreKey[] = [
    'bacaQuran',
    'tahfizh',
    'akademik',
    'wawancara',
    'none',
];

export const normalizePsbExamCardVerifikasiItems = (
    items?: PsbExamCardVerifikasiItem[] | null
): PsbExamCardVerifikasiItem[] => {
    if (!Array.isArray(items) || items.length === 0) {
        return DEFAULT_PSB_EXAM_CARD_VERIFIKASI_ITEMS.map(item => ({ ...item }));
    }
    const cleaned = items
        .filter(item => item && typeof item.label === 'string' && item.label.trim().length > 0)
        .map(item => ({
            label: item.label.trim(),
            scoreKey: VALID_SCORE_KEYS.includes(item.scoreKey as PsbNilaiUjianScoreKey)
                ? (item.scoreKey as PsbNilaiUjianScoreKey)
                : 'none',
        }));
    return cleaned.length > 0
        ? cleaned
        : DEFAULT_PSB_EXAM_CARD_VERIFIKASI_ITEMS.map(item => ({ ...item }));
};

export const renderPsbTemplatePlaceholders = (
    template: string,
    vars: Record<string, string>
): string => {
    return String(template || '').replace(/\{(\w+)\}/g, (match, key) => {
        if (Object.prototype.hasOwnProperty.call(vars, key)) {
            return vars[key] ?? '';
        }
        return match;
    });
};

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

    const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const parsed = dateOnlyMatch
        ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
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
    waTemplate: string;
}

export const getPsbPrintFormDefaults = (settings: PondokSettings): PsbPrintFormDefaults => {
    const cfg = settings.psbConfig;
    const tempatTtd =
        cfg?.printTempatTtdDefault?.trim() ||
        settings.kabupatenKota?.trim() ||
        settings.alamat?.split(',')[0]?.trim() ||
        'Posko Panitia';
    const cleanedSavedWa = stripPsbWaFooter(cfg?.printWaTemplateDefault);
    const waTemplate = cleanedSavedWa.length > 0 ? cleanedSavedWa : DEFAULT_PSB_PRINT_WA_TEMPLATE;
    return {
        paperSize: normalizeFormPaperSize(cfg?.printPaperSizeDefault),
        scaleMode: normalizePsbScaleMode(cfg?.printScaleModeDefault),
        tempatTtd,
        colorMode: cfg?.printColorModeDefault === 'bw' ? 'bw' : 'color',
        waTemplate,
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
    showTataTertib: boolean;
    tataTertibTitle: string;
    tataTertib: string;
    showVerifikasi: boolean;
    verifikasiTitle: string;
    verifikasiItems: PsbExamCardVerifikasiItem[];
    waTemplate: string;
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
    const showTataTertib = cfg?.examCardShowTataTertibDefault !== false;
    const tataTertibTitle =
        typeof cfg?.examCardTataTertibTitleDefault === 'string' && cfg.examCardTataTertibTitleDefault.trim().length > 0
            ? cfg.examCardTataTertibTitleDefault.trim()
            : DEFAULT_PSB_EXAM_CARD_RULES_TITLE;
    const tataTertib =
        typeof cfg?.examCardTataTertibDefault === 'string' && cfg.examCardTataTertibDefault.trim().length > 0
            ? cfg.examCardTataTertibDefault
            : DEFAULT_PSB_EXAM_CARD_RULES;
    const showVerifikasi = cfg?.examCardShowVerifikasiDefault !== false;
    const verifikasiTitle =
        typeof cfg?.examCardVerifikasiTitleDefault === 'string' && cfg.examCardVerifikasiTitleDefault.trim().length > 0
            ? cfg.examCardVerifikasiTitleDefault.trim()
            : DEFAULT_PSB_EXAM_CARD_VERIFIKASI_TITLE;
    const verifikasiItems = normalizePsbExamCardVerifikasiItems(cfg?.examCardVerifikasiItemsDefault);
    const cleanedSavedWa = stripPsbWaFooter(cfg?.examCardWaTemplateDefault);
    const waTemplate = cleanedSavedWa.length > 0 ? cleanedSavedWa : DEFAULT_PSB_EXAM_WA_TEMPLATE;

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
        showTataTertib,
        tataTertibTitle,
        tataTertib,
        showVerifikasi,
        verifikasiTitle,
        verifikasiItems,
        waTemplate,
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
