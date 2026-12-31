import { PsbWrittenTestMatchingPair, PsbWrittenTestQuestion, PsbWrittenTestQuestionType } from '../../../types';
import { getChoiceLetter } from './psbWrittenTestUtils';

export interface ParsedSmartSubItem {
    label: string;
    text: string;
}

export interface ParsedSmartQuestion {
    tempId: string;
    type: PsbWrittenTestQuestionType;
    prompt: string;
    stemPrompt: string;
    points: number;
    options: string[];
    correctOptionIndex: number;
    matchingPairs: PsbWrittenTestMatchingPair[];
    essayKeyNote: string;
    subItems: ParsedSmartSubItem[];
    rawLines: string[];
    detectedReason: string;
    needsReview: boolean;
    reviewHint?: string;
    hasExplicitKey: boolean;
}

export const SMART_INPUT_SAMPLE_TEXT = `I. Pilihan Ganda
1. Rukun Islam berjumlah ... (10 poin)
a. Tiga
*b. Lima
c. Enam
d. Tujuh

2. Siapakah nabi terakhir yang diutus Allah SWT?
A. Nabi Musa AS
B. Nabi Isa AS
C. Nabi Muhammad SAW
D. Nabi Ibrahim AS
Kunci: C

II. Menjodohkan
3. Jodohkan kitab suci dengan nabi penerimanya! (20 poin)
Al-Quran -> Nabi Muhammad SAW
Taurat -> Nabi Musa AS
Zabur -> Nabi Daud AS

III. Isian
4. Jelaskan apa yang dimaksud istilah berikut: (20 poin)
a. Koperasi
b. Puskesmas
Rubrik: Jelaskan pengertian singkat dan manfaat masing-masing lembaga.

5. مَا أَرْكَانُ الإِيمَانِ؟ (15 poin)
Jawaban: Iman kepada Allah, malaikat, kitab, rasul, hari akhir, dan qada/qadar.`;

const SECTION_HEADER_REGEX = /^(?:(?:bagian|romawi|soal|القسم|الجزء|المحور)\s+)?(?:[IVX]+|[A-E]|الأول|الاول|الثاني|الثالث|الرابع|الخامس|أولاً|أولا|ثانياً|ثانيا|ثالثاً|ثالثا)?\s*[\.\):\-]?\s*(pilihan\s+ganda|pilgan|pg|menjodohkan|pasangkan|matching|isian|uraian|essay|esai|اختيار\s+من\s+متعدد|الاختيار\s+من\s+متعدد|المزاوجة|مزاوجة|التوصيل|مقالي|الأسئلة\s+المقالية)\b.*$/i;
const ARABIC_TOPIC_DIVIDER_REGEX = /^(?:(?:أولاً|أولا|ثانياً|ثانيا|ثالثاً|ثالثا|رابعاً|رابعا|خامساً|خامسا|سادساً|سادسا|سابعاً|سابعا|ثامناً|ثامنا|تاسعاً|تاسعا|عاشراً|عاشرا)|(?:القسم|الجزء|المبحث|المحور|الفصل)\s+[^\n:]{1,30})\s*[:\-–]\s*.+$/;
const QUESTION_START_REGEX = /^(?:(?:no|soal|سؤال|السؤال)\.?\s*)?([0-9\u0660-\u0669\u06F0-\u06F9]{1,3})\s*[\.\)\-–]\s+(.+)$/i;
const OPTION_LINE_REGEX = /^(\*+|\[\s*[xX✓✔]\s*\]\s*|[✓✔]\s*)?\(?([A-Fa-fأإآابجدهو]ـ?)\)?\s*[\.\)\-–]\s+(.+)$/;
const KEY_LINE_REGEX = /^(kunci(?:\s+jawaban)?|jawaban(?:\s+benar)?|jwb|rubrik|pedoman(?:\s+penilaian)?|pembahasan|الإجابة(?:\s+الصحيحة)?|الاجابة(?:\s+الصحيحة)?|الجواب(?:\s+الصحيح)?|المفتاح)\s*[:=\-]\s*(.+)$/i;
const POINTS_REGEX = /(?:\(|\[|\b)(?:bobot\s+|skor\s*:?\s*)?(\d{1,3})\s*(?:poin|pts?|nilai|skor|درجة|درجات|نقطة|نقاط)(?:\)|\]|\b)/i;
const TRAILING_BRACKET_POINTS_REGEX = /\[\s*(\d{1,3})\s*\]\s*$/;
const KEY_MARKER_TRAILING_REGEX = /\s*(?:\(\s*(?:benar|kunci|jawaban\s+benar|betul|صحيح|الصحيح|إجابة\s+صحيحة)\s*\)|\[\s*(?:benar|kunci|x|✓|✔|صحيح)\s*\]|\*+|✓|✔)\s*$/i;
const KEY_MARKER_LEADING_REGEX = /^(?:\*+|\[\s*[xX✓✔]\s*\]|[✓✔])\s*/;

const ESSAY_CUE_REGEX = /\b(jelaskan|sebutkan|uraikan|artikan|terjemahkan|tuliskan|berikan\s+contoh|bandingkan|simpulkan|mengapa|bagaimana|apa\s+yang\s+dimaksud|apa\s+arti|apa\s+perbedaan|tentukan\s+makna|makna\s+istilah|istilah\s+berikut|hal\s+berikut|poin\s+berikut|jawablah|ceritakan|analisis|hitunglah)\b|مَا\s+مَعْنَى|اشْرَحْ|اذْكُرْ|تَرْجِمْ/i;
const PG_CUE_REGEX = /\b(adalah|kecuali|yang\s+benar|yang\s+tepat|yang\s+termasuk|yang\s+bukan|manakah|berikut\s+ini|di\s+bawah\s+ini|berapa|siapakah|dimanakah|kapankah)\b|\.{3,}|_{2,}/i;
const MATCHING_CUE_REGEX = /\b(jodohkan|pasangkan|cocokkan|hubungkan)\b/i;

const ARABIC_OPTION_MAP: Record<string, string> = {
    'أ': 'A',
    'إ': 'A',
    'آ': 'A',
    'ا': 'A',
    'ب': 'B',
    'ج': 'C',
    'د': 'D',
    'ه': 'E',
    'هـ': 'E',
    'و': 'F',
};

function normalizeDigits(str: string): string {
    return str
        .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
        .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

function normalizeOptionLabel(rawLabel: string): string {
    const cleaned = rawLabel.replace(/[\u0640]/g, (ch, _idx, src) => (src.startsWith('ه') ? ch : '')).trim();
    if (ARABIC_OPTION_MAP[cleaned]) return ARABIC_OPTION_MAP[cleaned];
    if (cleaned === 'هـ') return 'E';
    return cleaned.replace(/\u0640/g, '').toUpperCase();
}

function isArabicTopicDivider(line: string): boolean {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 90) return false;
    return ARABIC_TOPIC_DIVIDER_REGEX.test(trimmed);
}

function makeTempId(prefix: string, idx: number): string {
    return `${prefix}_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeRawText(raw: string): string {
    return String(raw || '')
        .replace(/^\uFEFF/, '')
        .replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069]/g, '')
        .replace(/\u00A0/g, ' ')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'");
}

function detectSectionHint(line: string): PsbWrittenTestQuestionType | null {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 80) return null;
    const digitNorm = normalizeDigits(trimmed);
    // Do not treat numbered questions with actual prompts as section headers.
    if (/^\d{1,3}[\.\)]\s+\S+/.test(digitNorm) && !/^(pilihan\s+ganda|menjodohkan|isian|uraian|essay|esai|اختيار\s+من\s+متعدد|مزاوجة|مقالي)/i.test(digitNorm.replace(/^\d{1,3}[\.\)]\s+/, ''))) {
        return null;
    }
    const match = trimmed.match(SECTION_HEADER_REGEX);
    if (!match) return null;
    const keyword = match[1].toLowerCase();
    if (keyword.includes('pil') || keyword === 'pg' || keyword.includes('اختيار')) return 'multiple_choice';
    if (keyword.includes('jodoh') || keyword.includes('pasang') || keyword.includes('match') || keyword.includes('مزاوج') || keyword.includes('توصيل')) return 'matching';
    return 'essay';
}

function parseMatchingPairLine(line: string): { left: string; right: string; separatorLabel: string } | null {
    const trimmed = line.trim();
    if (!trimmed) return null;

    // Strip optional leading bullet or number like "1. " or "١. " or "- " or "• "
    const cleaned = trimmed.replace(/^(?:[0-9\u0660-\u0669\u06F0-\u06F9]{1,2}[\.\)]\s*|[-•·*]\s+)/, '').trim();

    // Order from most explicit separators to least ambiguous
    const separators: Array<{ regex: RegExp; label: string }> = [
        { regex: /\t+/, label: 'Tab' },
        { regex: /\s*(?:↔|<->|<=>|⇒|→|->)\s*/, label: '→' },
        { regex: /\s*\|\s*/, label: '|' },
        { regex: /\s+=\s+/, label: '=' },
    ];

    for (const sep of separators) {
        const parts = cleaned.split(sep.regex);
        if (parts.length === 2) {
            const left = parts[0].trim();
            const right = parts[1].trim();
            if (sep.label === '=') {
                const looksLikeMathEq =
                    /[+\-*/^×÷√]/.test(left) ||
                    cleaned.includes('$') ||
                    (/^[0-9a-zA-Z().,\s]+$/.test(left) && /^[0-9.,\-+]+$/.test(right) && /\d/.test(left) && /\d/.test(right));
                if (looksLikeMathEq) continue;
            }
            // Guard against fill-in-the-blank / math equations ending with '?', '...', or '___'
            if (left && right && !/^[\?\._\s\-]+$/.test(right)) {
                return { left, right, separatorLabel: sep.label };
            }
        }
    }
    return null;
}

function extractPointsFromLine(line: string): { cleaned: string; points: number | null } {
    const digitNorm = normalizeDigits(line);
    const m = digitNorm.match(POINTS_REGEX);
    if (m) {
        const val = Number(m[1]);
        if (Number.isFinite(val) && val > 0 && val <= 500) {
            const idx = m.index ?? -1;
            const cleaned = idx >= 0
                ? (line.slice(0, idx) + line.slice(idx + m[0].length)).replace(/\s{2,}/g, ' ').trim()
                : line.trim();
            return { cleaned, points: val };
        }
    }
    const m2 = digitNorm.match(TRAILING_BRACKET_POINTS_REGEX);
    if (m2) {
        const val = Number(m2[1]);
        if (Number.isFinite(val) && val > 0 && val <= 500) {
            const idx = m2.index ?? -1;
            const cleaned = idx >= 0 ? line.slice(0, idx).trim() : line.trim();
            return { cleaned, points: val };
        }
    }
    return { cleaned: line, points: null };
}

function cleanOptionText(rawOpt: string): { text: string; isMarkedCorrect: boolean } {
    let text = rawOpt.trim();
    let isMarkedCorrect = false;
    if (KEY_MARKER_LEADING_REGEX.test(text)) {
        isMarkedCorrect = true;
        text = text.replace(KEY_MARKER_LEADING_REGEX, '').trim();
    }
    if (KEY_MARKER_TRAILING_REGEX.test(text)) {
        isMarkedCorrect = true;
        text = text.replace(KEY_MARKER_TRAILING_REGEX, '').trim();
    }
    return { text, isMarkedCorrect };
}

function formatSubItemsAsLines(subItems: ParsedSmartSubItem[]): string {
    return subItems.map((s) => `${s.label.toLowerCase()}. ${s.text}`).join('\n');
}

function defaultPointsForType(type: PsbWrittenTestQuestionType): number {
    if (type === 'multiple_choice') return 10;
    return 20;
}

interface RawBlock {
    lines: string[];
    sectionHint: PsbWrittenTestQuestionType | null;
}

function splitIntoQuestionBlocks(normalized: string): RawBlock[] {
    const rawLines = normalized.split('\n');
    const blocks: RawBlock[] = [];
    let currentSectionHint: PsbWrittenTestQuestionType | null = null;
    let currentLines: string[] = [];
    let sawNumberedStart = false;

    const flush = () => {
        const trimmedLines = currentLines.map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
        if (trimmedLines.length > 0) {
            blocks.push({ lines: trimmedLines, sectionHint: currentSectionHint });
        }
        currentLines = [];
    };

    for (const rawLine of rawLines) {
        const trimmed = rawLine.trim();
        if (!trimmed) {
            // Blank line splits unnumbered blocks when not using numbered format
            if (!sawNumberedStart && currentLines.length > 0) {
                flush();
            }
            continue;
        }

        const sectionHit = detectSectionHint(trimmed);
        if (sectionHit) {
            flush();
            currentSectionHint = sectionHit;
            continue;
        }

        if (isArabicTopicDivider(trimmed)) {
            flush();
            continue;
        }

        const isOptionLike = OPTION_LINE_REGEX.test(trimmed);
        const isKeyLike = KEY_LINE_REGEX.test(trimmed);
        const isMatchLike = parseMatchingPairLine(trimmed) !== null;
        const qStart = !isOptionLike && !isKeyLike ? trimmed.match(QUESTION_START_REGEX) : null;

        // If inside a matching block and line looks like "1. Al-Quran -> Nabi Muhammad", treat as matching row, not new question
        if (qStart && !isMatchLike) {
            // If current block already has text, flush before starting next question
            if (currentLines.length > 0) {
                flush();
            }
            sawNumberedStart = true;
            currentLines.push(qStart[2].trim());
            continue;
        }

        // If someone pastes a pure matching list directly under "II. Menjodohkan" or starts with numbered pair
        if (currentLines.length === 0 && isMatchLike && currentSectionHint === 'matching') {
            currentLines.push('Jodohkan pernyataan di sebelah kiri dengan pasangan yang tepat:');
        }

        currentLines.push(rawLine.trimEnd());
    }

    flush();
    return blocks;
}

export function parseSmartQuestionsText(rawText: string): ParsedSmartQuestion[] {
    const normalized = normalizeRawText(rawText);
    if (!normalized.trim()) return [];

    const blocks = splitIntoQuestionBlocks(normalized);
    const results: ParsedSmartQuestion[] = [];

    blocks.forEach((block, blockIdx) => {
        const stemLines: string[] = [];
        const subItems: ParsedSmartSubItem[] = [];
        const optionCorrectFlags: boolean[] = [];
        const matchingPairs: PsbWrittenTestMatchingPair[] = [];
        const matchingSeparators = new Set<string>();
        let extractedPoints: number | null = null;
        let keyLetterFromLine: string | null = null;
        const noteLines: string[] = [];

        for (let i = 0; i < block.lines.length; i++) {
            const rawLine = block.lines[i];
            const trimmed = rawLine.trim();
            if (!trimmed) continue;

            // 1. Key / Rubric / Answer note line
            const keyMatch = trimmed.match(KEY_LINE_REGEX);
            if (keyMatch) {
                const label = keyMatch[1].toLowerCase();
                const value = keyMatch[2].trim();
                const isSingleLetterKey = /^([A-Fa-fأإآابجدهو]ـ?)\.?$/.test(value);
                if (
                    isSingleLetterKey &&
                    (label.includes('kunci') ||
                        label.includes('jawaban') ||
                        label === 'jwb' ||
                        label.includes('إجاب') ||
                        label.includes('اجاب') ||
                        label.includes('جواب') ||
                        label.includes('مفتاح'))
                ) {
                    keyLetterFromLine = normalizeOptionLabel(value.replace(/\./g, ''));
                } else {
                    noteLines.push(value);
                }
                continue;
            }

            // 2. Matching pair line (Tab / → / -> / = / |)
            const pair = parseMatchingPairLine(rawLine);
            if (pair) {
                matchingSeparators.add(pair.separatorLabel);
                matchingPairs.push({
                    id: `p_${Date.now().toString(36)}_${blockIdx}_${matchingPairs.length}`,
                    left: pair.left,
                    right: pair.right,
                });
                continue;
            }

            // 3. Option / Sub-item line (a. / B) / *c. / أ. / *ب. / etc.)
            const optMatch = trimmed.match(OPTION_LINE_REGEX);
            if (optMatch) {
                const leadingMarker = Boolean(optMatch[1]);
                const letter = normalizeOptionLabel(optMatch[2]);
                const { text, isMarkedCorrect } = cleanOptionText(optMatch[3]);
                subItems.push({ label: letter, text });
                optionCorrectFlags.push(leadingMarker || isMarkedCorrect);
                continue;
            }

            // 4. Regular stem line (check inline point badge on stem lines)
            const { cleaned, points } = extractPointsFromLine(trimmed);
            if (points !== null && extractedPoints === null) {
                extractedPoints = points;
            }
            if (cleaned) {
                stemLines.push(cleaned);
            }
        }

        const stemPrompt = stemLines.join('\n').trim();
        const combinedCueText = `${stemPrompt}\n${noteLines.join(' ')}`;

        // Resolve explicit MC key index if present
        let explicitKeyIndex = optionCorrectFlags.findIndex(Boolean);
        if (explicitKeyIndex < 0 && keyLetterFromLine) {
            const foundIdx = subItems.findIndex((s) => s.label === keyLetterFromLine);
            if (foundIdx >= 0) explicitKeyIndex = foundIdx;
        }
        const hasExplicitKey = explicitKeyIndex >= 0;

        // Classify question type
        let type: PsbWrittenTestQuestionType = 'essay';
        let detectedReason = 'Soal uraian / tanpa pilihan ganda';
        let needsReview = false;
        let reviewHint: string | undefined;

        const hasMatchingCue = MATCHING_CUE_REGEX.test(stemPrompt);
        const hasEssayCue = ESSAY_CUE_REGEX.test(stemPrompt);
        const hasPgCue = PG_CUE_REGEX.test(stemPrompt);

        if (matchingPairs.length >= 2 || (matchingPairs.length >= 1 && (block.sectionHint === 'matching' || hasMatchingCue))) {
            type = 'matching';
            const sepText = Array.from(matchingSeparators).join(', ') || 'pemisah';
            detectedReason = `Ditemukan ${matchingPairs.length} pasangan (${sepText})`;
            if (matchingPairs.length < 2) {
                needsReview = true;
                reviewHint = 'Baru terdeteksi 1 pasangan. Tambahkan minimal 2 pasangan.';
            }
        } else if (subItems.length >= 2) {
            if (hasExplicitKey) {
                type = 'multiple_choice';
                detectedReason = `Pilihan Ganda (${subItems.length} opsi + kunci ${subItems[explicitKeyIndex].label})`;
            } else if (block.sectionHint === 'essay') {
                type = 'essay';
                detectedReason = `Isian dengan ${subItems.length} sub-poin (bagian Isian)`;
                needsReview = true;
                reviewHint = 'Sub-poin disimpan di dalam pertanyaan Isian. Klik Pecah Sub-soal bila ingin dinilai terpisah.';
            } else if (hasEssayCue) {
                type = 'essay';
                detectedReason = `Isian bersub-poin (${subItems.length} item + kata perintah uraian)`;
                needsReview = true;
                reviewHint = 'Terdeteksi sub-poin a/b pada soal uraian. Biarkan 1 soal atau klik Pecah Sub-soal.';
            } else if (block.sectionHint === 'multiple_choice') {
                type = 'multiple_choice';
                detectedReason = `Pilihan Ganda (${subItems.length} opsi, bagian PG)`;
                needsReview = true;
                reviewHint = 'Belum ada penanda kunci benar — sementara diset ke A.';
            } else if (subItems.length >= 4 || (subItems.length === 3 && hasPgCue && !stemPrompt.trim().endsWith(':'))) {
                type = 'multiple_choice';
                detectedReason = `Pilihan Ganda (${subItems.length} opsi terdeteksi)`;
                needsReview = true;
                reviewHint = 'Belum ada penanda kunci benar — sementara diset ke A.';
            } else if (stemPrompt.trim().endsWith(':') || subItems.length <= 3) {
                type = 'essay';
                detectedReason = `Isian bersub-poin (${subItems.length} item tanpa kunci PG)`;
                needsReview = true;
                reviewHint = 'Tanpa kunci benar & sub-poin singkat — dideteksi sebagai Isian. Ubah ke Pilihan Ganda bila perlu.';
            } else {
                type = 'multiple_choice';
                detectedReason = `Pilihan Ganda (${subItems.length} opsi terdeteksi)`;
                needsReview = true;
                reviewHint = 'Belum ada penanda kunci benar — sementara diset ke A.';
            }
        } else {
            // Fewer than 2 sub-items
            type = 'essay';
            if (subItems.length === 1) {
                stemLines.push(`${subItems[0].label.toLowerCase()}. ${subItems[0].text}`);
            }
            detectedReason = keyLetterFromLine || noteLines.length > 0
                ? 'Isian (dilengkapi catatan/kunci koreksi)'
                : 'Isian / Uraian';
            if (block.sectionHint === 'multiple_choice' && subItems.length < 2) {
                needsReview = true;
                reviewHint = 'Di bawah bagian Pilihan Ganda, namun opsi A/B belum terdeteksi.';
            }
        }

        // Preserve any single sub-item edge case and build final prompt
        const finalStem = stemLines.join('\n').trim() || (type === 'matching' ? 'Jodohkan pernyataan di sebelah kiri dengan pasangan yang tepat:' : combinedCueText.trim());
        const finalPrompt =
            type === 'essay' && subItems.length >= 2
                ? `${finalStem}\n${formatSubItemsAsLines(subItems)}`.trim()
                : finalStem;

        const essayKeyNote = [
            keyLetterFromLine && type === 'essay' ? keyLetterFromLine : '',
            ...noteLines,
        ]
            .filter(Boolean)
            .join('\n');

        results.push({
            tempId: makeTempId('smart', blockIdx),
            type,
            prompt: finalPrompt,
            stemPrompt: finalStem,
            points: extractedPoints ?? defaultPointsForType(type),
            options: subItems.map((s) => s.text),
            correctOptionIndex: explicitKeyIndex >= 0 ? explicitKeyIndex : 0,
            matchingPairs,
            essayKeyNote,
            subItems,
            rawLines: block.lines,
            detectedReason,
            needsReview,
            reviewHint,
            hasExplicitKey,
        });
    });

    return results;
}

export function convertSmartQuestionType(
    item: ParsedSmartQuestion,
    targetType: PsbWrittenTestQuestionType
): ParsedSmartQuestion {
    if (item.type === targetType) return item;

    if (targetType === 'multiple_choice') {
        const opts = item.options.length >= 2
            ? [...item.options]
            : item.subItems.length >= 2
            ? item.subItems.map((s) => s.text)
            : ['', '', '', ''];
        const stem = item.stemPrompt || item.prompt;
        return {
            ...item,
            type: 'multiple_choice',
            prompt: stem,
            options: opts,
            correctOptionIndex: Math.min(item.correctOptionIndex, Math.max(0, opts.length - 1)),
            detectedReason: 'Diubah manual ke Pilihan Ganda',
            needsReview: !item.hasExplicitKey && opts.length >= 2,
            reviewHint: item.hasExplicitKey ? undefined : 'Pastikan pilihan kunci jawaban benar sudah sesuai.',
        };
    }

    if (targetType === 'essay') {
        const reconstructedSubItems = item.subItems.length > 0
            ? item.subItems
            : item.options.map((text, idx) => ({ label: getChoiceLetter(idx), text }));
        const hasSubText = reconstructedSubItems.length >= 2;
        const stem = item.stemPrompt || item.prompt;
        const prompt = hasSubText
            ? `${stem}\n${formatSubItemsAsLines(reconstructedSubItems)}`.trim()
            : item.prompt;
        return {
            ...item,
            type: 'essay',
            prompt,
            subItems: reconstructedSubItems,
            detectedReason: hasSubText ? `Diubah manual ke Isian (${reconstructedSubItems.length} sub-poin)` : 'Diubah manual ke Isian',
            needsReview: false,
            reviewHint: undefined,
        };
    }

    // targetType === 'matching'
    let pairs = [...item.matchingPairs];
    if (pairs.length === 0) {
        for (const line of item.rawLines) {
            const pair = parseMatchingPairLine(line);
            if (pair) {
                pairs.push({
                    id: `p_${Date.now().toString(36)}_${pairs.length}`,
                    left: pair.left,
                    right: pair.right,
                });
            }
        }
    }
    if (pairs.length < 2) {
        const base = pairs.length;
        for (let i = base; i < 2; i++) {
            pairs.push({
                id: `p_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 5)}`,
                left: '',
                right: '',
            });
        }
    }
    return {
        ...item,
        type: 'matching',
        prompt: item.stemPrompt || 'Jodohkan pernyataan di sebelah kiri dengan pasangan yang tepat:',
        matchingPairs: pairs,
        detectedReason: 'Diubah manual ke Menjodohkan',
        needsReview: pairs.some((p) => !p.left.trim() || !p.right.trim()),
        reviewHint: pairs.some((p) => !p.left.trim() || !p.right.trim())
            ? 'Lengkapi pasangan kiri & kanan setelah diterapkan.'
            : undefined,
    };
}

export function splitSmartEssaySubItems(item: ParsedSmartQuestion): ParsedSmartQuestion[] {
    if (item.subItems.length < 2) return [item];

    const cleanStem = (item.stemPrompt || '').trim().replace(/[:;,.]\s*$/, '').trim();
    const totalPts = Math.max(item.subItems.length, Math.round(Number(item.points) || defaultPointsForType('essay')));
    const basePts = Math.floor(totalPts / item.subItems.length);
    const rem = totalPts - basePts * item.subItems.length;

    return item.subItems.map((sub, idx) => {
        const prompt = cleanStem ? `${cleanStem}: ${sub.text}` : sub.text;
        return {
            tempId: makeTempId('split', idx),
            type: 'essay',
            prompt,
            stemPrompt: prompt,
            points: Math.max(1, basePts + (idx < rem ? 1 : 0)),
            options: [],
            correctOptionIndex: 0,
            matchingPairs: [],
            essayKeyNote: idx === 0 ? item.essayKeyNote : '',
            subItems: [],
            rawLines: [prompt],
            detectedReason: `Pecahan sub-poin ${sub.label.toLowerCase()}`,
            needsReview: false,
            hasExplicitKey: false,
        };
    });
}

export function toWrittenTestQuestions(items: ParsedSmartQuestion[]): PsbWrittenTestQuestion[] {
    const stamp = Date.now();
    return items.map((item, idx) => {
        const id = `q_${stamp}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
        const points = Math.max(1, Math.round(Number(item.points) || defaultPointsForType(item.type)));

        if (item.type === 'multiple_choice') {
            const opts = item.options.length >= 2 ? item.options : ['', ''];
            return {
                id,
                type: 'multiple_choice',
                prompt: item.prompt.trim(),
                points,
                options: opts,
                correctOptionIndex: Math.max(0, Math.min(opts.length - 1, item.correctOptionIndex)),
            };
        }

        if (item.type === 'matching') {
            const pairs =
                item.matchingPairs.length >= 2
                    ? item.matchingPairs.map((p, pIdx) => ({
                          id: `p_${stamp}_${idx}_${pIdx}_${Math.random().toString(36).slice(2, 5)}`,
                          left: p.left,
                          right: p.right,
                      }))
                    : [
                          { id: `p_${stamp}_${idx}_0`, left: '', right: '' },
                          { id: `p_${stamp}_${idx}_1`, left: '', right: '' },
                      ];
            return {
                id,
                type: 'matching',
                prompt: item.prompt.trim() || 'Jodohkan pernyataan di sebelah kiri dengan pasangan yang tepat:',
                points,
                matchingPairs: pairs,
            };
        }

        return {
            id,
            type: 'essay',
            prompt: item.prompt.trim(),
            points,
            essayKeyNote: item.essayKeyNote.trim(),
        };
    });
}
