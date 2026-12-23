import { describe, expect, it } from 'vitest';
import type { Pendaftar, PondokSettings, PsbConfig, PsbWrittenTestTemplate } from '../types';
import {
    PSB_WRITTEN_TEST_RECORD_TYPE,
    PSB_WRITTEN_TEST_SHEET_NAME,
    buildWrittenTestPrintableModel,
    buildWrittenTestStandaloneHtml,
    containsArabicText,
    deriveWrittenTestSubmissionId,
    distributeWrittenTestPoints,
    getAutoTextDir,
    getSuggestedTypePercentages,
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

    it('parses answers safely (stripping unsafe keys) and parses WA backup blocks', () => {
        expect(parseWrittenTestAnswers('[object Object]')).toEqual({});
        expect(parseWrittenTestAnswers('{"q1":"1"}')).toEqual({ q1: '1' });
        const polluted = parseWrittenTestAnswers('{"q1":"2","__proto__":{"polluted":"yes"},"constructor":{"bad":"1"},"q2":{"p1":"ok","prototype":"no"}}');
        expect(Object.prototype.hasOwnProperty.call(polluted, '__proto__')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(polluted, 'constructor')).toBe(false);
        expect(polluted.q1).toBe('2');
        expect(polluted.q2).toEqual({ p1: 'ok' });

        // Deterministic IDs prevent duplicates when re-pulling identical cloud rows
        const row = { testId: 't1', nomorRegistrasi: 'PSB-2026-001', submittedAt: '2026-12-22T10:00:00.000Z' };
        expect(deriveWrittenTestSubmissionId(row)).toBe(deriveWrittenTestSubmissionId({ ...row }));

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
        expect(trickyHtml).toContain('document.getElementsByName');
        expect(trickyHtml).not.toContain('querySelector(\'input[name="ans_\' + q.id');
    });

    it('detects Arabic text and computes automatic RTL direction accurately', () => {
        expect(containsArabicText('Halo dunia')).toBe(false);
        expect(containsArabicText('مَا اسْمُكَ؟')).toBe(true);
        expect(containsArabicText('Arti kata كِتَابٌ adalah')).toBe(true);

        expect(getAutoTextDir('Rukun Islam ada lima')).toBe('ltr');
        expect(getAutoTextDir('مَا هُوَ أَرْكَانُ الإِسْلَامِ؟')).toBe('rtl');
        expect(getAutoTextDir('Terjemahkan kalimat berikut ke bahasa Indonesia: كِتَابٌ')).toBe('ltr');
    });

    it('builds offline printable models without leaking answer keys in participant mode and matches keys by seed', () => {
        const participant = buildWrittenTestPrintableModel(sampleTemplate, {
            mode: 'participant',
            seed: 4242,
            shuffleQuestions: true,
            shuffleOptions: true,
        });
        const keySheet = buildWrittenTestPrintableModel(sampleTemplate, {
            mode: 'answer_key',
            seed: 4242,
            shuffleQuestions: true,
            shuffleOptions: true,
        });

        expect(participant.packetCode).toBe(keySheet.packetCode);
        expect(participant.totalPoints).toBe(100);
        expect(participant.autoCount).toBe(2);
        expect(participant.essayCount).toBe(1);

        // Question order must match between participant & key sheets for the same seed
        expect(participant.questions.map((q) => q.id)).toEqual(keySheet.questions.map((q) => q.id));

        const pSerialized = JSON.stringify(participant);
        expect(pSerialized).not.toContain('SECRET_RUBRIC_NIAT_IKHLAS_TAWADHU');
        expect(pSerialized).not.toContain('isCorrect');
        expect(pSerialized).not.toContain('correctLetter');
        expect(pSerialized).not.toContain('essayKeyNote');

        // MC key letter must point to "Lima" at the exact shuffled position
        const keyMc = keySheet.questions.find((q) => q.id === 'q_pg1')!;
        const pMc = participant.questions.find((q) => q.id === 'q_pg1')!;
        expect(pMc.options?.map((o) => o.text)).toEqual(keyMc.options?.map((o) => o.text));
        const chosenOpt = keyMc.options?.find((o) => o.letter === keyMc.correctLetter);
        expect(chosenOpt?.text).toBe('Lima');
        expect(chosenOpt?.isCorrect).toBe(true);

        // Matching right column must be shuffled (not 1-A, 2-B, 3-C) and key must match right choice text
        const pMatch = participant.questions.find((q) => q.id === 'q_match1')!;
        const keyMatch = keySheet.questions.find((q) => q.id === 'q_match1')!;
        expect(pMatch.matchingRight?.map((r) => r.text)).toEqual(keyMatch.matchingRight?.map((r) => r.text));
        const notIdentityOrder = pMatch.matchingRight?.some(
            (r, idx) => r.text !== sampleTemplate.questions[1].matchingPairs![idx].right
        );
        expect(notIdentityOrder).toBe(true);
        const quranLeft = keyMatch.matchingLeft!.find((l) => l.text === 'Al-Quran')!;
        const quranRight = keyMatch.matchingRight!.find((r) => r.letter === quranLeft.correctLetter)!;
        expect(quranRight.text).toBe('Nabi Muhammad SAW');

        // Essay rubric note is only included in answer_key mode
        const keyEssay = keySheet.questions.find((q) => q.id === 'q_essay1')!;
        expect(keyEssay.essayKeyNote).toBe('SECRET_RUBRIC_NIAT_IKHLAS_TAWADHU');

        // Arabic RTL flag detection for offline print
        const arabicTemplate: PsbWrittenTestTemplate = {
            ...sampleTemplate,
            questions: [
                {
                    id: 'q_ar',
                    type: 'multiple_choice',
                    prompt: 'مَا هُوَ أَرْكَانُ الإِسْلَامِ؟',
                    points: 10,
                    options: ['خَمْسَةٌ', 'سِتَّةٌ'],
                    correctOptionIndex: 0,
                },
            ],
        };
        const arModel = buildWrittenTestPrintableModel(arabicTemplate, { mode: 'participant', seed: 100 });
        expect(arModel.hasAnyArabic).toBe(true);
        expect(arModel.questions[0].promptDir).toBe('rtl');
        expect(arModel.questions[0].promptHasArabic).toBe(true);
        expect(arModel.questions[0].options?.[0].dir).toBe('rtl');
    });

    it('distributes question points exactly to target total across ratio, percentage, and equal modes', () => {
        const manyQuestions: PsbWrittenTestTemplate['questions'] = [
            ...Array.from({ length: 5 }, (_, i) => ({
                id: `pg_${i}`,
                type: 'multiple_choice' as const,
                prompt: `PG ${i + 1}`,
                points: 1,
                options: ['A', 'B'],
                correctOptionIndex: 0,
            })),
            ...Array.from({ length: 2 }, (_, i) => ({
                id: `m_${i}`,
                type: 'matching' as const,
                prompt: `Match ${i + 1}`,
                points: 1,
                matchingPairs: [{ id: 'p1', left: 'L', right: 'R' }],
            })),
            ...Array.from({ length: 2 }, (_, i) => ({
                id: `e_${i}`,
                type: 'essay' as const,
                prompt: `Essay ${i + 1}`,
                points: 1,
            })),
        ];

        // Ratio mode (1 : 2 : 3) -> exact sum 100 and essay > matching > mc
        const byRatio = distributeWrittenTestPoints(manyQuestions, {
            targetTotal: 100,
            mode: 'ratio',
            ratios: { multiple_choice: 1, matching: 2, essay: 3 },
        });
        expect(byRatio.actualTotal).toBe(100);
        expect(byRatio.questions.reduce((acc, q) => acc + q.points, 0)).toBe(100);
        const pgPts = byRatio.pointsByQuestionId['pg_0'];
        const matchPts = byRatio.pointsByQuestionId['m_0'];
        const essayPts = byRatio.pointsByQuestionId['e_0'];
        expect(pgPts).toBeGreaterThanOrEqual(1);
        expect(matchPts).toBeGreaterThan(pgPts);
        expect(essayPts).toBeGreaterThan(matchPts);

        // Percentage mode (50 / 20 / 30) -> exact subtotals 50, 20, 30
        const byPct = distributeWrittenTestPoints(manyQuestions, {
            targetTotal: 100,
            mode: 'percentage',
            percentages: { multiple_choice: 50, matching: 20, essay: 30 },
        });
        expect(byPct.actualTotal).toBe(100);
        expect(byPct.summary.find((s) => s.type === 'multiple_choice')?.subtotal).toBe(50);
        expect(byPct.summary.find((s) => s.type === 'matching')?.subtotal).toBe(20);
        expect(byPct.summary.find((s) => s.type === 'essay')?.subtotal).toBe(30);

        // Percentage normalization when sum != 100
        const nonHundred = distributeWrittenTestPoints(manyQuestions, {
            targetTotal: 100,
            mode: 'percentage',
            percentages: { multiple_choice: 100, matching: 40, essay: 60 },
        });
        expect(nonHundred.actualTotal).toBe(100);
        expect(nonHundred.summary.find((s) => s.type === 'multiple_choice')?.subtotal).toBe(50);

        // Equal mode with indivisible total (100 / 9 -> 11s and 12s summing exactly to 100)
        const byEqual = distributeWrittenTestPoints(manyQuestions, { targetTotal: 100, mode: 'equal' });
        expect(byEqual.actualTotal).toBe(100);
        expect(byEqual.questions.every((q) => q.points === 11 || q.points === 12)).toBe(true);

        // Suggested percentages sum to 100 and ignore absent types
        const onlyPgEssay = manyQuestions.filter((q) => q.type !== 'matching');
        const suggested = getSuggestedTypePercentages(onlyPgEssay);
        expect(suggested.matching).toBe(0);
        expect(suggested.multiple_choice + suggested.matching + suggested.essay).toBe(100);
    });
});
