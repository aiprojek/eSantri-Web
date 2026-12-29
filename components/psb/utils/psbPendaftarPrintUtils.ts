import { Alamat, Biaya, Pendaftar, PondokSettings, Tagihan } from '../../../types';
import { formatDate, formatRupiah } from '../../../utils/formatters';
import {
    calculatePsbAverageScore,
    getAllConfiguredCustomFields,
    getPendaftarPhone,
    getPendaftarWaliName,
    getPsbRegistrationNumber,
    resolveCustomFieldLabel,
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

export type PsbPrintGroupingMode = 'none' | 'jenjang' | 'jenjang_jenisKelamin' | 'jalur' | 'status' | 'jenisKelamin' | 'kota';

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
    if (rawVal === undefined || rawVal === null) return '';
    if (Array.isArray(rawVal)) {
        return rawVal
            .map(v => String(v ?? '').trim())
            .filter(Boolean)
            .join(', ')
            .toLowerCase()
            .replace(/\s+/g, ' ');
    }
    return String(rawVal).trim().toLowerCase().replace(/\s+/g, ' ');
};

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

export const getCustomFieldRawValue = (p: Pendaftar, fieldId: string): unknown => {
    const parsed = parseCustomDataObject(p.customData);
    const norm = normalizeCustomFieldId(fieldId);
    const candidates = [fieldId, norm, `custom_${norm}`, `${norm}[]`, `custom_${norm}[]`];
    for (const key of candidates) {
        if (parsed[key] !== undefined && parsed[key] !== null && parsed[key] !== '') {
            return parsed[key];
        }
    }
    for (const [k, v] of Object.entries(parsed)) {
        if (/^docs(\[\])?$/i.test(k) || /(_status|\s+status)$/i.test(k)) continue;
        if (normalizeCustomFieldId(k) === norm && v !== undefined && v !== null && v !== '') {
            return v;
        }
    }
    return undefined;
};

const FINANCE_KEYWORD_REGEX =
    /(biaya|nominal|uang|infaq|infak|wakaf|shadaqah|sedekah|spp|syahriah|pangkal|daftar\s*ulang|registrasi|bayar|pembayaran|transfer|rekening|norek|bukti|cicil|angsuran|kesanggupan|penghasilan|gaji|pendapatan|beasiswa|keringanan|potongan|diskon|subsidi|donasi|seragam|kitab|kas|tabungan|rupiah|\brp\b|donatur|tarif|iuran|paket)/i;

const NON_FEE_NUMBER_EXCLUSION_REGEX =
    /(nik\b|nisn\b|telepon|no\.?\s*hp|\bhp\b|\bwa\b|whatsapp|rekening|norek|no\.?\s*rek|tanggal|\btgl\b|tahun|umur|usia|penghasilan|gaji|pendapatan|tinggi|berat|anak\s*ke|saudara|\bjuz\b|jarak|kode\s*pos|\brt\b|\brw\b)/i;

const FEE_NOMINAL_KEYWORD_REGEX =
    /(biaya|nominal|uang|infaq|infak|wakaf|shadaqah|sedekah|spp|syahriah|pangkal|tarif|donasi|iuran|bayar|kesanggupan|seragam|kitab|paket|registrasi|daftar\s*ulang)/i;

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

    // 1. Explicit "Rp ..." tokens
    const rpMatches = Array.from(str.matchAll(/(?:rp\.?\s*)(\d[\d.,]*)/gi));
    if (rpMatches.length > 0) {
        return rpMatches.reduce((sum, m) => sum + parseDigitGroup(m[1]), 0);
    }

    // 2. Pure numeric / formatted currency string
    if (/^[\d.,\s]+$/.test(str)) {
        return parseDigitGroup(str);
    }

    // 3. Embedded thousand-grouped number like "Paket B (2.500.000)" or "Option A (1,500,000)"
    const groupedMatches = Array.from(str.matchAll(/\b\d{1,3}(?:(?:\.\d{3})+|(?:,\d{3})+)\b/g));
    if (groupedMatches.length > 0) {
        return groupedMatches.reduce((sum, m) => sum + parseDigitGroup(m[0]), 0);
    }

    // 4. Indonesian shorthand like "1,5 jt", "2 juta", "500rb", "750 ribu", "500k"
    const jtMatches = Array.from(str.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:jt|juta)\b/gi));
    if (jtMatches.length > 0) {
        return jtMatches.reduce((sum, m) => {
            const num = parseFloat(m[1].replace(',', '.'));
            return sum + (Number.isFinite(num) ? Math.round(num * 1_000_000) : 0);
        }, 0);
    }
    const rbMatches = Array.from(str.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:rb|ribu|k)\b/gi));
    if (rbMatches.length > 0) {
        return rbMatches.reduce((sum, m) => {
            const num = parseFloat(m[1].replace(',', '.'));
            return sum + (Number.isFinite(num) ? Math.round(num * 1_000) : 0);
        }, 0);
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
}): boolean => {
    if (meta.type === 'file' || meta.type === 'date' || meta.type === 'markdown') return false;
    const text = `${meta.label || ''} ${meta.id || ''}`;
    if (NON_FEE_NUMBER_EXCLUSION_REGEX.test(text)) return false;
    if (meta.type === 'number') return true;
    if (FEE_NOMINAL_KEYWORD_REGEX.test(text)) {
        if (Array.isArray(meta.options) && meta.options.some(opt => parseNominalFromCustomValue(opt) > 0)) return true;
        if ((meta.nonZeroNominalCount || 0) > 0) return true;
        return /(nominal|biaya|uang|infaq|infak|wakaf|spp|pangkal|tarif|donasi|iuran|kesanggupan)/i.test(text);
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
        const hasSignal = item.nonZeroNominalCount > 0 || item.fieldType === 'number';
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

    const addJenjangTag = (fieldId: string, jenjangId?: number, fromTemplate = false) => {
        if (!jenjangId || typeof jenjangId !== 'number') return;
        const target = jenjangSetByFieldId.get(fieldId) || new Set<number>();
        target.add(jenjangId);
        jenjangSetByFieldId.set(fieldId, target);
        if (fromTemplate) {
            const tplTarget = templateJenjangSetByFieldId.get(fieldId) || new Set<number>();
            tplTarget.add(jenjangId);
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

    // 1. Main psbConfig customFields
    for (const f of settings?.psbConfig?.customFields || []) {
        if (!f || !f.id) continue;
        registerField(f.id, f.label || resolveCustomFieldLabel(f.id, settings), f.type || 'text', 'Form Utama', f.options);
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

    // 3. Fallback: non-file customData keys discovered on rows + compute sample & nominal counts
    for (const p of pendaftarList) {
        const parsed = parseCustomDataObject(p.customData);
        for (const [rawKey, val] of Object.entries(parsed)) {
            if (/^docs(\[\])?$/i.test(rawKey) || /(_status|\s+status)$/i.test(rawKey)) continue;
            const normId = normalizeCustomFieldId(rawKey);
            if (!normId) continue;

            const isFileVal =
                typeof val === 'string' &&
                (val.startsWith('data:') || val.startsWith('http://') || val.startsWith('https://'));

            if (!map.has(normId)) {
                const resolvedLabel = resolveCustomFieldLabel(normId, settings, p.jenjangId, val);
                const inferredType = isFileVal ? 'file' : typeof val === 'number' ? 'number' : 'text';
                const inferredFin = isFinancialCustomField({ id: normId, label: resolvedLabel, type: inferredType });
                if (isFileVal && !inferredFin) continue;
                registerField(normId, resolvedLabel, inferredType, 'Data Pendaftar', undefined, p.jenjangId, false);
            }
        }
    }

    // Count non-empty & parseable Rupiah values + jenjang coverage + per-jenjang option breakdown
    for (const item of map.values()) {
        const sampleSet = sampleSetByFieldId.get(item.fieldId) || new Set<string>();
        const dataJenjangSet = new Set<number>();
        const globalOptMap = new Map<string, PsbCustomFieldOptionStat>();
        const jenjangOptMaps = new Map<number, Map<string, PsbCustomFieldOptionStat>>();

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
            const val = getCustomFieldRawValue(p, item.fieldId);
            if (val !== undefined && val !== null && val !== '') {
                const displayStr = formatCustomValToDisplayString(val);
                if (!displayStr) continue;
                item.sampleCount++;
                const nom = parseNominalFromCustomValue(val);
                if (nom > 0) {
                    item.nonZeroNominalCount++;
                }
                recordOptionStat(globalOptMap, val);

                const numericJenjangId = toNumericJenjangId(p.jenjangId);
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
            ? new Set<number>([...tplSet, ...dataJenjangSet])
            : dataJenjangSet.size > 0
                ? dataJenjangSet
                : (jenjangSetByFieldId.get(item.fieldId) || new Set<number>());

        item.jenjangIds = Array.from(mergedJenjang);
        item.jenjangLabels = item.jenjangIds.map(id => settings?.jenjang.find(j => j.id === id)?.nama || `Jenjang #${id}`);
        item.sampleValues = Array.from(sampleSet);

        const opts = optionsByFieldId.get(item.fieldId);
        if (!item.isFinancial && item.nonZeroNominalCount > 0 && FEE_NOMINAL_KEYWORD_REGEX.test(`${item.label} ${item.fieldId}`)) {
            item.isFinancial = true;
        }
        item.canBeFeeNominal = isFeeNominalCandidateCustomField({
            id: item.fieldId,
            label: item.label,
            type: item.fieldType,
            options: opts,
            nonZeroNominalCount: item.nonZeroNominalCount,
        });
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
        .filter(tpl => typeof tpl.biayaPendaftaran === 'number' && tpl.biayaPendaftaran > 0)
        .map(tpl => ({
            templateId: tpl.id,
            templateName: tpl.name,
            jenjangId: tpl.targetJenjangId,
            jenjangName: tpl.targetJenjangId
                ? settings?.jenjang.find(j => j.id === tpl.targetJenjangId)?.nama || `Jenjang #${tpl.targetJenjangId}`
                : 'Semua Jenjang',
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
        const matchedTpl = settings.psbConfig.templates.find(
            t =>
                t.targetJenjangId &&
                pJenjangId &&
                toNumericJenjangId(t.targetJenjangId) === pJenjangId &&
                typeof t.biayaPendaftaran === 'number' &&
                t.biayaPendaftaran > 0
        );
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

        for (const rawFieldId of combinedFieldIds) {
            const normId = normalizeCustomFieldId(rawFieldId);
            if (!normId || seenNormIds.has(normId)) continue;
            seenNormIds.add(normId);

            const val = getCustomFieldRawValue(pendaftar, normId);
            if (val === undefined || val === null || val === '') continue;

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
    if (!nu) return '-';
    const avg = calculatePsbAverageScore(nu);
    const parts: string[] = [];
    if (typeof nu.bacaQuran === 'number') parts.push(`BQ:${nu.bacaQuran}`);
    if (typeof nu.tahfizh === 'number') parts.push(`Tf:${nu.tahfizh}`);
    if (typeof nu.akademik === 'number') parts.push(`Ak:${nu.akademik}`);
    if (typeof nu.wawancara === 'number') parts.push(`Ww:${nu.wawancara}`);
    if (avg === null && parts.length === 0) return '-';
    const avgStr = avg !== null ? `Rata ${avg}` : '';
    return parts.length > 0 ? `${avgStr}${avgStr ? ' ' : ''}(${parts.join(', ')})` : avgStr || '-';
};

export const getPendaftarColumnValue = (
    p: Pendaftar,
    rowIndex: number,
    colId: string,
    settings: PondokSettings,
    financeSummary: PsbPendaftarFinanceSummary,
    financeConfig: PsbFinanceConfig
): string => {
    const jenjangName = settings.jenjang.find(j => j.id === p.jenjangId)?.nama || '-';
    const phoneMain = getPendaftarPhone(p) || '-';
    const waliName = getPendaftarWaliName(p);

    if (colId.startsWith('custom:')) {
        const rawKey = colId.slice('custom:'.length);
        const val = getCustomFieldRawValue(p, rawKey);
        if (val === undefined || val === null || val === '') return '-';
        if (typeof val === 'boolean') return val ? 'Ya' : 'Tidak';
        if (typeof val === 'string' && (val.startsWith('data:') || val.startsWith('http://') || val.startsWith('https://'))) {
            return 'Sudah Upload';
        }
        const displayStr = formatCustomValToDisplayString(val);
        if (!displayStr) return '-';
        const configuredFields = getAllConfiguredCustomFields(settings, p.jenjangId);
        const normKey = normalizeCustomFieldId(rawKey);
        const fieldDef = configuredFields.find(f => normalizeCustomFieldId(f.id) === normKey);
        if (fieldDef?.type === 'number' && isFeeNominalCandidateCustomField(fieldDef)) {
            const nom = parseNominalFromCustomValue(displayStr);
            if (nom > 0) return formatRupiah(nom);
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
        gelombang: typeof p.gelombang === 'number' ? `Gel. ${p.gelombang}` : '-',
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
    const custom = (p.customData && typeof p.customData === 'object') ? p.customData as Record<string, any> : null;
    if (custom) {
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

    if (groupingMode === 'jenjang_jenisKelamin') {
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
                const rawVal = getCustomFieldRawValue(p, rawFieldId);
                const resolved = resolveEffectiveCustomOptionNominal(
                    rawVal,
                    rawFieldId,
                    p.jenjangId,
                    financeConfig.customFeeOptionOverrides
                );
                row[header] = resolved.nominal > 0 ? resolved.nominal : getPendaftarColumnValue(p, idx, colId, settings, fin, financeConfig);
            } else {
                row[header] = getPendaftarColumnValue(p, idx, colId, settings, fin, financeConfig);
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

        for (const rawFieldId of combinedFieldIds) {
            const normId = normalizeCustomFieldId(rawFieldId);
            if (!normId || seenNormIds.has(normId)) continue;
            seenNormIds.add(normId);

            const val = getCustomFieldRawValue(p, normId);
            if (val === undefined || val === null || val === '') continue;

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

