import { describe, expect, it } from 'vitest';
import type { Pendaftar, PondokSettings, Santri } from '../types';
import {
    ensureAcademicYearInSettings,
    getNextAcademicYearLabel,
    normalizeAcademicYearLabel,
    resolveAcademicYearLabels,
} from '../utils/academicYear';
import { generateNis } from '../utils/nisGenerator';
import {
    DEFAULT_PSB_ACCEPTANCE_WA_TEMPLATE,
    generatePsbAcceptanceMessage,
} from '../components/psb/utils/psbUtils';
import { PSB_WA_FOOTER_CREDIT } from '../components/psb/utils/psbExamCardUtils';

const baseSettings = {
    namaPonpes: 'Pondok Pesantren Al-Ittiba',
    telepon: '081234567890',
    jenjang: [{ id: 1, nama: 'MTs', kode: '02' }],
    academicYears: [
        {
            id: 'ta-2026-2027',
            labelMasehi: '2026/2027',
            masehiStartMonth: 7,
            masehiStartYear: 2026,
            masehiEndMonth: 6,
            masehiEndYear: 2027,
            hijriEnabled: true,
            isActive: true,
            semesterAktif: 'Ganjil',
            status: 'Aktif',
        },
    ],
    psbConfig: {
        tahunAjaranAktif: '2027/2028',
    },
    nisSettings: {
        useIndependentSettings: false,
        jenjangConfig: [],
        generationMethod: 'custom',
        format: '{TM}{TH}{KODE}{NO_URUT}',
        startNumber: 1,
        padding: 3,
        masehiYearSource: 'auto',
        manualMasehiYear: 2026,
        hijriahYearSource: 'auto',
        manualHijriahYear: 1448,
        globalPrefix: '',
        globalUseYearPrefix: true,
        globalUseJenjangCode: true,
        globalStartNumber: 1,
        globalPadding: 3,
    },
} as unknown as PondokSettings;

const samplePendaftar = {
    id: 101,
    nomorRegistrasi: 'PSB-2027-001',
    namaLengkap: 'Ahmad Fauzan',
    jenjangId: 1,
    jalurPendaftaran: 'Reguler',
    tahunAjaran: '2027/2028',
    namaWali: 'Bpk. Sulaiman',
    nomorHpWali: '081234567891',
} as unknown as Pendaftar;

describe('PSB acceptance academic year, NIS & WA template workflow', () => {
    it('normalizes and computes next academic year labels accurately', () => {
        expect(normalizeAcademicYearLabel('2027/2028 M')).toBe('2027/2028');
        expect(normalizeAcademicYearLabel('2027-2028')).toBe('2027/2028');
        expect(normalizeAcademicYearLabel('2027')).toBe('2027/2028');
        expect(getNextAcademicYearLabel('2026/2027')).toBe('2027/2028');
    });

    it('auto-creates upcoming academic year with consistent Hijri format and optional overrides', () => {
        const res = ensureAcademicYearInSettings(baseSettings, '2027/2028');
        expect(res.created).toBe(true);
        expect(res.normalizedLabel).toBe('2027/2028');
        expect(res.yearConfig.isActive).toBe(false);
        expect(res.yearConfig.status).toBe('Mendatang');
        expect(res.yearConfig.masehiStartMonth).toBe(7);
        expect(res.yearConfig.masehiEndMonth).toBe(6);
        expect(res.yearConfig.labelHijriah).toMatch(/^\d{4}\/\d{4}$/);

        const resolved = resolveAcademicYearLabels(
            { ...baseSettings, academicYears: res.academicYears },
            '2027/2028'
        );
        expect(resolved.hijriah).toMatch(/^\d{4}\/\d{4} H$/);

        const activeStillActive = res.academicYears.find((y) => y.labelMasehi === '2026/2027');
        expect(activeStillActive?.isActive).toBe(true);
        expect(activeStillActive?.status).toBe('Aktif');

        const existingRes = ensureAcademicYearInSettings(
            { ...baseSettings, academicYears: res.academicYears },
            '2027/2028'
        );
        expect(existingRes.created).toBe(false);
        expect(existingRes.academicYears.length).toBe(res.academicYears.length);

        const customHijriRes = ensureAcademicYearInSettings(baseSettings, '2028/2029', {
            hijriEnabled: true,
            labelHijriah: '1450/1451 H',
            hijriStartMonth: 10,
            hijriStartYear: 1450,
            hijriEndMonth: 9,
            hijriEndYear: 1451,
        });
        expect(customHijriRes.yearConfig.hijriEnabled).toBe(true);
        expect(customHijriRes.yearConfig.labelHijriah).toBe('1450/1451');
        expect(customHijriRes.yearConfig.hijriStartMonth).toBe(10);
        expect(customHijriRes.yearConfig.hijriStartYear).toBe(1450);
        expect(customHijriRes.yearConfig.hijriEndMonth).toBe(9);
        expect(customHijriRes.yearConfig.hijriEndYear).toBe(1451);

        const pastRes = ensureAcademicYearInSettings(baseSettings, '2024/2025');
        expect(pastRes.created).toBe(true);
        expect(pastRes.yearConfig.status).toBe('Arsip');
        expect(pastRes.yearConfig.isActive).toBe(false);
    });

    it('derives automatic NIS years from tahunAjaranMasuk and matched Hijri start year', () => {
        const ensured = ensureAcademicYearInSettings(baseSettings, '2027/2028', {
            hijriEnabled: true,
            labelHijriah: '1449/1450',
            hijriStartMonth: 10,
            hijriStartYear: 1449,
            hijriEndMonth: 9,
            hijriEndYear: 1450,
        });
        const customSettings = {
            ...baseSettings,
            academicYears: ensured.academicYears,
        } as unknown as PondokSettings;

        const waitingSantri = {
            id: 501,
            jenjangId: 1,
            tanggalMasuk: '2026-12-27',
            tahunAjaranMasuk: '2027/2028',
            nis: '',
        } as Santri;

        // Custom mode: {TM}=27 (from 2027/2028, NOT 2026), {TH}=49 (from matched hijriStartYear 1449), {KODE}=02, {NO_URUT}=001
        expect(generateNis(customSettings, [], waitingSantri)).toBe('274902001');

        // Global mode uses 2027 cohort year and isolates numbering from 2026 santri
        const globalSettings = {
            ...customSettings,
            nisSettings: {
                ...customSettings.nisSettings,
                generationMethod: 'global',
            },
        } as unknown as PondokSettings;
        const oldCohortSantri = {
            id: 400,
            jenjangId: 1,
            tanggalMasuk: '2026-07-10',
            tahunAjaranMasuk: '2026/2027',
            nis: '202602015',
        } as Santri;
        expect(generateNis(globalSettings, [oldCohortSantri], waitingSantri)).toBe('202702001');
    });

    it('renders editable acceptance WA template with placeholders, waiting-list status, and standard footer', () => {
        const defaultMsg = generatePsbAcceptanceMessage(samplePendaftar, baseSettings, {
            nominalDaftarUlang: 1500000,
            batasWaktu: '2027-01-15',
            rekeningPembayaran: 'BSI 1234567890 a.n Ponpes',
            catatan: 'Harap bawa KK asli.',
            tahunAjaran: '2027/2028',
            statusPenempatan: 'Daftar Tunggu Santri Baru (TA 2027/2028)',
        });

        expect(defaultMsg).toContain('Ahmad Fauzan');
        expect(defaultMsg).toContain('2027/2028');
        expect(defaultMsg).toContain('Daftar Tunggu Santri Baru (TA 2027/2028)');
        expect(defaultMsg).toContain('Rp 1.500.000');
        expect(defaultMsg).toContain('BSI 1234567890 a.n Ponpes');
        expect(defaultMsg).toContain('Harap bawa KK asli.');
        expect(defaultMsg).toContain(PSB_WA_FOOTER_CREDIT);

        const customMsg = generatePsbAcceptanceMessage(samplePendaftar, baseSettings, {
            customTemplate: 'Selamat {namaLengkap} diterima TA {tahunAjaran}! {statusPenempatan} {constructor}',
            tahunAjaran: '2027/2028',
            statusPenempatan: 'Daftar Tunggu TA 2027/2028',
        });
        expect(customMsg).toContain('Selamat Ahmad Fauzan diterima TA 2027/2028! Daftar Tunggu TA 2027/2028 {constructor}');
        expect(customMsg.split(PSB_WA_FOOTER_CREDIT).length - 1).toBe(1);

        const savedTplSettings = {
            ...baseSettings,
            psbConfig: {
                ...baseSettings.psbConfig,
                acceptanceWaTemplateDefault: 'Pengumuman Khusus: {namaLengkap} ({noReg}) - {tahunAjaran}',
            },
        } as unknown as PondokSettings;
        const fromDefault = generatePsbAcceptanceMessage(samplePendaftar, savedTplSettings);
        expect(fromDefault).toContain('Pengumuman Khusus: Ahmad Fauzan (PSB-2027-001) - 2027/2028');
        expect(DEFAULT_PSB_ACCEPTANCE_WA_TEMPLATE).toContain('{statusPenempatan}');
    });
});
