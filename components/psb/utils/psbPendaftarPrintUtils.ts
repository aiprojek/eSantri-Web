import { Alamat, Biaya, Pendaftar, PondokSettings, Tagihan } from '../../../types';
import { formatDate, formatRupiah } from '../../../utils/formatters';
import {
    calculatePsbAverageScore,
    getAllConfiguredCustomFields,
    getPendaftarPhone,
    getPendaftarWaliName,
    getPsbRegistrationNumber,
    hasPsbExamScore,
    parsePsbCustomDataSafe,
    resolveCustomFieldLabel,
    resolvePendaftarGelombang,
    resolvePendaftarTahunAjaran,
} from './psbUtils';

export type PsbPrintColumnCategory = 'pokok' | 'keuangan' | 'ortu' | 'wali' | 'alamat' | 'seleksi';

export interface PsbPrintColumnDef {
    id: string;
    label: string;
    category: PsbPrintColumnCategory;
    isNumeric?: boolean;
    isCurrency?: boolean;
}

export interface PsbCustomFeeItem {
    id: string;
    nama: string;
    nominal: number;
    jenjangId?: number; // undefined = berlaku untuk semua jenjang
}

export type PsbFinanceSourceMode = 'master' | 'form' | 'combined';

export interface PsbFinanceConfig {
    financeSourceMode?: PsbFinanceSourceMode;
    includeBiayaPendaftaran: boolean;
    biayaPendaftaranOverride?: number;
    useTemplateBiayaPendaftaran?: boolean;
    selectedBiayaIds: number[];
    selectedCustomFeeFieldIds?: string[];
    selectedCustomFeeFieldIdsByJenjang?: Record<number, string[]>;
    /** Key: `${jenjangId || 'all'}::${normalizedFieldId}::${normalizedOptionValue}` -> Rp nominal */
    customFeeOptionOverrides?: Record<string, number>;
    customFees: PsbCustomFeeItem[];
    catatanKeuangan: string;
}

export interface PsbCustomFieldOptionStat {
    value: string;
    normalizedValue: string;
    count: number;
    parsedNominal: number;
}

export interface PsbFormCustomFieldCatalogItem {
    fieldId: string;
    columnId: string;
    label: string;
    fieldType: string;
    sourceLabel: string;
    isFinancial: boolean;
    canBeFeeNominal: boolean;
    hasWillingnessFeeOption?: boolean;
    sampleCount: number;
    nonZeroNominalCount: number;
    jenjangIds: number[];
    jenjangLabels: string[];
    sampleValues: string[];
    countByJenjang: Record<number, number>;
    nonZeroByJenjang: Record<number, number>;
    optionBreakdownByJenjang: Record<number, PsbCustomFieldOptionStat[]>;
    globalOptionBreakdown: PsbCustomFieldOptionStat[];
}

export interface PsbPerJenjangFeeRecapRow {
    fieldId: string;
    fieldLabel: string;
    optionText: string;
    count: number;
    unitNominal: number;
    subtotal: number;
    isOverridden: boolean;
}

export interface PsbPerJenjangFeeRecapGroup {
    jenjangKey: string;
    jenjangId?: number;
    jenjangName: string;
    totalApplicants: number;
    rows: PsbPerJenjangFeeRecapRow[];
    groupSubtotal: number;
}

export interface PsbFormChecklistCatalog {
    customFields: PsbFormCustomFieldCatalogItem[];
    standardFinanceFields: Array<{
        colId: string;
        label: string;
        isActiveInForm: boolean;
    }>;
    templateFees: Array<{
        templateId: string;
        templateName: string;
        jenjangId?: number;
        jenjangName: string;
        gelombang?: number;
        biayaPendaftaran: number;
    }>;
}

export interface PsbPendaftarFinanceSummary {
    biayaPendaftaran: number;
    totalMasterBiaya: number;
    totalFormCustomBiaya: number;
    totalManualBiaya: number;
    applicableItems: Array<{
        nama: string;
        nominal: number;
        source: 'pendaftaran' | 'master' | 'custom' | 'form_custom';
        optionLabel?: string;
        note?: string;
    }>;
    totalBiayaMasuk: number;
    sudahTerdaftarDiApp: boolean;
    tagihanCount: number;
    totalTagihanTercatat: number;
    nominalTerbayar: number;
    sisaKewajiban: number;
    statusKeuangan: string;
    rincianText: string;
}

export type PsbPrintGroupingMode = 'none' | 'jenjang' | 'jenjang_jenisKelamin' | 'gelombang' | 'gelombang_jenjang' | 'jalur' | 'status' | 'jenisKelamin' | 'kota';

export interface PsbPrintColumnPreset {
    id: string;
    label: string;
    badgeClass: string;
    columns: string[];
}

export const PSB_PRINT_COLUMNS: PsbPrintColumnDef[] = [
    // --- Data Pokok & Registrasi PSB ---
    { id: 'no', label: 'No', category: 'pokok', isNumeric: true },
    { id: 'nomorRegistrasi', label: 'No. Registrasi PSB', category: 'pokok' },
    { id: 'namaLengkap', label: 'Nama Lengkap', category: 'pokok' },
    { id: 'namaHijrah', label: 'Nama Hijrah / Panggilan', category: 'pokok' },
    { id: 'lp', label: 'L/P', category: 'pokok' },
    { id: 'tempatLahir', label: 'Tempat Lahir', category: 'pokok' },
    { id: 'tanggalLahir', label: 'Tanggal Lahir', category: 'pokok' },
    { id: 'ttl', label: 'TTL (Tempat, Tgl Lahir)', category: 'pokok' },
    { id: 'nik', label: 'NIK Calon Santri', category: 'pokok' },
    { id: 'nisn', label: 'NISN', category: 'pokok' },
    { id: 'nis', label: 'NIS (Jika Diterima)', category: 'pokok' },
    { id: 'kewarganegaraan', label: 'Kewarganegaraan', category: 'pokok' },
    { id: 'statusKeluarga', label: 'Status dalam Keluarga', category: 'pokok' },
    { id: 'anakKe', label: 'Anak Ke-', category: 'pokok', isNumeric: true },
    { id: 'jumlahSaudara', label: 'Jumlah Saudara', category: 'pokok', isNumeric: true },
    { id: 'jenjang', label: 'Jenjang Pilihan', category: 'pokok' },
    { id: 'jenisSantri', label: 'Jenis Santri (Mondok/Laju)', category: 'pokok' },
    { id: 'jalurPendaftaran', label: 'Jalur Pendaftaran', category: 'pokok' },
    { id: 'gelombang', label: 'Gelombang', category: 'pokok', isNumeric: true },
    { id: 'tahunAjaran', label: 'Tahun Ajaran PSB', category: 'pokok' },
    { id: 'tanggalDaftar', label: 'Tanggal Daftar', category: 'pokok' },
    { id: 'status', label: 'Status Seleksi', category: 'pokok' },

    // --- Keuangan yang Perlu Didaftarkan ---
    { id: 'rincianBiayaMasuk', label: 'Rincian Biaya Didaftarkan', category: 'keuangan' },
    { id: 'biayaPendaftaran', label: 'Biaya Pendaftaran (Form)', category: 'keuangan', isNumeric: true, isCurrency: true },
    { id: 'totalBiayaMasuk', label: 'Total Kewajiban Daftar Ulang', category: 'keuangan', isNumeric: true, isCurrency: true },
    { id: 'statusKeuangan', label: 'Status Pencatatan Keuangan', category: 'keuangan' },
    { id: 'nominalTerbayar', label: 'Sudah Terbayar (App)', category: 'keuangan', isNumeric: true, isCurrency: true },
    { id: 'sisaKewajiban', label: 'Sisa / Perlu Didaftarkan', category: 'keuangan', isNumeric: true, isCurrency: true },
    { id: 'catatanKeuangan', label: 'Info Rekening / Catatan Keuangan', category: 'keuangan' },
    { id: 'parafKeuangan', label: 'Paraf / Ceklis Kasir', category: 'keuangan' },
    { id: 'parafKehadiran', label: 'Paraf / TTD Kehadiran (Santri / Wali)', category: 'pokok' },

    // --- Data Orang Tua (Ayah & Ibu) ---
    { id: 'ayah', label: 'Nama Ayah Kandung', category: 'ortu' },
    { id: 'statusAyah', label: 'Status Ayah (Hidup/Wafat/Cerai)', category: 'ortu' },
    { id: 'nikAyah', label: 'NIK Ayah', category: 'ortu' },
    { id: 'ttlAyah', label: 'TTL Ayah', category: 'ortu' },
    { id: 'tempatLahirAyah', label: 'Tempat Lahir Ayah', category: 'ortu' },
    { id: 'tanggalLahirAyah', label: 'Tanggal Lahir Ayah', category: 'ortu' },
    { id: 'pendidikanAyah', label: 'Pendidikan Ayah', category: 'ortu' },
    { id: 'pekerjaanAyah', label: 'Pekerjaan Ayah', category: 'ortu' },
    { id: 'penghasilanAyah', label: 'Penghasilan Ayah', category: 'ortu' },
    { id: 'teleponAyah', label: 'No. Telepon/HP Ayah', category: 'ortu' },
    { id: 'alamatAyah', label: 'Alamat Ayah', category: 'ortu' },

    { id: 'ibu', label: 'Nama Ibu Kandung', category: 'ortu' },
    { id: 'statusIbu', label: 'Status Ibu (Hidup/Wafat/Cerai)', category: 'ortu' },
    { id: 'nikIbu', label: 'NIK Ibu', category: 'ortu' },
    { id: 'ttlIbu', label: 'TTL Ibu', category: 'ortu' },
    { id: 'tempatLahirIbu', label: 'Tempat Lahir Ibu', category: 'ortu' },
    { id: 'tanggalLahirIbu', label: 'Tanggal Lahir Ibu', category: 'ortu' },
    { id: 'pendidikanIbu', label: 'Pendidikan Ibu', category: 'ortu' },
    { id: 'pekerjaanIbu', label: 'Pekerjaan Ibu', category: 'ortu' },
    { id: 'penghasilanIbu', label: 'Penghasilan Ibu', category: 'ortu' },
    { id: 'teleponIbu', label: 'No. Telepon/HP Ibu', category: 'ortu' },
    { id: 'alamatIbu', label: 'Alamat Ibu', category: 'ortu' },

    // --- Data Wali & Kontak ---
    { id: 'wali', label: 'Nama Wali', category: 'wali' },
    { id: 'statusWali', label: 'Hubungan Wali', category: 'wali' },
    { id: 'statusHidupWali', label: 'Status Hidup Wali', category: 'wali' },
    { id: 'ttlWali', label: 'TTL Wali', category: 'wali' },
    { id: 'tempatLahirWali', label: 'Tempat Lahir Wali', category: 'wali' },
    { id: 'tanggalLahirWali', label: 'Tanggal Lahir Wali', category: 'wali' },
    { id: 'pendidikanWali', label: 'Pendidikan Wali', category: 'wali' },
    { id: 'pekerjaanWali', label: 'Pekerjaan Wali', category: 'wali' },
    { id: 'penghasilanWali', label: 'Penghasilan Wali', category: 'wali' },
    { id: 'teleponWali', label: 'No. Telepon/HP Wali', category: 'wali' },
    { id: 'alamatWali', label: 'Alamat Wali', category: 'wali' },
    { id: 'telepon', label: 'No. HP / WA Utama', category: 'wali' },

    // --- Alamat & Sekolah Asal ---
    { id: 'alamat', label: 'Alamat Lengkap', category: 'alamat' },
    { id: 'jalan', label: 'Jalan / RT / RW', category: 'alamat' },
    { id: 'desa', label: 'Desa / Kelurahan', category: 'alamat' },
    { id: 'kecamatan', label: 'Kecamatan', category: 'alamat' },
    { id: 'kabupaten', label: 'Kabupaten / Kota', category: 'alamat' },
    { id: 'provinsi', label: 'Provinsi', category: 'alamat' },
    { id: 'kodePos', label: 'Kode Pos', category: 'alamat' },
    { id: 'sekolahAsal', label: 'Sekolah Asal', category: 'alamat' },
    { id: 'alamatSekolahAsal', label: 'Alamat Sekolah Asal', category: 'alamat' },

    // --- Seleksi, Berkas & Fisik ---
    { id: 'nilaiUjian', label: 'Nilai Ujian Seleksi', category: 'seleksi' },
    { id: 'rekomendasiUjian', label: 'Rekomendasi Penguji', category: 'seleksi' },
    { id: 'berkasFisik', label: 'Checklist Berkas Fisik', category: 'seleksi' },
    { id: 'catatan', label: 'Catatan Panitia PSB', category: 'seleksi' },
    { id: 'tinggiBadan', label: 'Tinggi Badan (cm)', category: 'seleksi', isNumeric: true },
    { id: 'beratBadan', label: 'Berat Badan (kg)', category: 'seleksi', isNumeric: true },
    { id: 'jarakKePondok', label: 'Jarak ke Pondok', category: 'seleksi' },
    { id: 'berkebutuhanKhusus', label: 'Kebutuhan Khusus (ABK)', category: 'seleksi' },
    { id: 'riwayatPenyakit', label: 'Riwayat Penyakit', category: 'seleksi' },
    { id: 'hobi', label: 'Hobi', category: 'seleksi' },
];

export const DEFAULT_PSB_PRINT_COLUMNS: string[] = [
    'no',
    'nomorRegistrasi',
    'namaLengkap',
    'lp',
    'jenjang',
    'status',
    'wali',
    'telepon',
    'rincianBiayaMasuk',
    'totalBiayaMasuk',
    'statusKeuangan',
    'parafKeuangan',
];

export const PSB_COLUMN_PRESETS: PsbPrintColumnPreset[] = [
    {
        id: 'daftar-kehadiran',
        label: 'Daftar Kehadiran Calon Santri & Wali',
        badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100 font-bold',
        columns: ['no', 'nomorRegistrasi', 'namaLengkap', 'lp', 'jenjang', 'sekolahAsal', 'wali', 'telepon', 'parafKeuangan'],
    },
    {
        id: 'rekap-psb',
        label: 'Daftar Rekap PSB',
        badgeClass: 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100 font-bold',
        columns: ['no', 'nomorRegistrasi', 'namaLengkap', 'lp', 'ttl', 'jenjang', 'jalurPendaftaran', 'gelombang', 'sekolahAsal', 'status'],
    },
    {
        id: 'rekap-bendahara',
        label: 'Daftar Rekap untuk Bendahara',
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100 font-bold',
        columns: ['no', 'nomorRegistrasi', 'namaLengkap', 'jenjang', 'jenisSantri', 'rincianBiayaMasuk', 'totalBiayaMasuk', 'nominalTerbayar', 'sisaKewajiban', 'statusKeuangan', 'parafKeuangan'],
    },
    {
        id: 'keuangan-ringkas',
        label: 'Rekap Keuangan (Standar)',
        badgeClass: 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100',
        columns: DEFAULT_PSB_PRINT_COLUMNS,
    },
    {
        id: 'serah-terima-keuangan',
        label: 'Serah Terima Keuangan Lengkap',
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100',
        columns: [
            'no',
            'nomorRegistrasi',
            'namaLengkap',
            'lp',
            'ttl',
            'jenjang',
            'jenisSantri',
            'jalurPendaftaran',
            'status',
            'wali',
            'telepon',
            'alamat',
            'rincianBiayaMasuk',
            'biayaPendaftaran',
            'totalBiayaMasuk',
            'nominalTerbayar',
            'sisaKewajiban',
            'parafKeuangan',
        ],
    },
    {
        id: 'standar-pokok',
        label: 'Standar Data Pokok',
        badgeClass: 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100',
        columns: ['no', 'nomorRegistrasi', 'namaLengkap', 'lp', 'ttl', 'jenjang', 'wali', 'telepon', 'alamat', 'status'],
    },
    {
        id: 'lengkap-seleksi',
        label: 'Lengkap (Biodata & Seleksi)',
        badgeClass: 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100',
        columns: [
            'no',
            'nomorRegistrasi',
            'nisn',
            'nik',
            'namaLengkap',
            'lp',
            'ttl',
            'jenjang',
            'jalurPendaftaran',
            'status',
            'nilaiUjian',
            'berkasFisik',
            'wali',
            'telepon',
            'alamat',
        ],
    },
    {
        id: 'ortu-lengkap',
        label: 'Data Orang Tua Lengkap',
        badgeClass: 'bg-purple-50 text-purple-800 border-purple-200 hover:bg-purple-100',
        columns: [
            'no',
            'nomorRegistrasi',
            'namaLengkap',
            'ayah',
            'nikAyah',
            'ttlAyah',
            'pekerjaanAyah',
            'teleponAyah',
            'ibu',
            'nikIbu',
            'ttlIbu',
            'pekerjaanIbu',
            'teleponIbu',
            'alamat',
        ],
    },
    {
        id: 'kontak-wali',
        label: 'Kontak & Wali',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100',
        columns: ['no', 'nomorRegistrasi', 'namaLengkap', 'jenjang', 'wali', 'statusWali', 'pekerjaanWali', 'teleponWali', 'alamatWali', 'telepon'],
    },
    {
        id: 'minimal',
        label: 'Minimal',
        badgeClass: 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100',
        columns: ['no', 'nomorRegistrasi', 'namaLengkap', 'jenjang', 'totalBiayaMasuk'],
    },
];

export const getDefaultEnrollmentBiayaIds = (biayaList: Biaya[] = []): number[] => {
    const enrollmentKeywords = ['pangkal', 'daftar', 'masuk', 'seragam', 'kitab', 'gedung', 'asrama', 'psb'];
    const matched = biayaList.filter(
        b => b.jenis === 'Sekali Bayar' || enrollmentKeywords.some(kw => (b.nama || '').toLowerCase().includes(kw))
    );
    if (matched.length > 0) return matched.map(b => b.id);
    return biayaList.slice(0, 3).map(b => b.id);
};

export const normalizeCustomFieldId = (rawKey: string): string => {
    return String(rawKey || '')
        .trim()
        .replace(/^custom[_\s]+/i, '')
        .replace(/(\[\])+$/g, '')
        .trim();
};

export const toNumericJenjangId = (val: unknown): number | undefined => {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (/^\d+$/.test(trimmed)) {
            const parsed = parseInt(trimmed, 10);
            return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
        }
    }
    return undefined;
};

const parseCustomDataObject = (customData?: string | Record<string, any> | null): Record<string, any> => {
    if (!customData) return {};
    if (typeof customData === 'object') {
        return Array.isArray(customData) ? {} : customData;
    }
    if (typeof customData !== 'string') return {};
    try {
        const parsed = JSON.parse(customData);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
};

export const normalizeCustomOptionValue = (rawVal: unknown): string => {
    const display = formatCustomValToDisplayString(rawVal);
    if (!display) return '';
    return display.toLowerCase().replace(/\s+/g, ' ').trim();
};

const normalizeFieldLabelMatchKey = (raw?: string | null): string =>
    String(raw || '')
        .trim()
        .replace(/^custom[_\s]+/i, '')
        .replace(/(\[\])+$/g, '')
        .replace(/\s+/g, ' ')
        .toLowerCase();

export const buildCustomFeeOptionOverrideKey = (
    jenjangId: number | undefined | null,
    fieldId: string,
    optionValue: unknown
): string => {
    const jKey = jenjangId ? String(jenjangId) : 'all';
    return `${jKey}::${normalizeCustomFieldId(fieldId)}::${normalizeCustomOptionValue(optionValue)}`;
};

export const resolveEffectiveCustomOptionNominal = (
    rawVal: unknown,
    fieldId: string,
    jenjangId: number | undefined | null,
    overrides?: Record<string, number>
): { nominal: number; isOverridden: boolean; parsedNominal: number } => {
    const parsedNominal = parseNominalFromCustomValue(rawVal);
    if (overrides) {
        const specificKey = buildCustomFeeOptionOverrideKey(jenjangId, fieldId, rawVal);
        if (Object.prototype.hasOwnProperty.call(overrides, specificKey)) {
            const val = Math.max(0, Math.round(Number(overrides[specificKey]) || 0));
            return { nominal: val, isOverridden: true, parsedNominal };
        }
        const allKey = buildCustomFeeOptionOverrideKey(undefined, fieldId, rawVal);
        if (Object.prototype.hasOwnProperty.call(overrides, allKey)) {
            const val = Math.max(0, Math.round(Number(overrides[allKey]) || 0));
            return { nominal: val, isOverridden: true, parsedNominal };
        }
    }
    return { nominal: parsedNominal, isOverridden: false, parsedNominal };
};

const formatCustomValToDisplayString = (val: unknown): string => {
    if (val === undefined || val === null || val === '') return '';
    if (Array.isArray(val)) return val.map(v => String(v ?? '').trim()).filter(Boolean).join(', ');
    if (typeof val === 'boolean') return val ? 'Ya' : 'Tidak';
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) {
                    return parsed.map(v => String(v ?? '').trim()).filter(Boolean).join(', ');
                }
            } catch {
                // ignore malformed json
            }
        }
        return trimmed;
    }
    return String(val).trim();
};

const getTemplateOwnerJenjangIdsForField = (
    fieldId: string,
    settings?: PondokSettings
): Set<number> => {
    const owners = new Set<number>();
    const norm = normalizeCustomFieldId(fieldId);
    if (!norm || !settings?.psbConfig) return owners;

    const templates = Array.isArray(settings.psbConfig.templates) ? settings.psbConfig.templates : [];
    const mainTargetJenjangId = toNumericJenjangId(settings.psbConfig.targetJenjangId);
    let inUnscopedTemplate = false;

    for (const tpl of templates) {
        if (!Array.isArray(tpl.customFields)) continue;
        if (!tpl.customFields.some(f => f?.id && normalizeCustomFieldId(f.id) === norm)) continue;
        const jId = toNumericJenjangId(tpl.targetJenjangId);
        if (!jId) {
            inUnscopedTemplate = true;
        } else {
            owners.add(jId);
        }
    }

    if (inUnscopedTemplate) {
        // Defined in an unscoped template => shared across all jenjangs
        return new Set<number>();
    }

    const inMainForm = (settings.psbConfig.customFields || []).some(
        f => f?.id && normalizeCustomFieldId(f.id) === norm
    );
    if (inMainForm) {
        if (mainTargetJenjangId && templates.length > 0) {
            owners.add(mainTargetJenjangId);
        } else if (owners.size === 0) {
            // Only treat Main Form fields as unscoped when no scoped template claims them
            return new Set<number>();
        }
    }

    return owners;
};

const hasTemplateOwnerWithSameLabelForJenjang = (
    labelNorm: string,
    jenjangId: number | undefined,
    settings?: PondokSettings
): boolean => {
    if (!labelNorm || !jenjangId || !settings?.psbConfig) return false;
    const templates = Array.isArray(settings.psbConfig.templates) ? settings.psbConfig.templates : [];
    for (const tpl of templates) {
        if (toNumericJenjangId(tpl.targetJenjangId) !== jenjangId) continue;
        if (!Array.isArray(tpl.customFields)) continue;
        if (tpl.customFields.some(f => f?.label && normalizeFieldLabelMatchKey(f.label) === labelNorm)) {
            return true;
        }
    }
    if (
        templates.length > 0 &&
        toNumericJenjangId(settings.psbConfig.targetJenjangId) === jenjangId &&
        (settings.psbConfig.customFields || []).some(
            f => f?.label && normalizeFieldLabelMatchKey(f.label) === labelNorm
        )
    ) {
        return true;
    }
    return false;
};

const resolveCustomFieldEntry = (
    p: Pendaftar,
    fieldId: string,
    settings?: PondokSettings
): { key: string; value: unknown } | undefined => {
    const parsed = parseCustomDataObject(p.customData);
    const norm = normalizeCustomFieldId(fieldId);
    const pJenjangId = toNumericJenjangId(p.jenjangId);

    // Enforce exclusive template/form jenjang ownership BEFORE exact key match so a stray
    // key from another jenjang (e.g. applicant switched jenjang or imported sheet) never
    // leaks into the wrong jenjang card, rincian, total, or recap.
    const ownerJenjangIds = settings ? getTemplateOwnerJenjangIdsForField(norm, settings) : new Set<number>();
    if (ownerJenjangIds.size > 0 && pJenjangId && !ownerJenjangIds.has(pJenjangId)) {
        return undefined;
    }

    const candidates = [fieldId, norm, `custom_${norm}`, `${norm}[]`, `custom_${norm}[]`];
    for (const key of candidates) {
        if (parsed[key] !== undefined && parsed[key] !== null && parsed[key] !== '') {
            return { key, value: parsed[key] };
        }
    }
    const entries = Object.entries(parsed).filter(
        ([k, v]) => !/^docs(\[\])?$/i.test(k) && !/(_status|\s+status)$/i.test(k) && v !== undefined && v !== null && v !== ''
    );
    for (const [k, v] of entries) {
        if (normalizeCustomFieldId(k) === norm) {
            return { key: k, value: v };
        }
    }

    // Bidirectional fallback: healPendaftarRecordWithDetails replaces raw field_xxx keys
    // with their human-readable label (and legacy localStorage selections may hold labels).
    if (settings) {

        const configuredFields = getAllConfiguredCustomFields(settings, pJenjangId);
        const labelMatchKeys = new Set<string>();
        const idAliasKeys = new Set<string>();

        const matchedById = configuredFields.find(f => normalizeCustomFieldId(f.id) === norm);
        if (matchedById?.label && matchedById.label.trim()) {
            const labelNorm = normalizeFieldLabelMatchKey(matchedById.label);
            // If this field is NOT owned by pJenjangId's template, do not steal answers
            // when pJenjangId's own template defines a field with the same label.
            const isShadowedByJenjangTemplate =
                ownerJenjangIds.size === 0 &&
                hasTemplateOwnerWithSameLabelForJenjang(labelNorm, pJenjangId, settings);
            if (!isShadowedByJenjangTemplate) {
                labelMatchKeys.add(labelNorm);
            }
        } else {
            const resolvedLabel = resolveCustomFieldLabel(norm, settings, pJenjangId);
            if (resolvedLabel && resolvedLabel !== norm && !/\(#\d{4}\)$/.test(resolvedLabel)) {
                const labelNorm = normalizeFieldLabelMatchKey(resolvedLabel);
                const isShadowedByJenjangTemplate =
                    ownerJenjangIds.size === 0 &&
                    hasTemplateOwnerWithSameLabelForJenjang(labelNorm, pJenjangId, settings);
                if (!isShadowedByJenjangTemplate) {
                    labelMatchKeys.add(labelNorm);
                }
            }
        }

        const normInputAsLabel = normalizeFieldLabelMatchKey(fieldId);
        if (normInputAsLabel) {
            for (const f of configuredFields) {
                if (f.label && normalizeFieldLabelMatchKey(f.label) === normInputAsLabel) {
                    const fNorm = normalizeCustomFieldId(f.id);
                    const fOwners = getTemplateOwnerJenjangIdsForField(fNorm, settings);
                    if (fOwners.size > 0 && pJenjangId && !fOwners.has(pJenjangId)) continue;
                    idAliasKeys.add(fNorm);
                }
            }
        }

        if (idAliasKeys.size > 0) {
            for (const [k, v] of entries) {
                if (idAliasKeys.has(normalizeCustomFieldId(k))) {
                    return { key: k, value: v };
                }
            }
        }

        if (labelMatchKeys.size > 0) {
            for (const [k, v] of entries) {
                if (labelMatchKeys.has(normalizeFieldLabelMatchKey(k))) {
                    return { key: k, value: v };
                }
            }
        }
    }

    return undefined;
};

export const getCustomFieldRawValue = (
    p: Pendaftar,
    fieldId: string,
    settings?: PondokSettings
): unknown => {
    return resolveCustomFieldEntry(p, fieldId, settings)?.value;
};

const FINANCE_KEYWORD_REGEX =
    /(biaya|nominal|uang|infaq|infak|wakaf|shadaqah|sedekah|spp|syahriah|pangkal|daftar\s*ulang|registrasi|bayar|pembayaran|transfer|rekening|norek|bukti|cicil|angsuran|kesanggupan|penghasilan|gaji|pendapatan|beasiswa|keringanan|potongan|diskon|subsidi|donasi|seragam|kitab|kas|tabungan|rupiah|\brp\b|donatur|tarif|iuran|paket)/i;

const NON_FEE_NUMBER_EXCLUSION_REGEX =
    /(nik\b|nisn\b|\bnis\b|\bkk\b|kartu\s*keluarga|npsn\b|telepon|no\.?\s*hp|\bhp\b|\bwa\b|whatsapp|rekening|norek|no\.?\s*rek|tanggal|\btgl\b|tahun|umur|usia|penghasilan|gaji|pendapatan|tinggi|berat|anak\s*ke|saudara|\bjuz\b|hafalan|jarak|kode\s*pos|\brt\b|\brw\b|nilai\s*(?:rapor|ujian|tes|rata|akhir|ijazah|akademik|un|us)|\bskor\b|ranking|peringkat|no\.?\s*absen|nomor\s*absen)/i;

const FEE_NOMINAL_KEYWORD_REGEX =
    /(biaya|nominal|uang|infaq|infak|wakaf|shadaqah|sedekah|spp|syahriah|syahriyah|pangkal|tarif|donasi|iuran|bayar|pembayaran|kesanggupan|sanggup|seragam|kitab|paket|registrasi|daftar\s*ulang|pembangunan|gedung|asrama|mondok)/i;

const WILLINGNESS_FEE_OPTION_REGEX =
    /\b(siap|tidak\s*siap|bersedia|tidak\s*bersedia|sanggup|tidak\s*sanggup|mampu|tidak\s*mampu|setuju|tidak\s*setuju)\b/i;

const NON_FEE_POLICY_EXCLUSION_REGEX =
    /(tata\s*tertib|disiplin|peraturan|aturan\s*pondok|sanksi|pelanggaran|merokok|rambut|gadget|handphone|membawa\s*hp|prestasi|hafalan|ekstrakurikuler|organisasi)/i;

export const parseNominalFromCustomValue = (rawVal: unknown): number => {
    if (rawVal === undefined || rawVal === null || rawVal === '') return 0;
    if (typeof rawVal === 'number') {
        return Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : 0;
    }
    if (Array.isArray(rawVal)) {
        return rawVal.reduce((sum, item) => sum + parseNominalFromCustomValue(item), 0);
    }
    const str = formatCustomValToDisplayString(rawVal);
    if (!str || str.startsWith('http://') || str.startsWith('https://') || str.startsWith('data:')) {
        return 0;
    }

    const parseDigitGroup = (token: string): number => {
        const cleaned = token.trim();
        if (!cleaned) return 0;
        if (/^0\d{7,}$/.test(cleaned.replace(/[.,\s]/g, ''))) return 0; // guard phone numbers
        if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(cleaned)) {
            return parseInt(cleaned.split(',')[0].replace(/\./g, ''), 10) || 0;
        }
        if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(cleaned)) {
            return parseInt(cleaned.split('.')[0].replace(/,/g, ''), 10) || 0;
        }
        const digitsOnly = cleaned.replace(/[^\d]/g, '');
        if (!digitsOnly || digitsOnly.length > 12) return 0;
        return parseInt(digitsOnly, 10) || 0;
    };

    // 1. Indonesian shorthand with optional leading "Rp" (e.g. "Rp 1,5 jt", "Rp 500rb", "2 juta", "500k")
    // Must run BEFORE plain "Rp ..." matching so "Rp 1,5 jt" is never truncated to 15.
    let shorthandSum = 0;
    let matchedShorthand = false;
    let workingStr = str.replace(
        /(?:rp\.?\s*)?(\d+(?:[.,]\d+)?)\s*(jt|juta|rb|ribu|k)\b/gi,
        (_match, numRaw: string, unitRaw: string) => {
            const num = parseFloat(numRaw.replace(',', '.'));
            if (!Number.isFinite(num)) return ' ';
            const unit = unitRaw.toLowerCase();
            const mult = unit === 'jt' || unit === 'juta' ? 1_000_000 : 1_000;
            shorthandSum += Math.round(num * mult);
            matchedShorthand = true;
            return ' ';
        }
    );

    if (matchedShorthand) {
        const remainingRp = Array.from(workingStr.matchAll(/(?:rp\.?\s*)(\d[\d.,]*)/gi));
        const remainingGrouped =
            remainingRp.length === 0
                ? Array.from(workingStr.matchAll(/\b\d{1,3}(?:(?:\.\d{3})+|(?:,\d{3})+)\b/g))
                : [];
        const extraSum =
            remainingRp.length > 0
                ? remainingRp.reduce((sum, m) => sum + parseDigitGroup(m[1]), 0)
                : remainingGrouped.reduce((sum, m) => sum + parseDigitGroup(m[0]), 0);
        return shorthandSum + extraSum;
    }

    // 2. Explicit "Rp ..." tokens
    const rpMatches = Array.from(str.matchAll(/(?:rp\.?\s*)(\d[\d.,]*)/gi));
    if (rpMatches.length > 0) {
        return rpMatches.reduce((sum, m) => sum + parseDigitGroup(m[1]), 0);
    }

    // 3. Pure numeric / formatted currency string
    if (/^[\d.,\s]+$/.test(str)) {
        return parseDigitGroup(str);
    }

    // 4. Embedded thousand-grouped number like "Paket B (2.500.000)" or "Option A (1,500,000)"
    const groupedMatches = Array.from(str.matchAll(/\b\d{1,3}(?:(?:\.\d{3})+|(?:,\d{3})+)\b/g));
    if (groupedMatches.length > 0) {
        return groupedMatches.reduce((sum, m) => sum + parseDigitGroup(m[0]), 0);
    }

    // 5. Embedded ungrouped 5-9 digit nominal like "Paket A 1500000" (skips 4-digit years, phone numbers starting with 0, and 10+ digit NIK/NISN)
    const plainMatches = Array.from(str.matchAll(/\b([1-9]\d{4,8})\b/g));
    if (plainMatches.length > 0) {
        return plainMatches.reduce((sum, m) => sum + parseDigitGroup(m[1]), 0);
    }

    return 0;
};

export const isFinancialCustomField = (meta: {
    id?: string;
    label?: string;
    type?: string;
    options?: string[];
}): boolean => {
    const text = `${meta.label || ''} ${meta.id || ''}`;
    if (FINANCE_KEYWORD_REGEX.test(text)) return true;
    if (Array.isArray(meta.options) && meta.options.some(opt => /\brp\.?\s*\d/i.test(opt))) {
        return true;
    }
    if (meta.type === 'number' && !NON_FEE_NUMBER_EXCLUSION_REGEX.test(text)) {
        return true;
    }
    return false;
};

export const isFeeNominalCandidateCustomField = (meta: {
    id?: string;
    label?: string;
    type?: string;
    options?: string[];
    nonZeroNominalCount?: number;
    hasWillingnessOption?: boolean;
}): boolean => {
    if (meta.type === 'file' || meta.type === 'date' || meta.type === 'markdown') return false;
    const text = `${meta.label || ''} ${meta.id || ''}`;
    if (NON_FEE_NUMBER_EXCLUSION_REGEX.test(text)) return false;
    if (meta.type === 'number') return true;
    const hasOptNominal = Array.isArray(meta.options) && meta.options.some(opt => parseNominalFromCustomValue(opt) > 0);
    if ((meta.nonZeroNominalCount || 0) === 0 && !hasOptNominal && NON_FEE_POLICY_EXCLUSION_REGEX.test(text)) {
        return false;
    }
    if (FEE_NOMINAL_KEYWORD_REGEX.test(text)) {
        if (hasOptNominal) return true;
        if ((meta.nonZeroNominalCount || 0) > 0) return true;
        if (meta.hasWillingnessOption) return true;
        if (Array.isArray(meta.options) && meta.options.some(opt => WILLINGNESS_FEE_OPTION_REGEX.test(opt))) {
            return true;
        }
        return /(nominal|biaya|uang|infaq|infak|wakaf|spp|syahriah|syahriyah|pangkal|tarif|donasi|iuran|kesanggupan|sanggup|pembayaran|pembangunan|gedung)/i.test(text);
    }
    if (Array.isArray(meta.options) && meta.options.some(opt => /\brp\.?\s*\d/i.test(opt))) {
        return true;
    }
    return false;
};

const FORM_STANDARD_FINANCE_FIELDS: Array<{ colId: string; formKey: string; label: string }> = [
    { colId: 'penghasilanAyah', formKey: 'penghasilanAyah', label: 'Penghasilan Ayah' },
    { colId: 'penghasilanIbu', formKey: 'penghasilanIbu', label: 'Penghasilan Ibu' },
    { colId: 'penghasilanWali', formKey: 'penghasilanWali', label: 'Penghasilan Wali' },
    { colId: 'statusKeluarga', formKey: 'statusKeluarga', label: 'Status dalam Keluarga (Yatim/Piatu)' },
    { colId: 'jalurPendaftaran', formKey: 'jalurPendaftaran', label: 'Jalur Pendaftaran' },
    { colId: 'jenisSantri', formKey: 'jenisSantri', label: 'Jenis Santri (Mondok/Laju)' },
];

export const formatCustomFeeOptionLabel = (rawVal: unknown): string | undefined => {
    if (rawVal === undefined || rawVal === null || rawVal === '') return undefined;
    const rawStr = Array.isArray(rawVal)
        ? rawVal.map(v => String(v || '').trim()).filter(Boolean).join(', ')
        : String(rawVal).trim();
    if (!rawStr) return undefined;
    if (rawStr.startsWith('http://') || rawStr.startsWith('https://') || rawStr.startsWith('data:')) {
        return undefined;
    }
    // Pure numeric value doesn't need an extra parenthetical label
    if (/^[\d.,\s]+$/.test(rawStr) || /^rp\.?\s*[\d.,\s]+$/i.test(rawStr)) {
        return undefined;
    }
    const stripped = rawStr
        .replace(/\(\s*(?:rp\.?\s*)?\d[\d.,]*(?:\s*\/\s*[a-z]+)?\s*\)/gi, '')
        .replace(/\s*[-–—:|]\s*(?:rp\.?\s*)?\d[\d.,]+\s*$/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!stripped) return undefined;
    return stripped.length > 48 ? `${stripped.slice(0, 45).trim()}…` : stripped;
};

export const buildAutoCustomFeeFieldMapping = (
    catalog: PsbFormChecklistCatalog,
    jenjangList: Array<{ id: number; nama: string }> = []
): { globalIds: string[]; byJenjang: Record<number, string[]> } => {
    const validJenjangIds = new Set(jenjangList.map(j => j.id));
    const globalIds: string[] = [];
    const byJenjang: Record<number, string[]> = {};

    for (const item of catalog.customFields) {
        if (!item.canBeFeeNominal) continue;
        const hasSignal =
            item.nonZeroNominalCount > 0 ||
            item.fieldType === 'number' ||
            Boolean(item.hasWillingnessFeeOption);
        if (!hasSignal) continue;

        const scopedIds = item.jenjangIds.filter(id => validJenjangIds.has(id));
        if (scopedIds.length > 0) {
            for (const jId of scopedIds) {
                if (!byJenjang[jId]) byJenjang[jId] = [];
                if (!byJenjang[jId].includes(item.fieldId)) {
                    byJenjang[jId].push(item.fieldId);
                }
            }
        } else if (!globalIds.includes(item.fieldId)) {
            globalIds.push(item.fieldId);
        }
    }

    return { globalIds, byJenjang };
};

export const getPsbFormChecklistCatalog = (
    settings?: PondokSettings,
    pendaftarList: Pendaftar[] = []
): PsbFormChecklistCatalog => {
    const map = new Map<string, PsbFormCustomFieldCatalogItem>();
    const optionsByFieldId = new Map<string, string[]>();
    const jenjangSetByFieldId = new Map<string, Set<number>>();
    const templateJenjangSetByFieldId = new Map<string, Set<number>>();
    const sampleSetByFieldId = new Map<string, Set<string>>();

    const addJenjangTag = (fieldId: string, jenjangId?: number | string, fromTemplate = false) => {
        const numericId = toNumericJenjangId(jenjangId);
        if (!numericId) return;
        const target = jenjangSetByFieldId.get(fieldId) || new Set<number>();
        target.add(numericId);
        jenjangSetByFieldId.set(fieldId, target);
        if (fromTemplate) {
            const tplTarget = templateJenjangSetByFieldId.get(fieldId) || new Set<number>();
            tplTarget.add(numericId);
            templateJenjangSetByFieldId.set(fieldId, tplTarget);
        }
    };

    const registerField = (
        rawId: string,
        label: string,
        fieldType: string,
        sourceLabel: string,
        options?: string[],
        targetJenjangId?: number,
        fromTemplate = false
    ) => {
        const fieldId = normalizeCustomFieldId(rawId);
        if (!fieldId) return;
        const financial = isFinancialCustomField({ id: fieldId, label, type: fieldType, options });
        if (fieldType === 'section' || fieldType === 'statement') return;
        if (fieldType === 'file' && !financial) return;

        if (options && options.length > 0 && !optionsByFieldId.has(fieldId)) {
            optionsByFieldId.set(fieldId, options);
        }

        if (targetJenjangId) {
            addJenjangTag(fieldId, targetJenjangId, fromTemplate);
        }

        const existing = map.get(fieldId);
        if (existing) {
            if (!existing.sourceLabel.includes(sourceLabel)) {
                existing.sourceLabel = `${existing.sourceLabel}, ${sourceLabel}`;
            }
            if (existing.fieldType === 'text' && fieldType && fieldType !== 'text') {
                existing.fieldType = fieldType;
            }
            if (financial) existing.isFinancial = true;
            return;
        }

        map.set(fieldId, {
            fieldId,
            columnId: `custom:${fieldId}`,
            label: label || resolveCustomFieldLabel(fieldId, settings),
            fieldType: fieldType || 'text',
            sourceLabel,
            isFinancial: financial,
            canBeFeeNominal: false,
            sampleCount: 0,
            nonZeroNominalCount: 0,
            jenjangIds: [],
            jenjangLabels: [],
            sampleValues: [],
            countByJenjang: {},
            nonZeroByJenjang: {},
            optionBreakdownByJenjang: {},
            globalOptionBreakdown: [],
        });
    };

    // 1. Main psbConfig customFields (scoped to psbConfig.targetJenjangId when templates exist)
    const hasTemplates = Boolean(settings?.psbConfig?.templates && settings.psbConfig.templates.length > 0);
    const mainTargetJenjangId = toNumericJenjangId(settings?.psbConfig?.targetJenjangId);
    for (const f of settings?.psbConfig?.customFields || []) {
        if (!f || !f.id) continue;
        registerField(
            f.id,
            f.label || resolveCustomFieldLabel(f.id, settings, mainTargetJenjangId),
            f.type || 'text',
            'Form Utama',
            f.options,
            mainTargetJenjangId,
            Boolean(mainTargetJenjangId && hasTemplates)
        );
    }

    // 2. All saved template customFields
    for (const tpl of settings?.psbConfig?.templates || []) {
        for (const f of tpl.customFields || []) {
            if (!f || !f.id) continue;
            registerField(
                f.id,
                f.label || resolveCustomFieldLabel(f.id, settings, tpl.targetJenjangId),
                f.type || 'text',
                `Template: ${tpl.name}`,
                f.options,
                tpl.targetJenjangId,
                Boolean(tpl.targetJenjangId)
            );
        }
    }

    // Track which normalized labels belong exclusively to specific jenjang templates vs unscoped forms
    const scopedLabelsByJenjang = new Map<string, Set<number>>();
    const unscopedConfiguredLabels = new Set<string>();
    for (const item of map.values()) {
        const lblNorm = normalizeFieldLabelMatchKey(item.label);
        if (!lblNorm) continue;
        const tplSet = templateJenjangSetByFieldId.get(item.fieldId);
        if (tplSet && tplSet.size > 0) {
            const existing = scopedLabelsByJenjang.get(lblNorm) || new Set<number>();
            tplSet.forEach(id => existing.add(id));
            scopedLabelsByJenjang.set(lblNorm, existing);
        } else {
            unscopedConfiguredLabels.add(lblNorm);
        }
    }

    // 3. Fallback: non-file customData keys discovered on rows + compute sample & nominal counts
    const findExistingFieldIdByLabel = (rawKey: string, jenjangId?: number): string | undefined => {
        const keyLabelNorm = normalizeFieldLabelMatchKey(rawKey);
        if (!keyLabelNorm) return undefined;
        let unscopedFallbackId: string | undefined;
        let anyFallbackId: string | undefined;
        for (const item of map.values()) {
            if (normalizeFieldLabelMatchKey(item.label) !== keyLabelNorm) continue;
            const tplSet = templateJenjangSetByFieldId.get(item.fieldId);
            if (jenjangId && tplSet && tplSet.has(jenjangId)) {
                return item.fieldId;
            }
            if ((!tplSet || tplSet.size === 0) && !unscopedFallbackId) {
                unscopedFallbackId = item.fieldId;
            }
            if (!jenjangId && !anyFallbackId) {
                anyFallbackId = item.fieldId;
            }
        }
        return unscopedFallbackId ?? anyFallbackId;
    };

    for (const p of pendaftarList) {
        const parsed = parseCustomDataObject(p.customData);
        const pJenjangId = toNumericJenjangId(p.jenjangId);
        for (const [rawKey, val] of Object.entries(parsed)) {
            if (/^docs(\[\])?$/i.test(rawKey) || /(_status|\s+status)$/i.test(rawKey)) continue;
            const normId = normalizeCustomFieldId(rawKey);
            if (!normId) continue;

            const isFileVal =
                typeof val === 'string' &&
                (val.startsWith('data:') || val.startsWith('http://') || val.startsWith('https://'));

            if (!map.has(normId)) {
                // Skip creating a duplicate row when healPendaftarRecordWithDetails already converted
                // field_xxx into its human-readable label.
                const existingByLabel = findExistingFieldIdByLabel(rawKey, pJenjangId);
                if (existingByLabel) {
                    if (pJenjangId) addJenjangTag(existingByLabel, pJenjangId, false);
                    continue;
                }
                // Block healed label keys that exclusively belong to another jenjang's template
                // (e.g. applicant changed jenjang after healing or shared sheet brought another jenjang's column)
                const rawLabelNorm = normalizeFieldLabelMatchKey(rawKey);
                if (pJenjangId && rawLabelNorm && !unscopedConfiguredLabels.has(rawLabelNorm)) {
                    const ownersForLabel = scopedLabelsByJenjang.get(rawLabelNorm);
                    if (ownersForLabel && ownersForLabel.size > 0 && !ownersForLabel.has(pJenjangId)) {
                        continue;
                    }
                }
                const resolvedLabel = resolveCustomFieldLabel(normId, settings, pJenjangId, val);
                const inferredType = isFileVal ? 'file' : typeof val === 'number' ? 'number' : 'text';
                const inferredFin = isFinancialCustomField({ id: normId, label: resolvedLabel, type: inferredType });
                if (isFileVal && !inferredFin) continue;
                registerField(normId, resolvedLabel, inferredType, 'Data Pendaftar', undefined, pJenjangId, false);
            }
        }
    }

    // Count non-empty & parseable Rupiah values + jenjang coverage + per-jenjang option breakdown
    for (const item of map.values()) {
        const sampleSet = sampleSetByFieldId.get(item.fieldId) || new Set<string>();
        const dataJenjangSet = new Set<number>();
        const globalOptMap = new Map<string, PsbCustomFieldOptionStat>();
        const jenjangOptMaps = new Map<number, Map<string, PsbCustomFieldOptionStat>>();
        const itemLabelNorm = normalizeFieldLabelMatchKey(item.label);
        const scopedLabelOwners = itemLabelNorm ? scopedLabelsByJenjang.get(itemLabelNorm) : undefined;

        const recordOptionStat = (targetMap: Map<string, PsbCustomFieldOptionStat>, rawVal: unknown) => {
            const displayStr = formatCustomValToDisplayString(rawVal);
            if (!displayStr || displayStr.startsWith('http://') || displayStr.startsWith('https://') || displayStr.startsWith('data:')) {
                return;
            }
            const normVal = normalizeCustomOptionValue(displayStr);
            if (!normVal) return;
            const existing = targetMap.get(normVal);
            if (existing) {
                existing.count++;
            } else {
                targetMap.set(normVal, {
                    value: displayStr,
                    normalizedValue: normVal,
                    count: 1,
                    parsedNominal: parseNominalFromCustomValue(displayStr),
                });
            }
        };

        for (const p of pendaftarList) {
            const numericJenjangId = toNumericJenjangId(p.jenjangId);
            if (
                item.sourceLabel === 'Data Pendaftar' &&
                numericJenjangId &&
                scopedLabelOwners &&
                scopedLabelOwners.has(numericJenjangId)
            ) {
                // Prevent a Data Pendaftar fallback entry from pulling responses belonging to a jenjang's own template field
                continue;
            }

            const val = getCustomFieldRawValue(p, item.fieldId, settings);
            if (val !== undefined && val !== null && val !== '') {
                const displayStr = formatCustomValToDisplayString(val);
                if (!displayStr) continue;
                item.sampleCount++;
                const nom = parseNominalFromCustomValue(val);
                if (nom > 0) {
                    item.nonZeroNominalCount++;
                }
                recordOptionStat(globalOptMap, val);

                if (numericJenjangId) {
                    dataJenjangSet.add(numericJenjangId);
                    item.countByJenjang[numericJenjangId] = (item.countByJenjang[numericJenjangId] || 0) + 1;
                    if (nom > 0) {
                        item.nonZeroByJenjang[numericJenjangId] = (item.nonZeroByJenjang[numericJenjangId] || 0) + 1;
                    }
                    const jMap = jenjangOptMaps.get(numericJenjangId) || new Map<string, PsbCustomFieldOptionStat>();
                    recordOptionStat(jMap, val);
                    jenjangOptMaps.set(numericJenjangId, jMap);
                }

                if (sampleSet.size < 2) {
                    if (!displayStr.startsWith('http://') && !displayStr.startsWith('https://') && !displayStr.startsWith('data:')) {
                        sampleSet.add(displayStr.length > 42 ? `${displayStr.slice(0, 39).trim()}…` : displayStr);
                    }
                }
            }
        }

        const sortStats = (statsMap: Map<string, PsbCustomFieldOptionStat>) =>
            Array.from(statsMap.values()).sort((a, b) => {
                if (b.count !== a.count) return b.count - a.count;
                return a.value.localeCompare(b.value, 'id');
            });

        item.globalOptionBreakdown = sortStats(globalOptMap);
        for (const [jId, jMap] of jenjangOptMaps.entries()) {
            item.optionBreakdownByJenjang[jId] = sortStats(jMap);
        }

        const tplSet = templateJenjangSetByFieldId.get(item.fieldId);
        const mergedJenjang = tplSet && tplSet.size > 0
            ? new Set<number>(tplSet)
            : dataJenjangSet.size > 0
                ? dataJenjangSet
                : (jenjangSetByFieldId.get(item.fieldId) || new Set<number>());

        item.jenjangIds = Array.from(mergedJenjang);
        item.jenjangLabels = item.jenjangIds.map(id => settings?.jenjang.find(j => j.id === id)?.nama || `Jenjang #${id}`);
        item.sampleValues = Array.from(sampleSet);

        const opts = optionsByFieldId.get(item.fieldId);
        const hasWillingnessOption =
            (Array.isArray(opts) && opts.some(opt => WILLINGNESS_FEE_OPTION_REGEX.test(opt))) ||
            item.globalOptionBreakdown.some(o => WILLINGNESS_FEE_OPTION_REGEX.test(o.value));
        if (!item.isFinancial && item.nonZeroNominalCount > 0 && FEE_NOMINAL_KEYWORD_REGEX.test(`${item.label} ${item.fieldId}`)) {
            item.isFinancial = true;
        }
        item.canBeFeeNominal = isFeeNominalCandidateCustomField({
            id: item.fieldId,
            label: item.label,
            type: item.fieldType,
            options: opts,
            nonZeroNominalCount: item.nonZeroNominalCount,
            hasWillingnessOption,
        });
        item.hasWillingnessFeeOption = item.canBeFeeNominal && hasWillingnessOption;
    }

    const customFields = Array.from(map.values()).sort((a, b) => {
        if (a.isFinancial !== b.isFinancial) return a.isFinancial ? -1 : 1;
        if (a.canBeFeeNominal !== b.canBeFeeNominal) return a.canBeFeeNominal ? -1 : 1;
        return a.label.localeCompare(b.label, 'id');
    });

    // Standard finance-related fields enabled across active form or templates
    const activeFieldSet = new Set<string>(settings?.psbConfig?.activeFields || []);
    for (const tpl of settings?.psbConfig?.templates || []) {
        for (const k of tpl.activeFields || []) activeFieldSet.add(k);
    }

    const standardFinanceFields = FORM_STANDARD_FINANCE_FIELDS.map(sf => ({
        colId: sf.colId,
        label: sf.label,
        isActiveInForm: activeFieldSet.size === 0 || activeFieldSet.has(sf.formKey),
    }));

    // Template-specific registration fees
    const templateFees = (settings?.psbConfig?.templates || [])
        .filter(tpl => typeof tpl.biayaPendaftaran === 'number' && Number.isFinite(tpl.biayaPendaftaran) && tpl.biayaPendaftaran >= 0)
        .map(tpl => ({
            templateId: tpl.id,
            templateName: tpl.name,
            jenjangId: tpl.targetJenjangId,
            jenjangName: tpl.targetJenjangId
                ? settings?.jenjang.find(j => j.id === tpl.targetJenjangId)?.nama || `Jenjang #${tpl.targetJenjangId}`
                : 'Semua Jenjang',
            gelombang: tpl.gelombang ? Number(tpl.gelombang) : undefined,
            biayaPendaftaran: Math.max(0, Number(tpl.biayaPendaftaran) || 0),
        }));

    return { customFields, standardFinanceFields, templateFees };
};

export const getPsbCustomPrintColumns = (settings?: PondokSettings, pendaftarList: Pendaftar[] = []): PsbPrintColumnDef[] => {
    const catalog = getPsbFormChecklistCatalog(settings, pendaftarList);
    return catalog.customFields.map(cf => ({
        id: cf.columnId,
        label: `${cf.label} (Kustom)`,
        category: cf.isFinancial ? 'keuangan' : 'seleksi',
        isNumeric: cf.fieldType === 'number',
        isCurrency: cf.canBeFeeNominal && cf.fieldType === 'number',
    }));
};

const formatAlamatSafe = (alamat?: Alamat | string | null): string => {
    if (!alamat) return '';
    if (typeof alamat === 'string') return alamat.trim();
    const parts: string[] = [];
    if (alamat.detail) parts.push(alamat.detail);
    const rawAlamat = alamat as Alamat & { rt?: string; rw?: string };
    const rtRw = [rawAlamat.rt ? `RT ${rawAlamat.rt}` : '', rawAlamat.rw ? `RW ${rawAlamat.rw}` : ''].filter(Boolean).join('/');
    if (rtRw) parts.push(rtRw);
    if (alamat.desaKelurahan) parts.push(`Desa/Kel. ${alamat.desaKelurahan}`);
    if (alamat.kecamatan) parts.push(`Kec. ${alamat.kecamatan}`);
    if (alamat.kabupatenKota) parts.push(alamat.kabupatenKota);
    if (alamat.provinsi) parts.push(alamat.provinsi);
    if (alamat.kodePos) parts.push(alamat.kodePos);
    return parts.filter(Boolean).join(', ');
};

export const computePendaftarFinanceSummary = (
    pendaftar: Pendaftar,
    settings: PondokSettings,
    financeConfig: PsbFinanceConfig,
    tagihanBySantriId: Map<number, Tagihan[]>
): PsbPendaftarFinanceSummary => {
    const applicableItems: PsbPendaftarFinanceSummary['applicableItems'] = [];
    const sourceMode = financeConfig.financeSourceMode;
    const includeMasterBiaya = sourceMode !== 'form';
    const includeFormCustomFees =
        sourceMode === 'form' ||
        sourceMode === 'combined' ||
        sourceMode === undefined;

    const pJenjangId = toNumericJenjangId(pendaftar.jenjangId);

    let resolvedRegFee = Math.max(0, Number(financeConfig.biayaPendaftaranOverride ?? settings.psbConfig?.biayaPendaftaran ?? 0));
    if (financeConfig.useTemplateBiayaPendaftaran && Array.isArray(settings.psbConfig?.templates)) {
        const pWave = resolvePendaftarGelombang(pendaftar, settings.psbConfig?.activeGelombang || 1);
        const candidates = settings.psbConfig.templates.filter(
            t =>
                t.targetJenjangId &&
                pJenjangId &&
                toNumericJenjangId(t.targetJenjangId) === pJenjangId &&
                typeof t.biayaPendaftaran === 'number' &&
                Number.isFinite(t.biayaPendaftaran) &&
                t.biayaPendaftaran >= 0
        );
        const matchedTpl =
            candidates.find(t => t.gelombang && Number(t.gelombang) === pWave) ||
            candidates.find(t => !t.gelombang) ||
            candidates[0];
        if (matchedTpl && typeof matchedTpl.biayaPendaftaran === 'number') {
            resolvedRegFee = Math.max(0, Number(matchedTpl.biayaPendaftaran));
        }
    }

    const regFee = financeConfig.includeBiayaPendaftaran ? resolvedRegFee : 0;

    if (financeConfig.includeBiayaPendaftaran && regFee > 0) {
        applicableItems.push({
            nama: 'Biaya Pendaftaran',
            nominal: regFee,
            source: 'pendaftaran',
        });
    }

    if (includeMasterBiaya) {
        const selectedIdSet = new Set(financeConfig.selectedBiayaIds || []);
        for (const biaya of settings.biaya || []) {
            if (!selectedIdSet.has(biaya.id)) continue;
            const bJenjangId = toNumericJenjangId(biaya.jenjangId);
            if (bJenjangId && pJenjangId && bJenjangId !== pJenjangId) continue;
            if (bJenjangId && !pJenjangId) continue;
            applicableItems.push({
                nama: biaya.nama,
                nominal: Math.max(0, Number(biaya.nominal) || 0),
                source: 'master',
            });
        }
    }

    let hasMatchedFormFieldAnswer = false;

    // Nominal components derived from user-customized PSB form fields (per-jenjang mapping + global fallback)
    if (includeFormCustomFees) {
        const configuredFields = getAllConfiguredCustomFields(settings, pJenjangId);
        const jenjangMappedIds =
            pJenjangId && financeConfig.selectedCustomFeeFieldIdsByJenjang
                ? financeConfig.selectedCustomFeeFieldIdsByJenjang[pJenjangId] || []
                : [];
        const combinedFieldIds = [...jenjangMappedIds, ...(financeConfig.selectedCustomFeeFieldIds || [])];
        const seenNormIds = new Set<string>();
        const usedCustomDataKeys = new Set<string>();

        for (const rawFieldId of combinedFieldIds) {
            const normId = normalizeCustomFieldId(rawFieldId);
            if (!normId || seenNormIds.has(normId)) continue;
            seenNormIds.add(normId);

            const entry = resolveCustomFieldEntry(pendaftar, normId, settings);
            if (!entry) continue;
            const normDataKey = normalizeFieldLabelMatchKey(entry.key);
            if (usedCustomDataKeys.has(normDataKey)) continue;
            usedCustomDataKeys.add(normDataKey);
            const val = entry.value;

            const resolved = resolveEffectiveCustomOptionNominal(
                val,
                normId,
                pJenjangId,
                financeConfig.customFeeOptionOverrides
            );
            const nom = resolved.nominal;
            const fieldDef = configuredFields.find(f => normalizeCustomFieldId(f.id) === normId);
            const fieldLabel = fieldDef?.label?.trim() || resolveCustomFieldLabel(normId, settings, pJenjangId, val);

            if (nom > 0) {
                hasMatchedFormFieldAnswer = true;
                applicableItems.push({
                    nama: fieldLabel,
                    nominal: nom,
                    source: 'form_custom',
                    optionLabel: formatCustomFeeOptionLabel(val),
                });
            } else if (sourceMode === 'form' || sourceMode === 'combined') {
                // Keep non-numeric choice notes (e.g. "Beasiswa Penuh" / "Sesuai Kemampuan") visible in unified rincian
                const rawStr = formatCustomValToDisplayString(val);
                if (rawStr && !rawStr.startsWith('http://') && !rawStr.startsWith('https://') && !rawStr.startsWith('data:')) {
                    hasMatchedFormFieldAnswer = true;
                    applicableItems.push({
                        nama: fieldLabel,
                        nominal: 0,
                        source: 'form_custom',
                        note: rawStr.length > 60 ? `${rawStr.slice(0, 57).trim()}…` : rawStr,
                    });
                }
            }
        }
    }

    for (const customFee of financeConfig.customFees || []) {
        const cfJenjangId = toNumericJenjangId(customFee.jenjangId);
        if (cfJenjangId && pJenjangId && cfJenjangId !== pJenjangId) continue;
        if (cfJenjangId && !pJenjangId) continue;
        const nom = Math.max(0, Number(customFee.nominal) || 0);
        if (nom > 0 || customFee.nama.trim()) {
            applicableItems.push({
                nama: customFee.nama.trim() || 'Biaya Tambahan',
                nominal: nom,
                source: 'custom',
            });
        }
    }

    const totalMasterBiaya = applicableItems
        .filter(i => i.source === 'master')
        .reduce((sum, item) => sum + item.nominal, 0);
    const totalFormCustomBiaya = applicableItems
        .filter(i => i.source === 'form_custom')
        .reduce((sum, item) => sum + item.nominal, 0);
    const totalManualBiaya = applicableItems
        .filter(i => i.source === 'custom')
        .reduce((sum, item) => sum + item.nominal, 0);

    const totalConfigured = applicableItems.reduce((sum, item) => sum + item.nominal, 0);

    const linkedTagihan = pendaftar.santriId ? tagihanBySantriId.get(pendaftar.santriId) || [] : [];
    const activeTagihan = linkedTagihan.filter(t => !t.deleted);
    const sudahTerdaftarDiApp = activeTagihan.length > 0;

    let totalTagihanTercatat = 0;
    let nominalTerbayar = 0;

    for (const t of activeTagihan) {
        const initialNom = Number(t.nominalAwal ?? t.nominal ?? 0);
        totalTagihanTercatat += initialNom;
        if (t.status === 'Lunas') {
            nominalTerbayar += Number(t.nominal ?? initialNom);
        } else {
            nominalTerbayar += Number(t.sudahDicicil || 0);
        }
    }

    // Jika mode Form aktif dan pendaftar memang sudah memiliki jawaban opsi biaya (mis. "Beasiswa Penuh" = Rp 0),
    // hormati totalConfigured apa adanya tanpa menimpa dari tagihan lama.
    const effectiveTotal =
        totalConfigured > 0 || (sourceMode === 'form' && hasMatchedFormFieldAnswer)
            ? totalConfigured
            : totalTagihanTercatat;
    const sisaKewajiban = Math.max(0, effectiveTotal - nominalTerbayar);

    let statusKeuangan = 'Belum Didaftarkan';
    if (sudahTerdaftarDiApp) {
        if (nominalTerbayar >= effectiveTotal && effectiveTotal > 0) {
            statusKeuangan = 'Lunas';
        } else if (nominalTerbayar > 0) {
            statusKeuangan = `Cicilan (${activeTagihan.length} tagihan)`;
        } else {
            statusKeuangan = `Terdaftar (${activeTagihan.length} tagihan)`;
        }
    }

    const rincianText =
        applicableItems.length > 0
            ? applicableItems
                  .map(item => {
                      if (item.nominal <= 0 && item.note) {
                          return `${item.nama}: ${item.note}`;
                      }
                      const labelWithOpt = item.optionLabel ? `${item.nama} (${item.optionLabel})` : item.nama;
                      return `${labelWithOpt}: ${formatRupiah(item.nominal)}`;
                  })
                  .join('; ')
            : sudahTerdaftarDiApp
                ? activeTagihan.map(t => `${t.deskripsi}: ${formatRupiah(t.nominal)}`).join('; ')
                : '-';

    return {
        biayaPendaftaran: regFee,
        totalMasterBiaya,
        totalFormCustomBiaya,
        totalManualBiaya,
        applicableItems,
        totalBiayaMasuk: effectiveTotal,
        sudahTerdaftarDiApp,
        tagihanCount: activeTagihan.length,
        totalTagihanTercatat,
        nominalTerbayar,
        sisaKewajiban,
        statusKeuangan,
        rincianText,
    };
};

const formatBerkasFisikText = (p: Pendaftar): string => {
    const bf = p.berkasFisik;
    if (!bf) return 'Belum dicek';
    const flags: string[] = [];
    if (bf.kk) flags.push('KK');
    if (bf.akta) flags.push('Akta');
    if (bf.ijazahSkl) flags.push('Ijazah/SKL');
    if (bf.suratSehat) flags.push('Ket. Sehat');
    if (bf.pasFoto) flags.push('Foto');
    const summary = flags.length > 0 ? `${flags.length}/5 (${flags.join(', ')})` : '0/5 lengkap';
    return bf.catatanBerkas ? `${summary} - ${bf.catatanBerkas}` : summary;
};

const formatNilaiUjianText = (p: Pendaftar): string => {
    const nu = p.nilaiUjian;
    if (!nu || !hasPsbExamScore(nu)) return '-';
    const avg = calculatePsbAverageScore(nu);
    const parts: string[] = [];
    if (typeof nu.bacaQuran === 'number') parts.push(`BQ:${nu.bacaQuran}`);
    if (typeof nu.tahfizh === 'number') parts.push(`Tf:${nu.tahfizh}`);
    if (typeof nu.akademik === 'number') parts.push(`Ak:${nu.akademik}`);
    if (typeof nu.wawancara === 'number') parts.push(`Ww:${nu.wawancara}`);
    return `Rata ${avg} (${parts.join(', ')})`;
};

export const getPendaftarColumnValue = (
    p: Pendaftar,
    rowIndex: number,
    colId: string,
    settings: PondokSettings,
    financeSummary: PsbPendaftarFinanceSummary,
    financeConfig: PsbFinanceConfig
): string => {
    const pJenjangId = toNumericJenjangId(p.jenjangId);
    const jenjangName = pJenjangId ? settings.jenjang.find(j => j.id === pJenjangId)?.nama || '-' : '-';
    const phoneMain = getPendaftarPhone(p) || '-';
    const waliName = getPendaftarWaliName(p);

    if (colId.startsWith('custom:')) {
        const rawKey = colId.slice('custom:'.length);
        const val = getCustomFieldRawValue(p, rawKey, settings);
        if (val === undefined || val === null || val === '') return '-';
        if (typeof val === 'boolean') return val ? 'Ya' : 'Tidak';
        if (typeof val === 'string' && (val.startsWith('data:') || val.startsWith('http://') || val.startsWith('https://'))) {
            return 'Sudah Upload';
        }
        const displayStr = formatCustomValToDisplayString(val);
        if (!displayStr) return '-';
        const configuredFields = getAllConfiguredCustomFields(settings, pJenjangId);
        const normKey = normalizeCustomFieldId(rawKey);
        const fieldDef = configuredFields.find(f => normalizeCustomFieldId(f.id) === normKey);
        if (fieldDef?.type === 'number' && isFeeNominalCandidateCustomField(fieldDef)) {
            const resolved = resolveEffectiveCustomOptionNominal(
                val,
                rawKey,
                pJenjangId,
                financeConfig.customFeeOptionOverrides
            );
            if (resolved.nominal > 0) return formatRupiah(resolved.nominal);
        }
        return displayStr;
    }

    const ttlSantri = `${p.tempatLahir || '-'}, ${p.tanggalLahir ? formatDate(p.tanggalLahir) : '-'}`;
    const ttlAyah = (p.tempatLahirAyah || p.tanggalLahirAyah)
        ? `${p.tempatLahirAyah || '-'}${p.tanggalLahirAyah ? `, ${formatDate(p.tanggalLahirAyah)}` : ''}`
        : '-';
    const ttlIbu = (p.tempatLahirIbu || p.tanggalLahirIbu)
        ? `${p.tempatLahirIbu || '-'}${p.tanggalLahirIbu ? `, ${formatDate(p.tanggalLahirIbu)}` : ''}`
        : '-';
    const ttlWali = (p.tempatLahirWali || p.tanggalLahirWali)
        ? `${p.tempatLahirWali || '-'}${p.tanggalLahirWali ? `, ${formatDate(p.tanggalLahirWali)}` : ''}`
        : '-';

    const jalanParts: string[] = [];
    if (p.alamat && typeof p.alamat === 'object') {
        if (p.alamat.detail) jalanParts.push(p.alamat.detail);
        const rawAlamat = p.alamat as Alamat & { rt?: string; rw?: string };
        const rtRw = [rawAlamat.rt ? `RT ${rawAlamat.rt}` : '', rawAlamat.rw ? `RW ${rawAlamat.rw}` : ''].filter(Boolean).join('/');
        if (rtRw) jalanParts.push(rtRw);
    }

    const hobiStr = Array.isArray(p.hobi) ? p.hobi.join(', ') : (p.hobi || '-');

    const valueMap: Record<string, string> = {
        no: String(rowIndex + 1),
        nomorRegistrasi: getPsbRegistrationNumber(p, jenjangName),
        namaLengkap: p.namaLengkap || '-',
        namaHijrah: p.namaHijrah || '-',
        lp: p.jenisKelamin === 'Laki-laki' ? 'L' : 'P',
        tempatLahir: p.tempatLahir || '-',
        tanggalLahir: p.tanggalLahir ? formatDate(p.tanggalLahir) : '-',
        ttl: ttlSantri,
        nik: p.nik || '-',
        nisn: p.nisn || '-',
        nis: p.nis || '-',
        kewarganegaraan: p.kewarganegaraan || '-',
        statusKeluarga: p.statusKeluarga || '-',
        anakKe: typeof p.anakKe === 'number' ? String(p.anakKe) : (p.anakKe ? String(p.anakKe) : '-'),
        jumlahSaudara: typeof p.jumlahSaudara === 'number' ? String(p.jumlahSaudara) : (p.jumlahSaudara ? String(p.jumlahSaudara) : '-'),
        jenjang: jenjangName,
        jenisSantri: p.jenisSantri || '-',
        jalurPendaftaran: p.jalurPendaftaran || 'Reguler',
        gelombang: `Gel. ${resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1)}`,
        tahunAjaran: resolvePendaftarTahunAjaran(p) || settings.psbConfig?.tahunAjaranAktif || '-',
        tanggalDaftar: p.tanggalDaftar ? formatDate(p.tanggalDaftar) : '-',
        status: p.status || '-',

        rincianBiayaMasuk: financeSummary.rincianText,
        biayaPendaftaran: financeSummary.biayaPendaftaran > 0 ? formatRupiah(financeSummary.biayaPendaftaran) : 'Rp 0',
        totalBiayaMasuk: formatRupiah(financeSummary.totalBiayaMasuk),
        statusKeuangan: financeSummary.statusKeuangan,
        nominalTerbayar: formatRupiah(financeSummary.nominalTerbayar),
        sisaKewajiban: formatRupiah(financeSummary.sisaKewajiban),
        catatanKeuangan: financeConfig.catatanKeuangan || settings.psbConfig?.infoRekening || '-',
        parafKeuangan: '[  ] Lunas   Paraf: ______',

        ayah: p.namaAyah || '-',
        statusAyah: p.statusAyah || '-',
        nikAyah: p.nikAyah || '-',
        ttlAyah,
        tempatLahirAyah: p.tempatLahirAyah || '-',
        tanggalLahirAyah: p.tanggalLahirAyah ? formatDate(p.tanggalLahirAyah) : '-',
        pendidikanAyah: p.pendidikanAyah || '-',
        pekerjaanAyah: p.pekerjaanAyah || '-',
        penghasilanAyah: p.penghasilanAyah || '-',
        teleponAyah: p.teleponAyah || '-',
        alamatAyah: formatAlamatSafe(p.alamatAyah) || '-',

        ibu: p.namaIbu || '-',
        statusIbu: p.statusIbu || '-',
        nikIbu: p.nikIbu || '-',
        ttlIbu,
        tempatLahirIbu: p.tempatLahirIbu || '-',
        tanggalLahirIbu: p.tanggalLahirIbu ? formatDate(p.tanggalLahirIbu) : '-',
        pendidikanIbu: p.pendidikanIbu || '-',
        pekerjaanIbu: p.pekerjaanIbu || '-',
        penghasilanIbu: p.penghasilanIbu || '-',
        teleponIbu: p.teleponIbu || '-',
        alamatIbu: formatAlamatSafe(p.alamatIbu) || '-',

        wali: waliName,
        statusWali: p.statusWali || '-',
        statusHidupWali: p.statusHidupWali || '-',
        ttlWali,
        tempatLahirWali: p.tempatLahirWali || '-',
        tanggalLahirWali: p.tanggalLahirWali ? formatDate(p.tanggalLahirWali) : '-',
        pendidikanWali: p.pendidikanWali || '-',
        pekerjaanWali: p.pekerjaanWali || '-',
        penghasilanWali: p.penghasilanWali || '-',
        teleponWali: p.teleponWali || p.nomorHpWali || '-',
        alamatWali: formatAlamatSafe(p.alamatWali) || '-',
        telepon: phoneMain,

        alamat: formatAlamatSafe(p.alamat) || '-',
        jalan: jalanParts.join(', ') || '-',
        desa: typeof p.alamat === 'object' ? (p.alamat?.desaKelurahan || '-') : '-',
        kecamatan: typeof p.alamat === 'object' ? (p.alamat?.kecamatan || '-') : '-',
        kabupaten: typeof p.alamat === 'object' ? (p.alamat?.kabupatenKota || '-') : '-',
        provinsi: typeof p.alamat === 'object' ? (p.alamat?.provinsi || '-') : '-',
        kodePos: typeof p.alamat === 'object' ? (p.alamat?.kodePos || '-') : '-',
        sekolahAsal: p.sekolahAsal || p.asalSekolah || '-',
        alamatSekolahAsal: p.alamatSekolahAsal || '-',

        nilaiUjian: formatNilaiUjianText(p),
        rekomendasiUjian: p.nilaiUjian?.rekomendasi || '-',
        berkasFisik: formatBerkasFisikText(p),
        catatan: p.catatan || '-',
        tinggiBadan: typeof p.tinggiBadan === 'number' ? String(p.tinggiBadan) : (p.tinggiBadan ? String(p.tinggiBadan) : '-'),
        beratBadan: typeof p.beratBadan === 'number' ? String(p.beratBadan) : (p.beratBadan ? String(p.beratBadan) : '-'),
        jarakKePondok: p.jarakKePondok || '-',
        berkebutuhanKhusus: p.berkebutuhanKhusus || '-',
        riwayatPenyakit: p.riwayatPenyakit || '-',
        hobi: hobiStr,
        parafKehadiran: '1. Santri: _____  2. Wali: _____',
    };

    return valueMap[colId] ?? '-';
};

export const getPsbColumnWeight = (colId: string): number => {
    if (colId === 'no' || colId === 'lp') return 0.9;
    if (['anakKe', 'jumlahSaudara', 'tinggiBadan', 'beratBadan', 'gelombang'].includes(colId)) return 1.2;
    if (['nomorRegistrasi', 'nis', 'nisn', 'status', 'jenisSantri', 'jenjang', 'jalurPendaftaran', 'tahunAjaran'].includes(colId)) return 2.1;
    if (['biayaPendaftaran', 'totalBiayaMasuk', 'nominalTerbayar', 'sisaKewajiban', 'statusKeuangan'].includes(colId)) return 2.5;
    if (['nik', 'nikAyah', 'nikIbu', 'telepon', 'teleponAyah', 'teleponIbu', 'teleponWali', 'parafKeuangan'].includes(colId)) return 2.5;
    if (colId === 'namaLengkap') return 3.6;
    if (colId === 'rincianBiayaMasuk') return 4.4;
    if (['alamat', 'alamatSekolahAsal', 'ttl', 'ttlAyah', 'ttlIbu', 'berkasFisik', 'nilaiUjian', 'catatanKeuangan'].includes(colId)) return 3.3;
    return 2.2;
};

export const getPsbTableDensityStyle = (colCount: number): {
    fontSize: string;
    lineHeight: string;
    cellPadding: string;
} => {
    if (colCount >= 14) {
        return { fontSize: '6pt', lineHeight: '1.1', cellPadding: 'px-1 py-0.5' };
    }
    if (colCount >= 11) {
        return { fontSize: '6.8pt', lineHeight: '1.15', cellPadding: 'px-1 py-0.5' };
    }
    if (colCount >= 8) {
        return { fontSize: '7.5pt', lineHeight: '1.2', cellPadding: 'px-1.5 py-1' };
    }
    if (colCount >= 6) {
        return { fontSize: '8pt', lineHeight: '1.25', cellPadding: 'px-1.5 py-1' };
    }
    return { fontSize: '8.5pt', lineHeight: '1.3', cellPadding: 'px-2 py-1' };
};

export const PSB_KOTA_EMPTY_KEY = '__empty__';

export const getPendaftarKotaLabel = (p: Pendaftar): string => {
    const rawFromAlamat = typeof p.alamat === 'object' && p.alamat
        ? String(p.alamat.kabupatenKota || '').trim()
        : '';
    if (rawFromAlamat) return rawFromAlamat.replace(/\s+/g, ' ');
    const custom = parsePsbCustomDataSafe(p.customData);
    if (Object.keys(custom).length > 0) {
        const rawFromCustom = String(
            custom.kabupatenKota ||
                custom.kabupaten ||
                custom.kota ||
                custom['Kota/Kabupaten'] ||
                custom['Kabupaten/Kota'] ||
                custom['Kota / Kabupaten'] ||
                custom['Kabupaten / Kota'] ||
                ''
        ).trim();
        if (rawFromCustom) return rawFromCustom.replace(/\s+/g, ' ');
    }
    return '';
};

export const getPendaftarKotaKey = (p: Pendaftar): string => {
    const label = getPendaftarKotaLabel(p);
    return label ? label.toLowerCase() : PSB_KOTA_EMPTY_KEY;
};

export interface PsbPendaftarGroup {
    key: string;
    title: string;
    items: Pendaftar[];
}

export const groupPendaftarList = (
    items: Pendaftar[],
    groupingMode: PsbPrintGroupingMode,
    settings: PondokSettings
): PsbPendaftarGroup[] => {
    if (groupingMode === 'none') {
        return [{ key: 'all', title: '', items }];
    }

    const map = new Map<string, { title: string; items: Pendaftar[] }>();
    for (const p of items) {
        let key = 'lainnya';
        let title = 'Lainnya';

        if (groupingMode === 'jenjang') {
            const jName = settings.jenjang.find(j => j.id === p.jenjangId)?.nama;
            key = p.jenjangId ? String(p.jenjangId) : 'unassigned';
            title = jName ? `Jenjang: ${jName}` : 'Jenjang Belum Ditentukan';
        } else if (groupingMode === 'jenjang_jenisKelamin') {
            const jName = settings.jenjang.find(j => j.id === p.jenjangId)?.nama;
            const jenjangTitle = jName ? `Jenjang: ${jName}` : 'Jenjang Belum Ditentukan';
            const jenjangKey = p.jenjangId ? String(p.jenjangId) : 'unassigned';
            const isPerempuan = String(p.jenisKelamin || '').toLowerCase().startsWith('p') || p.jenisKelamin === 'Perempuan';
            const genderKey = isPerempuan ? 'P' : 'L';
            const genderLabel = isPerempuan ? 'Santri Putri (Perempuan)' : 'Santri Putra (Laki-laki)';
            key = `${jenjangKey}_${genderKey}`;
            title = `${jenjangTitle} — ${genderLabel}`;
        } else if (groupingMode === 'gelombang') {
            const waveNum = resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1);
            key = String(waveNum);
            title = `Gelombang ${waveNum}`;
        } else if (groupingMode === 'gelombang_jenjang') {
            const waveNum = resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1);
            const jName = settings.jenjang.find(j => j.id === p.jenjangId)?.nama;
            const jenjangTitle = jName ? `Jenjang: ${jName}` : 'Jenjang Belum Ditentukan';
            const jenjangKey = p.jenjangId ? String(p.jenjangId) : 'unassigned';
            key = `${waveNum}_${jenjangKey}`;
            title = `Gelombang ${waveNum} — ${jenjangTitle}`;
        } else if (groupingMode === 'jalur') {
            const jalur = (p.jalurPendaftaran || 'Reguler').trim();
            key = jalur;
            title = `Jalur Pendaftaran: ${jalur}`;
        } else if (groupingMode === 'status') {
            const st = p.status || 'Baru';
            key = st;
            title = `Status Seleksi: ${st}`;
        } else if (groupingMode === 'jenisKelamin') {
            const isPerempuan = String(p.jenisKelamin || '').toLowerCase().startsWith('p') || p.jenisKelamin === 'Perempuan';
            key = isPerempuan ? 'Perempuan' : 'Laki-laki';
            title = isPerempuan ? 'Calon Santri Putri (P)' : 'Calon Santri Putra (L)';
        } else if (groupingMode === 'kota') {
            const label = getPendaftarKotaLabel(p);
            key = label ? label.toLowerCase() : PSB_KOTA_EMPTY_KEY;
            title = label ? `Kota / Kabupaten: ${label}` : 'Kota / Kabupaten: Belum Diisi';
        }

        const bucket = map.get(key) || { title, items: [] };
        bucket.items.push(p);
        map.set(key, bucket);
    }

    const list = Array.from(map.entries()).map(([key, bucket]) => ({
        key,
        title: bucket.title,
        items: bucket.items,
    }));

    if (groupingMode === 'gelombang') {
        list.sort((a, b) => Number(a.key) - Number(b.key));
    } else if (groupingMode === 'gelombang_jenjang') {
        const jenjangIndexMap = new Map<number, number>();
        settings.jenjang.forEach((j, idx) => {
            if (typeof j.id === 'number') jenjangIndexMap.set(j.id, idx);
        });
        list.sort((a, b) => {
            const [waveAStr, jIdA] = a.key.split('_');
            const [waveBStr, jIdB] = b.key.split('_');
            const waveDiff = Number(waveAStr) - Number(waveBStr);
            if (waveDiff !== 0) return waveDiff;
            const orderA = jIdA === 'unassigned' ? 99999 : (jenjangIndexMap.get(Number(jIdA)) ?? 9999);
            const orderB = jIdB === 'unassigned' ? 99999 : (jenjangIndexMap.get(Number(jIdB)) ?? 9999);
            return orderA - orderB;
        });
    } else if (groupingMode === 'jenjang_jenisKelamin') {
        const jenjangIndexMap = new Map<number, number>();
        settings.jenjang.forEach((j, idx) => {
            if (typeof j.id === 'number') jenjangIndexMap.set(j.id, idx);
        });

        list.sort((a, b) => {
            const [jIdA, genderA] = a.key.split('_');
            const [jIdB, genderB] = b.key.split('_');
            const orderA = jIdA === 'unassigned' ? 99999 : (jenjangIndexMap.get(Number(jIdA)) ?? 9999);
            const orderB = jIdB === 'unassigned' ? 99999 : (jenjangIndexMap.get(Number(jIdB)) ?? 9999);
            if (orderA !== orderB) return orderA - orderB;
            if (genderA === 'L' && genderB === 'P') return -1;
            if (genderA === 'P' && genderB === 'L') return 1;
            return 0;
        });
    } else if (groupingMode === 'jenjang') {
        const jenjangIndexMap = new Map<number, number>();
        settings.jenjang.forEach((j, idx) => {
            if (typeof j.id === 'number') jenjangIndexMap.set(j.id, idx);
        });
        list.sort((a, b) => {
            const orderA = a.key === 'unassigned' ? 99999 : (jenjangIndexMap.get(Number(a.key)) ?? 9999);
            const orderB = b.key === 'unassigned' ? 99999 : (jenjangIndexMap.get(Number(b.key)) ?? 9999);
            return orderA - orderB;
        });
    } else if (groupingMode === 'kota') {
        list.sort((a, b) => {
            if (a.key === PSB_KOTA_EMPTY_KEY && b.key !== PSB_KOTA_EMPTY_KEY) return 1;
            if (b.key === PSB_KOTA_EMPTY_KEY && a.key !== PSB_KOTA_EMPTY_KEY) return -1;
            if (b.items.length !== a.items.length) return b.items.length - a.items.length;
            return a.title.localeCompare(b.title, 'id');
        });
    }

    return list;
};

export const CURRENCY_SUMMARY_COLUMNS = new Set([
    'biayaPendaftaran',
    'totalBiayaMasuk',
    'nominalTerbayar',
    'sisaKewajiban',
]);

export const sanitizeExcelCellValue = (val: string | number): string | number => {
    if (typeof val !== 'string') return val;
    if (val === '-' || val === '') return val;
    if (/^[=+\-@\t\r]/.test(val)) {
        return `'${val}`;
    }
    return val;
};

export const buildPsbExcelRows = (
    items: Pendaftar[],
    activeColumns: string[],
    allColumnDefs: PsbPrintColumnDef[],
    settings: PondokSettings,
    financeConfig: PsbFinanceConfig,
    tagihanBySantriId: Map<number, Tagihan[]>
): Record<string, string | number>[] => {
    const labelMap = new Map<string, string>(allColumnDefs.map(c => [c.id, c.label]));
    const defMap = new Map<string, PsbPrintColumnDef>(allColumnDefs.map(c => [c.id, c]));

    return items.map((p, idx) => {
        const fin = computePendaftarFinanceSummary(p, settings, financeConfig, tagihanBySantriId);
        const row: Record<string, string | number> = {};

        for (const colId of activeColumns) {
            const header = labelMap.get(colId) || colId;
            const colDef = defMap.get(colId);
            if (colId === 'no') {
                row[header] = idx + 1;
            } else if (colId === 'biayaPendaftaran') {
                row[header] = fin.biayaPendaftaran;
            } else if (colId === 'totalBiayaMasuk') {
                row[header] = fin.totalBiayaMasuk;
            } else if (colId === 'nominalTerbayar') {
                row[header] = fin.nominalTerbayar;
            } else if (colId === 'sisaKewajiban') {
                row[header] = fin.sisaKewajiban;
            } else if (colId === 'parafKeuangan' || colId === 'parafKehadiran') {
                row[header] = '';
            } else if (colId.startsWith('custom:') && colDef?.isCurrency) {
                const rawFieldId = colId.slice('custom:'.length);
                const rawVal = getCustomFieldRawValue(p, rawFieldId, settings);
                const resolved = resolveEffectiveCustomOptionNominal(
                    rawVal,
                    rawFieldId,
                    toNumericJenjangId(p.jenjangId),
                    financeConfig.customFeeOptionOverrides
                );
                row[header] = resolved.nominal > 0
                    ? resolved.nominal
                    : sanitizeExcelCellValue(getPendaftarColumnValue(p, idx, colId, settings, fin, financeConfig));
            } else {
                row[header] = sanitizeExcelCellValue(getPendaftarColumnValue(p, idx, colId, settings, fin, financeConfig));
            }
        }
        return row;
    });
};

export const buildPsbPerJenjangFeeRecap = (
    pendaftarList: Pendaftar[],
    settings: PondokSettings,
    financeConfig: PsbFinanceConfig
): PsbPerJenjangFeeRecapGroup[] => {
    const sourceMode = financeConfig.financeSourceMode;
    const includeFormCustomFees =
        sourceMode === 'form' ||
        sourceMode === 'combined' ||
        sourceMode === undefined;
    if (!includeFormCustomFees) return [];

    const jenjangIndexMap = new Map<number, number>();
    settings.jenjang.forEach((j, idx) => {
        if (typeof j.id === 'number') jenjangIndexMap.set(j.id, idx);
    });

    const buckets = new Map<
        string,
        {
            jenjangId?: number;
            jenjangName: string;
            totalApplicants: number;
            rowMap: Map<string, PsbPerJenjangFeeRecapRow>;
        }
    >();

    for (const p of pendaftarList) {
        const jId = toNumericJenjangId(p.jenjangId);
        const jKey = jId ? String(jId) : 'unassigned';
        const jName = jId
            ? settings.jenjang.find(j => j.id === jId)?.nama || `Jenjang #${jId}`
            : 'Belum Ditentukan';

        const jenjangMappedIds =
            jId && financeConfig.selectedCustomFeeFieldIdsByJenjang
                ? financeConfig.selectedCustomFeeFieldIdsByJenjang[jId] || []
                : [];
        const combinedFieldIds = [...jenjangMappedIds, ...(financeConfig.selectedCustomFeeFieldIds || [])];
        if (combinedFieldIds.length === 0) continue;

        const bucket = buckets.get(jKey) || {
            jenjangId: jId,
            jenjangName: jName,
            totalApplicants: 0,
            rowMap: new Map<string, PsbPerJenjangFeeRecapRow>(),
        };
        bucket.totalApplicants++;

        const configuredFields = getAllConfiguredCustomFields(settings, jId);
        const seenNormIds = new Set<string>();
        const usedCustomDataKeys = new Set<string>();

        for (const rawFieldId of combinedFieldIds) {
            const normId = normalizeCustomFieldId(rawFieldId);
            if (!normId || seenNormIds.has(normId)) continue;
            seenNormIds.add(normId);

            const entry = resolveCustomFieldEntry(p, normId, settings);
            if (!entry) continue;
            const normDataKey = normalizeFieldLabelMatchKey(entry.key);
            if (usedCustomDataKeys.has(normDataKey)) continue;
            usedCustomDataKeys.add(normDataKey);
            const val = entry.value;

            const displayStr = formatCustomValToDisplayString(val);
            if (!displayStr || displayStr.startsWith('http://') || displayStr.startsWith('https://') || displayStr.startsWith('data:')) {
                continue;
            }

            const fieldDef = configuredFields.find(f => normalizeCustomFieldId(f.id) === normId);
            const fieldLabel = fieldDef?.label?.trim() || resolveCustomFieldLabel(normId, settings, jId, val);
            const resolved = resolveEffectiveCustomOptionNominal(
                val,
                normId,
                jId,
                financeConfig.customFeeOptionOverrides
            );
            const normOpt = normalizeCustomOptionValue(displayStr);
            const rowKey = `${normId}::${normOpt}`;
            const existingRow = bucket.rowMap.get(rowKey);
            if (existingRow) {
                existingRow.count++;
                existingRow.subtotal = existingRow.count * existingRow.unitNominal;
            } else {
                bucket.rowMap.set(rowKey, {
                    fieldId: normId,
                    fieldLabel,
                    optionText: displayStr,
                    count: 1,
                    unitNominal: resolved.nominal,
                    subtotal: resolved.nominal,
                    isOverridden: resolved.isOverridden,
                });
            }
        }

        buckets.set(jKey, bucket);
    }

    const groups: PsbPerJenjangFeeRecapGroup[] = [];
    for (const [jenjangKey, bucket] of buckets.entries()) {
        if (bucket.rowMap.size === 0) continue;
        const rows = Array.from(bucket.rowMap.values()).sort((a, b) => {
            const cmpLabel = a.fieldLabel.localeCompare(b.fieldLabel, 'id');
            if (cmpLabel !== 0) return cmpLabel;
            if (b.count !== a.count) return b.count - a.count;
            return a.optionText.localeCompare(b.optionText, 'id');
        });
        groups.push({
            jenjangKey,
            jenjangId: bucket.jenjangId,
            jenjangName: bucket.jenjangName,
            totalApplicants: bucket.totalApplicants,
            rows,
            groupSubtotal: rows.reduce((sum, r) => sum + r.subtotal, 0),
        });
    }

    groups.sort((a, b) => {
        const orderA = a.jenjangId ? (jenjangIndexMap.get(a.jenjangId) ?? 9999) : 99999;
        const orderB = b.jenjangId ? (jenjangIndexMap.get(b.jenjangId) ?? 9999) : 99999;
        return orderA - orderB;
    });

    return groups;
};

export interface PsbAcceptanceBillingItem {
    biayaId: number;
    deskripsi: string;
    nominal: number;
    source: 'pendaftaran' | 'form_custom' | 'master';
    optionLabel?: string;
}

export interface PsbAcceptanceBillingResolution {
    items: PsbAcceptanceBillingItem[];
    total: number;
    notes: string[];
    hasFormCustomMatch: boolean;
}

export interface PsbAcceptanceBillingResolveOptions {
    includeBiayaPendaftaran?: boolean;
    useTemplateBiayaPendaftaran?: boolean;
    selectedCustomFeeFieldIds?: string[];
    selectedCustomFeeFieldIdsByJenjang?: Record<number, string[]>;
    customFeeOptionOverrides?: Record<string, number>;
    includeMasterBiayaIds?: number[];
    targetJenjangId?: number;
    fallbackSingleItem?: {
        biayaId: number;
        deskripsi: string;
        nominal: number;
    };
}

export interface PsbDetectedAcceptanceFeeFields {
    catalog: PsbFormChecklistCatalog;
    globalIds: string[];
    byJenjang: Record<number, string[]>;
    detectedFieldIds: string[];
    fields: PsbFormCustomFieldCatalogItem[];
}

export const PSB_CUSTOM_FEE_OPTION_OVERRIDES_STORAGE_KEY = 'psb_print_custom_fee_option_overrides_v1';

export const readStoredPsbCustomFeeOptionOverrides = (): Record<string, number> => {
    try {
        if (typeof localStorage === 'undefined') return {};
        const raw = localStorage.getItem(PSB_CUSTOM_FEE_OPTION_OVERRIDES_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const result: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed)) {
            const num = Number(v);
            if (Number.isFinite(num) && num >= 0) {
                result[k] = Math.round(num);
            }
        }
        return result;
    } catch {
        return {};
    }
};

export const detectAcceptanceCustomFeeFields = (
    settings: PondokSettings,
    pendaftarList: Pendaftar[],
    customFeeOptionOverrides?: Record<string, number>
): PsbDetectedAcceptanceFeeFields => {
    const catalog = getPsbFormChecklistCatalog(settings, pendaftarList);
    const mapped = buildAutoCustomFeeFieldMapping(catalog, settings.jenjang || []);
    const validJenjangIds = new Set((settings.jenjang || []).map(j => j.id));
    const catalogById = new Map(catalog.customFields.map(item => [item.fieldId, item]));

    // Only auto-activate fields that actually have answered data on the selected applicants
    // so an empty optional number field never switches Terima Santri to a 0-row auto_form.
    const hasSample = (fieldId: string) => (catalogById.get(fieldId)?.sampleCount || 0) > 0;
    const globalIds = mapped.globalIds.filter(hasSample);
    const byJenjang: Record<number, string[]> = {};
    for (const [jIdStr, ids] of Object.entries(mapped.byJenjang)) {
        const kept = ids.filter(hasSample);
        if (kept.length > 0) {
            byJenjang[Number(jIdStr)] = kept;
        }
    }

    const detectedSet = new Set<string>([
        ...globalIds,
        ...Object.values(byJenjang).flat(),
    ]);

    // Also include candidate fee fields whose template/form options carry explicit Rp nominals
    // even when every selected applicant picked a Rp 0 option (e.g. "Beasiswa Penuh").
    const optionNominalFieldIds = new Set<string>();
    const allFieldDefs = [
        ...(settings.psbConfig?.customFields || []),
        ...(settings.psbConfig?.templates || []).flatMap(t => t.customFields || []),
    ];
    for (const def of allFieldDefs) {
        if (!def || !def.id || !Array.isArray(def.options)) continue;
        if (def.options.some(opt => parseNominalFromCustomValue(opt) > 0)) {
            optionNominalFieldIds.add(normalizeCustomFieldId(def.id));
        }
    }

    // Include fields that have explicit > 0 option overrides configured in Rekap Keuangan PSB.
    const overrideFieldIds = new Set<string>();
    if (customFeeOptionOverrides) {
        for (const [key, val] of Object.entries(customFeeOptionOverrides)) {
            if (!(Number(val) > 0)) continue;
            const parts = key.split('::');
            if (parts.length >= 3 && parts[1]) {
                overrideFieldIds.add(normalizeCustomFieldId(parts[1]));
            }
        }
    }

    const addFieldToScope = (item: PsbFormCustomFieldCatalogItem) => {
        const scopedIds = item.jenjangIds.filter(id => validJenjangIds.has(id));
        if (scopedIds.length > 0) {
            for (const jId of scopedIds) {
                if (!byJenjang[jId]) byJenjang[jId] = [];
                if (!byJenjang[jId].includes(item.fieldId)) {
                    byJenjang[jId].push(item.fieldId);
                }
            }
        } else if (!globalIds.includes(item.fieldId)) {
            globalIds.push(item.fieldId);
        }
        detectedSet.add(item.fieldId);
    };

    for (const item of catalog.customFields) {
        if (detectedSet.has(item.fieldId)) continue;
        if (item.sampleCount <= 0) continue;
        const hasTemplateNominal = item.canBeFeeNominal && optionNominalFieldIds.has(item.fieldId);
        const hasPositiveOverride = overrideFieldIds.has(item.fieldId);
        if (!hasTemplateNominal && !hasPositiveOverride) continue;
        addFieldToScope(item);
    }

    const detectedFieldIds = Array.from(detectedSet);
    const fields = catalog.customFields.filter(item => detectedSet.has(item.fieldId));

    return {
        catalog,
        globalIds,
        byJenjang,
        detectedFieldIds,
        fields,
    };
};

export const resolvePendaftarAcceptanceBillingItems = (
    pendaftar: Pendaftar,
    settings: PondokSettings,
    options: PsbAcceptanceBillingResolveOptions = {}
): PsbAcceptanceBillingResolution => {
    const targetJenjangId = toNumericJenjangId(options.targetJenjangId);
    const effectivePendaftar: Pendaftar = targetJenjangId
        ? { ...pendaftar, jenjangId: targetJenjangId }
        : pendaftar;
    const pJenjangId = toNumericJenjangId(effectivePendaftar.jenjangId);

    const summary = computePendaftarFinanceSummary(
        effectivePendaftar,
        settings,
        {
            financeSourceMode: 'form',
            includeBiayaPendaftaran: Boolean(options.includeBiayaPendaftaran),
            useTemplateBiayaPendaftaran: options.useTemplateBiayaPendaftaran ?? true,
            selectedBiayaIds: [],
            selectedCustomFeeFieldIds: options.selectedCustomFeeFieldIds || [],
            selectedCustomFeeFieldIdsByJenjang: options.selectedCustomFeeFieldIdsByJenjang || {},
            customFeeOptionOverrides: options.customFeeOptionOverrides,
            customFees: [],
            catatanKeuangan: '',
        },
        new Map<number, Tagihan[]>()
    );

    const items: PsbAcceptanceBillingItem[] = [];
    const notes: string[] = [];
    let hasFormCustomMatch = false;

    for (const entry of summary.applicableItems) {
        if (entry.source === 'pendaftaran' && entry.nominal > 0) {
            items.push({
                biayaId: 0,
                deskripsi: 'Biaya Pendaftaran',
                nominal: entry.nominal,
                source: 'pendaftaran',
            });
        } else if (entry.source === 'form_custom') {
            hasFormCustomMatch = true;
            if (entry.nominal > 0) {
                items.push({
                    biayaId: 0,
                    deskripsi: entry.optionLabel ? `${entry.nama} (${entry.optionLabel})` : entry.nama,
                    nominal: entry.nominal,
                    source: 'form_custom',
                    optionLabel: entry.optionLabel,
                });
            } else if (entry.note) {
                notes.push(`${entry.nama}: ${entry.note}`);
            }
        }
    }

    const masterIdSet = new Set(options.includeMasterBiayaIds || []);
    if (masterIdSet.size > 0) {
        for (const biaya of settings.biaya || []) {
            if (!masterIdSet.has(biaya.id)) continue;
            const bJenjangId = toNumericJenjangId(biaya.jenjangId);
            if (bJenjangId && pJenjangId && bJenjangId !== pJenjangId) continue;
            if (bJenjangId && !pJenjangId) continue;
            const nom = Math.max(0, Number(biaya.nominal) || 0);
            if (nom > 0) {
                items.push({
                    biayaId: biaya.id,
                    deskripsi: biaya.nama,
                    nominal: nom,
                    source: 'master',
                });
            }
        }
    }

    if (
        !hasFormCustomMatch &&
        options.fallbackSingleItem &&
        options.fallbackSingleItem.nominal > 0
    ) {
        items.push({
            biayaId: options.fallbackSingleItem.biayaId || 0,
            deskripsi: options.fallbackSingleItem.deskripsi.trim() || 'Daftar Ulang Santri Baru',
            nominal: Math.max(0, Number(options.fallbackSingleItem.nominal) || 0),
            source: 'master',
        });
        notes.push('Nominal cadangan dipakai karena belum ada pilihan biaya di form.');
    }

    const total = items.reduce((sum, item) => sum + item.nominal, 0);
    return {
        items,
        total,
        notes,
        hasFormCustomMatch,
    };
};


