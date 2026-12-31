import { describe, expect, it } from 'vitest';
import type { Pendaftar, PondokSettings, PsbConfig, PsbWrittenTestTemplate } from '../types';
import {
    DEFAULT_PSB_TEST_WA_OFFLINE_TEMPLATE,
    DEFAULT_PSB_TEST_WA_ONLINE_TEMPLATE,
    PSB_WRITTEN_TEST_RECORD_TYPE,
    PSB_WRITTEN_TEST_SHEET_NAME,
    buildWrittenTestPrintableModel,
    buildWrittenTestStandaloneHtml,
    buildWrittenTestWaOnlineRulesText,
    buildWrittenTestWaVars,
    containsArabicText,
    deriveWrittenTestSubmissionId,
    distributeWrittenTestPoints,
    formatChoiceLetter,
    formatIsoDateToDmy,
    formatQuestionNumber,
    getArabicChoiceLetter,
    getAutoTextDir,
    getSuggestedTypePercentages,
    toArabicIndicNumber,
    getWrittenTestOnlineLink,
    getWrittenTestTemplateKeySummary,
    getWrittenTestWaLogKey,
    getWrittenTestWaMissingWarnings,
    getWrittenTestWaSentLog,
    gradeWrittenTestSubmission,
    hasValidMultipleChoiceKey,
    hasValidMultipleSelectKey,
    hasValidTrueFalseKey,
    isWrittenTestQuestionAutoGraded,
    isWrittenTestSubmissionRow,
    matchWrittenTestToPendaftar,
    parseMultipleSelectAnswerIndices,
    parseWrittenTestAnswers,
    parseWrittenTestWaBackup,
    renderWrittenTestWaMessage,
    resolveWrittenTestTemplateForPendaftar,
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
            ratios: { multiple_choice: 1, multiple_select: 1.5, true_false: 1, matching: 2, essay: 3 },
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
            percentages: { multiple_choice: 50, multiple_select: 0, true_false: 0, matching: 20, essay: 30 },
        });
        expect(byPct.actualTotal).toBe(100);
        expect(byPct.summary.find((s) => s.type === 'multiple_choice')?.subtotal).toBe(50);
        expect(byPct.summary.find((s) => s.type === 'matching')?.subtotal).toBe(20);
        expect(byPct.summary.find((s) => s.type === 'essay')?.subtotal).toBe(30);

        // Percentage normalization when sum != 100
        const nonHundred = distributeWrittenTestPoints(manyQuestions, {
            targetTotal: 100,
            mode: 'percentage',
            percentages: { multiple_choice: 100, multiple_select: 0, true_false: 0, matching: 40, essay: 60 },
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

    it('renders optional schedule gate, anti-leave warning tolerance, and online-only rules without affecting offline print', () => {
        const guardedTemplate: PsbWrittenTestTemplate = {
            ...sampleTemplate,
            durationMinutes: 30,
            activeWindowEnabled: true,
            activeStartDate: '2026-12-27',
            activeStartTime: '09:00',
            activeEndDate: '2026-12-27',
            activeEndTime: '13:00',
            antiLeaveEnabled: true,
            antiLeaveMaxWarnings: 2,
        };

        const guardedHtml = buildWrittenTestStandaloneHtml({
            template: guardedTemplate,
            config: sampleConfig,
            settings: sampleSettings,
        });

        expect(guardedHtml).toContain('id="wtOnlineRulesBox"');
        expect(guardedHtml).toContain('Tata Tertib Ujian Online');
        expect(guardedHtml).toContain('id="wtScheduleGate"');
        expect(guardedHtml).toContain('id="wtLeaveWarningModal"');
        expect(guardedHtml).toContain('id="wtPendingBanner"');
        expect(guardedHtml).toContain('"activeWindowEnabled":true');
        expect(guardedHtml).toContain('"antiLeaveEnabled":true');
        expect(guardedHtml).toContain('"antiLeaveMaxWarnings":2');
        expect(guardedHtml).toContain('27/12/2026 pukul 09:00');
        expect(guardedHtml).toContain('27/12/2026 pukul 13:00');
        expect(guardedHtml).toContain('2× peringatan');
        expect(guardedHtml).toContain('otomatis mengirim jawaban seadanya');

        // Zero tolerance copy when antiLeaveMaxWarnings = 0
        const strictHtml = buildWrittenTestStandaloneHtml({
            template: { ...guardedTemplate, antiLeaveMaxWarnings: 0 },
            config: sampleConfig,
            settings: sampleSettings,
        });
        expect(strictHtml).toContain('"antiLeaveMaxWarnings":0');
        expect(strictHtml).toContain('percobaan pertama meninggalkan halaman');

        // Disabled controls must omit Tata Tertib Ujian Online box
        const relaxedTemplate: PsbWrittenTestTemplate = {
            ...sampleTemplate,
            durationMinutes: 0,
            activeWindowEnabled: false,
            antiLeaveEnabled: false,
        };
        const relaxedHtml = buildWrittenTestStandaloneHtml({
            template: relaxedTemplate,
            config: sampleConfig,
            settings: sampleSettings,
        });
        expect(relaxedHtml).not.toContain('id="wtOnlineRulesBox"');
        expect(relaxedHtml).toContain('"activeWindowEnabled":false');
        expect(relaxedHtml).toContain('"antiLeaveEnabled":false');

        // Validate inline <script> syntax for both guarded and relaxed outputs
        for (const out of [guardedHtml, strictHtml, relaxedHtml]) {
            const scripts = [...out.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)]
                .map((m) => m[1])
                .filter((code) => code.trim().length > 0);
            expect(scripts.length).toBeGreaterThanOrEqual(2);
            for (const code of scripts) {
                expect(() => new Function(code)).not.toThrow();
            }
        }

        // Offline print model must not leak online-only rule settings
        const offlineModel = buildWrittenTestPrintableModel(guardedTemplate, { mode: 'participant', seed: 1234 });
        const offlineJson = JSON.stringify(offlineModel);
        expect(offlineJson).not.toContain('Tata Tertib Ujian Online');
        expect(offlineJson).not.toContain('antiLeave');
        expect(offlineJson).not.toContain('activeWindow');
    });

    it('builds online and offline WA invitation messages with dd/mm/yyyy DOB, rules, and missing-data warnings', () => {
        expect(formatIsoDateToDmy('2012-05-10')).toBe('10/05/2012');
        expect(formatIsoDateToDmy('5/6/2013')).toBe('05/06/2013');
        expect(formatIsoDateToDmy('')).toBe('');

        const guardedTemplate: PsbWrittenTestTemplate = {
            ...sampleTemplate,
            durationMinutes: 45,
            activeWindowEnabled: true,
            activeStartDate: '2026-12-27',
            activeStartTime: '09:00',
            activeEndDate: '2026-12-27',
            activeEndTime: '13:00',
            antiLeaveEnabled: true,
            antiLeaveMaxWarnings: 1,
        };
        const rulesText = buildWrittenTestWaOnlineRulesText(guardedTemplate);
        expect(rulesText).toContain('27/12/2026 pukul 09:00');
        expect(rulesText).toContain('45 menit');
        expect(rulesText).toContain('1× peringatan');

        const pendaftar = {
            id: 10,
            nomorRegistrasi: 'PSB-2026-MTS-010',
            namaLengkap: 'Ahmad Fauzi',
            tanggalLahir: '2012-05-10',
            nomorHpWali: '081234567890',
            jenjangId: 1,
            jalurPendaftaran: 'Prestasi',
            gelombang: 2,
            namaWali: 'Bpk. Hasan',
        } as unknown as Pendaftar;

        const waSettings = {
            mode: 'online' as const,
            onlineLink: 'https://contoh.id/tes.html',
            offlineDate: '2026-12-28',
            offlineTime: '08:00',
            offlineLocation: 'Aula Utama',
            offlineNotes: 'Bawa pensil 2B',
        };

        const vars = buildWrittenTestWaVars(pendaftar, sampleSettings, guardedTemplate, waSettings);
        expect(vars.noReg).toBe('PSB-2026-MTS-010');
        expect(vars.tanggalLahir).toBe('10/05/2012');
        expect(vars.linkTes).toBe('https://contoh.id/tes.html');
        expect(vars.ruangUjian).toBe('Aula Utama');

        const onlineMsg = renderWrittenTestWaMessage(DEFAULT_PSB_TEST_WA_ONLINE_TEMPLATE, vars);
        expect(onlineMsg).toContain('PSB-2026-MTS-010');
        expect(onlineMsg).toContain('10/05/2012');
        expect(onlineMsg).toContain('https://contoh.id/tes.html');
        expect(onlineMsg).toContain('1× peringatan');
        expect(onlineMsg).not.toContain('{noReg}');
        expect(onlineMsg).not.toContain('{linkTes}');

        const offlineMsg = renderWrittenTestWaMessage(DEFAULT_PSB_TEST_WA_OFFLINE_TEMPLATE, vars);
        expect(offlineMsg).toContain('Aula Utama');
        expect(offlineMsg).toContain('Bawa pensil 2B');
        expect(offlineMsg).toContain('08:00 WIB');

        // Prototype-safety: unknown/constructor keys stay literal
        expect(renderWrittenTestWaMessage('Tes {constructor} {__proto__}', vars)).toContain('{constructor}');

        // Missing-data warnings
        expect(getWrittenTestWaMissingWarnings(pendaftar, 'online', waSettings)).toEqual([]);
        expect(getWrittenTestWaMissingWarnings({}, 'online', { mode: 'online' })).toEqual([
            'No. WA kosong/tidak valid',
            'Tgl lahir kosong',
            'Link tes online belum diisi',
        ]);
        expect(getWrittenTestWaMissingWarnings({}, 'offline', { mode: 'offline' })).toEqual([
            'No. WA kosong/tidak valid',
            'Tgl lahir kosong',
        ]);
    });

    it('matches test templates and online links per jenjang without leaking URLs across jenjang', () => {
        const tplMts: PsbWrittenTestTemplate = { ...sampleTemplate, id: 'tpl_mts', name: 'Tes MTs', targetJenjangId: 1 };
        const tplMa: PsbWrittenTestTemplate = { ...sampleTemplate, id: 'tpl_ma', name: 'Tes MA', targetJenjangId: 2 };
        const templates = [tplMts, tplMa];

        const pMts = { id: 1, namaLengkap: 'Santri MTs', jenjangId: 1, tanggalLahir: '2012-01-01', nomorHpWali: '081234567890' } as unknown as Pendaftar;
        const pMa = { id: 2, namaLengkap: 'Santri MA', jenjangId: 2, tanggalLahir: '2009-01-01', nomorHpWali: '081234567891' } as unknown as Pendaftar;
        const pSmk = { id: 3, namaLengkap: 'Santri SMK', jenjangId: 3, tanggalLahir: '2009-02-02', nomorHpWali: '081234567892' } as unknown as Pendaftar;

        const waSettings = {
            mode: 'online' as const,
            autoMatchByJenjang: true,
            selectedTestId: 'tpl_mts',
            onlineLink: 'https://legacy-mts.id/tes.html', // legacy fallback only for tpl_mts
            onlineLinksByTestId: {
                tpl_mts: 'https://mts.id/tes.html',
                // tpl_ma intentionally empty
            },
        };

        // Exact auto-matching
        const matchMts = resolveWrittenTestTemplateForPendaftar(pMts, templates, waSettings);
        expect(matchMts.template?.id).toBe('tpl_mts');
        expect(matchMts.matchType).toBe('exact_jenjang');
        expect(matchMts.isMismatch).toBe(false);
        expect(getWrittenTestOnlineLink(waSettings, matchMts.template?.id)).toBe('https://mts.id/tes.html');
        expect(getWrittenTestWaMissingWarnings(pMts, 'online', waSettings, matchMts)).toEqual([]);

        // MA must get tpl_ma and EMPTY link (NEVER MTs's URL or legacy fallback!)
        const matchMa = resolveWrittenTestTemplateForPendaftar(pMa, templates, waSettings);
        expect(matchMa.template?.id).toBe('tpl_ma');
        expect(matchMa.matchType).toBe('exact_jenjang');
        expect(getWrittenTestOnlineLink(waSettings, matchMa.template?.id)).toBe('');
        expect(getWrittenTestWaMissingWarnings(pMa, 'online', waSettings, matchMa)).toEqual([
            'Link tes "Tes MA" belum diisi',
        ]);

        // Unmapped jenjang falls back with mismatch warning
        const matchSmk = resolveWrittenTestTemplateForPendaftar(pSmk, templates, waSettings);
        expect(matchSmk.matchType).toBe('fallback');
        expect(matchSmk.isMismatch).toBe(true);
        expect(getWrittenTestWaMissingWarnings(pSmk, 'online', waSettings, matchSmk)).toContain('Jenjang paket tes berbeda');

        // Forced manual mode triggers mismatch warning when jenjang differs
        const forcedMaWithMts = resolveWrittenTestTemplateForPendaftar(pMa, templates, {
            ...waSettings,
            autoMatchByJenjang: false,
            selectedTestId: 'tpl_mts',
        });
        expect(forcedMaWithMts.template?.id).toBe('tpl_mts');
        expect(forcedMaWithMts.isMismatch).toBe(true);

        // Per-test sent log isolation (plus legacy backward compatibility)
        const logs = {
            [getWrittenTestWaLogKey(1, 'tpl_mts')]: { mode: 'online' as const, sentAt: '2026-12-23T10:00:00.000Z', testId: 'tpl_mts' },
            '2': { mode: 'online' as const, sentAt: '2026-12-22T10:00:00.000Z', testId: 'tpl_ma' },
        };
        expect(getWrittenTestWaSentLog(logs, 1, 'tpl_mts')?.testId).toBe('tpl_mts');
        expect(getWrittenTestWaSentLog(logs, 1, 'tpl_ma')).toBeUndefined();
        expect(getWrittenTestWaSentLog(logs, 2, 'tpl_ma')?.testId).toBe('tpl_ma');
        expect(getWrittenTestWaSentLog(logs, 2, 'tpl_mts')).toBeUndefined();
    });

    it('matches test templates by jenjang + gelombang and flags gelombang mismatch clearly', () => {
        const tplMtsG1: PsbWrittenTestTemplate = { ...sampleTemplate, id: 'tpl_mts_g1', name: 'Tes MTs G1', targetJenjangId: 1, gelombang: 1 };
        const tplMtsG2: PsbWrittenTestTemplate = { ...sampleTemplate, id: 'tpl_mts_g2', name: 'Tes MTs G2', targetJenjangId: 1, gelombang: 2 };
        const tplMaAll: PsbWrittenTestTemplate = { ...sampleTemplate, id: 'tpl_ma_all', name: 'Tes MA Umum', targetJenjangId: 2 };
        const tplAllG2: PsbWrittenTestTemplate = { ...sampleTemplate, id: 'tpl_all_g2', name: 'Tes Umum G2', targetJenjangId: undefined, gelombang: 2 };
        const templates = [tplMtsG1, tplMtsG2, tplMaAll, tplAllG2];

        const waSettings = {
            mode: 'online' as const,
            autoMatchByJenjang: true,
            selectedTestId: 'tpl_mts_g1',
            onlineLinksByTestId: {
                tpl_mts_g1: 'https://mts-g1.id',
                tpl_mts_g2: 'https://mts-g2.id',
                tpl_ma_all: 'https://ma.id',
                tpl_all_g2: 'https://all-g2.id',
            },
        };

        const pMtsG2 = { id: 10, namaLengkap: 'Santri MTs G2', jenjangId: 1, gelombang: 2, tanggalLahir: '2012-01-01', nomorHpWali: '081234567890' } as unknown as Pendaftar;
        const m1 = resolveWrittenTestTemplateForPendaftar(pMtsG2, templates, waSettings, undefined, 1);
        expect(m1.template?.id).toBe('tpl_mts_g2');
        expect(m1.matchType).toBe('exact_jenjang_gelombang');
        expect(m1.isMismatch).toBe(false);
        expect(m1.isGelombangMismatch).toBe(false);

        const pMaG2 = { id: 11, namaLengkap: 'Santri MA G2', jenjangId: 2, gelombang: 2, tanggalLahir: '2009-01-01', nomorHpWali: '081234567891' } as unknown as Pendaftar;
        const m2 = resolveWrittenTestTemplateForPendaftar(pMaG2, templates, waSettings, undefined, 1);
        expect(m2.template?.id).toBe('tpl_ma_all');
        expect(m2.matchType).toBe('exact_jenjang');
        expect(m2.isGelombangMismatch).toBe(false);

        const pSmkG2 = { id: 12, namaLengkap: 'Santri SMK G2', jenjangId: 3, gelombang: 2, tanggalLahir: '2009-02-02', nomorHpWali: '081234567892' } as unknown as Pendaftar;
        const m3 = resolveWrittenTestTemplateForPendaftar(pSmkG2, templates, waSettings, undefined, 1);
        expect(m3.template?.id).toBe('tpl_all_g2');
        expect(m3.matchType).toBe('exact_gelombang');
        expect(m3.isGelombangMismatch).toBe(false);

        // Manual override with wrong wave triggers warning
        const forced = resolveWrittenTestTemplateForPendaftar(pMtsG2, templates, waSettings, 'tpl_mts_g1', 1);
        expect(forced.isGelombangMismatch).toBe(true);
        expect(getWrittenTestWaMissingWarnings(pMtsG2, 'online', waSettings, forced)).toContain('Gelombang paket tes berbeda');

        // Same jenjang but only different wave template exists -> picks it and flags gelombang mismatch
        const pMtsG3 = { id: 13, namaLengkap: 'Santri MTs G3', jenjangId: 1, gelombang: 3, tanggalLahir: '2012-03-03', nomorHpWali: '081234567893' } as unknown as Pendaftar;
        const m4 = resolveWrittenTestTemplateForPendaftar(pMtsG3, [tplMtsG1], waSettings, undefined, 1);
        expect(m4.template?.id).toBe('tpl_mts_g1');
        expect(m4.isGelombangMismatch).toBe(true);
        expect(getWrittenTestWaMissingWarnings(pMtsG3, 'online', waSettings, m4)).toContain('Gelombang paket tes berbeda');

        // Standalone HTML header displays Gelombang when configured
        const htmlG2 = buildWrittenTestStandaloneHtml({ template: tplMtsG2, config: sampleConfig, settings: sampleSettings });
        expect(htmlG2).toContain('Gelombang 2');
        const htmlAll = buildWrittenTestStandaloneHtml({ template: tplMaAll, config: sampleConfig, settings: sampleSettings });
        expect(htmlAll).not.toContain('• Gelombang ');
    });

    it('routes unkeyed MC and empty matching questions to manual grading and reports template key summary accurately', () => {
        const unkeyedMc: PsbWrittenTestTemplate['questions'][number] = {
            id: 'q_pg_nokey',
            type: 'multiple_choice',
            prompt: 'Pertanyaan PG tanpa kunci',
            points: 50,
            options: ['A', 'B', 'C'],
            correctOptionIndex: -1,
        };
        const keyedMc: PsbWrittenTestTemplate['questions'][number] = {
            id: 'q_pg_keyed',
            type: 'multiple_choice',
            prompt: 'Pertanyaan PG berkunci',
            points: 50,
            options: ['Salah', 'Benar'],
            correctOptionIndex: 1,
        };
        const emptyMatch: PsbWrittenTestTemplate['questions'][number] = {
            id: 'q_match_nokey',
            type: 'matching',
            prompt: 'Menjodohkan belum lengkap',
            points: 20,
            matchingPairs: [{ id: 'p1', left: 'Kiri', right: '' }],
        };

        expect(hasValidMultipleChoiceKey(unkeyedMc)).toBe(false);
        expect(hasValidMultipleChoiceKey({ ...unkeyedMc, correctOptionIndex: undefined })).toBe(false);
        expect(hasValidMultipleChoiceKey({ ...unkeyedMc, correctOptionIndex: 9 })).toBe(false);
        expect(hasValidMultipleChoiceKey(keyedMc)).toBe(true);
        expect(isWrittenTestQuestionAutoGraded(unkeyedMc)).toBe(false);
        expect(isWrittenTestQuestionAutoGraded(emptyMatch)).toBe(false);
        expect(isWrittenTestQuestionAutoGraded(keyedMc)).toBe(true);

        const allManualTpl: PsbWrittenTestTemplate = {
            ...sampleTemplate,
            id: 'tpl_manual',
            questions: [unkeyedMc, emptyMatch],
        };
        const manualSummary = getWrittenTestTemplateKeySummary(allManualTpl);
        expect(manualSummary.hasAnyAutoKey).toBe(false);
        expect(manualSummary.hasAnyManual).toBe(true);
        expect(manualSummary.manualCount).toBe(2);

        const manualPending = gradeWrittenTestSubmission(allManualTpl, { q_pg_nokey: '1' }, {}, 70);
        expect(manualPending.autoScoreMax).toBe(0);
        expect(manualPending.essayScoreMax).toBe(70);
        expect(manualPending.gradingStatus).toBe('menunggu_koreksi');
        expect(manualPending.passStatus).toBe('belum');
        expect(manualPending.breakdown[0].isAutoGraded).toBe(false);
        expect(manualPending.breakdown[0].needsManualScore).toBe(true);

        const manualDone = gradeWrittenTestSubmission(allManualTpl, { q_pg_nokey: '1' }, { q_pg_nokey: 50, q_match_nokey: 20 }, 70);
        expect(manualDone.finalScore).toBe(100);
        expect(manualDone.gradingStatus).toBe('selesai');
        expect(manualDone.passStatus).toBe('lulus');

        const mixedTpl: PsbWrittenTestTemplate = {
            ...sampleTemplate,
            id: 'tpl_mixed',
            questions: [keyedMc, unkeyedMc],
        };
        const mixedSummary = getWrittenTestTemplateKeySummary(mixedTpl);
        expect(mixedSummary.hasAnyAutoKey).toBe(true);
        expect(mixedSummary.hasAnyManual).toBe(true);
        expect(mixedSummary.autoKeyCount).toBe(1);
        expect(mixedSummary.manualCount).toBe(1);

        const mixedGrade = gradeWrittenTestSubmission(mixedTpl, { q_pg_keyed: '1', q_pg_nokey: '0' }, {}, 70);
        expect(mixedGrade.autoScoreEarned).toBe(50);
        expect(mixedGrade.autoScoreMax).toBe(50);
        expect(mixedGrade.gradingStatus).toBe('menunggu_koreksi');

        // Printable answer_key model must not fabricate a key on unkeyed MC
        const keyModel = buildWrittenTestPrintableModel(allManualTpl, { mode: 'answer_key', seed: 10 });
        const printedUnkeyed = keyModel.questions.find((q) => q.id === 'q_pg_nokey')!;
        expect(printedUnkeyed.correctLetter).toBeUndefined();
        expect(printedUnkeyed.options?.every((o) => !o.isCorrect)).toBe(true);
    });

    it('renders Arabic-Indic question numbers and Arabic option letters on Arabic tests while preserving canonical Latin keys', () => {
        expect(toArabicIndicNumber(1)).toBe('١');
        expect(toArabicIndicNumber(12)).toBe('١٢');
        expect(toArabicIndicNumber(305)).toBe('٣٠٥');
        expect(getArabicChoiceLetter(0)).toBe('أ');
        expect(getArabicChoiceLetter(1)).toBe('ب');
        expect(getArabicChoiceLetter(2)).toBe('ج');
        expect(getArabicChoiceLetter(3)).toBe('د');
        expect(formatQuestionNumber(5, true)).toBe('٥');
        expect(formatQuestionNumber(5, false)).toBe('5');
        expect(formatChoiceLetter(1, true)).toBe('ب');
        expect(formatChoiceLetter(1, false)).toBe('B');

        const arabicTpl: PsbWrittenTestTemplate = {
            ...sampleTemplate,
            id: 'tpl_arabic',
            name: 'Tes Bahasa Arab', // Indonesian title must not prevent Arabic auto-numbering
            questions: [
                {
                    id: 'q_ar1',
                    type: 'multiple_choice',
                    prompt: 'تنقسم قواعد اللغة العربية إلى نوعين هما:',
                    points: 50,
                    options: ['البلاغة والعروض', 'قواعد النحو وقواعد الصرف', 'الإملاء والخط', 'النثر والشعر'],
                    correctOptionIndex: 1,
                },
                {
                    id: 'q_ar2',
                    type: 'matching',
                    prompt: 'صل بين العمودين:',
                    points: 50,
                    matchingPairs: [
                        { id: 'p1', left: 'كتاب', right: 'كتب' },
                        { id: 'p2', left: 'قلم', right: 'أقلام' },
                    ],
                },
            ],
        };

        // Auto mode detects RTL Arabic questions
        const arKey = buildWrittenTestPrintableModel(arabicTpl, { mode: 'answer_key', seed: 777 });
        expect(arKey.useArabicNumbers).toBe(true);
        expect(arKey.questions[0].numberLabel).toBe('١');
        expect(arKey.questions[0].useArabicOptions).toBe(true);
        expect(arKey.questions[0].options?.map((o) => o.displayLetter)).toEqual(['أ', 'ب', 'ج', 'د']);
        expect(arKey.questions[0].correctDisplayLetter).toBeDefined();
        // Canonical Latin letter remains intact
        expect(arKey.questions[0].options?.map((o) => o.letter)).toEqual(['A', 'B', 'C', 'D']);
        const keyMatch = arKey.questions[1];
        expect(keyMatch.matchingLeft?.map((l) => l.indexLabel)).toEqual(['١', '٢']);
        expect(keyMatch.matchingRight?.map((r) => r.displayLetter)).toEqual(['أ', 'ب']);

        // Explicit Latin override
        const latinOverride = buildWrittenTestPrintableModel(arabicTpl, { mode: 'answer_key', numberingMode: 'latin', seed: 777 });
        expect(latinOverride.useArabicNumbers).toBe(false);
        expect(latinOverride.questions[0].numberLabel).toBe('1');
        expect(latinOverride.questions[0].options?.map((o) => o.displayLetter)).toEqual(['A', 'B', 'C', 'D']);

        // Mixed test: uniform Latin question numbers, Arabic option letters only on RTL question
        const mixedTpl: PsbWrittenTestTemplate = {
            ...sampleTemplate,
            id: 'tpl_mixed_lang',
            questions: [
                sampleTemplate.questions[0], // Indonesian MC
                sampleTemplate.questions[2], // Indonesian Essay
                arabicTpl.questions[0],      // Arabic MC
            ],
        };
        const mixedModel = buildWrittenTestPrintableModel(mixedTpl, { mode: 'participant', seed: 123 });
        expect(mixedModel.useArabicNumbers).toBe(false);
        expect(mixedModel.questions[0].useArabicOptions).toBe(false);
        expect(mixedModel.questions[0].options?.map((o) => o.displayLetter)).toEqual(['A', 'B', 'C', 'D']);
        expect(mixedModel.questions[2].numberLabel).toBe('3');
        expect(mixedModel.questions[2].useArabicOptions).toBe(true);
        expect(mixedModel.questions[2].options?.map((o) => o.displayLetter)).toEqual(['أ', 'ب', 'ج', 'د']);
    });

    it('grades multiple_select (partial credit & clamp) and true_false questions and routes unkeyed ones to manual', () => {
        const msKeyed: PsbWrittenTestTemplate['questions'][number] = {
            id: 'q_ms1',
            type: 'multiple_select',
            prompt: 'Pilih rukun Islam:',
            points: 40,
            options: ['Syahadat', 'Shalat', 'Iman kepada malaikat', 'Zakat', 'Ihsan'],
            correctOptionIndices: [0, 1, 3], // 3 keys
        };
        const msUnkeyed: PsbWrittenTestTemplate['questions'][number] = {
            id: 'q_ms_nokey',
            type: 'multiple_select',
            prompt: 'PG Kompleks tanpa kunci',
            points: 20,
            options: ['A', 'B'],
            correctOptionIndices: [],
        };
        const tfKeyed: PsbWrittenTestTemplate['questions'][number] = {
            id: 'q_tf1',
            type: 'true_false',
            prompt: 'Al-Quran diturunkan kepada Nabi Muhammad SAW.',
            points: 20,
            trueFalseAnswer: true,
        };
        const tfUnkeyed: PsbWrittenTestTemplate['questions'][number] = {
            id: 'q_tf_nokey',
            type: 'true_false',
            prompt: 'Benar/Salah tanpa kunci',
            points: 20,
        };

        expect(hasValidMultipleSelectKey(msKeyed)).toBe(true);
        expect(hasValidMultipleSelectKey(msUnkeyed)).toBe(false);
        expect(hasValidTrueFalseKey(tfKeyed)).toBe(true);
        expect(hasValidTrueFalseKey(tfUnkeyed)).toBe(false);
        expect(isWrittenTestQuestionAutoGraded(msKeyed)).toBe(true);
        expect(isWrittenTestQuestionAutoGraded(msUnkeyed)).toBe(false);
        expect(isWrittenTestQuestionAutoGraded(tfKeyed)).toBe(true);
        expect(isWrittenTestQuestionAutoGraded(tfUnkeyed)).toBe(false);
        expect(parseMultipleSelectAnswerIndices('3, 0, 1, 1')).toEqual([0, 1, 3]);

        const tpl: PsbWrittenTestTemplate = {
            ...sampleTemplate,
            id: 'tpl_sg',
            optionsColumns: 2,
            questions: [
                { ...msKeyed, section: 'Bagian A: PG Kompleks', stimulus: 'Bacalah materi berikut.' },
                msUnkeyed,
                { ...tfKeyed, imageDataUrl: 'https://example.com/q.png', imageCaption: 'Gambar 1' },
                tfUnkeyed,
            ],
        };

        // Partial credit: 2 hits (0,1), 1 wrong (2) -> (2 - 1) / 3 * 40 = 13.3
        const partial = gradeWrittenTestSubmission(tpl, { q_ms1: '0,1,2', q_tf1: 'true' }, {}, 70);
        expect(partial.autoScoreEarned).toBeCloseTo(33.3, 1);
        expect(partial.autoScoreMax).toBe(60);
        expect(partial.essayScoreMax).toBe(40);
        expect(partial.gradingStatus).toBe('menunggu_koreksi');

        // Over-selection wrong > hits -> clamped to 0
        const clamped = gradeWrittenTestSubmission(tpl, { q_ms1: '2,4', q_tf1: 'خطأ' }, { q_ms_nokey: 20, q_tf_nokey: 20 }, 70);
        expect(clamped.autoScoreEarned).toBe(0);
        expect(clamped.finalScore).toBe(40);
        expect(clamped.passStatus).toBe('tidak_lulus');

        // Exact match with Arabic true_false value
        const exact = gradeWrittenTestSubmission(tpl, { q_ms1: '0,1,3', q_tf1: 'صحيح' }, { q_ms_nokey: 20, q_tf_nokey: 20 }, 70);
        expect(exact.autoScoreEarned).toBe(60);
        expect(exact.finalScore).toBe(100);
        expect(exact.passStatus).toBe('lulus');

        // Standalone HTML must NOT leak correctOptionIndices or trueFalseAnswer, and script must be valid
        const html = buildWrittenTestStandaloneHtml({ template: tpl, config: sampleConfig, settings: sampleSettings });
        expect(html).not.toContain('correctOptionIndices');
        expect(html).not.toContain('trueFalseAnswer');
        expect(html).toContain('Bagian A: PG Kompleks');
        expect(html).toContain('Bacalah materi berikut.');
        expect(html).toContain('https://example.com/q.png');
        const inlineScripts = [...html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)]
            .map((m) => m[1])
            .filter((code) => code.trim().length > 0);
        for (const code of inlineScripts) {
            expect(() => new Function(code)).not.toThrow();
        }

        // Printable model preserves section/stimulus/image/optionsColumns and strips keys in participant mode
        const pModel = buildWrittenTestPrintableModel(tpl, { mode: 'participant', seed: 99 });
        expect(pModel.optionsColumns).toBe(2);
        expect(pModel.questions[0].section).toBe('Bagian A: PG Kompleks');
        expect(pModel.questions[0].stimulus).toBe('Bacalah materi berikut.');
        expect(pModel.questions[2].imageDataUrl).toBe('https://example.com/q.png');
        expect(pModel.questions[2].imageCaption).toBe('Gambar 1');
        expect(JSON.stringify(pModel)).not.toContain('trueFalseAnswer');
        expect(JSON.stringify(pModel)).not.toContain('correctLetters');

        const kModel = buildWrittenTestPrintableModel(tpl, { mode: 'answer_key', seed: 99 });
        expect(kModel.questions[0].correctLetters?.length).toBe(3);
        expect(kModel.questions[2].trueFalseAnswer).toBe(true);
    });
});
