import { describe, expect, it } from 'vitest';
import { Pendaftar, PondokSettings, Tagihan } from '../types';
import {
    PSB_COLUMN_PRESETS,
    PSB_PRINT_COLUMNS,
    PsbFinanceConfig,
    buildAutoCustomFeeFieldMapping,
    buildCustomFeeOptionOverrideKey,
    buildPsbExcelRows,
    buildPsbPerJenjangFeeRecap,
    computePendaftarFinanceSummary,
    formatCustomFeeOptionLabel,
    getDefaultEnrollmentBiayaIds,
    getPendaftarColumnValue,
    getPsbCustomPrintColumns,
    getPsbFormChecklistCatalog,
    getPsbTableDensityStyle,
    groupPendaftarList,
    parseNominalFromCustomValue,
} from '../components/psb/utils/psbPendaftarPrintUtils';
import { getKopContactItems, getKopIdentityLines } from '../components/common/PrintHeader';

const createMockSettings = (): PondokSettings =>
    ({
        namaYayasan: 'Yayasan Al-Hikmah',
        namaPonpes: 'Pesantren Al-Hikmah',
        jenjang: [
            { id: 1, nama: 'MTs', kode: 'MTS' },
            { id: 2, nama: 'MA', kode: 'MA' },
        ],
        biaya: [
            { id: 101, nama: 'Uang Pangkal MTs', jenis: 'Sekali Bayar', nominal: 2000000, jenjangId: 1 },
            { id: 102, nama: 'Uang Pangkal MA', jenis: 'Sekali Bayar', nominal: 2500000, jenjangId: 2 },
            { id: 103, nama: 'Seragam & Kitab', jenis: 'Sekali Bayar', nominal: 650000 },
            { id: 104, nama: 'SPP Bulanan', jenis: 'Bulanan', nominal: 400000 },
        ],
        psbConfig: {
            tahunAjaranAktif: '2026/2027',
            biayaPendaftaran: 150000,
            infoRekening: 'BSI 7123456789 a.n. Yayasan Al-Hikmah',
            customFields: [
                { id: 'field_1700000000001', type: 'text', label: 'Prestasi Hafalan', required: false },
                { id: 'field_1700000000002', type: 'file', label: 'Scan KK', required: true },
            ],
        },
    }) as unknown as PondokSettings;

const createMockPendaftar = (overrides: Partial<Pendaftar> = {}): Pendaftar =>
    ({
        id: 1,
        nomorRegistrasi: 'PSB-2026-001',
        namaLengkap: 'Ahmad Fauzan',
        jenisKelamin: 'Laki-laki',
        tempatLahir: 'Jombang',
        tanggalLahir: '2013-05-10',
        nik: '3517011005130001',
        nisn: '0139988776',
        jenjangId: 1,
        jenisSantri: 'Mondok - Baru',
        jalurPendaftaran: 'Reguler',
        gelombang: 1,
        tahunAjaran: '2026/2027',
        tanggalDaftar: '2026-03-01',
        status: 'Diterima',
        namaAyah: 'H. Abdullah',
        pekerjaanAyah: 'Wiraswasta',
        teleponAyah: '081234567890',
        namaIbu: 'Siti Aminah',
        namaWali: 'H. Abdullah',
        statusWali: 'Ayah Kandung',
        teleponWali: '081234567890',
        alamat: {
            detail: 'Jl. Merdeka No. 12',
            rt: '01',
            rw: '02',
            desaKelurahan: 'Diwek',
            kecamatan: 'Diwek',
            kabupatenKota: 'Jombang',
            provinsi: 'Jawa Timur',
            kodePos: '61471',
        },
        sekolahAsal: 'SDN Diwek 1',
        berkasFisik: { kk: true, akta: true, ijazahSkl: false, suratSehat: true, pasFoto: true },
        nilaiUjian: { bacaQuran: 85, tahfizh: 80, akademik: 90, wawancara: 85, rekomendasi: 'Direkomendasikan' },
        customData: JSON.stringify({
            field_1700000000001: 'Juz 30',
            seragam_ukuran: 'L',
        }),
        ...overrides,
    }) as unknown as Pendaftar;

describe('psbPendaftarPrintUtils', () => {
    it('discovers default enrollment fees and excludes non-input custom fields', () => {
        const settings = createMockSettings();
        const defaultFeeIds = getDefaultEnrollmentBiayaIds(settings.biaya);
        expect(defaultFeeIds).toEqual([101, 102, 103]);

        const customCols = getPsbCustomPrintColumns(settings, [createMockPendaftar()]);
        const customColIds = customCols.map(c => c.id);
        expect(customColIds).toContain('custom:field_1700000000001');
        expect(customColIds).toContain('custom:seragam_ukuran');
        expect(customColIds).not.toContain('custom:field_1700000000002');
    });

    it('computes enrollment finance summary accurately per jenjang including manual fees and unrecorded status', () => {
        const settings = createMockSettings();
        const pMts = createMockPendaftar({ id: 1, jenjangId: 1 });
        const pMa = createMockPendaftar({ id: 2, jenjangId: 2 });

        const financeConfig: PsbFinanceConfig = {
            includeBiayaPendaftaran: true,
            biayaPendaftaranOverride: 150000,
            selectedBiayaIds: [101, 102, 103],
            customFees: [
                { id: 'c1', nama: 'Uang Gedung Tambahan', nominal: 300000, jenjangId: 1 },
                { id: 'c2', nama: 'Asuransi Tahunan', nominal: 100000 },
            ],
            catatanKeuangan: 'Transfer BSI 7123456789',
        };

        const emptyTagihan = new Map<number, Tagihan[]>();
        const sumMts = computePendaftarFinanceSummary(pMts, settings, financeConfig, emptyTagihan);
        const sumMa = computePendaftarFinanceSummary(pMa, settings, financeConfig, emptyTagihan);

        // MTs: 150k (pendaftaran) + 2.000k (Pangkal MTs) + 650k (Seragam) + 300k (custom MTs) + 100k (custom global) = 3.200.000
        expect(sumMts.totalBiayaMasuk).toBe(3200000);
        expect(sumMts.sisaKewajiban).toBe(3200000);
        expect(sumMts.statusKeuangan).toBe('Belum Didaftarkan');
        expect(sumMts.rincianText).toContain('Uang Pangkal MTs');
        expect(sumMts.rincianText).not.toContain('Uang Pangkal MA');

        // MA: 150k + 2.500k (Pangkal MA) + 650k + 100k = 3.400.000
        expect(sumMa.totalBiayaMasuk).toBe(3400000);
        expect(sumMa.sisaKewajiban).toBe(3400000);
    });

    it('reconciles linked Santri tagihan payments for paid and partial statuses', () => {
        const settings = createMockSettings();
        const p = createMockPendaftar({ id: 10, santriId: 999, jenjangId: 1 });
        const financeConfig: PsbFinanceConfig = {
            includeBiayaPendaftaran: false,
            selectedBiayaIds: [101],
            customFees: [],
            catatanKeuangan: '',
        };

        const tagihanMap = new Map<number, Tagihan[]>([
            [
                999,
                [
                    {
                        id: 5001,
                        santriId: 999,
                        biayaId: 101,
                        deskripsi: 'Daftar Ulang',
                        bulan: 7,
                        tahun: 2026,
                        nominal: 2000000,
                        sudahDicicil: 750000,
                        isCicilan: true,
                        status: 'Belum Lunas',
                    },
                ],
            ],
        ]);

        const fin = computePendaftarFinanceSummary(p, settings, financeConfig, tagihanMap);
        expect(fin.sudahTerdaftarDiApp).toBe(true);
        expect(fin.nominalTerbayar).toBe(750000);
        expect(fin.sisaKewajiban).toBe(1250000);
        expect(fin.statusKeuangan).toBe('Cicilan (1 tagihan)');
    });

    it('formats biodata, custom fields, density styles, grouping, and Excel rows properly', () => {
        const settings = createMockSettings();
        const p1 = createMockPendaftar({ id: 1, jenjangId: 1, jalurPendaftaran: 'Prestasi' });
        const p2 = createMockPendaftar({ id: 2, namaLengkap: 'Siti Fatimah', jenisKelamin: 'Perempuan', jenjangId: 2, jalurPendaftaran: 'Reguler' });

        const financeConfig: PsbFinanceConfig = {
            includeBiayaPendaftaran: true,
            biayaPendaftaranOverride: 150000,
            selectedBiayaIds: [101, 102],
            customFees: [],
            catatanKeuangan: 'Catatan A',
        };
        const tagihanMap = new Map<number, Tagihan[]>();
        const fin1 = computePendaftarFinanceSummary(p1, settings, financeConfig, tagihanMap);

        const pNoRegFallback = createMockPendaftar({ id: 7, jenjangId: 1, nomorRegistrasi: '' });
        expect(getPendaftarColumnValue(pNoRegFallback, 0, 'nomorRegistrasi', settings, fin1, financeConfig)).toBe('PSB-2026-MTS-0007');
        expect(getPendaftarColumnValue(p1, 0, 'jenjang', settings, fin1, financeConfig)).toBe('MTs');
        expect(getPendaftarColumnValue(p1, 0, 'alamat', settings, fin1, financeConfig)).toContain('Jl. Merdeka No. 12');
        expect(getPendaftarColumnValue(p1, 0, 'berkasFisik', settings, fin1, financeConfig)).toContain('4/5');
        expect(getPendaftarColumnValue(p1, 0, 'nilaiUjian', settings, fin1, financeConfig)).toContain('Rata 85');
        expect(getPendaftarColumnValue(p1, 0, 'custom:field_1700000000001', settings, fin1, financeConfig)).toBe('Juz 30');

        const grouped = groupPendaftarList([p1, p2], 'jenjang', settings);
        expect(grouped).toHaveLength(2);
        expect(grouped[0].title).toBe('Jenjang: MTs');
        expect(grouped[1].title).toBe('Jenjang: MA');

        expect(getPsbTableDensityStyle(4).fontSize).toBe('8.5pt');
        expect(getPsbTableDensityStyle(15).fontSize).toBe('6pt');

        const cols = ['no', 'nomorRegistrasi', 'namaLengkap', 'totalBiayaMasuk', 'sisaKewajiban'];
        const excelRows = buildPsbExcelRows([p1, p2], cols, PSB_PRINT_COLUMNS, settings, financeConfig, tagihanMap);
        expect(excelRows).toHaveLength(2);
        expect(excelRows[0]['Total Kewajiban Daftar Ulang']).toBe(2150000);
        expect(excelRows[1]['Total Kewajiban Daftar Ulang']).toBe(2650000);
        expect(PSB_COLUMN_PRESETS.length).toBeGreaterThanOrEqual(6);
    });

    it('builds form-synced finance checklist catalog, deduplicates custom_ prefixes, parses nominals, and applies template fees', () => {
        const settings = createMockSettings();
        settings.psbConfig = {
            ...settings.psbConfig!,
            activeFields: ['penghasilanAyah', 'jalurPendaftaran'],
            customFields: [
                { id: 'field_1700000000001', type: 'text', label: 'Prestasi Hafalan', required: false },
                { id: 'field_1700000000002', type: 'file', label: 'Scan KK', required: true },
                { id: 'field_infaq', type: 'number', label: 'Infaq Pengembangan Sukarela', required: false },
                { id: 'field_bukti', type: 'file', label: 'Bukti Transfer Pendaftaran', required: false },
            ],
            templates: [
                {
                    id: 'tpl_ma',
                    name: 'Form Khusus MA',
                    targetJenjangId: 2,
                    biayaPendaftaran: 250000,
                    activeFields: ['jenisSantri'],
                    requiredDocuments: [],
                    customFields: [
                        {
                            id: 'field_paket',
                            type: 'select',
                            label: 'Paket Asrama',
                            options: ['Paket A (Rp 500.000)', 'Paket B (Rp 750.000)'],
                            required: false,
                        },
                    ],
                },
            ],
        };

        const pCustom = createMockPendaftar({
            id: 21,
            jenjangId: 2,
            customData: JSON.stringify({
                custom_field_infaq: '350000',
                custom_field_paket: 'Paket B (Rp 750.000)',
                custom_field_bukti: 'https://drive.google.com/file/d/abc/view',
            }),
        });

        const catalog = getPsbFormChecklistCatalog(settings, [pCustom]);
        const colIds = catalog.customFields.map(c => c.columnId);

        // Deduplicated and excludes non-financial Scan KK, while keeping financial Bukti Transfer
        expect(colIds).toContain('custom:field_infaq');
        expect(colIds).toContain('custom:field_paket');
        expect(colIds).toContain('custom:field_bukti');
        expect(colIds).not.toContain('custom:field_1700000000002');
        expect(colIds.filter(id => id === 'custom:field_infaq')).toHaveLength(1);

        const infaqItem = catalog.customFields.find(c => c.fieldId === 'field_infaq')!;
        expect(infaqItem.isFinancial).toBe(true);
        expect(infaqItem.canBeFeeNominal).toBe(true);
        expect(infaqItem.nonZeroNominalCount).toBe(1);

        expect(catalog.templateFees).toHaveLength(1);
        expect(catalog.templateFees[0].biayaPendaftaran).toBe(250000);

        expect(parseNominalFromCustomValue('Rp 1.250.000')).toBe(1250000);
        expect(parseNominalFromCustomValue('Paket B (2.500.000)')).toBe(2500000);
        expect(parseNominalFromCustomValue('081234567890')).toBe(0);

        const financeConfig: PsbFinanceConfig = {
            includeBiayaPendaftaran: true,
            biayaPendaftaranOverride: 150000,
            useTemplateBiayaPendaftaran: true,
            selectedBiayaIds: [102],
            selectedCustomFeeFieldIds: ['field_infaq', 'field_paket'],
            customFees: [],
            catatanKeuangan: '',
        };

        const fin = computePendaftarFinanceSummary(pCustom, settings, financeConfig, new Map());
        // 250.000 (template MA reg fee) + 2.500.000 (Pangkal MA) + 350.000 (infaq) + 750.000 (paket) = 3.850.000
        expect(fin.biayaPendaftaran).toBe(250000);
        expect(fin.totalBiayaMasuk).toBe(3850000);
        expect(fin.rincianText).toContain('Infaq Pengembangan Sukarela');
        expect(fin.rincianText).toContain('Paket Asrama');

        expect(getPendaftarColumnValue(pCustom, 0, 'custom:field_bukti', settings, fin, financeConfig)).toBe('Sudah Upload');
    });

    it('honors Kop visibility toggles and customInfoFields consistently', () => {
        const settings = {
            ...createMockSettings(),
            nspp: '510035170001',
            npsn: '20580001',
            telepon: '081111222333',
            email: 'info@ponpes.id',
            website: 'https://ponpes.id',
            showNsppInKop: true,
            showNpsnInKop: false,
            showTeleponInKop: true,
            showEmailInKop: false,
            showWebsiteInKop: true,
            customInfoFields: [
                { id: 'c1', label: 'SK Kemenkumham', value: 'AHU-001', showInKop: true },
                { id: 'c2', label: 'Internal Note', value: 'Rahasia', showInKop: false },
            ],
        } as unknown as PondokSettings;

        expect(getKopIdentityLines(settings)).toEqual(['NSPP: 510035170001', 'SK Kemenkumham: AHU-001']);
        expect(getKopContactItems(settings)).toEqual(['Telp: 081111222333', 'Website: https://ponpes.id']);
    });

    it('groups pendaftar by per jenjang + jenis kelamin into separate putra and putri tables per jenjang', () => {
        const settings = createMockSettings();
        const p1 = createMockPendaftar({ id: 1, namaLengkap: 'Fauzan', jenjangId: 1, jenisKelamin: 'Laki-laki' });
        const p2 = createMockPendaftar({ id: 2, namaLengkap: 'Fatimah', jenjangId: 1, jenisKelamin: 'Perempuan' });
        const p3 = createMockPendaftar({ id: 3, namaLengkap: 'Ali', jenjangId: 2, jenisKelamin: 'Laki-laki' });
        const p4 = createMockPendaftar({ id: 4, namaLengkap: 'Aisyah', jenjangId: 2, jenisKelamin: 'Perempuan' });

        const groups = groupPendaftarList([p4, p1, p3, p2], 'jenjang_jenisKelamin', settings);

        expect(groups).toHaveLength(4);
        // MTs Putra
        expect(groups[0].key).toBe('1_L');
        expect(groups[0].title).toContain('Jenjang: MTs');
        expect(groups[0].title).toContain('Putra');
        expect(groups[0].items.map(p => p.namaLengkap)).toEqual(['Fauzan']);

        // MTs Putri
        expect(groups[1].key).toBe('1_P');
        expect(groups[1].title).toContain('Jenjang: MTs');
        expect(groups[1].title).toContain('Putri');
        expect(groups[1].items.map(p => p.namaLengkap)).toEqual(['Fatimah']);

        // MA Putra
        expect(groups[2].key).toBe('2_L');
        expect(groups[2].title).toContain('Jenjang: MA');
        expect(groups[2].title).toContain('Putra');
        expect(groups[2].items.map(p => p.namaLengkap)).toEqual(['Ali']);

        // MA Putri
        expect(groups[3].key).toBe('2_P');
        expect(groups[3].title).toContain('Jenjang: MA');
        expect(groups[3].title).toContain('Putri');
        expect(groups[3].items.map(p => p.namaLengkap)).toEqual(['Aisyah']);
    });

    it('supports form-driven per-jenjang fee mapping across unified finance recap columns', () => {
        const settings = createMockSettings();
        settings.psbConfig = {
            ...settings.psbConfig!,
            customFields: [],
            templates: [
                {
                    id: 'tpl_mts',
                    name: 'Form MTs',
                    targetJenjangId: 1,
                    activeFields: [],
                    requiredDocuments: [],
                    customFields: [
                        {
                            id: 'infaq_mts',
                            type: 'radio',
                            label: 'Pilihan Biaya Masuk MTs',
                            options: ['Paket A (Rp 1.500.000)', 'Beasiswa Penuh'],
                            required: true,
                        },
                    ],
                },
                {
                    id: 'tpl_ma',
                    name: 'Form MA',
                    targetJenjangId: 2,
                    activeFields: [],
                    requiredDocuments: [],
                    customFields: [
                        {
                            id: 'biaya_ma',
                            type: 'select',
                            label: 'Pilihan Infaq Masuk MA',
                            options: ['Paket Reguler - Rp 2.750.000', 'Paket Asrama - Rp 3.500.000'],
                            required: true,
                        },
                    ],
                },
            ],
        };

        const pMts = createMockPendaftar({
            id: 101,
            jenjangId: 1,
            customData: JSON.stringify({ infaq_mts: 'Paket A (Rp 1.500.000)' }),
        });
        const pMtsBeasiswa = createMockPendaftar({
            id: 102,
            jenjangId: 1,
            customData: JSON.stringify({ infaq_mts: 'Beasiswa Penuh' }),
        });
        const pMa = createMockPendaftar({
            id: 103,
            jenjangId: 2,
            customData: JSON.stringify({ biaya_ma: 'Paket Reguler - Rp 2.750.000' }),
        });

        const catalog = getPsbFormChecklistCatalog(settings, [pMts, pMtsBeasiswa, pMa]);
        const auto = buildAutoCustomFeeFieldMapping(catalog, settings.jenjang);

        expect(auto.byJenjang[1]).toEqual(['infaq_mts']);
        expect(auto.byJenjang[2]).toEqual(['biaya_ma']);
        expect(auto.globalIds).toEqual([]);

        expect(formatCustomFeeOptionLabel('Paket A (Rp 1.500.000)')).toBe('Paket A');
        expect(formatCustomFeeOptionLabel('Paket Reguler - Rp 2.750.000')).toBe('Paket Reguler');
        expect(formatCustomFeeOptionLabel('Rp 1.500.000')).toBeUndefined();

        const formModeConfig: PsbFinanceConfig = {
            financeSourceMode: 'form',
            includeBiayaPendaftaran: false,
            selectedBiayaIds: [101, 102, 103], // must be ignored in 'form' mode
            selectedCustomFeeFieldIds: [],
            selectedCustomFeeFieldIdsByJenjang: auto.byJenjang,
            customFees: [],
            catatanKeuangan: '',
        };

        const sumMts = computePendaftarFinanceSummary(pMts, settings, formModeConfig, new Map());
        expect(sumMts.totalBiayaMasuk).toBe(1500000);
        expect(sumMts.rincianText).toContain('Pilihan Biaya Masuk MTs (Paket A)');
        expect(sumMts.rincianText).not.toContain('Uang Pangkal MTs');

        const sumMtsBeasiswa = computePendaftarFinanceSummary(pMtsBeasiswa, settings, formModeConfig, new Map());
        expect(sumMtsBeasiswa.totalBiayaMasuk).toBe(0);
        expect(sumMtsBeasiswa.rincianText).toBe('Pilihan Biaya Masuk MTs: Beasiswa Penuh');

        const sumMa = computePendaftarFinanceSummary(pMa, settings, formModeConfig, new Map());
        expect(sumMa.totalBiayaMasuk).toBe(2750000);
        expect(sumMa.rincianText).toContain('Pilihan Infaq Masuk MA (Paket Reguler)');
        expect(sumMa.rincianText).not.toContain('Uang Pangkal MA');

        // Master mode explicitly ignores form custom fields
        const masterModeConfig: PsbFinanceConfig = {
            ...formModeConfig,
            financeSourceMode: 'master',
        };
        const sumMtsMaster = computePendaftarFinanceSummary(pMts, settings, masterModeConfig, new Map());
        expect(sumMtsMaster.totalBiayaMasuk).toBe(2650000); // 2.000k Pangkal MTs + 650k Seragam
        expect(sumMtsMaster.rincianText).not.toContain('Paket A');

        // Combined mode sums both master + form fee choice
        const combinedModeConfig: PsbFinanceConfig = {
            ...formModeConfig,
            financeSourceMode: 'combined',
        };
        const sumMtsCombined = computePendaftarFinanceSummary(pMts, settings, combinedModeConfig, new Map());
        expect(sumMtsCombined.totalBiayaMasuk).toBe(4150000); // 2.650k master + 1.500k form
    });

    it('groups identical shared questions by jenjang with separate option breakdowns, overrides, shorthand Rp parsing, and recap totals', () => {
        expect(parseNominalFromCustomValue('Paket 1,5 jt')).toBe(1500000);
        expect(parseNominalFromCustomValue('Infaq 500rb')).toBe(500000);
        expect(parseNominalFromCustomValue('Seragam 750 ribu')).toBe(750000);

        const settings = createMockSettings();
        settings.psbConfig = {
            ...settings.psbConfig!,
            customFields: [
                {
                    id: 'pilihan_biaya',
                    type: 'radio',
                    label: 'Pilihan Paket Biaya Masuk',
                    required: true,
                },
            ],
            templates: [],
        };

        const pMts1 = createMockPendaftar({
            id: 201,
            jenjangId: 1,
            customData: JSON.stringify({ pilihan_biaya: 'Paket Reguler' }),
        });
        const pMts2 = createMockPendaftar({
            id: 202,
            jenjangId: 1,
            customData: JSON.stringify({ pilihan_biaya: 'Paket Reguler' }),
        });
        const pMts3 = createMockPendaftar({
            id: 203,
            jenjangId: 1,
            customData: JSON.stringify({ pilihan_biaya: 'Beasiswa' }),
        });
        const pMa1 = createMockPendaftar({
            id: 204,
            jenjangId: 2,
            customData: JSON.stringify({ pilihan_biaya: 'Paket Reguler' }),
        });
        const pMa2 = createMockPendaftar({
            id: 205,
            jenjangId: 2,
            customData: JSON.stringify({ pilihan_biaya: 'Paket Asrama - 3,5 jt' }),
        });

        const allRows = [pMts1, pMts2, pMts3, pMa1, pMa2];
        const catalog = getPsbFormChecklistCatalog(settings, allRows);
        const sharedField = catalog.customFields.find(c => c.fieldId === 'pilihan_biaya')!;

        expect(sharedField.countByJenjang[1]).toBe(3);
        expect(sharedField.countByJenjang[2]).toBe(2);
        expect(sharedField.optionBreakdownByJenjang[1].map(o => `${o.value}:${o.count}`)).toEqual([
            'Paket Reguler:2',
            'Beasiswa:1',
        ]);
        expect(sharedField.optionBreakdownByJenjang[2].map(o => `${o.value}:${o.count}`)).toEqual([
            'Paket Asrama - 3,5 jt:1',
            'Paket Reguler:1',
        ]);

        // Same answer label ("Paket Reguler") can have DIFFERENT tariffs per jenjang
        const overrides: Record<string, number> = {
            [buildCustomFeeOptionOverrideKey(1, 'pilihan_biaya', 'Paket Reguler')]: 1500000,
            [buildCustomFeeOptionOverrideKey(2, 'pilihan_biaya', 'Paket Reguler')]: 2500000,
        };

        const financeConfig: PsbFinanceConfig = {
            financeSourceMode: 'form',
            includeBiayaPendaftaran: false,
            selectedBiayaIds: [101, 102, 103],
            selectedCustomFeeFieldIds: [],
            selectedCustomFeeFieldIdsByJenjang: {
                1: ['pilihan_biaya'],
                2: ['pilihan_biaya'],
            },
            customFeeOptionOverrides: overrides,
            customFees: [],
            catatanKeuangan: '',
        };

        expect(computePendaftarFinanceSummary(pMts1, settings, financeConfig, new Map()).totalBiayaMasuk).toBe(1500000);
        expect(computePendaftarFinanceSummary(pMa1, settings, financeConfig, new Map()).totalBiayaMasuk).toBe(2500000);
        expect(computePendaftarFinanceSummary(pMa2, settings, financeConfig, new Map()).totalBiayaMasuk).toBe(3500000);

        const recap = buildPsbPerJenjangFeeRecap(allRows, settings, financeConfig);
        expect(recap).toHaveLength(2);

        const mtsRecap = recap[0];
        expect(mtsRecap.jenjangName).toBe('MTs');
        expect(mtsRecap.totalApplicants).toBe(3);
        expect(mtsRecap.groupSubtotal).toBe(3000000); // 2 * 1.500.000 + 1 * 0

        const maRecap = recap[1];
        expect(maRecap.jenjangName).toBe('MA');
        expect(maRecap.totalApplicants).toBe(2);
        expect(maRecap.groupSubtotal).toBe(6000000); // 1 * 2.500.000 + 1 * 3.500.000
    });

    it('parses ungrouped/comma-grouped amounts safely, coerces string jenjangId, reports component totals, and prevents old tagihan fallback in form mode', () => {
        expect(parseNominalFromCustomValue('Paket A 1500000')).toBe(1500000);
        expect(parseNominalFromCustomValue('Option B (2,750,000)')).toBe(2750000);
        expect(parseNominalFromCustomValue('Angkatan 2026')).toBe(0);
        expect(parseNominalFromCustomValue('081234567890')).toBe(0);
        expect(parseNominalFromCustomValue('3517011005130001')).toBe(0);

        const settings = createMockSettings();
        settings.psbConfig = {
            ...settings.psbConfig!,
            customFields: [{ id: 'paket_biaya', type: 'radio', label: 'Paket Biaya', required: true }],
            templates: [],
        };

        const pStringJenjang = createMockPendaftar({
            id: 301,
            jenjangId: '1' as unknown as number,
            customData: JSON.stringify({ paket_biaya: 'Paket A 1500000' }),
        });

        const pBeasiswaWithOldTagihan = createMockPendaftar({
            id: 302,
            santriId: 777,
            jenjangId: 1,
            customData: JSON.stringify({ paket_biaya: 'Beasiswa Penuh' }),
        });

        const oldTagihanMap = new Map<number, Tagihan[]>([
            [
                777,
                [
                    {
                        id: 9001,
                        santriId: 777,
                        biayaId: 101,
                        deskripsi: 'Uang Pangkal Lama',
                        bulan: 7,
                        tahun: 2026,
                        nominal: 2000000,
                        sudahDicicil: 0,
                        isCicilan: false,
                        status: 'Belum Lunas',
                    },
                ],
            ],
        ]);

        const config: PsbFinanceConfig = {
            financeSourceMode: 'form',
            includeBiayaPendaftaran: false,
            selectedBiayaIds: [101, 102],
            selectedCustomFeeFieldIds: [],
            selectedCustomFeeFieldIdsByJenjang: { 1: ['paket_biaya'] },
            customFees: [{ id: 'm1', nama: 'Materai', nominal: 10000 }],
            catatanKeuangan: '',
        };

        const sumStr = computePendaftarFinanceSummary(pStringJenjang, settings, config, new Map());
        expect(sumStr.totalFormCustomBiaya).toBe(1500000);
        expect(sumStr.totalMasterBiaya).toBe(0);
        expect(sumStr.totalManualBiaya).toBe(10000);
        expect(sumStr.totalBiayaMasuk).toBe(1510000);

        // Beasiswa (nominal 0) with NO manual fee must NOT fall back to oldTagihan when in 'form' mode
        const configNoManual: PsbFinanceConfig = { ...config, customFees: [] };
        const sumBeasiswa = computePendaftarFinanceSummary(pBeasiswaWithOldTagihan, settings, configNoManual, oldTagihanMap);
        expect(sumBeasiswa.totalFormCustomBiaya).toBe(0);
        expect(sumBeasiswa.totalBiayaMasuk).toBe(0);
        expect(sumBeasiswa.rincianText).toBe('Paket Biaya: Beasiswa Penuh');
    });
});
