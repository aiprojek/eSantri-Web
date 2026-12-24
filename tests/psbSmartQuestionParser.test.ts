import { describe, expect, it } from 'vitest';
import {
    convertSmartQuestionType,
    parseSmartQuestionsText,
    SMART_INPUT_SAMPLE_TEXT,
    splitSmartEssaySubItems,
    toWrittenTestQuestions,
} from '../components/psb/utils/psbSmartQuestionParser';

describe('psbSmartQuestionParser', () => {
    it('parses mixed Word-style sample text including PG, matching, essay w/ sub-items, and Arabic', () => {
        const parsed = parseSmartQuestionsText(SMART_INPUT_SAMPLE_TEXT);
        expect(parsed).toHaveLength(5);

        // 1. PG with inline *b. marker and (10 poin)
        expect(parsed[0].type).toBe('multiple_choice');
        expect(parsed[0].points).toBe(10);
        expect(parsed[0].options).toEqual(['Tiga', 'Lima', 'Enam', 'Tujuh']);
        expect(parsed[0].correctOptionIndex).toBe(1);
        expect(parsed[0].hasExplicitKey).toBe(true);
        expect(parsed[0].needsReview).toBe(false);

        // 2. PG with separate Kunci: C line
        expect(parsed[1].type).toBe('multiple_choice');
        expect(parsed[1].options).toHaveLength(4);
        expect(parsed[1].correctOptionIndex).toBe(2);
        expect(parsed[1].hasExplicitKey).toBe(true);

        // 3. Matching with -> separator
        expect(parsed[2].type).toBe('matching');
        expect(parsed[2].points).toBe(20);
        expect(parsed[2].matchingPairs).toHaveLength(3);
        expect(parsed[2].matchingPairs[0].left).toBe('Al-Quran');
        expect(parsed[2].matchingPairs[0].right).toBe('Nabi Muhammad SAW');

        // 4. Essay with sub-items a. Koperasi / b. Puskesmas must NOT become multiple_choice
        expect(parsed[3].type).toBe('essay');
        expect(parsed[3].points).toBe(20);
        expect(parsed[3].subItems).toHaveLength(2);
        expect(parsed[3].prompt).toContain('a. Koperasi');
        expect(parsed[3].prompt).toContain('b. Puskesmas');
        expect(parsed[3].essayKeyNote).toContain('Jelaskan pengertian singkat');

        // 5. Arabic essay with Jawaban: note
        expect(parsed[4].type).toBe('essay');
        expect(parsed[4].points).toBe(15);
        expect(parsed[4].prompt).toContain('مَا أَرْكَانُ الإِيمَانِ؟');
        expect(parsed[4].essayKeyNote).toContain('Iman kepada Allah');
    });

    it('detects essay with sub-items even WITHOUT section headers', () => {
        const raw = `1. jelaskan apa yang dimaksud istilah berikut:
a. Koperasi
b. Puskesmas`;
        const parsed = parseSmartQuestionsText(raw);
        expect(parsed).toHaveLength(1);
        expect(parsed[0].type).toBe('essay');
        expect(parsed[0].subItems.map((s) => s.text)).toEqual(['Koperasi', 'Puskesmas']);
        expect(parsed[0].prompt).toContain('a. Koperasi');
        expect(parsed[0].prompt).toContain('b. Puskesmas');
        expect(parsed[0].needsReview).toBe(true);
    });

    it('supports Word tab-separated matching tables and = / | separators', () => {
        const raw = `1. Pasangkan istilah berikut:
Al-Quran\tKitab umat Islam
Injil\tNabi Isa AS
Zabur | Nabi Daud AS`;
        const parsed = parseSmartQuestionsText(raw);
        expect(parsed).toHaveLength(1);
        expect(parsed[0].type).toBe('matching');
        expect(parsed[0].matchingPairs).toHaveLength(3);
        expect(parsed[0].matchingPairs[0].left).toBe('Al-Quran');
        expect(parsed[0].matchingPairs[0].right).toBe('Kitab umat Islam');
        expect(parsed[0].matchingPairs[2].left).toBe('Zabur');
        expect(parsed[0].matchingPairs[2].right).toBe('Nabi Daud AS');
    });

    it('converts losslessly between essay w/ sub-items and multiple choice and supports splitting sub-items', () => {
        const [essay] = parseSmartQuestionsText(`1. jelaskan apa yang dimaksud istilah berikut: (21 poin)
a. Koperasi
b. Puskesmas`);

        // Convert essay -> PG (sub-items become options)
        const asMc = convertSmartQuestionType(essay, 'multiple_choice');
        expect(asMc.type).toBe('multiple_choice');
        expect(asMc.options).toEqual(['Koperasi', 'Puskesmas']);
        expect(asMc.prompt).toBe('jelaskan apa yang dimaksud istilah berikut:');

        // Convert back PG -> essay (options return into prompt)
        const backToEssay = convertSmartQuestionType(asMc, 'essay');
        expect(backToEssay.type).toBe('essay');
        expect(backToEssay.prompt).toContain('a. Koperasi');
        expect(backToEssay.prompt).toContain('b. Puskesmas');

        // Split sub-items into separate essay questions dividing 21 points cleanly (11 + 10 = 21)
        const split = splitSmartEssaySubItems(essay);
        expect(split).toHaveLength(2);
        expect(split[0].prompt).toBe('jelaskan apa yang dimaksud istilah berikut: Koperasi');
        expect(split[1].prompt).toBe('jelaskan apa yang dimaksud istilah berikut: Puskesmas');
        expect(split[0].points + split[1].points).toBe(21);

        // Final conversion to PsbWrittenTestQuestion objects
        const out = toWrittenTestQuestions(split);
        expect(out).toHaveLength(2);
        expect(out[0].type).toBe('essay');
        expect(out[0].id).not.toBe(out[1].id);
    });

    it('does not misclassify a real 4-option PG without key marker as essay', () => {
        const raw = `1. Ibukota Indonesia adalah ...
a. Bandung
b. Jakarta
c. Surabaya
d. Medan`;
        const parsed = parseSmartQuestionsText(raw);
        expect(parsed).toHaveLength(1);
        expect(parsed[0].type).toBe('multiple_choice');
        expect(parsed[0].options).toHaveLength(4);
        expect(parsed[0].needsReview).toBe(true);
    });

    it('keeps fill-in-the-blank equations like 15 + 10 = ... as essay prompts', () => {
        const raw = `1. Berapa hasil dari 15 + 10 = ...
2. Hitung nilai 40 - 15 = ___`;
        const parsed = parseSmartQuestionsText(raw);
        expect(parsed).toHaveLength(2);
        expect(parsed[0].type).toBe('essay');
        expect(parsed[0].prompt).toContain('15 + 10 = ...');
        expect(parsed[1].type).toBe('essay');
        expect(parsed[1].prompt).toContain('40 - 15 = ___');
    });

    it('detects Arabic multiple-choice questions with Arabic-Indic digits, أ/ب/ج/د options, and topic dividers', () => {
        const raw = `\u200F١. تنقسم قواعد اللغة العربية إلى نوعين هما:
أ. البلاغة والعروض
*ب. قواعد النحو وقواعد الصرف
ج. الإملاء والخط
د. النثر والشعر

٢. أي من الكلمات الآتية تُعد من علامات الاسم؟
أ. اتصاله بتاء الفاعل
ب. اتصاله بياء المخاطبة
*ج. قبول التنوين ودخول (ال)
د. اتصاله بنون التوكيد

٨. في قولنا «لولا الطبيب ما شفي المريض»، الخبر هنا:
أ. مقدم جوازاً
*ب. محذوف تقديره (موجود)
ج. جملة فعلية
د. شبه جملة

ثانياً: النواسخ (كان وأخواتها، إن وأخواتها)

٩. الفعل الذي يفيد الاستمرار من أخوات كان هو:
أ. صار
ب. ليس
ج. مازال
د. أمسى
الإجابة: ج

٥٠. عند الإجابة بالإثبات على السؤال المنفي «ألم تفهم الدرس؟»، نقول:
*أ. بلى، فهمت الدرس
ب. نعم، فهمت الدرس
ج. لا، فهمت الدرس
د. أجل، لم أفهم الدرس`;

        const parsed = parseSmartQuestionsText(raw);
        expect(parsed).toHaveLength(5);

        for (const q of parsed) {
            expect(q.type).toBe('multiple_choice');
            expect(q.options).toHaveLength(4);
            expect(q.hasExplicitKey).toBe(true);
            expect(q.needsReview).toBe(false);
        }

        expect(parsed[0].correctOptionIndex).toBe(1); // *ب
        expect(parsed[0].options[1]).toBe('قواعد النحو وقواعد الصرف');
        expect(parsed[1].correctOptionIndex).toBe(2); // *ج
        expect(parsed[2].correctOptionIndex).toBe(1); // *ب
        expect(parsed[2].options[3]).toBe('شبه جملة'); // divider ثانياً must NOT bleed into option د
        expect(parsed[3].prompt).toBe('الفعل الذي يفيد الاستمرار من أخوات كان هو:');
        expect(parsed[3].correctOptionIndex).toBe(2); // الإجابة: ج
        expect(parsed[4].correctOptionIndex).toBe(0); // *أ
    });
});
