import { describe, expect, it } from 'vitest';
import type { Pendaftar, PondokSettings, PsbConfig, PsbWrittenTestTemplate } from '../types';
import {
    PSB_WRITTEN_TEST_RECORD_TYPE,
    PSB_WRITTEN_TEST_SHEET_NAME,
    buildWrittenTestStandaloneHtml,
    containsArabicText,
    getAutoTextDir,
    gradeWrittenTestSubmission,
    isWrittenTestSubmissionRow,
    matchWrittenTestToPendaftar,
    parseWrittenTestAnswers,
    parseWrittenTestWaBackup,
} from '../components/psb/utils/psbWrittenTestUtils';

const sampleTemplate: PsbWrittenTestTemplate = {
    id: 'test_seleksi_1',
    name: 'Tes Tulis Seleksi Masuk 2026',
    tahunAjaranAktif: '2026/2027',
    targetJenjangId: 1,
    designStyle: 'modern',
    instructions: 'Kerjakan dengan jujur dan teliti.',
    durationMinutes: 45,
    shuffleQuestions: true,
    shuffleOptions: true,
    passingScore: 70,
    targetScoreField: 'akademik',
    submissionMethod: 'hybrid',
    questions: [
        {
            id: 'q_pg1',
            type: 'multiple_choice',
            prompt: 'Rukun Islam berjumlah?',
            points: 20,
            options: ['Empat', 'Lima', 'Enam', 'Tujuh'],
            correctOptionIndex: 1,
        },
        {
            id: 'q_match1',
            type: 'matching',
            prompt: 'Pasangkan kitab dan nabi penerimanya',
            points: 30,
            matchingPairs: [
                { id: 'p1', left: 'Al-Quran', right: 'Nabi Muhammad SAW' },
                { id: 'p2', left: 'Taurat', right: 'Nabi Musa AS' },
                { id: 'p3', left: 'Zabur', right: 'Nabi Daud AS' },
            ],
        },
        {
            id: 'q_essay1',
            type: 'essay',
            prompt: 'Sebutkan adab menuntut ilmu!',
            points: 50,
            essayKeyNote: 'SECRET_RUBRIC_NIAT_IKHLAS_TAWADHU',
        },
    ],
};

const sampleSettings = {
    namaPonpes: 'Pesantren Al-Hikmah',
    telepon: '081234567890',
    jenjang: [{ id: 1, nama: 'MTs' }],
} as unknown as PondokSettings;

const sampleConfig: PsbConfig = {
    backendProvider: 'cloudflare_d1',
    googleScriptUrl: 'https://psb-worker.example.workers.dev',
    cloudPublicKey: 'pub_test_key',
    tahunAjaranAktif: '2026/2027',
    nomorHpAdmin: '081234567890',
    fields: [],
} as unknown as PsbConfig;

describe('psbWrittenTestUtils', () => {
    it('detects written test rows by recordType or sheetName without false positives', () => {
        expect(isWrittenTestSubmissionRow({ recordType: PSB_WRITTEN_TEST_RECORD_TYPE })).toBe(true);
        expect(isWrittenTestSubmissionRow({ record_type: 'WRITTEN_TEST' })).toBe(true);
        expect(isWrittenTestSubmissionRow({ sheetName: PSB_WRITTEN_TEST_SHEET_NAME })).toBe(true);
        expect(isWrittenTestSubmissionRow({ sheet_name: 'Hasil Tes PSB (2026-2027)' })).toBe(true);
        expect(isWrittenTestSubmissionRow({ sheetName: 'Pendaftar Baru (2026-2027)', namaLengkap: 'Ahmad' })).toBe(false);
        expect(isWrittenTestSubmissionRow(null)).toBe(false);
    });

    it('auto-grades multiple choice and matching with partial credit and holds essay as menunggu_koreksi', () => {
        const answers = {
            q_pg1: '1', // Lima (correct, 20/20)
            q_match1: {
                p1: 'Nabi Muhammad SAW', // right
                p2: 'Nabi Daud AS', // wrong
                p3: 'Nabi Daud AS', // right -> 2/3 of 30 = 20
            },
            q_essay1: 'Niat ikhlas dan menghormati guru',
        };

        const pending = gradeWrittenTestSubmission(sampleTemplate, answers, {}, 70);
        expect(pending.autoScoreEarned).toBe(40);
        expect(pending.autoScoreMax).toBe(50);
        expect(pending.essayScoreMax).toBe(50);
        expect(pending.gradingStatus).toBe('menunggu_koreksi');
        expect(pending.passStatus).toBe('belum');

        const donePass = gradeWrittenTestSubmission(sampleTemplate, answers, { q_essay1: 40 }, 70);
        expect(donePass.totalEarned).toBe(80);
        expect(donePass.totalMax).toBe(100);
        expect(donePass.finalScore).toBe(80);
        expect(donePass.gradingStatus).toBe('selesai');
        expect(donePass.passStatus).toBe('lulus');

        const doneFail = gradeWrittenTestSubmission(sampleTemplate, answers, { q_essay1: 10 }, 70);
        expect(doneFail.finalScore).toBe(50);
        expect(doneFail.passStatus).toBe('tidak_lulus');
    });

    it('supports manual label fallback on MC and manual override score', () => {
        const labelMatch = gradeWrittenTestSubmission(
            sampleTemplate,
            { q_pg1: 'lima', q_match1: {}, q_essay1: 'ok' },
            { q_essay1: 50 },
            70
        );
        expect(labelMatch.autoScoreEarned).toBe(20);
        expect(labelMatch.finalScore).toBe(70);
        expect(labelMatch.passStatus).toBe('lulus');

        const overridden = gradeWrittenTestSubmission(sampleTemplate, {}, {}, 75, 82.44);
        expect(overridden.finalScore).toBe(82.4);
        expect(overridden.gradingStatus).toBe('selesai');
        expect(overridden.passStatus).toBe('lulus');
    });

    it('matches submissions by reg no first, then DOB, phone, and unique name', () => {
        const pendaftar = [
            { id: 1, nomorRegistrasi: 'PSB-2026-001', namaLengkap: 'Ahmad Fauzi', tanggalLahir: '2012-05-10', telepon: '0811111111' },
            { id: 2, nomorRegistrasi: 'PSB-2026-002', namaLengkap: 'Ahmad Fauzi', tanggalLahir: '2012-08-20', nomorHpWali: '6282222222222' },
            { id: 3, nomorRegistrasi: 'PSB-2026-003', namaLengkap: 'Siti Aisyah', tanggalLahir: '2013-01-15', telepon: '0833333333' },
        ] as unknown as Pendaftar[];

        expect(matchWrittenTestToPendaftar({ nomorRegistrasi: 'psb-2026-002', namaLengkap: 'Other' }, pendaftar).matchReason).toBe('reg_no');
        expect(matchWrittenTestToPendaftar({ namaLengkap: 'ahmad fauzi', tanggalLahir: '2012-05-10' }, pendaftar).pendaftar?.id).toBe(1);
        expect(matchWrittenTestToPendaftar({ namaLengkap: 'ahmad fauzi', noHp: '082222222222' }, pendaftar).pendaftar?.id).toBe(2);
        expect(matchWrittenTestToPendaftar({ namaLengkap: 'Siti Aisyah' }, pendaftar).pendaftar?.id).toBe(3);
        expect(matchWrittenTestToPendaftar({ namaLengkap: 'Ahmad Fauzi' }, pendaftar).matchReason).toBe('none');
    });

    it('parses answers safely and parses WA backup blocks', () => {
        expect(parseWrittenTestAnswers('[object Object]')).toEqual({});
        expect(parseWrittenTestAnswers('{"q1":"1"}')).toEqual({ q1: '1' });
        const backup = parseWrittenTestWaBackup('Halo\nPSB_TEST_START\n{"testId":"t1","namaLengkap":"Budi","answers":{"q1":"2"}}\nPSB_TEST_END\nTerima kasih');
        expect(backup?.namaLengkap).toBe('Budi');
        expect(backup?.answers?.q1).toBe('2');
    });

    it('generates standalone HTML without leaking answer keys and with valid inline JavaScript', () => {
        const html = buildWrittenTestStandaloneHtml({
            template: sampleTemplate,
            config: sampleConfig,
            settings: sampleSettings,
        });

        // Must never expose answer keys or essay rubric notes in participant HTML
        expect(html).not.toContain('correctOptionIndex');
        expect(html).not.toContain('essayKeyNote');
        expect(html).not.toContain('SECRET_RUBRIC_NIAT_IKHLAS_TAWADHU');
        expect(html).not.toContain('matchingPairs');

        // Must include timer, shuffle flags, dd/mm/yyyy DOB mask, and unified recordType
        expect(html).toContain('timerBox');
        expect(html).toContain('"shuffleQuestions":true');
        expect(html).toContain('"shuffleOptions":true');
        expect(html).toContain('dd/mm/yyyy');
        expect(html).toContain(PSB_WRITTEN_TEST_RECORD_TYPE);
        expect(html).toContain(PSB_WRITTEN_TEST_SHEET_NAME);

        // Inline <script> blocks must have valid JS syntax
        const scriptMatches = [...html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)]
            .map((m) => m[1])
            .filter((code) => code.trim().length > 0);
        expect(scriptMatches.length).toBeGreaterThanOrEqual(2);
        for (const code of scriptMatches) {
            expect(() => new Function(code)).not.toThrow();
        }

        // </script> inside question prompt must be safely escaped
        const trickyTemplate: PsbWrittenTestTemplate = {
            ...sampleTemplate,
            questions: [{ id: 'q_xss', type: 'essay', prompt: 'Contoh tag </script><script>alert(1)</script>', points: 10 }],
        };
        const trickyHtml = buildWrittenTestStandaloneHtml({ template: trickyTemplate, config: sampleConfig, settings: sampleSettings });
        expect(trickyHtml).not.toContain('</script><script>alert(1)');
        expect(trickyHtml).toContain('<\\/script>');
        expect(trickyHtml).toContain('family=Amiri');
        expect(trickyHtml).toContain('function getTextDir');
    });

    it('detects Arabic text and computes automatic RTL direction accurately', () => {
        expect(containsArabicText('Halo dunia')).toBe(false);
        expect(containsArabicText('مَا اسْمُكَ؟')).toBe(true);
        expect(containsArabicText('Arti kata كِتَابٌ adalah')).toBe(true);

        expect(getAutoTextDir('Rukun Islam ada lima')).toBe('ltr');
        expect(getAutoTextDir('مَا هُوَ أَرْكَانُ الإِسْلَامِ؟')).toBe('rtl');
        expect(getAutoTextDir('Terjemahkan kalimat berikut ke bahasa Indonesia: كِتَابٌ')).toBe('ltr');
    });
});
