import {
    Pendaftar,
    PondokSettings,
    PsbCloudProvider,
    PsbConfig,
    PsbDesignStyle,
    PsbWrittenTestQuestion,
    PsbWrittenTestSubmission,
    PsbWrittenTestTemplate,
    PsbWrittenTestWaMode,
    PsbWrittenTestWaSettings,
} from '../../../types';
import { getStandaloneDocumentStylesSync } from '../../../utils/standaloneStyles';
import { buildPsbStandaloneCloudHelperJs, isSupabaseSecretKey } from '../../../services/psbCloudService';
import {
    cleanPhoneNumber,
    escapePsbHtml,
    formatPsbWaNumber,
    getPsbRegistrationNumber,
    matchesPsbTahunAjaran,
    parsePsbGelombangNumber,
    resolvePendaftarGelombang,
    resolvePendaftarTahunAjaran,
} from './psbUtils';
import { appendPsbWaFooter, formatIndonesianDateSafe, stripPsbWaFooter } from './psbExamCardUtils';
import { formatWrittenTestTextToSafeHtml, hasMathFormula, sanitizeQuestionImageUrl } from './psbQuestionFormat';

export const PSB_WRITTEN_TEST_RECORD_TYPE = 'written_test';
export const PSB_WRITTEN_TEST_SHEET_NAME = 'Hasil Tes PSB';

export function isWrittenTestSubmissionRow(row: unknown): boolean {
    if (!row || typeof row !== 'object') return false;
    const r = row as Record<string, any>;
    const recType = String(r.recordType || r.record_type || '').trim().toLowerCase();
    if (recType === PSB_WRITTEN_TEST_RECORD_TYPE) return true;
    const sheet = String(r.sheetName || r.sheet_name || '').trim().toLowerCase();
    return sheet.startsWith('hasil tes psb');
}

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_GLOBAL_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LATIN_GLOBAL_REGEX = /[A-Za-z]/g;

export function containsArabicText(val?: string | null): boolean {
    return ARABIC_CHAR_REGEX.test(String(val || ''));
}

export function getAutoTextDir(val?: string | null): 'rtl' | 'ltr' {
    const str = String(val || '');
    const arMatches = str.match(ARABIC_GLOBAL_REGEX);
    if (!arMatches || arMatches.length === 0) return 'ltr';
    const latinMatches = str.match(LATIN_GLOBAL_REGEX);
    const latinCount = latinMatches ? latinMatches.length : 0;
    return arMatches.length >= latinCount ? 'rtl' : 'ltr';
}

export function normalizeRegNo(val?: string | null): string {
    return String(val || '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '');
}

export function normalizeNameKey(val?: string | null): string {
    return String(val || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');
}

export function normalizePhoneDigits(val?: string | null): string {
    const digits = String(val || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('62')) return '0' + digits.slice(2);
    if (digits.startsWith('8')) return '0' + digits;
    return digits;
}

export function createDefaultWrittenTestTemplate(
    tahunAjaranAktif?: string,
    targetJenjangId?: number,
    gelombang?: number
): PsbWrittenTestTemplate {
    const cleanGelombang =
        gelombang != null && Number.isFinite(Number(gelombang)) && Number(gelombang) >= 1
            ? parsePsbGelombangNumber(gelombang, 1)
            : undefined;
    return {
        id: `test_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: 'Tes Tulis Seleksi Masuk',
        tahunAjaranAktif: tahunAjaranAktif || '',
        gelombang: cleanGelombang,
        targetJenjangId: targetJenjangId || undefined,
        designStyle: 'modern',
        instructions:
            'Bacalah Basmalah sebelum mengerjakan. Isi identitas peserta sesuai data pendaftaran PSB. Jawab seluruh pertanyaan dengan teliti dan jujur.',
        durationMinutes: 0,
        shuffleQuestions: false,
        shuffleOptions: false,
        passingScore: 70,
        targetScoreField: 'akademik',
        submissionMethod: 'google_sheet',
        questions: [],
    };
}

export function matchWrittenTestToPendaftar(
    submission: Pick<PsbWrittenTestSubmission, 'nomorRegistrasi' | 'namaLengkap' | 'tanggalLahir' | 'noHp' | 'tahunAjaran'>,
    pendaftarList: Pendaftar[],
    activeYear?: string
): { pendaftar: Pendaftar | null; matchReason: 'reg_no' | 'name_dob' | 'name_phone' | 'name_unique' | 'none' } {
    const targetYear = String(submission.tahunAjaran || activeYear || '').trim();
    const candidates = targetYear
        ? pendaftarList.filter((p) => matchesPsbTahunAjaran(p, targetYear, activeYear || targetYear))
        : pendaftarList;

    const regKey = normalizeRegNo(submission.nomorRegistrasi);
    if (regKey) {
        const exactReg = candidates.find((p) => normalizeRegNo(p.nomorRegistrasi) === regKey);
        if (exactReg) return { pendaftar: exactReg, matchReason: 'reg_no' };
    }

    const nameKey = normalizeNameKey(submission.namaLengkap);
    if (!nameKey) return { pendaftar: null, matchReason: 'none' };

    const sameName = candidates.filter((p) => normalizeNameKey(p.namaLengkap) === nameKey);
    const dobKey = String(submission.tanggalLahir || '').trim().slice(0, 10);
    if (dobKey && sameName.length > 0) {
        const matchDob = sameName.find((p) => String(p.tanggalLahir || '').trim().slice(0, 10) === dobKey);
        if (matchDob) return { pendaftar: matchDob, matchReason: 'name_dob' };
    }

    const phoneKey = normalizePhoneDigits(submission.noHp);
    if (phoneKey && sameName.length > 0) {
        const matchPhone = sameName.find((p) => {
            const pPhones = [p.telepon, p.nomorHpWali, p.teleponWali, p.teleponAyah, p.teleponIbu]
                .map(normalizePhoneDigits)
                .filter(Boolean);
            return pPhones.includes(phoneKey);
        });
        if (matchPhone) return { pendaftar: matchPhone, matchReason: 'name_phone' };
    }

    if (sameName.length === 1) {
        return { pendaftar: sameName[0], matchReason: 'name_unique' };
    }

    return { pendaftar: null, matchReason: 'none' };
}

export interface WrittenTestQuestionBreakdown {
    questionId: string;
    type: PsbWrittenTestQuestion['type'];
    earned: number;
    max: number;
    isAutoGraded: boolean;
    isCorrect?: boolean;
    needsManualScore: boolean;
    matchedPairsCount?: number;
    totalPairsCount?: number;
}

export interface WrittenTestGradeResult {
    autoScoreEarned: number;
    autoScoreMax: number;
    essayScoreEarned: number;
    essayScoreMax: number;
    totalEarned: number;
    totalMax: number;
    finalScore: number;
    gradingStatus: 'selesai' | 'menunggu_koreksi';
    passStatus: 'belum' | 'lulus' | 'tidak_lulus';
    breakdown: WrittenTestQuestionBreakdown[];
}

export function hasValidMultipleChoiceKey(
    q: Pick<PsbWrittenTestQuestion, 'type' | 'correctOptionIndex' | 'options'>
): boolean {
    if (q.type !== 'multiple_choice') return false;
    const idx = q.correctOptionIndex;
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0) return false;
    return !q.options || idx < q.options.length;
}

export function getNormalizedMultipleSelectKeys(
    q: Pick<PsbWrittenTestQuestion, 'type' | 'correctOptionIndices' | 'options'>
): number[] {
    if (q.type !== 'multiple_select' || !Array.isArray(q.correctOptionIndices)) return [];
    const maxLen = q.options ? q.options.length : Infinity;
    const unique = new Set<number>();
    for (const raw of q.correctOptionIndices) {
        if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw < maxLen) {
            unique.add(raw);
        }
    }
    return Array.from(unique).sort((a, b) => a - b);
}

export function hasValidMultipleSelectKey(
    q: Pick<PsbWrittenTestQuestion, 'type' | 'correctOptionIndices' | 'options'>
): boolean {
    return getNormalizedMultipleSelectKeys(q).length > 0;
}

export function hasValidTrueFalseKey(
    q: Pick<PsbWrittenTestQuestion, 'type' | 'trueFalseAnswer'>
): boolean {
    return q.type === 'true_false' && typeof q.trueFalseAnswer === 'boolean';
}

export function parseMultipleSelectAnswerIndices(raw: unknown): number[] {
    if (typeof raw !== 'string' || !raw.trim()) return [];
    const unique = new Set<number>();
    for (const part of raw.split(',')) {
        const t = part.trim();
        if (/^\d+$/.test(t)) {
            unique.add(Number(t));
        }
    }
    return Array.from(unique).sort((a, b) => a - b);
}

export function isWrittenTestQuestionAutoGraded(q: PsbWrittenTestQuestion): boolean {
    if (q.type === 'multiple_choice') {
        return hasValidMultipleChoiceKey(q);
    }
    if (q.type === 'multiple_select') {
        return hasValidMultipleSelectKey(q);
    }
    if (q.type === 'true_false') {
        return hasValidTrueFalseKey(q);
    }
    if (q.type === 'matching') {
        return (q.matchingPairs || []).some((pair) => pair.left.trim() && pair.right.trim());
    }
    return false;
}

export function getWrittenTestTemplateKeySummary(template?: PsbWrittenTestTemplate): {
    totalQuestions: number;
    autoKeyCount: number;
    manualCount: number;
    hasAnyAutoKey: boolean;
    hasAnyManual: boolean;
    hasEssayKeyNote: boolean;
    hasAnyKeyOrNote: boolean;
} {
    const questions = template?.questions || [];
    let autoKeyCount = 0;
    let manualCount = 0;
    let hasEssayKeyNote = false;
    for (const q of questions) {
        if (isWrittenTestQuestionAutoGraded(q)) {
            autoKeyCount += 1;
        } else {
            manualCount += 1;
        }
        if (q.type === 'essay' && Boolean(q.essayKeyNote?.trim())) {
            hasEssayKeyNote = true;
        }
    }
    return {
        totalQuestions: questions.length,
        autoKeyCount,
        manualCount,
        hasAnyAutoKey: autoKeyCount > 0,
        hasAnyManual: manualCount > 0,
        hasEssayKeyNote,
        hasAnyKeyOrNote: autoKeyCount > 0 || hasEssayKeyNote,
    };
}

export function gradeWrittenTestSubmission(
    template: PsbWrittenTestTemplate | undefined,
    answers: Record<string, string | Record<string, string>>,
    essayScores: Record<string, number>,
    passingScore: number = 70,
    manualOverrideScore?: number
): WrittenTestGradeResult {
    if (manualOverrideScore !== undefined && manualOverrideScore !== null && Number.isFinite(Number(manualOverrideScore))) {
        const clamped = Math.max(0, Math.min(100, Math.round(Number(manualOverrideScore) * 10) / 10));
        return {
            autoScoreEarned: 0,
            autoScoreMax: 0,
            essayScoreEarned: clamped,
            essayScoreMax: 100,
            totalEarned: clamped,
            totalMax: 100,
            finalScore: clamped,
            gradingStatus: 'selesai',
            passStatus: clamped >= passingScore ? 'lulus' : 'tidak_lulus',
            breakdown: [],
        };
    }

    const questions = template?.questions || [];
    let autoScoreEarned = 0;
    let autoScoreMax = 0;
    let essayScoreEarned = 0;
    let essayScoreMax = 0;
    let hasUngradedEssay = false;
    const breakdown: WrittenTestQuestionBreakdown[] = [];

    for (const q of questions) {
        const pts = Math.max(0, Number(q.points) || 0);
        const rawAns = answers[q.id];

        if (q.type === 'multiple_choice') {
            if (!hasValidMultipleChoiceKey(q)) {
                // No answer key configured: route to manual grading instead of scoring 0.
                essayScoreMax += pts;
                const rawAward = essayScores[q.id];
                const hasScore = rawAward !== undefined && rawAward !== null && Number.isFinite(Number(rawAward));
                const earned = hasScore ? Math.max(0, Math.min(pts, Number(rawAward))) : 0;
                if (!hasScore) {
                    hasUngradedEssay = true;
                }
                essayScoreEarned += earned;
                breakdown.push({
                    questionId: q.id,
                    type: q.type,
                    earned,
                    max: pts,
                    isAutoGraded: false,
                    needsManualScore: !hasScore,
                });
            } else {
                autoScoreMax += pts;
                const correctIdx = q.correctOptionIndex as number;
                let isCorrect = false;
                if (typeof rawAns === 'string' && rawAns.trim() !== '') {
                    const asNum = Number(rawAns);
                    if (Number.isInteger(asNum) && String(asNum) === rawAns.trim()) {
                        isCorrect = asNum === correctIdx;
                    } else if (q.options && q.options[correctIdx] !== undefined) {
                        isCorrect = rawAns.trim().toLowerCase() === q.options[correctIdx].trim().toLowerCase();
                    }
                }
                const earned = isCorrect ? pts : 0;
                autoScoreEarned += earned;
                breakdown.push({
                    questionId: q.id,
                    type: q.type,
                    earned,
                    max: pts,
                    isAutoGraded: true,
                    isCorrect,
                    needsManualScore: false,
                });
            }
        } else if (q.type === 'multiple_select') {
            const keys = getNormalizedMultipleSelectKeys(q);
            if (keys.length === 0) {
                essayScoreMax += pts;
                const rawAward = essayScores[q.id];
                const hasScore = rawAward !== undefined && rawAward !== null && Number.isFinite(Number(rawAward));
                const earned = hasScore ? Math.max(0, Math.min(pts, Number(rawAward))) : 0;
                if (!hasScore) hasUngradedEssay = true;
                essayScoreEarned += earned;
                breakdown.push({
                    questionId: q.id,
                    type: q.type,
                    earned,
                    max: pts,
                    isAutoGraded: false,
                    needsManualScore: !hasScore,
                });
            } else {
                autoScoreMax += pts;
                const picked = parseMultipleSelectAnswerIndices(rawAns);
                const keySet = new Set(keys);
                let hits = 0;
                let wrongs = 0;
                for (const idx of picked) {
                    if (keySet.has(idx)) hits++;
                    else wrongs++;
                }
                const ratio = Math.max(0, (hits - wrongs) / keys.length);
                const earned = Math.round(pts * ratio * 100) / 100;
                autoScoreEarned += earned;
                breakdown.push({
                    questionId: q.id,
                    type: q.type,
                    earned,
                    max: pts,
                    isAutoGraded: true,
                    isCorrect: hits === keys.length && wrongs === 0,
                    needsManualScore: false,
                });
            }
        } else if (q.type === 'true_false') {
            if (!hasValidTrueFalseKey(q)) {
                essayScoreMax += pts;
                const rawAward = essayScores[q.id];
                const hasScore = rawAward !== undefined && rawAward !== null && Number.isFinite(Number(rawAward));
                const earned = hasScore ? Math.max(0, Math.min(pts, Number(rawAward))) : 0;
                if (!hasScore) hasUngradedEssay = true;
                essayScoreEarned += earned;
                breakdown.push({
                    questionId: q.id,
                    type: q.type,
                    earned,
                    max: pts,
                    isAutoGraded: false,
                    needsManualScore: !hasScore,
                });
            } else {
                autoScoreMax += pts;
                const norm = typeof rawAns === 'string' ? rawAns.trim().toLowerCase() : '';
                const pickedBool =
                    norm === 'true' || norm === 'benar' || norm === '1' || norm === 'صحيح'
                        ? true
                        : norm === 'false' || norm === 'salah' || norm === '0' || norm === 'خطأ'
                        ? false
                        : undefined;
                const isCorrect = pickedBool !== undefined && pickedBool === q.trueFalseAnswer;
                const earned = isCorrect ? pts : 0;
                autoScoreEarned += earned;
                breakdown.push({
                    questionId: q.id,
                    type: q.type,
                    earned,
                    max: pts,
                    isAutoGraded: true,
                    isCorrect,
                    needsManualScore: false,
                });
            }
        } else if (q.type === 'matching') {
            const pairs = (q.matchingPairs || []).filter((pair) => pair.left.trim() && pair.right.trim());
            const totalPairs = pairs.length;
            if (totalPairs === 0) {
                // No valid matching key pairs configured: route to manual grading.
                essayScoreMax += pts;
                const rawAward = essayScores[q.id];
                const hasScore = rawAward !== undefined && rawAward !== null && Number.isFinite(Number(rawAward));
                const earned = hasScore ? Math.max(0, Math.min(pts, Number(rawAward))) : 0;
                if (!hasScore) {
                    hasUngradedEssay = true;
                }
                essayScoreEarned += earned;
                breakdown.push({
                    questionId: q.id,
                    type: q.type,
                    earned,
                    max: pts,
                    isAutoGraded: false,
                    needsManualScore: !hasScore,
                    matchedPairsCount: 0,
                    totalPairsCount: 0,
                });
            } else {
                autoScoreMax += pts;
                let matchedCount = 0;
                if (rawAns && typeof rawAns === 'object' && !Array.isArray(rawAns)) {
                    for (const pair of pairs) {
                        const chosen = String((rawAns as Record<string, string>)[pair.id] || '').trim().toLowerCase();
                        if (chosen && chosen === pair.right.trim().toLowerCase()) {
                            matchedCount++;
                        }
                    }
                }
                const earned = Math.round((pts * (matchedCount / totalPairs)) * 100) / 100;
                autoScoreEarned += earned;
                breakdown.push({
                    questionId: q.id,
                    type: q.type,
                    earned,
                    max: pts,
                    isAutoGraded: true,
                    isCorrect: matchedCount === totalPairs,
                    needsManualScore: false,
                    matchedPairsCount: matchedCount,
                    totalPairsCount: totalPairs,
                });
            }
        } else {
            // essay (manual correction)
            essayScoreMax += pts;
            const rawAward = essayScores[q.id];
            const hasScore = rawAward !== undefined && rawAward !== null && Number.isFinite(Number(rawAward));
            const earned = hasScore ? Math.max(0, Math.min(pts, Number(rawAward))) : 0;
            if (!hasScore) {
                hasUngradedEssay = true;
            }
            essayScoreEarned += earned;
            breakdown.push({
                questionId: q.id,
                type: q.type,
                earned,
                max: pts,
                isAutoGraded: false,
                needsManualScore: !hasScore,
            });
        }
    }

    const totalEarned = Math.round((autoScoreEarned + essayScoreEarned) * 100) / 100;
    const totalMax = Math.round((autoScoreMax + essayScoreMax) * 100) / 100;
    const finalScore = totalMax > 0 ? Math.round(((totalEarned / totalMax) * 100) * 10) / 10 : 0;
    const gradingStatus: 'selesai' | 'menunggu_koreksi' = hasUngradedEssay ? 'menunggu_koreksi' : 'selesai';
    const passStatus: 'belum' | 'lulus' | 'tidak_lulus' =
        gradingStatus === 'menunggu_koreksi'
            ? 'belum'
            : finalScore >= passingScore
            ? 'lulus'
            : 'tidak_lulus';

    return {
        autoScoreEarned: Math.round(autoScoreEarned * 100) / 100,
        autoScoreMax: Math.round(autoScoreMax * 100) / 100,
        essayScoreEarned: Math.round(essayScoreEarned * 100) / 100,
        essayScoreMax: Math.round(essayScoreMax * 100) / 100,
        totalEarned,
        totalMax,
        finalScore,
        gradingStatus,
        passStatus,
        breakdown,
    };
}

export function deriveWrittenTestSubmissionId(raw: Record<string, any>): string {
    const existing = String(raw.id || raw.submissionId || '').trim();
    if (existing) return existing;
    const submittedStamp = String(raw.submittedAt || raw.Timestamp || '').trim();
    const seed = [
        raw.testId || 'test',
        normalizeRegNo(raw.nomorRegistrasi) || normalizeNameKey(raw.namaLengkap) || 'anon',
        submittedStamp || 'no_ts',
    ].join('|');
    let hash = 2166136261;
    for (let i = 0; i < seed.length; i++) {
        hash ^= seed.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    const base = `wt_${(hash >>> 0).toString(36)}`;
    // Keep ID deterministic when submittedAt/Timestamp is present so cloud re-pulls update instead of duplicating.
    return submittedStamp ? base : `${base}_${Date.now().toString(36)}`;
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeParsedAnswersObject(input: Record<string, unknown>): Record<string, string | Record<string, string>> {
    const clean: Record<string, string | Record<string, string>> = Object.create(null);
    for (const [k, v] of Object.entries(input)) {
        if (UNSAFE_OBJECT_KEYS.has(k)) continue;
        if (typeof v === 'string') {
            clean[k] = v;
        } else if (v && typeof v === 'object' && !Array.isArray(v)) {
            const nested: Record<string, string> = Object.create(null);
            for (const [nk, nv] of Object.entries(v as Record<string, unknown>)) {
                if (UNSAFE_OBJECT_KEYS.has(nk)) continue;
                if (typeof nv === 'string') nested[nk] = nv;
            }
            clean[k] = nested;
        }
    }
    return { ...clean };
}

export function parseWrittenTestAnswers(rawAnswers: unknown): Record<string, string | Record<string, string>> {
    if (!rawAnswers) return {};
    if (typeof rawAnswers === 'string') {
        try {
            const parsed = JSON.parse(rawAnswers);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return sanitizeParsedAnswersObject(parsed as Record<string, unknown>);
            }
        } catch {
            return {};
        }
    }
    if (typeof rawAnswers === 'object' && !Array.isArray(rawAnswers)) {
        return sanitizeParsedAnswersObject(rawAnswers as Record<string, unknown>);
    }
    return {};
}

export function parseWrittenTestWaBackup(text: string): Record<string, any> | null {
    const match = String(text || '').match(/PSB_TEST_START([\s\S]*?)PSB_TEST_END/);
    if (!match || !match[1]) return null;
    try {
        const parsed = JSON.parse(match[1].trim());
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

export function buildWrittenTestStandaloneHtml(options: {
    template: PsbWrittenTestTemplate;
    config: PsbConfig;
    settings: PondokSettings;
}): string {
    const { template, config, settings } = options;
    const style: PsbDesignStyle = template.designStyle || 'modern';
    const submissionMethod = template.submissionMethod || 'google_sheet';
    const backendProvider: PsbCloudProvider = config.backendProvider || 'gas';
    const rawEndpoint = (config.googleScriptUrl || '').trim();
    const obfuscatedEndpoint = rawEndpoint
        ? btoa(encodeURIComponent(rawEndpoint)).split('').reverse().join('')
        : '';
    const endpointExpr = `_dParam(${JSON.stringify(obfuscatedEndpoint)})`;
    const adminPhone = formatPsbWaNumber(config.nomorHpAdmin || settings.telepon || '');
    const safePonpesName = escapePsbHtml(settings.namaPonpes || 'Pondok Pesantren');
    const safeTestName = escapePsbHtml(template.name || 'Tes Tulis Seleksi Masuk');
    const safeInstructions = formatWrittenTestTextToSafeHtml(template.instructions || '');
    const targetJenjang = settings.jenjang.find((j) => j.id === template.targetJenjangId);
    const jenjangName = targetJenjang ? targetJenjang.nama : 'Semua Jenjang';
    const tahunAjaran = template.tahunAjaranAktif || config.tahunAjaranAktif || '';
    const gelombangNum =
        template.gelombang != null && Number.isFinite(Number(template.gelombang)) && Number(template.gelombang) >= 1
            ? parsePsbGelombangNumber(template.gelombang, 1)
            : undefined;
    const durationMinutes = Math.max(0, Number(template.durationMinutes) || 0);
    const activeStartDate = (template.activeStartDate || '').trim();
    const activeStartTime = (template.activeStartTime || '09:00').trim();
    const activeEndDate = (template.activeEndDate || '').trim();
    const activeEndTime = (template.activeEndTime || '13:00').trim();
    const hasValidWindowDates = Boolean(template.activeWindowEnabled && activeStartDate && activeEndDate);
    const antiLeaveEnabled = Boolean(template.antiLeaveEnabled);
    const antiLeaveMaxWarnings = Math.max(0, Math.min(10, Math.floor(Number(template.antiLeaveMaxWarnings ?? 1))));

    const formatDmyLabel = (isoDate: string): string => {
        const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDate;
    };
    const scheduleLabelStart = hasValidWindowDates ? `${formatDmyLabel(activeStartDate)} pukul ${activeStartTime}` : '';
    const scheduleLabelEnd = hasValidWindowDates ? `${formatDmyLabel(activeEndDate)} pukul ${activeEndTime}` : '';

    const onlineRules: string[] = [];
    if (hasValidWindowDates) {
        onlineRules.push(`Jadwal ujian hanya terbuka pada <strong>${escapePsbHtml(scheduleLabelStart)}</strong> s.d. <strong>${escapePsbHtml(scheduleLabelEnd)}</strong> (mengikuti waktu perangkat). Saat jam tutup tiba, jawaban yang sudah terisi otomatis dikirim.`);
    }
    if (durationMinutes > 0) {
        onlineRules.push(`Durasi pengerjaan adalah <strong>${durationMinutes} menit</strong>. Jika waktu habis, aplikasi akan <strong>otomatis mengirim jawaban seadanya</strong> ke server.`);
    }
    if (antiLeaveEnabled) {
        if (antiLeaveMaxWarnings === 0) {
            onlineRules.push(`Dilarang berpindah tab, meminimalkan layar, atau menutup halaman soal. Pada percobaan pertama meninggalkan halaman, <strong>jawaban seadanya langsung dikirim otomatis</strong> ke server.`);
        } else {
            onlineRules.push(`Dilarang berpindah tab, meminimalkan layar, atau menutup halaman soal. Anda memiliki toleransi <strong>${antiLeaveMaxWarnings}× peringatan</strong>; pelanggaran berikutnya akan <strong>otomatis mengirim jawaban seadanya</strong> ke server.`);
        }
    }

    // CRITICAL SECURITY: Strip correctOptionIndex, correctOptionIndices, trueFalseAnswer,
    // essayKeyNote, and canonical matching answer pairs! Only send safe question payloads.
    const safeQuestions = (template.questions || []).map((q) => {
        const shared: Record<string, unknown> = {
            id: q.id,
            type: q.type,
            prompt: q.prompt,
            points: q.points,
        };
        if (q.section?.trim()) shared.section = q.section.trim();
        if (q.stimulus?.trim()) shared.stimulus = q.stimulus.trim();
        const safeImg = sanitizeQuestionImageUrl(q.imageDataUrl);
        if (safeImg) {
            shared.imageDataUrl = safeImg;
            if (q.imageCaption?.trim()) shared.imageCaption = q.imageCaption.trim();
        }
        if (q.type === 'multiple_choice' || q.type === 'multiple_select') {
            return {
                ...shared,
                options: (q.options || []).map((label, idx) => ({ idx: String(idx), label })),
            };
        }
        if (q.type === 'matching') {
            const pairs = (q.matchingPairs || []).filter((p) => p.left.trim() && p.right.trim());
            const rightPool = pairs.map((p) => p.right);
            return {
                ...shared,
                leftItems: pairs.map((p) => ({ pairId: p.id, left: p.left })),
                rightPool,
            };
        }
        if (q.type === 'essay' && typeof q.essayLines === 'number' && q.essayLines > 0) {
            shared.essayLines = Math.min(15, Math.max(2, Math.floor(q.essayLines)));
        }
        return shared;
    });

    const usesMath =
        hasMathFormula(template.instructions) ||
        (template.questions || []).some(
            (q) =>
                hasMathFormula(q.prompt) ||
                hasMathFormula(q.stimulus) ||
                (q.options || []).some((o) => hasMathFormula(o)) ||
                (q.matchingPairs || []).some((p) => hasMathFormula(p.left) || hasMathFormula(p.right))
        );

    const e2eeActive = Boolean(
        settings.e2eeConfig?.enabled &&
            settings.e2eeConfig?.modules?.psb &&
            settings.e2eeConfig?.publicKeySpki &&
            settings.e2eeConfig?.keyId
    );

    if (submissionMethod !== 'whatsapp' && backendProvider === 'supabase') {
        const cleanSupabaseKey = String(config.cloudApiKey || '').trim();
        if (!cleanSupabaseKey) {
            throw new Error('Supabase Anon / Publishable Key wajib diisi sebelum membuat HTML ujian tertulis.');
        }
        if (isSupabaseSecretKey(cleanSupabaseKey)) {
            throw new Error('Dilarang memakai sb_secret_ key pada file HTML ujian tertulis! Gunakan Anon / Publishable Key.');
        }
    }

    const cloudHelperJs =
        submissionMethod === 'whatsapp'
            ? ''
            : buildPsbStandaloneCloudHelperJs({
                  provider: backendProvider,
                  endpointObfuscatedExpr: endpointExpr,
                  apiKey: config.cloudApiKey,
                  publicKey: config.cloudPublicKey,
                  supabaseBucket: config.supabaseBucket,
                  tahunAjaranAktif: tahunAjaran,
                  jenjangId: template.targetJenjangId,
                  sheetName: PSB_WRITTEN_TEST_SHEET_NAME,
                  fieldLabelMapJson: '{}',
                  e2eePublicKey: e2eeActive ? settings.e2eeConfig?.publicKeySpki : undefined,
                  e2eeKeyId: e2eeActive ? settings.e2eeConfig?.keyId : undefined,
                  e2eeFingerprint: e2eeActive ? config.pinnedE2eeFingerprint || settings.e2eeConfig?.publicKeyFingerprint : undefined,
                  recordType: PSB_WRITTEN_TEST_RECORD_TYPE,
              });

    const standaloneStyles = getStandaloneDocumentStylesSync();

    // Match the 5 PSB design styles
    let bodyClass = 'bg-slate-100 text-slate-900 font-sans py-8 px-3 sm:px-6 min-h-screen';
    let cardClass = 'max-w-3xl mx-auto bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden';
    let headerClass = 'bg-gradient-to-r from-blue-600 to-indigo-700 text-white p-6 sm:p-8';
    let qCardClass = 'p-4 sm:p-5 rounded-xl border border-slate-200 bg-white space-y-3';
    let inputClass = 'w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 outline-none';
    let btnClass = 'bg-blue-600 hover:bg-blue-700 text-white';
    let badgeClass = 'bg-blue-50 text-blue-700 border border-blue-200';
    let labelClass = 'block text-xs font-bold text-slate-700 mb-1 uppercase tracking-wide';

    if (style === 'classic') {
        bodyClass = 'bg-[#f4f1ea] text-slate-900 font-serif py-8 px-3 sm:px-6 min-h-screen';
        cardClass = 'max-w-3xl mx-auto bg-[#fffdf9] rounded-lg shadow-xl border-4 border-double border-[#1B4D3E] overflow-hidden';
        headerClass = 'bg-[#1B4D3E] text-[#F8F1D5] p-6 sm:p-8 border-b-4 border-[#D4AF37]';
        qCardClass = 'p-4 sm:p-5 rounded border border-[#1B4D3E]/25 bg-white space-y-3';
        inputClass = 'w-full bg-transparent border-0 border-b-2 border-stone-300 focus:border-[#1B4D3E] px-2 py-2 text-sm text-slate-900 outline-none font-serif';
        btnClass = 'bg-[#1B4D3E] hover:bg-[#143b2f] text-[#F8F1D5]';
        badgeClass = 'bg-emerald-50 text-[#1B4D3E] border border-[#1B4D3E]/30';
        labelClass = 'block text-xs font-bold text-[#1B4D3E] mb-1 uppercase tracking-wider font-serif';
    } else if (style === 'bold') {
        bodyClass = 'bg-zinc-100 text-zinc-900 font-sans py-8 px-3 sm:px-6 min-h-screen';
        cardClass = 'max-w-3xl mx-auto bg-white rounded-none shadow-2xl border-t-8 border-red-700 overflow-hidden';
        headerClass = 'bg-zinc-900 text-white p-6 sm:p-8 border-b-4 border-red-700';
        qCardClass = 'p-4 sm:p-5 border-l-4 border-red-700 bg-zinc-50 space-y-3';
        inputClass = 'w-full bg-white border-0 border-b-2 border-zinc-400 focus:border-red-700 px-2 py-2 text-sm text-zinc-900 outline-none';
        btnClass = 'bg-red-700 hover:bg-red-800 text-white';
        badgeClass = 'bg-red-50 text-red-700 border border-red-200';
        labelClass = 'block text-xs font-bold text-zinc-800 mb-1 uppercase tracking-wide';
    } else if (style === 'dark') {
        bodyClass = 'bg-slate-950 text-slate-100 font-sans py-8 px-3 sm:px-6 min-h-screen';
        cardClass = 'max-w-3xl mx-auto bg-slate-900 rounded-2xl shadow-2xl border border-slate-700 overflow-hidden';
        headerClass = 'bg-gradient-to-r from-slate-900 to-slate-800 text-amber-400 p-6 sm:p-8 border-b border-amber-500/40';
        qCardClass = 'p-4 sm:p-5 rounded-xl border border-slate-700 bg-slate-800/80 space-y-3';
        inputClass = 'w-full bg-slate-950 border border-slate-600 focus:border-amber-400 rounded-lg px-3 py-2 text-sm text-slate-100 outline-none';
        btnClass = 'bg-amber-500 hover:bg-amber-400 text-slate-950';
        badgeClass = 'bg-amber-500/15 text-amber-300 border border-amber-500/30';
        labelClass = 'block text-xs font-bold text-amber-400 mb-1 uppercase tracking-wider';
    } else if (style === 'ceria') {
        bodyClass = 'bg-gradient-to-br from-orange-50 via-amber-50 to-teal-50 text-slate-800 font-comic py-8 px-3 sm:px-6 min-h-screen';
        cardClass = 'max-w-3xl mx-auto bg-white rounded-3xl shadow-xl border-4 border-orange-200 overflow-hidden';
        headerClass = 'bg-gradient-to-r from-orange-400 to-amber-500 text-white p-6 sm:p-8';
        qCardClass = 'p-4 sm:p-5 rounded-2xl border-2 border-orange-100 bg-orange-50/40 space-y-3';
        inputClass = 'w-full bg-white border-2 border-orange-200 focus:border-orange-400 rounded-xl px-3 py-2 text-sm text-slate-800 outline-none font-sans';
        btnClass = 'bg-orange-500 hover:bg-orange-600 text-white';
        badgeClass = 'bg-orange-100 text-orange-700 border border-orange-300';
        labelClass = 'block text-xs font-bold text-orange-700 mb-1 uppercase';
    }

    const totalPoints = safeQuestions.reduce((acc, q) => acc + Math.max(0, Number(q.points) || 0), 0);

    return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${safeTestName} - ${safePonpesName}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Playfair+Display:wght@600;700;800&family=Comic+Neue:wght@400;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css">
${usesMath ? '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css">\n<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>' : ''}
<script src="https://cdn.tailwindcss.com"></script>
<script>
tailwind.config = { theme: { extend: { fontFamily: { sans: ['"Plus Jakarta Sans"', 'ui-sans-serif', 'system-ui'], serif: ['"Playfair Display"', 'Georgia', 'serif'], comic: ['"Comic Neue"', 'cursive', 'sans-serif'], arabic: ['"Amiri"', '"Traditional Arabic"', 'serif'] } } } };
</script>
<style>
${standaloneStyles}
.wt-ar { font-family: 'Amiri', 'Traditional Arabic', serif; font-size: 1.15em; line-height: 2; }
.wt-rtl { direction: rtl; text-align: right; }
.wt-ltr { direction: ltr; text-align: left; }
.wt-fmt-code { padding: 0.08em 0.35em; border-radius: 0.25rem; border: 1px solid rgba(128,128,128,0.35); background: rgba(128,128,128,0.12); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
.wt-fmt-mark { padding: 0.04em 0.25em; border-radius: 0.2rem; background: rgba(253, 224, 71, 0.72); color: #0f172a; }
.wt-fmt-quote { margin: 0.35rem 0; padding: 0.25rem 0.65rem; border-left: 3px solid currentColor; background: rgba(128,128,128,0.08); font-style: italic; opacity: 0.92; }
.wt-fmt-quote[dir="rtl"] { border-left: 0; border-right: 3px solid currentColor; text-align: right; }
.wt-fmt-ul { margin: 0.25rem 0; padding-left: 1.25rem; list-style-type: disc; }
.wt-fmt-ol { margin: 0.25rem 0; padding-left: 1.25rem; list-style-type: decimal; }
.wt-fmt-ul[dir="rtl"], .wt-fmt-ol[dir="rtl"] { padding-left: 0; padding-right: 1.25rem; text-align: right; }
.wt-fmt-ul li, .wt-fmt-ol li { margin: 0.1rem 0; }
.wt-fmt-math-block { margin: 0.45rem 0; text-align: center; overflow-x: auto; }
.wt-ar-iso { font-family: 'Amiri', 'Traditional Arabic', serif; font-size: 1.12em; unicode-bidi: isolate; direction: rtl; display: inline; }
</style>
</head>
<body class="${bodyClass}">
<div class="${cardClass}">
  <div class="${headerClass}">
    <div class="flex items-start justify-between gap-4">
      <div>
        <div class="text-xs uppercase tracking-widest opacity-85 font-semibold">${safePonpesName}</div>
        <h1 class="text-2xl sm:text-3xl font-extrabold mt-1">${safeTestName}</h1>
        <div class="mt-2 flex flex-wrap gap-2 text-xs opacity-90">
          <span><i class="bi bi-mortarboard mr-1"></i>${escapePsbHtml(jenjangName)}</span>
          ${tahunAjaran ? `<span>• TA ${escapePsbHtml(tahunAjaran)}</span>` : ''}
          ${gelombangNum ? `<span>• Gelombang ${gelombangNum}</span>` : ''}
          <span>• ${safeQuestions.length} Soal (${totalPoints} Poin)</span>
          ${durationMinutes > 0 ? `<span>• <i class="bi bi-stopwatch mr-1"></i>${durationMinutes} Menit</span>` : ''}
        </div>
      </div>
      ${durationMinutes > 0 ? `<div id="timerBox" class="shrink-0 px-3 py-2 rounded-xl bg-black/20 backdrop-blur text-center"><div class="text-[10px] uppercase tracking-wider opacity-80">Sisa Waktu</div><div id="timerText" class="text-lg font-mono font-extrabold">${String(durationMinutes).padStart(2, '0')}:00</div></div>` : ''}
    </div>
  </div>

  <div class="p-5 sm:p-8 space-y-6">
    ${safeInstructions ? `<div class="p-3.5 rounded-xl text-xs sm:text-sm leading-relaxed flex items-start gap-2 ${badgeClass}"><i class="bi bi-info-circle-fill mt-0.5 shrink-0"></i><div class="flex-1 min-w-0">${safeInstructions}</div></div>` : ''}
    ${onlineRules.length > 0 ? `<div id="wtOnlineRulesBox" class="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs leading-relaxed space-y-1.5"><div class="font-bold flex items-center gap-1.5 text-amber-900"><i class="bi bi-shield-exclamation"></i> Tata Tertib Ujian Online</div><ul class="list-disc pl-5 space-y-1">${onlineRules.map((r) => `<li>${r}</li>`).join('')}</ul></div>` : ''}

    <div id="wtPendingBanner" style="display:none;" class="p-3.5 rounded-xl border border-blue-300 bg-blue-50 text-blue-950 text-xs flex flex-wrap items-center justify-between gap-2">
      <span><i class="bi bi-cloud-arrow-up-fill mr-1 text-blue-700"></i><strong>Jawaban sesi sebelumnya ditemukan</strong> (belum sempat terkirim saat halaman tertutup).</span>
      <div class="flex items-center gap-2">
        <button type="button" onclick="resendWtPendingBackup()" class="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px]">Kirim Sekarang</button>
        <button type="button" onclick="dismissWtPendingBackup()" class="px-2.5 py-1.5 rounded-lg border border-blue-300 bg-white text-blue-800 font-semibold text-[11px]">Abaikan</button>
      </div>
    </div>

    <div id="wtScheduleGate" style="display:none;" class="p-6 sm:p-8 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 text-slate-800 text-center space-y-3">
      <div id="wtGateIcon" class="w-16 h-16 mx-auto rounded-full bg-amber-100 text-amber-700 flex items-center justify-center text-3xl">
        <i class="bi bi-clock-history"></i>
      </div>
      <h2 id="wtGateTitle" class="text-lg sm:text-xl font-extrabold">Ujian Belum Dimulai</h2>
      <p id="wtGateDesc" class="text-xs sm:text-sm text-slate-600 max-w-md mx-auto leading-relaxed"></p>
      <div id="wtGateCountdown" class="inline-block px-4 py-2 rounded-xl bg-white border border-slate-200 font-mono text-base sm:text-lg font-extrabold text-slate-900" style="display:none;"></div>
    </div>

    <form id="psbTestForm" class="space-y-6" onsubmit="event.preventDefault();">
      <section class="${qCardClass}">
        <h2 class="text-sm font-bold flex items-center gap-2"><i class="bi bi-person-vcard"></i> Identitas Peserta Tes</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="${labelClass}">No. Registrasi PSB (Disarankan)</label>
            <input type="text" id="wt_regno" placeholder="Contoh: PSB-2026-SMP-001" class="${inputClass}" />
            <p class="text-[11px] opacity-70 mt-1">Isi jika sudah tercantum pada Kartu Peserta / Bukti Daftar.</p>
          </div>
          <div>
            <label class="${labelClass}">Nama Lengkap Calon Santri <span class="text-red-500">*</span></label>
            <input type="text" id="wt_nama" required placeholder="Sesuai formulir pendaftaran" class="${inputClass}" />
          </div>
          <div>
            <label class="${labelClass}">Tanggal Lahir (dd/mm/yyyy) <span class="text-red-500">*</span></label>
            <input type="text" id="wt_dob" inputmode="numeric" maxlength="10" required placeholder="dd/mm/yyyy" class="${inputClass}" />
            <p class="text-[11px] opacity-70 mt-1">Digunakan untuk mencocokkan data jika No. Reg belum diisi.</p>
          </div>
          <div>
            <label class="${labelClass}">No. WhatsApp / HP Wali <span class="text-red-500">*</span></label>
            <input type="tel" id="wt_phone" inputmode="numeric" required placeholder="081234567890" class="${inputClass}" />
          </div>
        </div>
      </section>

      <div id="questionsContainer" class="space-y-4"></div>

      <div id="wtErrorBanner" style="display:none;" class="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-medium"></div>

      <button type="button" id="wtSubmitBtn" onclick="submitWrittenTest('manual')" class="w-full py-3.5 rounded-xl font-bold text-sm shadow-md transition flex items-center justify-center gap-2 ${btnClass}">
        <i class="bi bi-send-check-fill text-lg"></i> Kirim Jawaban Tes
      </button>
    </form>

    <div class="pt-4 border-t border-slate-200/60 text-center text-[11px] opacity-70">
      dibuat dengan aplikasi eSantri Web by AI Projek | aiprojek01.my.id
    </div>
  </div>
</div>

<!-- Modal Hasil & Cadangan -->
<div id="wtResultModal" style="display:none;" class="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
  <div class="bg-white text-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
    <div id="wtResultIcon" class="w-14 h-14 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-3xl">
      <i class="bi bi-check-circle-fill"></i>
    </div>
    <h3 id="wtResultTitle" class="text-lg font-extrabold text-center">Jawaban Terkirim</h3>
    <p id="wtResultDesc" class="text-xs text-slate-600 text-center leading-relaxed"></p>
    <div class="space-y-2">
      <button type="button" id="wtBtnDownloadTxt" onclick="downloadWtBackupTxt()" class="w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center justify-center gap-2">
        <i class="bi bi-file-earmark-arrow-down-fill"></i> Unduh Cadangan Jawaban (.txt)
      </button>
      <button type="button" id="wtBtnCopyWa" onclick="copyWtText()" style="display:none;" class="w-full py-2.5 px-4 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-xs flex items-center justify-center gap-2">
        <i class="bi bi-clipboard-check-fill"></i> Salin Format Jawaban
      </button>
      <button type="button" id="wtBtnOpenWa" onclick="openWtWa()" style="display:none;" class="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2">
        <i class="bi bi-whatsapp"></i> Kirim Konfirmasi via WhatsApp
      </button>
      <button type="button" onclick="document.getElementById('wtResultModal').style.display='none'" class="w-full py-2 rounded-xl border border-slate-200 text-slate-600 font-semibold text-xs hover:bg-slate-50">
        Tutup
      </button>
    </div>
  </div>
</div>

<!-- Modal Peringatan Pindah Tab -->
<div id="wtLeaveWarningModal" style="display:none;" class="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-4">
  <div class="bg-white text-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 border-t-4 border-rose-600">
    <div class="w-14 h-14 mx-auto rounded-full bg-rose-100 text-rose-600 flex items-center justify-center text-3xl">
      <i class="bi bi-exclamation-triangle-fill"></i>
    </div>
    <h3 id="wtLeaveWarnTitle" class="text-lg font-extrabold text-center text-rose-900">Peringatan Ujian</h3>
    <p id="wtLeaveWarnDesc" class="text-xs text-slate-700 text-center leading-relaxed"></p>
    <button type="button" onclick="document.getElementById('wtLeaveWarningModal').style.display='none'" class="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs">
      Saya Mengerti, Lanjutkan Tes
    </button>
  </div>
</div>

<script>
${cloudHelperJs}
const WT_META = ${JSON.stringify({
        testId: template.id,
        testName: template.name,
        tahunAjaran,
        jenjangId: template.targetJenjangId || '',
        submissionMethod,
        shuffleQuestions: Boolean(template.shuffleQuestions),
        shuffleOptions: Boolean(template.shuffleOptions),
        optionsColumns: template.optionsColumns || 'auto',
        durationMinutes,
        activeWindowEnabled: hasValidWindowDates,
        activeStartDate: hasValidWindowDates ? activeStartDate : '',
        activeStartTime: hasValidWindowDates ? activeStartTime : '',
        activeEndDate: hasValidWindowDates ? activeEndDate : '',
        activeEndTime: hasValidWindowDates ? activeEndTime : '',
        scheduleLabelStart,
        scheduleLabelEnd,
        antiLeaveEnabled,
        antiLeaveMaxWarnings,
        adminPhone,
        ponpesName: settings.namaPonpes || 'Pondok Pesantren',
        sheetName: PSB_WRITTEN_TEST_SHEET_NAME,
        recordType: PSB_WRITTEN_TEST_RECORD_TYPE,
    }).replace(/<\//g, '<\\/').replace(/<!--/g, '<\\!--')};
const WT_QUESTIONS = ${JSON.stringify(safeQuestions).replace(/<\//g, '<\\/').replace(/<!--/g, '<\\!--')};

function shuffleArr(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
}
function escHtml(s) {
    return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function hasArabic(s) {
    return /[\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF]/.test(String(s || ''));
}
function getTextDir(s) {
    const str = String(s || '');
    const ar = str.match(/[\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF]/g);
    if (!ar || !ar.length) return 'ltr';
    const lat = str.match(/[A-Za-z]/g);
    return ar.length >= (lat ? lat.length : 0) ? 'rtl' : 'ltr';
}
function arabicTextClasses(s) {
    const ar = hasArabic(s);
    const rtl = getTextDir(s) === 'rtl';
    return (ar ? ' wt-ar' : '') + (rtl ? ' wt-rtl' : '');
}
function wtRenderMath(expr, displayMode) {
    if (window.katex && typeof window.katex.renderToString === 'function') {
        try {
            return window.katex.renderToString(String(expr || '').trim(), {
                displayMode: !!displayMode,
                throwOnError: false,
                trust: false,
                strict: 'ignore',
                output: 'html'
            });
        } catch (_e) {}
    }
    return '<code class="wt-fmt-code" data-wt-math="' + escHtml(expr) + '" data-wt-display="' + (displayMode ? '1' : '0') + '">' + escHtml(displayMode ? '$$' + expr + '$$' : '$' + expr + '$') + '</code>';
}
function wtIsolateArabicRuns(text, lineDir) {
    if (lineDir === 'rtl' || !hasArabic(text)) return escHtml(text);
    const rx = /([\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF](?:[\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF\\u064B-\\u065F\\u0670\\s،؛؟«»﴾﴿.,:!?'"()-]*[\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF»﴿])?)/g;
    let out = '', last = 0, m;
    while ((m = rx.exec(text)) !== null) {
        if (m.index > last) out += escHtml(text.slice(last, m.index));
        out += '<span dir="rtl" class="wt-ar-iso">' + escHtml(m[0]) + '</span>';
        last = m.index + m[0].length;
    }
    if (last < text.length) out += escHtml(text.slice(last));
    return out;
}
function formatWtRichText(raw, isInline) {
    const normalized = String(raw || '').replace(/\\0/g, '').replace(/\\r\\n/g, '\\n').replace(/\\r/g, '\\n');
    if (!normalized) return '';
    function fmtInline(seg, lineDir) {
        const tokens = [];
        function stash(html) {
            const idx = tokens.length;
            tokens.push(html);
            return '\\uE000' + idx + '\\uE001';
        }
        let working = seg.replace(/\`([^\`\\n]+)\`/g, function(_m, code) {
            return stash('<code class="wt-fmt-code" dir="ltr">' + escHtml(code) + '</code>');
        });
        working = working.replace(/\\$(?!\\s)([^$\\n]+?)(?<!\\s)\\$/g, function(full, expr) {
            if (/^\\d+(?:[.,]\\d+)?$/.test(expr.trim())) return full;
            return stash('<span dir="ltr" class="inline-block align-middle mx-0.5">' + wtRenderMath(expr, false) + '</span>');
        });
        let out = wtIsolateArabicRuns(working, lineDir);
        out = out
            .replace(/&lt;u&gt;([\\s\\S]+?)&lt;\\/u&gt;/gi, '<u>$1</u>')
            .replace(/\\*\\*\\*([^*\\n]+?)\\*\\*\\*/g, '<strong><em>$1</em></strong>')
            .replace(/\\*\\*((?:(?!\\*\\*).)*?(?<!\\*)\\*[^*\\n]+?\\*)\\*\\*/g, '<strong>$1</strong>')
            .replace(/\\*\\*((?:(?!\\*\\*).)+?)\\*\\*/g, '<strong>$1</strong>')
            .replace(/==([^\\n]+?)==/g, '<mark class="wt-fmt-mark">$1</mark>')
            .replace(/~~([^\\n]+?)~~/g, '<s>$1</s>')
            .replace(/\\^([^\\s^\\n]+)\\^/g, '<sup>$1</sup>')
            .replace(/(^|[^~])~([^\\s~\\n]+)~(?!~)/g, '$1<sub>$2</sub>')
            .replace(/(^|[^*\\w])\\*([^*\\n]+?)\\*(?!\\*)/g, '$1<em>$2</em>');
        return out.replace(/\\uE000(\\d+)\\uE001/g, function(_m, i) { return tokens[Number(i)] || ''; });
    }
    if (isInline) {
        return fmtInline(normalized, getTextDir(normalized)).replace(/\\n/g, '<br>');
    }
    const lines = normalized.split('\\n');
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
        const trimmed = lines[i].trim();
        if (!trimmed) { i++; continue; }
        if (trimmed.indexOf('$$') === 0) {
            if (trimmed.endsWith('$$') && trimmed.length > 4) {
                blocks.push('<div class="wt-fmt-math-block" dir="ltr">' + wtRenderMath(trimmed.slice(2, -2), true) + '</div>');
                i++; continue;
            }
            const ml = [trimmed.slice(2)]; i++;
            while (i < lines.length) {
                const lt = lines[i].trim();
                if (lt.endsWith('$$')) { ml.push(lt.slice(0, -2)); i++; break; }
                ml.push(lines[i]); i++;
            }
            blocks.push('<div class="wt-fmt-math-block" dir="ltr">' + wtRenderMath(ml.join('\\n'), true) + '</div>');
            continue;
        }
        if (/^>\\s?/.test(trimmed)) {
            const ql = []; let qraw = '';
            while (i < lines.length && /^>\\s?/.test(lines[i].trim())) {
                const c = lines[i].trim().replace(/^>\\s?/, '');
                qraw += ' ' + c; ql.push(c); i++;
            }
            const qDir = getTextDir(qraw);
            blocks.push('<blockquote class="wt-fmt-quote' + (qDir === 'rtl' ? ' wt-ar' : '') + '" dir="' + qDir + '">' + ql.map(function(x){return fmtInline(x, qDir);}).join('<br>') + '</blockquote>');
            continue;
        }
        if (/^[-*•]\\s+/.test(trimmed)) {
            const items = []; let iraw = '';
            while (i < lines.length && /^[-*•]\\s+/.test(lines[i].trim())) {
                const c = lines[i].trim().replace(/^[-*•]\\s+/, '');
                iraw += ' ' + c; items.push(c); i++;
            }
            const lDir = getTextDir(iraw);
            blocks.push('<ul class="wt-fmt-ul" dir="' + lDir + '">' + items.map(function(c){
                const iDir = getTextDir(c);
                return '<li dir="' + iDir + '"' + (iDir === 'rtl' ? ' class="wt-ar wt-rtl"' : '') + '>' + fmtInline(c, iDir) + '</li>';
            }).join('') + '</ul>');
            continue;
        }
        if (/^\\d+\\.\\s+/.test(trimmed)) {
            const items = []; let iraw = '';
            while (i < lines.length && /^\\d+\\.\\s+/.test(lines[i].trim())) {
                const c = lines[i].trim().replace(/^\\d+\\.\\s+/, '');
                iraw += ' ' + c; items.push(c); i++;
            }
            const lDir = getTextDir(iraw);
            blocks.push('<ol class="wt-fmt-ol" dir="' + lDir + '">' + items.map(function(c){
                const iDir = getTextDir(c);
                return '<li dir="' + iDir + '"' + (iDir === 'rtl' ? ' class="wt-ar wt-rtl"' : '') + '>' + fmtInline(c, iDir) + '</li>';
            }).join('') + '</ol>');
            continue;
        }
        const firstDir = getTextDir(lines[i]);
        const pl = [lines[i]]; i++;
        while (i < lines.length && lines[i].trim() !== '' && lines[i].trim().indexOf('$$') !== 0 && !/^>\\s?/.test(lines[i].trim()) && !/^[-*•]\\s+/.test(lines[i].trim()) && !/^\\d+\\.\\s+/.test(lines[i].trim()) && getTextDir(lines[i]) === firstDir) {
            pl.push(lines[i]); i++;
        }
        blocks.push('<div dir="' + firstDir + '" class="' + (firstDir === 'rtl' ? 'wt-rtl wt-ar' : 'wt-ltr') + (blocks.length > 0 ? ' mt-1' : '') + '">' + pl.map(function(x){return fmtInline(x, firstDir);}).join('<br>') + '</div>');
    }
    return blocks.join('');
}
function safeWtImgUrl(u) {
    const s = String(u || '').trim();
    if (/^https?:\\/\\/[^\\s<>"']+$/i.test(s)) return s;
    if (/^data:image\\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
    return '';
}
function maskDmy(val) {
    const d = String(val || '').replace(/\\D/g,'').slice(0,8);
    if (d.length <= 2) return d;
    if (d.length <= 4) return d.slice(0,2) + '/' + d.slice(2);
    return d.slice(0,2) + '/' + d.slice(2,4) + '/' + d.slice(4);
}
function dmyToIso(raw) {
    const m = String(raw || '').trim().match(/^(\\d{2})\\/(\\d{2})\\/(\\d{4})$/);
    if (!m) return '';
    const day = Number(m[1]), mo = Number(m[2]), yr = Number(m[3]);
    const dt = new Date(yr, mo - 1, day);
    if (dt.getFullYear() !== yr || dt.getMonth() !== mo - 1 || dt.getDate() !== day) return '';
    return m[3] + '-' + m[2] + '-' + m[1];
}

const dobEl = document.getElementById('wt_dob');
if (dobEl) {
    dobEl.addEventListener('input', function() { dobEl.value = maskDmy(dobEl.value); });
}

const renderedQuestions = WT_META.shuffleQuestions ? shuffleArr(WT_QUESTIONS) : WT_QUESTIONS;
const qContainer = document.getElementById('questionsContainer');
if (qContainer) {
    let lastSection = '';
    qContainer.innerHTML = renderedQuestions.map(function(q, idx) {
        let sectionBanner = '';
        if (q.section && q.section !== lastSection) {
            lastSection = q.section;
            const sDir = getTextDir(q.section);
            sectionBanner = '<div dir="' + sDir + '" class="pt-2 pb-1 border-b-2 border-current/20 font-extrabold text-sm sm:text-base tracking-wide' + (sDir === 'rtl' ? ' wt-ar text-right' : '') + '">' + formatWtRichText(q.section, true) + '</div>';
        }
        let body = '';
        const isTwoCol = function(opts) {
            if (WT_META.optionsColumns === 2) return true;
            if (WT_META.optionsColumns === 1) return false;
            return opts.length >= 4 && opts.every(function(o) { return String(o.label || '').length <= 36 && String(o.label || '').indexOf('\\n') === -1; });
        };
        if (q.type === 'multiple_choice' || q.type === 'multiple_select') {
            const opts = WT_META.shuffleOptions ? shuffleArr(q.options || []) : (q.options || []);
            const inputType = q.type === 'multiple_select' ? 'checkbox' : 'radio';
            const gridCls = isTwoCol(opts) ? 'grid grid-cols-1 sm:grid-cols-2 gap-2' : 'space-y-2';
            const hintHtml = q.type === 'multiple_select' ? '<div class="text-[11px] opacity-75 italic mb-1">Pilih lebih dari satu jawaban yang benar.</div>' : '';
            body = hintHtml + '<div class="' + gridCls + '">' + opts.map(function(o) {
                const oRtl = getTextDir(o.label) === 'rtl';
                return '<label dir="' + (oRtl ? 'rtl' : 'ltr') + '" class="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200/80 cursor-pointer hover:bg-slate-50/80' + (oRtl ? ' text-right' : '') + '">' +
                    '<input type="' + inputType + '" name="ans_' + escHtml(q.id) + '" value="' + escHtml(o.idx) + '" class="mt-1 accent-blue-600 shrink-0" />' +
                    '<span class="text-sm leading-snug' + arabicTextClasses(o.label) + '" dir="auto">' + formatWtRichText(o.label, true) + '</span>' +
                '</label>';
            }).join('') + '</div>';
        } else if (q.type === 'true_false') {
            const pRtlTf = getTextDir(q.prompt) === 'rtl';
            const tLabel = pRtlTf ? 'صحيح (Benar)' : 'Benar';
            const fLabel = pRtlTf ? 'خطأ (Salah)' : 'Salah';
            body = '<div class="grid grid-cols-2 gap-3">' +
                '<label class="flex items-center justify-center gap-2 p-3 rounded-xl border border-slate-200/90 cursor-pointer hover:bg-emerald-50 font-bold text-sm">' +
                    '<input type="radio" name="ans_' + escHtml(q.id) + '" value="true" class="accent-emerald-600" />' +
                    '<span>' + tLabel + '</span>' +
                '</label>' +
                '<label class="flex items-center justify-center gap-2 p-3 rounded-xl border border-slate-200/90 cursor-pointer hover:bg-rose-50 font-bold text-sm">' +
                    '<input type="radio" name="ans_' + escHtml(q.id) + '" value="false" class="accent-rose-600" />' +
                    '<span>' + fLabel + '</span>' +
                '</label>' +
            '</div>';
        } else if (q.type === 'matching') {
            const rights = shuffleArr(q.rightPool || []);
            const lefts = WT_META.shuffleOptions ? shuffleArr(q.leftItems || []) : (q.leftItems || []);
            const anyRightAr = rights.some(hasArabic);
            body = '<div class="space-y-2.5">' + lefts.map(function(li) {
                const liRtl = getTextDir(li.left) === 'rtl';
                return '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center p-2.5 rounded-lg border border-slate-200/80">' +
                    '<div dir="' + (liRtl ? 'rtl' : 'auto') + '" class="text-sm font-semibold' + arabicTextClasses(li.left) + '">' + formatWtRichText(li.left, true) + '</div>' +
                    '<select dir="' + (anyRightAr ? 'auto' : 'ltr') + '" name="match_' + escHtml(q.id) + '__' + escHtml(li.pairId) + '" class="${inputClass}' + (anyRightAr ? ' wt-ar' : '') + '">' +
                        '<option value="">-- Pilih Pasangan --</option>' +
                        rights.map(function(r) { return '<option value="' + escHtml(r) + '" class="' + (hasArabic(r) ? 'wt-ar' : '') + '">' + escHtml(r) + '</option>'; }).join('') +
                    '</select>' +
                '</div>';
            }).join('') + '</div>';
        } else {
            const qHasAr = hasArabic(q.prompt);
            const rows = q.essayLines ? Math.min(12, Math.max(2, Number(q.essayLines))) : 3;
            body = '<textarea dir="auto" name="ans_' + escHtml(q.id) + '" rows="' + rows + '" placeholder="Tulis jawaban Anda di sini..." class="${inputClass} wt-essay-input' + (qHasAr ? ' wt-ar' : '') + '"></textarea>';
        }
        const typeLabel = q.type === 'multiple_choice'
            ? 'Pilihan Ganda'
            : q.type === 'multiple_select'
            ? 'PG Kompleks'
            : q.type === 'true_false'
            ? 'Benar / Salah'
            : q.type === 'matching'
            ? 'Menjodohkan'
            : 'Isian';
        const stimHtml = q.stimulus
            ? '<div class="p-3 rounded-xl border border-current/15 bg-black/[0.03] text-xs sm:text-sm leading-relaxed">' + formatWtRichText(q.stimulus, false) + '</div>'
            : '';
        const imgUrl = safeWtImgUrl(q.imageDataUrl);
        const imgHtml = imgUrl
            ? '<figure class="my-2 text-center"><img src="' + escHtml(imgUrl) + '" alt="Gambar Soal ' + (idx + 1) + '" class="max-h-72 mx-auto rounded-lg border border-black/10 object-contain" />' +
              (q.imageCaption ? '<figcaption class="text-[11px] opacity-75 italic mt-1">' + escHtml(q.imageCaption) + '</figcaption>' : '') +
              '</figure>'
            : '';
        return sectionBanner + '<div class="${qCardClass}" data-qid="' + escHtml(q.id) + '">' +
            '<div class="flex items-center justify-between gap-2">' +
                '<span class="text-xs font-bold px-2 py-0.5 rounded-full ${badgeClass}">Soal ' + (idx + 1) + ' • ' + typeLabel + '</span>' +
                '<span class="text-xs font-semibold opacity-75">' + (Number(q.points) || 0) + ' poin</span>' +
            '</div>' +
            stimHtml +
            imgHtml +
            '<div class="text-sm sm:text-base font-semibold leading-relaxed">' + formatWtRichText(q.prompt, false) + '</div>' +
            body +
        '</div>';
    }).join('');
    qContainer.querySelectorAll('.wt-essay-input').forEach(function(el) {
        el.addEventListener('input', function() {
            const v = el.value || '';
            el.classList.toggle('wt-ar', hasArabic(v));
            el.classList.toggle('wt-rtl', getTextDir(v) === 'rtl');
        });
    });
    // Upgrade fallback math tags once deferred KaTeX script finishes loading
    function hydrateDeferredMath() {
        if (!window.katex || typeof window.katex.renderToString !== 'function') return;
        qContainer.querySelectorAll('code[data-wt-math]').forEach(function(node) {
            try {
                const expr = node.getAttribute('data-wt-math') || '';
                const disp = node.getAttribute('data-wt-display') === '1';
                node.outerHTML = window.katex.renderToString(expr, { displayMode: disp, throwOnError: false, trust: false, strict: 'ignore', output: 'html' });
            } catch (_e) {}
        });
    }
    window.addEventListener('load', hydrateDeferredMath);
    setTimeout(hydrateDeferredMath, 800);
}

let wtTimerInterval = null;
let wtGateInterval = null;
let wtSubmitted = false;
let wtExamActive = false;
let wtLeaveCount = 0;
let wtLastLeaveAt = 0;
let wtIsSubmitting = false;
const WT_PENDING_KEY = 'esantri_wt_pending_' + String(WT_META.testId || 'default');

function parseLocalDateTime(isoDate, hhmm) {
    if (!isoDate) return null;
    const dm = String(isoDate).match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
    if (!dm) return null;
    const tm = String(hhmm || '00:00').match(/^(\\d{1,2}):(\\d{2})$/);
    const hh = tm ? Number(tm[1]) : 0;
    const mm = tm ? Number(tm[2]) : 0;
    return new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), hh, mm, 0, 0).getTime();
}

function formatCountdownMs(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const days = Math.floor(totalSec / 86400);
    const hrs = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const clock = String(hrs).padStart(2, '0') + ':' + String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
    return days > 0 ? (days + ' hari ' + clock) : clock;
}

function startExamTimer() {
    if (wtTimerInterval || WT_META.durationMinutes <= 0) return;
    let remainingSec = WT_META.durationMinutes * 60;
    const timerEl = document.getElementById('timerText');
    wtTimerInterval = setInterval(function() {
        if (wtSubmitted) { clearInterval(wtTimerInterval); return; }
        remainingSec--;
        if (remainingSec < 0) remainingSec = 0;
        const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
        const ss = String(remainingSec % 60).padStart(2, '0');
        if (timerEl) timerEl.textContent = mm + ':' + ss;
        if (remainingSec <= 60 && timerEl) timerEl.classList.add('text-amber-300');
        if (remainingSec <= 0) {
            clearInterval(wtTimerInterval);
            submitWrittenTest('timeout');
        }
    }, 1000);
}

function unlockExamForm() {
    const formEl = document.getElementById('psbTestForm');
    const gateEl = document.getElementById('wtScheduleGate');
    const timerBox = document.getElementById('timerBox');
    if (gateEl) gateEl.style.display = 'none';
    if (formEl) formEl.style.display = '';
    if (timerBox) timerBox.style.display = '';
    wtExamActive = true;
    startExamTimer();
}

function checkPendingBackup() {
    try {
        const raw = localStorage.getItem(WT_PENDING_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.answers) {
            const banner = document.getElementById('wtPendingBanner');
            if (banner) banner.style.display = 'flex';
        }
    } catch (_) {}
}

function savePendingBackup(payload) {
    try {
        localStorage.setItem(WT_PENDING_KEY, JSON.stringify(payload));
    } catch (_) {}
}

function dismissWtPendingBackup() {
    try { localStorage.removeItem(WT_PENDING_KEY); } catch (_) {}
    const banner = document.getElementById('wtPendingBanner');
    if (banner) banner.style.display = 'none';
}

async function resendWtPendingBackup() {
    try {
        const raw = localStorage.getItem(WT_PENDING_KEY);
        if (!raw) return;
        const payload = JSON.parse(raw);
        if (!payload || typeof payload !== 'object') return;
        await submitWrittenTest(payload.submitReason || 'page_close', payload);
    } catch (_) {}
}

(function initScheduleAndExam() {
    checkPendingBackup();
    const formEl = document.getElementById('psbTestForm');
    const gateEl = document.getElementById('wtScheduleGate');
    const gateTitle = document.getElementById('wtGateTitle');
    const gateDesc = document.getElementById('wtGateDesc');
    const gateIcon = document.getElementById('wtGateIcon');
    const gateCd = document.getElementById('wtGateCountdown');
    const timerBox = document.getElementById('timerBox');

    const startTs = WT_META.activeWindowEnabled ? parseLocalDateTime(WT_META.activeStartDate, WT_META.activeStartTime) : null;
    const endTs = WT_META.activeWindowEnabled ? parseLocalDateTime(WT_META.activeEndDate, WT_META.activeEndTime) : null;

    if (!startTs || !endTs || endTs <= startTs) {
        unlockExamForm();
        return;
    }

    function tickSchedule() {
        if (wtSubmitted) {
            if (wtGateInterval) clearInterval(wtGateInterval);
            return;
        }
        const now = Date.now();
        if (now < startTs) {
            wtExamActive = false;
            if (formEl) formEl.style.display = 'none';
            if (timerBox) timerBox.style.display = 'none';
            if (gateEl) gateEl.style.display = 'block';
            if (gateIcon) {
                gateIcon.className = 'w-16 h-16 mx-auto rounded-full bg-amber-100 text-amber-700 flex items-center justify-center text-3xl';
                gateIcon.innerHTML = '<i class="bi bi-clock-history"></i>';
            }
            if (gateTitle) gateTitle.textContent = 'Ujian Belum Dimulai';
            if (gateDesc) gateDesc.textContent = 'Soal ini hanya dapat diakses pada ' + WT_META.scheduleLabelStart + ' s.d. ' + WT_META.scheduleLabelEnd + ' (waktu perangkat Anda). Halaman akan terbuka otomatis saat waktu dimulai.';
            if (gateCd) {
                gateCd.style.display = 'inline-block';
                gateCd.textContent = 'Mulai dalam: ' + formatCountdownMs(startTs - now);
            }
        } else if (now >= endTs) {
            if (wtExamActive) {
                if (wtGateInterval) clearInterval(wtGateInterval);
                submitWrittenTest('schedule_end');
                return;
            }
            if (wtGateInterval) clearInterval(wtGateInterval);
            if (formEl) formEl.style.display = 'none';
            if (timerBox) timerBox.style.display = 'none';
            if (gateEl) gateEl.style.display = 'block';
            if (gateIcon) {
                gateIcon.className = 'w-16 h-16 mx-auto rounded-full bg-rose-100 text-rose-700 flex items-center justify-center text-3xl';
                gateIcon.innerHTML = '<i class="bi bi-calendar-x-fill"></i>';
            }
            if (gateTitle) gateTitle.textContent = 'Waktu Ujian Telah Berakhir / Kedaluwarsa';
            if (gateDesc) gateDesc.textContent = 'Jadwal pengerjaan tes ini telah ditutup pada ' + WT_META.scheduleLabelEnd + '. Silakan hubungi panitia PSB jika Anda memerlukan bantuan.';
            if (gateCd) gateCd.style.display = 'none';
        } else if (!wtExamActive) {
            unlockExamForm();
        }
    }

    tickSchedule();
    wtGateInterval = setInterval(tickSchedule, 1000);
})();

if (WT_META.antiLeaveEnabled) {
    function handleLeaveViolation(reason) {
        if (!wtExamActive || wtSubmitted || wtIsSubmitting) return;
        const now = Date.now();
        if (now - wtLastLeaveAt < 1500) return;
        wtLastLeaveAt = now;
        wtLeaveCount++;

        const maxWarn = Number(WT_META.antiLeaveMaxWarnings) || 0;
        if (wtLeaveCount <= maxWarn && reason !== 'page_close') {
            const warnModal = document.getElementById('wtLeaveWarningModal');
            const warnTitle = document.getElementById('wtLeaveWarnTitle');
            const warnDesc = document.getElementById('wtLeaveWarnDesc');
            if (warnTitle) warnTitle.textContent = 'Peringatan ' + wtLeaveCount + ' dari ' + maxWarn;
            if (warnDesc) {
                const sisa = maxWarn - wtLeaveCount;
                warnDesc.textContent = sisa > 0
                    ? 'Anda terdeteksi meninggalkan halaman tes. Harap tetap fokus di lembar soal. Tersisa ' + sisa + ' kali toleransi sebelum jawaban otomatis dikirim.'
                    : 'Anda terdeteksi meninggalkan halaman tes. Ini peringatan terakhir — jika Anda kembali berpindah tab atau menutup halaman, jawaban seadanya akan otomatis dikirim ke server!';
            }
            if (warnModal) warnModal.style.display = 'flex';
            return;
        }

        const snap = collectWrittenTestPayload(reason);
        if (!snap.namaLengkap) snap.namaLengkap = reason === 'page_close' ? 'Peserta (Menutup Soal)' : 'Peserta (Meninggalkan Halaman)';
        savePendingBackup(snap);
        submitWrittenTest(reason, snap);
    }

    document.addEventListener('visibilitychange', function() {
        if (document.visibilityState === 'hidden') {
            handleLeaveViolation('tab_leave');
        }
    });

    window.addEventListener('pagehide', function() {
        if (!wtExamActive || wtSubmitted) return;
        const maxWarn = Number(WT_META.antiLeaveMaxWarnings) || 0;
        const snap = collectWrittenTestPayload('page_close');
        if (!snap.namaLengkap) snap.namaLengkap = 'Peserta (Menutup Soal)';
        savePendingBackup(snap);
        if (wtLeaveCount + 1 > maxWarn) {
            handleLeaveViolation('page_close');
        }
    });
}

function collectWrittenTestPayload(submitReason) {
    const nama = (document.getElementById('wt_nama')?.value || '').trim();
    const regno = (document.getElementById('wt_regno')?.value || '').trim();
    const dobRaw = (document.getElementById('wt_dob')?.value || '').trim();
    const dobIso = dmyToIso(dobRaw);
    const phone = (document.getElementById('wt_phone')?.value || '').replace(/\\D/g,'');
    const answers = {};
    WT_QUESTIONS.forEach(function(q) {
        if (q.type === 'multiple_choice' || q.type === 'true_false') {
            const radios = document.getElementsByName('ans_' + q.id);
            let picked = '';
            for (let i = 0; i < radios.length; i++) {
                if (radios[i].checked) { picked = radios[i].value; break; }
            }
            answers[q.id] = picked;
        } else if (q.type === 'multiple_select') {
            const checks = document.getElementsByName('ans_' + q.id);
            const picked = [];
            for (let i = 0; i < checks.length; i++) {
                if (checks[i].checked) picked.push(checks[i].value);
            }
            picked.sort(function(a, b) { return Number(a) - Number(b); });
            answers[q.id] = picked.join(',');
        } else if (q.type === 'matching') {
            const map = {};
            (q.leftItems || []).forEach(function(li) {
                const nodes = document.getElementsByName('match_' + q.id + '__' + li.pairId);
                map[li.pairId] = nodes && nodes[0] ? nodes[0].value : '';
            });
            answers[q.id] = map;
        } else {
            const nodes = document.getElementsByName('ans_' + q.id);
            answers[q.id] = nodes && nodes[0] ? nodes[0].value.trim() : '';
        }
    });
    const subId = 'wt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    return {
        id: subId,
        recordType: WT_META.recordType,
        sheetName: WT_META.sheetName,
        testId: WT_META.testId,
        testName: WT_META.testName,
        tahunAjaranAktif: WT_META.tahunAjaran,
        jenjangId: WT_META.jenjangId,
        nomorRegistrasi: regno,
        namaLengkap: nama,
        tanggalLahir: dobIso,
        noHp: phone,
        submittedAt: new Date().toISOString(),
        tanggalDaftar: new Date().toISOString(),
        submitReason: submitReason || 'manual',
        leaveWarningCount: wtLeaveCount,
        answersJson: JSON.stringify(answers),
        answers: answers,
    };
}

function downloadWtBackupTxt() {
    const txt = window.__wtBackupTxt || '';
    if (!txt) return;
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = window.__wtBackupName || 'Jawaban_Tes_PSB.txt';
    document.body.appendChild(a);
    a.click();
    setTimeout(function() { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function copyWtText() {
    const txt = window.__wtWaMessage || '';
    if (!txt) return;
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
        navigator.clipboard.writeText(txt).then(function() { alert('Berhasil disalin!'); }).catch(function() { fallbackCopy(txt); });
    } else {
        fallbackCopy(txt);
    }
}
function fallbackCopy(txt) {
    const ta = document.createElement('textarea');
    ta.value = txt; ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.fontSize = '16px';
    document.body.appendChild(ta); ta.focus(); ta.select(); ta.setSelectionRange(0, txt.length);
    let ok = false; try { ok = document.execCommand('copy'); } catch (_) {}
    ta.remove();
    alert(ok ? 'Berhasil disalin!' : 'Silakan unduh file .txt sebagai cadangan.');
}
function openWtWa() {
    const msg = window.__wtWaMessage || '';
    if (!msg || !WT_META.adminPhone) return;
    window.open('https://wa.me/' + WT_META.adminPhone + '?text=' + encodeURIComponent(msg), '_blank', 'noopener,noreferrer');
}

async function submitWrittenTest(reason, prebuiltPayload) {
    const submitReason = (reason === true) ? 'timeout' : (typeof reason === 'string' && reason ? reason : 'manual');
    const isAutoSubmit = submitReason !== 'manual';
    if (wtSubmitted || wtIsSubmitting) return;

    const errEl = document.getElementById('wtErrorBanner');
    const btn = document.getElementById('wtSubmitBtn');
    const payload = prebuiltPayload || collectWrittenTestPayload(submitReason);
    payload.submitReason = submitReason;
    payload.leaveWarningCount = wtLeaveCount;

    if (!isAutoSubmit) {
        if (!payload.namaLengkap || !payload.tanggalLahir || !payload.noHp) {
            if (errEl) {
                errEl.style.display = 'block';
                errEl.textContent = 'Mohon lengkapi Nama Lengkap, Tanggal Lahir (dd/mm/yyyy valid), dan No. WhatsApp/HP.';
            }
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
    } else if (!payload.namaLengkap) {
        payload.namaLengkap = submitReason === 'timeout'
            ? 'Peserta (Waktu Habis)'
            : submitReason === 'schedule_end'
            ? 'Peserta (Jadwal Berakhir)'
            : submitReason === 'page_close'
            ? 'Peserta (Menutup Soal)'
            : 'Peserta (Meninggalkan Halaman)';
    }
    wtIsSubmitting = true;
    if (errEl) errEl.style.display = 'none';
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="bi bi-arrow-repeat animate-spin"></i> Mengirim Jawaban...'; }

    const compactBackup = 'PSB_TEST_START\\n' + JSON.stringify({
        id: payload.id,
        testId: payload.testId,
        testName: payload.testName,
        tahunAjaranAktif: payload.tahunAjaranAktif,
        nomorRegistrasi: payload.nomorRegistrasi,
        namaLengkap: payload.namaLengkap,
        tanggalLahir: payload.tanggalLahir,
        noHp: payload.noHp,
        submittedAt: payload.submittedAt,
        submitReason: payload.submitReason,
        leaveWarningCount: payload.leaveWarningCount,
        answers: payload.answers,
    }) + '\\nPSB_TEST_END';

    window.__wtBackupTxt = compactBackup;
    window.__wtBackupName = 'Jawaban_' + (payload.namaLengkap || 'Peserta').replace(/[^a-zA-Z0-9_-]/g, '_') + '.txt';
    const shortWa = "Assalamu'alaikum Admin PSB " + WT_META.ponpesName + ",\\n\\nSaya telah menyelesaikan *" + WT_META.testName + "*.\\n• Nama: *" + payload.namaLengkap + "*" + (payload.nomorRegistrasi ? "\\n• No. Reg: " + payload.nomorRegistrasi : "") + "\\n• No. WA: " + payload.noHp;
    window.__wtWaMessage = WT_META.submissionMethod === 'whatsapp' ? (shortWa + "\\n\\n" + compactBackup) : shortWa;

    const modal = document.getElementById('wtResultModal');
    const titleEl = document.getElementById('wtResultTitle');
    const descEl = document.getElementById('wtResultDesc');
    const btnWa = document.getElementById('wtBtnOpenWa');
    const btnCopy = document.getElementById('wtBtnCopyWa');
    const autoTitle = submitReason === 'timeout'
        ? 'Waktu Habis — Jawaban Terkirim!'
        : submitReason === 'schedule_end'
        ? 'Jadwal Ujian Ditutup — Jawaban Terkirim!'
        : (submitReason === 'tab_leave' || submitReason === 'page_close')
        ? 'Meninggalkan Halaman — Jawaban Terkirim Otomatis!'
        : 'Jawaban Berhasil Terkirim!';

    if (WT_META.submissionMethod === 'whatsapp') {
        wtSubmitted = true;
        wtIsSubmitting = false;
        dismissWtPendingBackup();
        if (wtTimerInterval) clearInterval(wtTimerInterval);
        if (wtGateInterval) clearInterval(wtGateInterval);
        if (titleEl) titleEl.textContent = isAutoSubmit ? autoTitle.replace('Terkirim', 'Siap Dikirim') : 'Jawaban Siap Dikirim via WhatsApp';
        if (descEl) descEl.textContent = 'Klik tombol Kirim Konfirmasi via WhatsApp di bawah. Jika pesan terlalu panjang di ponsel Anda, silakan unduh file cadangan .txt dan kirimkan ke panitia.';
        if (btnWa && WT_META.adminPhone) btnWa.style.display = 'flex';
        if (btnCopy) btnCopy.style.display = 'flex';
        if (modal) modal.style.display = 'flex';
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-check-circle-fill"></i> Jawaban Sudah Disiapkan'; }
        return;
    }

    try {
        if (typeof dispatchPsbToCloud !== 'function') {
            throw new Error('Koneksi Cloud PSB belum dikonfigurasi pada Desain Formulir.');
        }
        const wireData = Object.assign({}, payload);
        await dispatchPsbToCloud(null, { data: wireData, pendingFiles: [] });
        wtSubmitted = true;
        wtIsSubmitting = false;
        dismissWtPendingBackup();
        if (wtTimerInterval) clearInterval(wtTimerInterval);
        if (wtGateInterval) clearInterval(wtGateInterval);
        if (titleEl) titleEl.textContent = autoTitle;
        if (descEl) descEl.textContent = WT_META.submissionMethod === 'hybrid'
            ? 'Jawaban Anda sudah masuk ke server panitia. Simpan file cadangan (.txt) sebagai arsip dan kirim konfirmasi singkat ke WhatsApp admin.'
            : 'Jawaban tes tertulis Anda berhasil disimpan ke server panitia PSB. Panitia akan memeriksa hasil tes Anda.';
        if (WT_META.submissionMethod === 'hybrid' && btnWa && WT_META.adminPhone) btnWa.style.display = 'flex';
        if (btnCopy) btnCopy.style.display = 'none';
        if (modal) modal.style.display = 'flex';
        if (btn) { btn.innerHTML = '<i class="bi bi-check-circle-fill"></i> Terkirim ke Server'; }
    } catch (err) {
        wtIsSubmitting = false;
        savePendingBackup(payload);
        if (titleEl) titleEl.textContent = 'Gagal Mengirim ke Server';
        if (descEl) descEl.textContent = 'Terjadi kendala koneksi: ' + (err && err.message ? err.message : err) + '. Jawaban sudah diamankan sementara di browser. Silakan unduh file cadangan (.txt) atau salin format jawaban untuk dikirim manual ke panitia.';
        if (btnWa && WT_META.adminPhone) btnWa.style.display = 'flex';
        if (btnCopy) btnCopy.style.display = 'flex';
        if (modal) modal.style.display = 'flex';
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-send-check-fill text-lg"></i> Coba Kirim Ulang'; }
    }
}
</script>
</body>
</html>`;
}

export type WrittenTestPrintMode = 'participant' | 'answer_key';
export type WrittenTestNumberingMode = 'auto' | 'arabic' | 'latin';

export interface PrintableMcOption {
    letter: string;
    displayLetter: string;
    text: string;
    dir: 'rtl' | 'ltr';
    hasArabic: boolean;
    isCorrect?: boolean;
}

export interface PrintableMatchingLeftItem {
    index: number;
    indexLabel: string;
    id: string;
    text: string;
    dir: 'rtl' | 'ltr';
    hasArabic: boolean;
    correctLetter?: string;
    correctDisplayLetter?: string;
}

export interface PrintableMatchingRightChoice {
    letter: string;
    displayLetter: string;
    text: string;
    dir: 'rtl' | 'ltr';
    hasArabic: boolean;
}

export interface PrintableWrittenTestQuestion {
    number: number;
    numberLabel: string;
    id: string;
    type: PsbWrittenTestQuestion['type'];
    section?: string;
    stimulus?: string;
    stimulusHasArabic?: boolean;
    stimulusDir?: 'rtl' | 'ltr';
    imageDataUrl?: string;
    imageCaption?: string;
    essayLines?: number;
    prompt: string;
    points: number;
    promptDir: 'rtl' | 'ltr';
    promptHasArabic: boolean;
    useArabicOptions: boolean;
    options?: PrintableMcOption[];
    correctLetter?: string;
    correctDisplayLetter?: string;
    correctLetters?: string[];
    correctDisplayLetters?: string[];
    trueFalseAnswer?: boolean;
    matchingLeft?: PrintableMatchingLeftItem[];
    matchingRight?: PrintableMatchingRightChoice[];
    essayKeyNote?: string;
}

export interface WrittenTestPrintableModel {
    mode: WrittenTestPrintMode;
    numberingMode: WrittenTestNumberingMode;
    useArabicNumbers: boolean;
    optionsColumns: 'auto' | 1 | 2;
    seed: number;
    packetCode: string;
    totalPoints: number;
    autoCount: number;
    essayCount: number;
    hasAnyArabic: boolean;
    questions: PrintableWrittenTestQuestion[];
}

export interface BuildPrintableModelOptions {
    mode?: WrittenTestPrintMode;
    numberingMode?: WrittenTestNumberingMode;
    seed?: number;
    shuffleQuestions?: boolean;
    shuffleOptions?: boolean;
}

function createSeededRng(seed: number): () => number {
    let state = (Math.floor(Math.abs(seed)) || 1) >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function seededShuffle<T>(items: T[], rng: () => number): T[] {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
const ARABIC_CHOICE_LETTERS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي'];

export function toArabicIndicNumber(value: number | string): string {
    return String(value).replace(/\d/g, (d) => ARABIC_INDIC_DIGITS[Number(d)]);
}

export function getArabicChoiceLetter(index: number): string {
    if (index >= 0 && index < ARABIC_CHOICE_LETTERS.length) return ARABIC_CHOICE_LETTERS[index];
    return toArabicIndicNumber(index + 1);
}

export function getChoiceLetter(index: number): string {
    if (index < 26) return String.fromCharCode(65 + index);
    return String.fromCharCode(65 + Math.floor(index / 26) - 1) + String.fromCharCode(65 + (index % 26));
}

export function formatQuestionNumber(num: number, useArabic: boolean): string {
    return useArabic ? toArabicIndicNumber(num) : String(num);
}

export function formatChoiceLetter(index: number, useArabic: boolean): string {
    return useArabic ? getArabicChoiceLetter(index) : getChoiceLetter(index);
}

export function shouldUseArabicNumberingForQuestions(
    questions: Array<Pick<PsbWrittenTestQuestion, 'prompt'>>,
    mode: WrittenTestNumberingMode = 'auto'
): boolean {
    if (mode === 'arabic') return true;
    if (mode === 'latin') return false;
    if (questions.length === 0) return false;
    const rtlCount = questions.filter((q) => getAutoTextDir(q.prompt) === 'rtl').length;
    return rtlCount >= Math.ceil(questions.length * 0.6);
}

export function formatWrittenTestPacketCode(seed: number): string {
    const normalized = Math.floor(Math.abs(seed)) % 9000 + 1000;
    return `PKT-${normalized}`;
}

export function buildWrittenTestPrintableModel(
    template: PsbWrittenTestTemplate,
    options: BuildPrintableModelOptions = {}
): WrittenTestPrintableModel {
    const mode: WrittenTestPrintMode = options.mode === 'answer_key' ? 'answer_key' : 'participant';
    const numberingMode: WrittenTestNumberingMode =
        options.numberingMode === 'arabic' || options.numberingMode === 'latin' ? options.numberingMode : 'auto';
    const seed = Number.isFinite(options.seed) ? Math.floor(Math.abs(options.seed as number)) || 1001 : 1001;
    const shouldShuffleQuestions = Boolean(options.shuffleQuestions);
    const shouldShuffleOptions = Boolean(options.shuffleOptions);
    const rng = createSeededRng(seed);

    const sourceQuestions = template.questions || [];
    const orderedQuestions = shouldShuffleQuestions ? seededShuffle(sourceQuestions, rng) : [...sourceQuestions];
    const useArabicNumbers = shouldUseArabicNumberingForQuestions(orderedQuestions, numberingMode);

    let totalPoints = 0;
    let autoCount = 0;
    let essayCount = 0;
    let hasAnyArabic = containsArabicText(template.name) || containsArabicText(template.instructions);

    const questions: PrintableWrittenTestQuestion[] = orderedQuestions.map((q, idx) => {
        const pts = Math.max(0, Number(q.points) || 0);
        totalPoints += pts;
        if (q.type === 'essay') essayCount += 1;
        else autoCount += 1;

        const promptText = String(q.prompt || '');
        const promptHasArabic = containsArabicText(promptText);
        if (promptHasArabic) hasAnyArabic = true;
        const promptDir = getAutoTextDir(promptText);
        const stimulusText = String(q.stimulus || '').trim();
        const stimulusHasArabic = containsArabicText(stimulusText);
        if (stimulusHasArabic) hasAnyArabic = true;
        const safeImg = sanitizeQuestionImageUrl(q.imageDataUrl);
        if (q.section && containsArabicText(q.section)) hasAnyArabic = true;
        const useArabicOptions =
            numberingMode === 'arabic' ? true : numberingMode === 'latin' ? false : promptDir === 'rtl';

        const base: PrintableWrittenTestQuestion = {
            number: idx + 1,
            numberLabel: formatQuestionNumber(idx + 1, useArabicNumbers),
            id: q.id,
            type: q.type,
            section: q.section?.trim() || undefined,
            stimulus: stimulusText || undefined,
            stimulusHasArabic: stimulusText ? stimulusHasArabic : undefined,
            stimulusDir: stimulusText ? getAutoTextDir(stimulusText) : undefined,
            imageDataUrl: safeImg || undefined,
            imageCaption: safeImg && q.imageCaption?.trim() ? q.imageCaption.trim() : undefined,
            essayLines: typeof q.essayLines === 'number' && q.essayLines > 0 ? Math.min(15, Math.max(2, Math.floor(q.essayLines))) : undefined,
            prompt: promptText,
            points: pts,
            promptDir,
            promptHasArabic,
            useArabicOptions,
        };

        if (q.type === 'multiple_choice' || q.type === 'multiple_select') {
            const rawOptions = (q.options || []).map((text, optIdx) => ({
                text: String(text || ''),
                originalIndex: optIdx,
            }));
            const arranged = shouldShuffleOptions ? seededShuffle(rawOptions, rng) : rawOptions;
            const keySet =
                q.type === 'multiple_choice'
                    ? new Set(hasValidMultipleChoiceKey(q) ? [q.correctOptionIndex as number] : [])
                    : new Set(getNormalizedMultipleSelectKeys(q));

            const correctLetters: string[] = [];
            const correctDisplayLetters: string[] = [];
            const optionsOut: PrintableMcOption[] = arranged.map((item, arrangedIdx) => {
                const letter = getChoiceLetter(arrangedIdx);
                const displayLetter = formatChoiceLetter(arrangedIdx, useArabicOptions);
                const optHasArabic = containsArabicText(item.text);
                if (optHasArabic) hasAnyArabic = true;
                const isKey = keySet.has(item.originalIndex);
                if (isKey && mode === 'answer_key') {
                    correctLetters.push(letter);
                    correctDisplayLetters.push(displayLetter);
                }
                const entry: PrintableMcOption = {
                    letter,
                    displayLetter,
                    text: item.text,
                    dir: getAutoTextDir(item.text),
                    hasArabic: optHasArabic,
                };
                if (mode === 'answer_key') {
                    entry.isCorrect = isKey;
                }
                return entry;
            });

            base.options = optionsOut;
            if (mode === 'answer_key' && correctLetters.length > 0) {
                base.correctLetter = correctLetters.join(',');
                base.correctDisplayLetter = correctDisplayLetters.join(', ');
                base.correctLetters = correctLetters;
                base.correctDisplayLetters = correctDisplayLetters;
            }
            return base;
        }

        if (q.type === 'true_false') {
            if (mode === 'answer_key' && hasValidTrueFalseKey(q)) {
                base.trueFalseAnswer = q.trueFalseAnswer;
                base.correctLetter = q.trueFalseAnswer ? 'B' : 'S';
                base.correctDisplayLetter = q.trueFalseAnswer
                    ? (useArabicOptions ? 'صحيح' : 'Benar')
                    : (useArabicOptions ? 'خطأ' : 'Salah');
            }
            return base;
        }

        if (q.type === 'matching') {
            const pairs = q.matchingPairs || [];
            // Always shuffle the right column deterministically so offline sheets never align 1-A, 2-B, 3-C.
            // If a shuffle still lands identically on lists of length >= 2, rotate by 1 slot deterministically.
            const indexedRights = pairs.map((p, i) => ({
                pairId: p.id,
                text: String(p.right || ''),
                origIdx: i,
            }));
            let shuffledRights = seededShuffle(indexedRights, rng);
            if (
                shuffledRights.length >= 2 &&
                shuffledRights.every((item, i) => item.origIdx === i)
            ) {
                shuffledRights = [...shuffledRights.slice(1), shuffledRights[0]];
            }

            const letterByPairId = new Map<string, string>();
            const displayLetterByPairId = new Map<string, string>();
            const matchingRight: PrintableMatchingRightChoice[] = shuffledRights.map((item, rIdx) => {
                const letter = getChoiceLetter(rIdx);
                const displayLetter = formatChoiceLetter(rIdx, useArabicOptions);
                letterByPairId.set(item.pairId, letter);
                displayLetterByPairId.set(item.pairId, displayLetter);
                const rightHasArabic = containsArabicText(item.text);
                if (rightHasArabic) hasAnyArabic = true;
                return {
                    letter,
                    displayLetter,
                    text: item.text,
                    dir: getAutoTextDir(item.text),
                    hasArabic: rightHasArabic,
                };
            });

            const matchingLeft: PrintableMatchingLeftItem[] = pairs.map((p, lIdx) => {
                const leftText = String(p.left || '');
                const leftHasArabic = containsArabicText(leftText);
                if (leftHasArabic) hasAnyArabic = true;
                const entry: PrintableMatchingLeftItem = {
                    index: lIdx + 1,
                    indexLabel: formatQuestionNumber(lIdx + 1, useArabicOptions),
                    id: p.id,
                    text: leftText,
                    dir: getAutoTextDir(leftText),
                    hasArabic: leftHasArabic,
                };
                if (mode === 'answer_key') {
                    entry.correctLetter = letterByPairId.get(p.id) || '';
                    entry.correctDisplayLetter = displayLetterByPairId.get(p.id) || '';
                }
                return entry;
            });

            base.matchingLeft = matchingLeft;
            base.matchingRight = matchingRight;
            return base;
        }

        // Essay question
        if (mode === 'answer_key' && q.essayKeyNote) {
            if (containsArabicText(q.essayKeyNote)) hasAnyArabic = true;
            base.essayKeyNote = q.essayKeyNote;
        }
        return base;
    });

    return {
        mode,
        numberingMode,
        useArabicNumbers,
        optionsColumns: template.optionsColumns || 'auto',
        seed,
        packetCode: formatWrittenTestPacketCode(seed),
        totalPoints,
        autoCount,
        essayCount,
        hasAnyArabic,
        questions,
    };
}

export type PointDistributionMode = 'ratio' | 'percentage' | 'equal';

export interface TypeWeightMap {
    multiple_choice: number;
    multiple_select: number;
    true_false: number;
    matching: number;
    essay: number;
}

export const DEFAULT_QUESTION_TYPE_RATIOS: TypeWeightMap = {
    multiple_choice: 1,
    multiple_select: 1.5,
    true_false: 1,
    matching: 2,
    essay: 3,
};

export interface DistributePointsOptions {
    targetTotal: number;
    mode: PointDistributionMode;
    ratios?: TypeWeightMap;
    percentages?: TypeWeightMap;
}

export interface CategoryPointsSummary {
    type: PsbWrittenTestQuestion['type'];
    count: number;
    minPoints: number;
    maxPoints: number;
    subtotal: number;
}

export interface DistributePointsResult {
    targetTotal: number;
    actualTotal: number;
    pointsByQuestionId: Record<string, number>;
    questions: PsbWrittenTestQuestion[];
    summary: CategoryPointsSummary[];
}

function allocateIntegerLargestRemainder(rawShares: number[], total: number, minEach: number): number[] {
    const n = rawShares.length;
    if (n === 0) return [];
    const safeTotal = Math.max(minEach * n, Math.round(total));
    const sumWeights = rawShares.reduce((acc, w) => acc + Math.max(0, w), 0);
    const effectiveWeights = sumWeights > 0 ? rawShares.map((w) => Math.max(0, w)) : rawShares.map(() => 1);
    const effSum = effectiveWeights.reduce((acc, w) => acc + w, 0);

    // Reserve minimum per item first so every question stays >= minEach cleanly.
    const remainingBudget = safeTotal - minEach * n;
    if (remainingBudget <= 0) {
        return rawShares.map(() => minEach);
    }

    const exactExtras = effectiveWeights.map((w) => (w / effSum) * remainingBudget);
    const floorExtras = exactExtras.map((v) => Math.floor(v));
    let leftover = remainingBudget - floorExtras.reduce((acc, v) => acc + v, 0);

    const ranked = exactExtras
        .map((val, idx) => ({ idx, frac: val - floorExtras[idx], weight: effectiveWeights[idx] }))
        .sort((a, b) => {
            if (b.frac !== a.frac) return b.frac - a.frac;
            if (b.weight !== a.weight) return b.weight - a.weight;
            return a.idx - b.idx;
        });

    for (let i = 0; i < leftover; i++) {
        floorExtras[ranked[i % n].idx] += 1;
    }

    return floorExtras.map((extra) => extra + minEach);
}

export function getSuggestedTypePercentages(
    questions: PsbWrittenTestQuestion[],
    ratios: TypeWeightMap = DEFAULT_QUESTION_TYPE_RATIOS
): TypeWeightMap {
    const counts: TypeWeightMap = { multiple_choice: 0, multiple_select: 0, true_false: 0, matching: 0, essay: 0 };
    for (const q of questions) {
        counts[q.type] = (counts[q.type] || 0) + 1;
    }
    const presentTypes = (['multiple_choice', 'multiple_select', 'true_false', 'matching', 'essay'] as const).filter(
        (t) => counts[t] > 0
    );
    if (presentTypes.length === 0) {
        return { multiple_choice: 50, multiple_select: 0, true_false: 0, matching: 20, essay: 30 };
    }
    const rawWeights = presentTypes.map((t) => counts[t] * Math.max(0.1, Number(ratios[t]) || 1));
    const allocated = allocateIntegerLargestRemainder(rawWeights, 100, 1);
    const result: TypeWeightMap = { multiple_choice: 0, multiple_select: 0, true_false: 0, matching: 0, essay: 0 };
    presentTypes.forEach((t, idx) => {
        result[t] = allocated[idx];
    });
    return result;
}

export function distributeWrittenTestPoints(
    questions: PsbWrittenTestQuestion[],
    options: DistributePointsOptions
): DistributePointsResult {
    const safeTarget = Math.max(1, Math.round(Number(options.targetTotal) || 100));
    if (questions.length === 0) {
        return {
            targetTotal: safeTarget,
            actualTotal: 0,
            pointsByQuestionId: {},
            questions: [],
            summary: [],
        };
    }

    const ratios: TypeWeightMap = options.ratios || DEFAULT_QUESTION_TYPE_RATIOS;
    const percentages: TypeWeightMap = options.percentages || getSuggestedTypePercentages(questions, ratios);
    const minEach = safeTarget >= questions.length ? 1 : 0;

    let allocated: number[];

    if (options.mode === 'equal') {
        allocated = allocateIntegerLargestRemainder(questions.map(() => 1), safeTarget, minEach);
    } else if (options.mode === 'percentage') {
        const typesOrder: PsbWrittenTestQuestion['type'][] = ['multiple_choice', 'multiple_select', 'true_false', 'matching', 'essay'];
        const presentTypes = typesOrder.filter((t) => questions.some((q) => q.type === t));
        const countByType = (t: PsbWrittenTestQuestion['type']) => questions.filter((q) => q.type === t).length;
        const typeWeights = presentTypes.map((t) => Math.max(0, Number(percentages[t]) || 0));
        const minPerType = presentTypes.map((t) => countByType(t) * minEach);

        const sumTypeWeights = typeWeights.reduce((a, b) => a + b, 0);
        const effTypeWeights = sumTypeWeights > 0 ? typeWeights : presentTypes.map((t) => countByType(t));
        const effSum = effTypeWeights.reduce((a, b) => a + b, 0);

        // Allocate from the full targetTotal first so exact percentages like 50/20/30 stay exact (50/20/30).
        const exactBudgets = effTypeWeights.map((w) => (w / effSum) * safeTarget);
        const budgets = exactBudgets.map((v) => Math.floor(v));
        let budgetRem = safeTarget - budgets.reduce((a, b) => a + b, 0);
        const rankedTypes = exactBudgets
            .map((v, idx) => ({ idx, frac: v - budgets[idx] }))
            .sort((a, b) => (b.frac !== a.frac ? b.frac - a.frac : a.idx - b.idx));
        for (let i = 0; i < budgetRem; i++) {
            budgets[rankedTypes[i % presentTypes.length].idx] += 1;
        }

        // Enforce minPerType by borrowing from categories with surplus above their minimum.
        let deficit = 0;
        for (let i = 0; i < presentTypes.length; i++) {
            if (budgets[i] < minPerType[i]) {
                deficit += minPerType[i] - budgets[i];
                budgets[i] = minPerType[i];
            }
        }
        while (deficit > 0) {
            let bestIdx = -1;
            let maxSurplus = 0;
            for (let i = 0; i < presentTypes.length; i++) {
                const surplus = budgets[i] - minPerType[i];
                if (surplus > maxSurplus) {
                    maxSurplus = surplus;
                    bestIdx = i;
                }
            }
            if (bestIdx === -1) break;
            budgets[bestIdx] -= 1;
            deficit -= 1;
        }

        const budgetByType = new Map<PsbWrittenTestQuestion['type'], number>();
        presentTypes.forEach((t, idx) => {
            budgetByType.set(t, budgets[idx]);
        });

        const pointsMap = new Map<string, number>();
        for (const t of presentTypes) {
            const group = questions.filter((q) => q.type === t);
            const groupAlloc = allocateIntegerLargestRemainder(
                group.map(() => 1),
                budgetByType.get(t) || 0,
                minEach
            );
            group.forEach((q, idx) => pointsMap.set(q.id, groupAlloc[idx]));
        }
        allocated = questions.map((q) => pointsMap.get(q.id) ?? minEach);
    } else {
        // 'ratio' mode
        const rawWeights = questions.map((q) => Math.max(0.1, Number(ratios[q.type]) || 1));
        allocated = allocateIntegerLargestRemainder(rawWeights, safeTarget, minEach);
    }

    const pointsByQuestionId: Record<string, number> = {};
    const updatedQuestions = questions.map((q, idx) => {
        const pts = allocated[idx];
        pointsByQuestionId[q.id] = pts;
        return { ...q, points: pts };
    });

    const typesOrder: PsbWrittenTestQuestion['type'][] = ['multiple_choice', 'multiple_select', 'true_false', 'matching', 'essay'];
    const summary: CategoryPointsSummary[] = typesOrder
        .map((type) => {
            const group = updatedQuestions.filter((q) => q.type === type);
            if (group.length === 0) return null;
            const ptsList = group.map((q) => q.points);
            return {
                type,
                count: group.length,
                minPoints: Math.min(...ptsList),
                maxPoints: Math.max(...ptsList),
                subtotal: ptsList.reduce((acc, v) => acc + v, 0),
            };
        })
        .filter((item): item is CategoryPointsSummary => item !== null);

    const actualTotal = updatedQuestions.reduce((acc, q) => acc + q.points, 0);

    return {
        targetTotal: safeTarget,
        actualTotal,
        pointsByQuestionId,
        questions: updatedQuestions,
        summary,
    };
}

export const DEFAULT_PSB_TEST_WA_ONLINE_TEMPLATE = `*UNDANGAN TES TERTULIS ONLINE PSB*
*{namaPonpesUpper}*
Tahun Ajaran {tahunAjaran}

Assalamu'alaikum Warahmatullahi Wabarakatuh,
Yth. Bapak/Ibu Wali dari Calon Santri:
*{namaLengkap}*

Berikut informasi dan data identitas untuk mengisi formulir *Tes Tertulis Online ({namaTes})*:

*Data Identitas Peserta (salin ke form tes):*
• No. Registrasi: *{noReg}*
• Nama Lengkap: *{namaLengkap}*
• Tanggal Lahir: *{tanggalLahir}*
• No. WA Wali: *{noHp}*
• Jenjang Tujuan: *{jenjang}*

*Link Tes Online:*
{linkTes}

*Jadwal & Durasi:*
• Jadwal Aktif: {jadwalTes}
• Durasi: {durasi}

*Ketentuan Penting:*
{aturanOnline}

{catatanBlock}Mohon pastikan jaringan internet stabil sebelum memulai. Terima kasih atas perhatiannya.
Wassalamu'alaikum Warahmatullahi Wabarakatuh.`;

export const DEFAULT_PSB_TEST_WA_OFFLINE_TEMPLATE = `*UNDANGAN TES TERTULIS LURING (DATANG) PSB*
*{namaPonpesUpper}*
Tahun Ajaran {tahunAjaran}

Assalamu'alaikum Warahmatullahi Wabarakatuh,
Yth. Bapak/Ibu Wali dari Calon Santri:
*{namaLengkap}*

Kami mengundang ananda untuk mengikuti *Tes Tertulis Luring ({namaTes})* dengan rincian sebagai berikut:

*Data Peserta:*
• No. Registrasi: *{noReg}*
• Nama Lengkap: *{namaLengkap}*
• Tanggal Lahir: *{tanggalLahir}*
• No. WA Wali: *{noHp}*
• Jenjang / Jalur: *{jenjang}* ({jalur})

*Jadwal & Lokasi Ujian:*
• Hari/Tanggal: *{tanggalLuring}*
• Waktu: *{jamLuring}*
• Ruang / Lokasi: *{ruangUjian}*

{catatanBlock}Mohon hadir 15 menit sebelum ujian dimulai. Terima kasih.
Wassalamu'alaikum Warahmatullahi Wabarakatuh.`;

export const PSB_TEST_WA_PLACEHOLDERS: ReadonlyArray<{ key: string; label: string }> = [
    { key: 'noReg', label: 'No. Reg' },
    { key: 'namaLengkap', label: 'Nama Santri' },
    { key: 'tanggalLahir', label: 'Tgl Lahir (dd/mm/yyyy)' },
    { key: 'noHp', label: 'No. WA Wali' },
    { key: 'jenjang', label: 'Jenjang' },
    { key: 'jalur', label: 'Jalur' },
    { key: 'gelombang', label: 'Gelombang' },
    { key: 'namaWali', label: 'Nama Wali' },
    { key: 'namaTes', label: 'Nama Tes' },
    { key: 'linkTes', label: 'Link Tes Online' },
    { key: 'jadwalTes', label: 'Jadwal Aktif' },
    { key: 'durasi', label: 'Durasi Timer' },
    { key: 'aturanOnline', label: 'Aturan Online' },
    { key: 'tanggalLuring', label: 'Tgl Luring' },
    { key: 'jamLuring', label: 'Jam Luring' },
    { key: 'ruangUjian', label: 'Ruang/Lokasi' },
    { key: 'catatan', label: 'Catatan' },
];

export function formatIsoDateToDmy(val?: string | null): string {
    const raw = String(val || '').trim();
    if (!raw) return '';
    const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (dmy) {
        return `${dmy[1].padStart(2, '0')}/${dmy[2].padStart(2, '0')}/${dmy[3]}`;
    }
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) {
        return `${iso[3]}/${iso[2]}/${iso[1]}`;
    }
    return raw;
}

export function getPendaftarWaPhone(p: Partial<Pendaftar>): string {
    const candidates = [p.nomorHpWali, p.teleponAyah, p.teleponIbu, (p as any).telepon, p.teleponWali];
    for (const c of candidates) {
        const cleaned = cleanPhoneNumber(c);
        if (cleaned) return cleaned;
    }
    return '';
}

export function getPendaftarDisplayPhone(p: Partial<Pendaftar>): string {
    const rawCandidates = [p.nomorHpWali, p.teleponAyah, p.teleponIbu, (p as any).telepon, p.teleponWali];
    for (const c of rawCandidates) {
        const str = String(c || '').trim();
        if (str && cleanPhoneNumber(str)) return str;
    }
    return '';
}

export function buildWrittenTestWaOnlineRulesText(template?: PsbWrittenTestTemplate): string {
    if (!template) return '• Kerjakan dengan jujur dan mandiri sesuai arahan panitia.';
    const rules: string[] = [];
    const hasWindow = Boolean(
        template.activeWindowEnabled &&
            /^\d{4}-\d{2}-\d{2}$/.test(String(template.activeStartDate || '').trim()) &&
            /^\d{4}-\d{2}-\d{2}$/.test(String(template.activeEndDate || '').trim())
    );
    if (hasWindow) {
        const sDate = formatIsoDateToDmy(template.activeStartDate);
        const sTime = String(template.activeStartTime || '09:00').trim();
        const eDate = formatIsoDateToDmy(template.activeEndDate);
        const eTime = String(template.activeEndTime || '13:00').trim();
        rules.push(`• Link hanya aktif pada ${sDate} pukul ${sTime} s.d. ${eDate} pukul ${eTime} (waktu perangkat). Saat jam tutup tiba, jawaban otomatis dikirim.`);
    }
    const dur = Math.max(0, Math.round(Number(template.durationMinutes) || 0));
    if (dur > 0) {
        rules.push(`• Durasi pengerjaan ${dur} menit; jika waktu habis, jawaban seadanya otomatis dikirim ke server.`);
    }
    if (template.antiLeaveEnabled) {
        const maxWarn = Math.max(0, Math.min(5, Math.round(Number(template.antiLeaveMaxWarnings ?? 1))));
        if (maxWarn === 0) {
            rules.push('• Dilarang pindah tab / menutup halaman soal; pelanggaran pertama langsung mengirim jawaban seadanya.');
        } else {
            rules.push(`• Dilarang pindah tab / menutup halaman soal (toleransi ${maxWarn}× peringatan; pelanggaran berikutnya otomatis mengirim jawaban seadanya).`);
        }
    }
    if (rules.length === 0) {
        rules.push('• Kerjakan dengan jujur dan mandiri sesuai arahan panitia.');
    }
    return rules.join('\n');
}

export interface WrittenTestTemplateMatchResult {
    template?: PsbWrittenTestTemplate;
    matchType: 'exact_jenjang_gelombang' | 'exact_jenjang' | 'exact_gelombang' | 'manual' | 'fallback';
    isMismatch: boolean;
    isGelombangMismatch?: boolean;
}

export function getWrittenTestOnlineLink(
    waSettings: PsbWrittenTestWaSettings,
    templateId?: string
): string {
    const map = waSettings.onlineLinksByTestId;
    if (templateId && map && Object.prototype.hasOwnProperty.call(map, templateId)) {
        return String(map[templateId] || '').trim();
    }
    // Legacy single-link fallback ONLY applies to the explicitly selected template
    // (or when no templateId is provided / map doesn't exist yet) so links never leak across jenjang.
    const legacy = String(waSettings.onlineLink || '').trim();
    if (!legacy) return '';
    if (!templateId) return legacy;
    if (waSettings.selectedTestId && waSettings.selectedTestId === templateId) return legacy;
    if (!waSettings.selectedTestId && (!map || Object.keys(map).length === 0)) return legacy;
    return '';
}

export function resolveWrittenTestTemplateForPendaftar(
    p: Partial<Pendaftar>,
    templates: PsbWrittenTestTemplate[],
    waSettings: PsbWrittenTestWaSettings,
    overrideTestId?: string,
    activeGelombang?: number
): WrittenTestTemplateMatchResult {
    if (!templates || templates.length === 0) {
        return { template: undefined, matchType: 'fallback', isMismatch: false, isGelombangMismatch: false };
    }

    const fallbackTpl =
        templates.find((t) => t.id === waSettings.selectedTestId) || templates[0];

    const hasWaveContext = p.gelombang != null || Boolean(p.customData) || activeGelombang != null;
    const pWave = hasWaveContext ? resolvePendaftarGelombang(p, activeGelombang || 1) : undefined;
    const tplWave = (t?: PsbWrittenTestTemplate) =>
        t?.gelombang != null && Number.isFinite(Number(t.gelombang)) && Number(t.gelombang) >= 1
            ? parsePsbGelombangNumber(t.gelombang, 1)
            : undefined;
    const checkJenjangMismatch = (t?: PsbWrittenTestTemplate) =>
        Boolean(t?.targetJenjangId && p.jenjangId && t.targetJenjangId !== p.jenjangId);
    const checkWaveMismatch = (t?: PsbWrittenTestTemplate) => {
        const tw = tplWave(t);
        return Boolean(tw && pWave != null && tw !== pWave);
    };

    if (overrideTestId) {
        const chosen = templates.find((t) => t.id === overrideTestId) || fallbackTpl;
        return {
            template: chosen,
            matchType: 'manual',
            isMismatch: checkJenjangMismatch(chosen),
            isGelombangMismatch: checkWaveMismatch(chosen),
        };
    }

    const autoMatch = waSettings.autoMatchByJenjang !== false;
    if (!autoMatch) {
        return {
            template: fallbackTpl,
            matchType: 'manual',
            isMismatch: checkJenjangMismatch(fallbackTpl),
            isGelombangMismatch: checkWaveMismatch(fallbackTpl),
        };
    }

    const pickPreferred = (list: PsbWrittenTestTemplate[]) =>
        list.find((t) => t.id === waSettings.selectedTestId) || list[0];

    // 1. Exact jenjang + gelombang
    if (p.jenjangId != null && pWave != null) {
        const exactBoth = templates.filter(
            (t) => t.targetJenjangId === p.jenjangId && tplWave(t) === pWave
        );
        if (exactBoth.length > 0) {
            return {
                template: pickPreferred(exactBoth),
                matchType: 'exact_jenjang_gelombang',
                isMismatch: false,
                isGelombangMismatch: false,
            };
        }
    }

    // 2. Exact jenjang (template covering all waves)
    if (p.jenjangId != null) {
        const exactJenjangAllWaves = templates.filter(
            (t) => t.targetJenjangId === p.jenjangId && !tplWave(t)
        );
        if (exactJenjangAllWaves.length > 0) {
            return {
                template: pickPreferred(exactJenjangAllWaves),
                matchType: 'exact_jenjang',
                isMismatch: false,
                isGelombangMismatch: false,
            };
        }
    }

    // 3. All jenjang + exact gelombang
    if (pWave != null) {
        const exactWaveAllJenjang = templates.filter(
            (t) => !t.targetJenjangId && tplWave(t) === pWave
        );
        if (exactWaveAllJenjang.length > 0) {
            return {
                template: pickPreferred(exactWaveAllJenjang),
                matchType: 'exact_gelombang',
                isMismatch: false,
                isGelombangMismatch: false,
            };
        }
    }

    // 4. Exact jenjang even if gelombang differs (flag gelombang mismatch clearly)
    if (p.jenjangId != null) {
        const sameJenjangAnyWave = templates.filter((t) => t.targetJenjangId === p.jenjangId);
        if (sameJenjangAnyWave.length > 0) {
            const chosen = pickPreferred(sameJenjangAnyWave);
            return {
                template: chosen,
                matchType: 'exact_jenjang',
                isMismatch: false,
                isGelombangMismatch: checkWaveMismatch(chosen),
            };
        }
    }

    return {
        template: fallbackTpl,
        matchType: 'fallback',
        isMismatch: checkJenjangMismatch(fallbackTpl),
        isGelombangMismatch: checkWaveMismatch(fallbackTpl),
    };
}

export function getWrittenTestWaLogKey(pendaftarId: number | string, testId?: string): string {
    return testId ? `${pendaftarId}::${testId}` : String(pendaftarId);
}

export function getWrittenTestWaSentLog(
    sentLogs: PsbWrittenTestWaSettings['sentLogs'],
    pendaftarId: number | string,
    testId?: string
) {
    if (!sentLogs) return undefined;
    if (testId) {
        const exact = sentLogs[getWrittenTestWaLogKey(pendaftarId, testId)];
        if (exact) return exact;
    }
    const legacy = sentLogs[String(pendaftarId)];
    if (!legacy) return undefined;
    if (!testId || !legacy.testId || legacy.testId === testId) return legacy;
    return undefined;
}

export function buildWrittenTestWaVars(
    p: Pendaftar,
    settings: PondokSettings,
    template: PsbWrittenTestTemplate | undefined,
    waSettings: PsbWrittenTestWaSettings
): Record<string, string> {
    const jenjang = settings.jenjang.find((j) => j.id === p.jenjangId)?.nama || '-';
    const noReg = p.nomorRegistrasi?.trim() || getPsbRegistrationNumber(p, jenjang);
    const namaPonpes = settings.namaPonpes || 'Pondok Pesantren';
    const fallbackTa = String(settings.psbConfig?.tahunAjaranAktif || new Date().getFullYear());
    const tahunAjaran = resolvePendaftarTahunAjaran(p, fallbackTa);
    const tglLahirDmy = formatIsoDateToDmy(p.tanggalLahir) || '-';
    const noHp = getPendaftarDisplayPhone(p) || '-';
    const namaWali = p.namaWali || p.namaAyah || p.namaIbu || '-';
    const jalur = p.jalurPendaftaran || 'Reguler';
    const gelombang = `Gelombang ${resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1)}`;
    const namaTes = template?.name || 'Tes Seleksi PSB';

    const hasWindow = Boolean(
        template?.activeWindowEnabled &&
            /^\d{4}-\d{2}-\d{2}$/.test(String(template.activeStartDate || '').trim()) &&
            /^\d{4}-\d{2}-\d{2}$/.test(String(template.activeEndDate || '').trim())
    );
    const jadwalTes = hasWindow
        ? `${formatIsoDateToDmy(template!.activeStartDate)} pukul ${String(template!.activeStartTime || '09:00').trim()} s.d. ${formatIsoDateToDmy(template!.activeEndDate)} pukul ${String(template!.activeEndTime || '13:00').trim()}`
        : 'Sesuai arahan panitia';
    const durasi = (template?.durationMinutes || 0) > 0 ? `${Math.round(Number(template!.durationMinutes))} menit` : 'Tanpa batas timer';
    const resolvedLink = getWrittenTestOnlineLink(waSettings, template?.id);
    const linkTes = resolvedLink || '[TEMPEL LINK TES ONLINE DI SINI]';
    const aturanOnline = buildWrittenTestWaOnlineRulesText(template);

    const offlineDateFormatted = waSettings.offlineDate ? formatIndonesianDateSafe(waSettings.offlineDate) : 'Sesuai jadwal panitia';
    const jamLuring = (waSettings.offlineTime || '').trim() ? `${waSettings.offlineTime!.trim()} WIB s.d. selesai` : 'Sesuai jadwal panitia';
    const ruangUjian = (waSettings.offlineLocation || '').trim() || 'Ruang Ujian PSB';
    const catatan = (waSettings.offlineNotes || '').trim();
    const catatanBlock = catatan ? `*Catatan / Perlengkapan:* ${catatan}\n\n` : '';

    return {
        namaPonpes,
        namaPonpesUpper: namaPonpes.toUpperCase(),
        tahunAjaran,
        noReg,
        namaLengkap: p.namaLengkap || '-',
        tanggalLahir: tglLahirDmy,
        noHp,
        jenjang,
        jalur,
        gelombang,
        namaWali,
        namaTes,
        linkTes,
        jadwalTes,
        durasi,
        aturanOnline,
        tanggalLuring: offlineDateFormatted,
        jamLuring,
        ruangUjian,
        catatan,
        catatanBlock,
    };
}

export function renderWrittenTestWaMessage(templateText: string, vars: Record<string, string>): string {
    const cleanBody = stripPsbWaFooter(String(templateText || ''));
    const rendered = cleanBody.replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match
    );
    return appendPsbWaFooter(rendered);
}

export function getWrittenTestWaMissingWarnings(
    p: Partial<Pendaftar>,
    mode: PsbWrittenTestWaMode,
    waSettings: PsbWrittenTestWaSettings,
    matchInfo?: WrittenTestTemplateMatchResult
): string[] {
    const warnings: string[] = [];
    if (!getPendaftarWaPhone(p)) warnings.push('No. WA kosong/tidak valid');
    if (!formatIsoDateToDmy(p.tanggalLahir)) warnings.push('Tgl lahir kosong');
    if (mode === 'online') {
        const tplId = matchInfo?.template?.id;
        if (!getWrittenTestOnlineLink(waSettings, tplId)) {
            warnings.push(
                matchInfo?.template
                    ? `Link tes "${matchInfo.template.name}" belum diisi`
                    : 'Link tes online belum diisi'
            );
        }
        if (matchInfo?.isMismatch) {
            warnings.push('Jenjang paket tes berbeda');
        } else if (matchInfo?.matchType === 'fallback' && p.jenjangId != null) {
            warnings.push('Belum ada paket khusus jenjang ini');
        }
        if (matchInfo?.isGelombangMismatch) {
            warnings.push('Gelombang paket tes berbeda');
        }
    }
    return warnings;
}
