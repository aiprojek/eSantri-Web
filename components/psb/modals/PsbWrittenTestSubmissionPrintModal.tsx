import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    PondokSettings,
    PsbWrittenTestSubmission,
    PsbWrittenTestTemplate,
} from '../../../types';
import { printToPdfNative } from '../../../utils/pdfGenerator';
import { PrintHeader } from '../../common/PrintHeader';
import {
    containsArabicText,
    formatChoiceLetter,
    formatIsoDateToDmy,
    formatQuestionNumber,
    getAutoTextDir,
    getNormalizedMultipleSelectKeys,
    getWrittenTestTemplateKeySummary,
    gradeWrittenTestSubmission,
    hasValidMultipleChoiceKey,
    hasValidMultipleSelectKey,
    hasValidTrueFalseKey,
    parseMultipleSelectAnswerIndices,
    shouldUseArabicNumberingForQuestions,
    WrittenTestNumberingMode,
} from '../utils/psbWrittenTestUtils';
import {
    FormattedQuestionText,
    getFirstLineDir,
    sanitizeQuestionImageUrl,
} from '../utils/psbQuestionFormat';

interface PsbWrittenTestSubmissionPrintModalProps {
    isOpen: boolean;
    onClose: () => void;
    submissions: PsbWrittenTestSubmission[];
    templates: PsbWrittenTestTemplate[];
    settings: PondokSettings;
    currentYear: string;
    passingScoreDefault?: number;
}

const ARABIC_FONT_HREF = 'https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&display=swap';
const ARABIC_PRINT_CLASS = "wt-print-arabic font-['Amiri','Traditional_Arabic','Scheherazade_New',serif] leading-loose";

function formatSubmitReasonLabel(reason?: PsbWrittenTestSubmission['submitReason'], leaveCount?: number): string {
    if (reason === 'timeout') return 'Otomatis: Waktu Habis';
    if (reason === 'schedule_end') return 'Otomatis: Jam Tutup';
    if (reason === 'tab_leave') return `Otomatis: Pindah Tab${leaveCount ? ` (${leaveCount}×)` : ''}`;
    if (reason === 'page_close') return `Otomatis: Tutup Soal${leaveCount ? ` (${leaveCount}×)` : ''}`;
    return 'Kirim Manual';
}

function formatSubmittedAt(iso?: string): string {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

export const PsbWrittenTestSubmissionPrintModal: React.FC<PsbWrittenTestSubmissionPrintModalProps> = ({
    isOpen,
    onClose,
    submissions,
    templates,
    settings,
    currentYear,
    passingScoreDefault = 70,
}) => {
    const [paperSize, setPaperSize] = useState<'A4' | 'F4'>('A4');
    const [numberingMode, setNumberingMode] = useState<WrittenTestNumberingMode>('auto');
    const [mobileView, setMobileView] = useState<'config' | 'preview'>('preview');
    const [showKop, setShowKop] = useState<boolean>(true);
    const [showKeys, setShowKeys] = useState<boolean>(false);
    const [showAutoScores, setShowAutoScores] = useState<boolean>(false);
    const [showManualBoxes, setShowManualBoxes] = useState<boolean>(true);
    const [showExaminerSign, setShowExaminerSign] = useState<boolean>(true);

    const keyModeSummary = useMemo(() => {
        let hasAnyAutoKey = false;
        let hasAnyKeyOrNote = false;
        let hasAnyManual = false;
        let totalQuestions = 0;
        for (const sub of submissions) {
            const tpl = templates.find((t) => t.id === sub.testId) || templates[0];
            const s = getWrittenTestTemplateKeySummary(tpl);
            totalQuestions += s.totalQuestions;
            if (s.hasAnyAutoKey) hasAnyAutoKey = true;
            if (s.hasAnyKeyOrNote) hasAnyKeyOrNote = true;
            if (s.hasAnyManual || s.totalQuestions === 0) hasAnyManual = true;
        }
        return {
            hasAnyAutoKey,
            hasAnyKeyOrNote,
            hasAnyManual,
            totalQuestions,
        };
    }, [submissions, templates]);

    const submissionIdsKey = useMemo(
        () => submissions.map((s) => `${s.id}:${s.testId}`).join('|'),
        [submissions]
    );

    // Follow template design automatically when the print modal opens:
    // enable keys & auto-scores when answer keys exist, disable them by default when absent.
    useEffect(() => {
        if (!isOpen || submissions.length === 0) return;
        setShowKeys(keyModeSummary.hasAnyKeyOrNote);
        setShowAutoScores(keyModeSummary.hasAnyAutoKey);
        setShowManualBoxes(!keyModeSummary.hasAnyAutoKey || keyModeSummary.hasAnyManual);
    }, [isOpen, submissionIdsKey, keyModeSummary.hasAnyAutoKey, keyModeSummary.hasAnyKeyOrNote, keyModeSummary.hasAnyManual, submissions.length]);

    const hasAnyArabic = useMemo(() => {
        for (const sub of submissions) {
            const tpl = templates.find((t) => t.id === sub.testId) || templates[0];
            if (containsArabicText(sub.testName) || containsArabicText(sub.namaLengkap)) return true;
            for (const q of tpl?.questions || []) {
                if (containsArabicText(q.prompt) || containsArabicText(q.essayKeyNote)) return true;
                if ((q.options || []).some((o) => containsArabicText(o))) return true;
                if ((q.matchingPairs || []).some((p) => containsArabicText(p.left) || containsArabicText(p.right))) return true;
                const ans = sub.answers?.[q.id];
                if (typeof ans === 'string' && containsArabicText(ans)) return true;
                if (ans && typeof ans === 'object' && Object.values(ans).some((v) => containsArabicText(v))) return true;
            }
        }
        return false;
    }, [submissions, templates]);

    if (!isOpen || submissions.length === 0) return null;

    const paperMaxWidthClass = paperSize === 'F4' ? 'max-w-[21.5cm]' : 'max-w-[21cm]';
    const isBatch = submissions.length > 1;

    const handlePrint = () => {
        const label = isBatch
            ? `Lembar_Jawaban_PSB_${submissions.length}_Peserta`
            : `Lembar_Jawaban_${(submissions[0].namaLengkap || 'Peserta').replace(/[/\\?%*:|"<>]/g, '_')}`;
        printToPdfNative('psb-written-test-submission-print-sheet', label, {
            paperSize,
            orientation: 'portrait',
            margin: { top: 1.2, right: 1.2, bottom: 1.2, left: 1.2 },
        });
    };

    return createPortal(
        <div className="fixed inset-0 z-[125] bg-slate-900/75 backdrop-blur-sm flex flex-col overflow-hidden">
            {hasAnyArabic && <link rel="stylesheet" href={ARABIC_FONT_HREF} />}

            {/* Top Bar */}
            <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0 border-b border-slate-800">
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-teal-600/90 flex items-center justify-center shrink-0">
                        <i className="bi bi-printer-fill text-white text-sm"></i>
                    </div>
                    <div className="min-w-0">
                        <div className="font-bold text-sm truncate">
                            Cetak Lembar Jawaban Peserta {isBatch ? `(${submissions.length} Peserta)` : `— ${submissions[0].namaLengkap}`}
                        </div>
                        <div className="text-[11px] text-slate-300 truncate">
                            Siap untuk koreksi manual dengan pulpen · {paperSize} · {showManualBoxes ? 'Dengan kotak skor manual' : 'Mode ringkas'}
                        </div>
                    </div>
                </div>

                <div className="flex items-center gap-2">
                    <div className="flex lg:hidden bg-slate-800 rounded-lg p-0.5 text-[11px] font-bold">
                        <button
                            type="button"
                            onClick={() => setMobileView('config')}
                            className={`px-2.5 py-1 rounded-md ${mobileView === 'config' ? 'bg-teal-600 text-white' : 'text-slate-300'}`}
                        >
                            Opsi
                        </button>
                        <button
                            type="button"
                            onClick={() => setMobileView('preview')}
                            className={`px-2.5 py-1 rounded-md ${mobileView === 'preview' ? 'bg-teal-600 text-white' : 'text-slate-300'}`}
                        >
                            Pratinjau
                        </button>
                    </div>
                    <button
                        type="button"
                        onClick={handlePrint}
                        className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                        <i className="bi bi-printer-fill"></i> Cetak / PDF
                    </button>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800"
                        title="Tutup"
                    >
                        <i className="bi bi-x-lg text-sm"></i>
                    </button>
                </div>
            </div>

            <div className="flex-1 flex overflow-hidden">
                {/* Config Sidebar */}
                <aside
                    className={`${
                        mobileView === 'config' ? 'flex' : 'hidden'
                    } lg:flex w-full lg:w-72 shrink-0 bg-slate-50 border-r border-slate-200 flex-col overflow-y-auto p-4 space-y-4 text-xs`}
                >
                    <div className="space-y-1.5">
                        <div className="font-bold text-slate-700 uppercase text-[10px] tracking-wider">Ukuran Kertas</div>
                        <div className="grid grid-cols-2 gap-1.5">
                            {(['A4', 'F4'] as const).map((sz) => (
                                <button
                                    key={sz}
                                    type="button"
                                    onClick={() => setPaperSize(sz)}
                                    className={`py-1.5 rounded-lg border font-bold ${
                                        paperSize === sz
                                            ? 'bg-teal-700 text-white border-teal-700'
                                            : 'bg-white text-slate-700 border-slate-300'
                                    }`}
                                >
                                    {sz}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="space-y-2 border-t border-slate-200 pt-3">
                        <div className="font-bold text-slate-700 uppercase text-[10px] tracking-wider">Opsi Lembar Koreksi</div>
                        <label className="flex items-start gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={showKop}
                                onChange={(e) => setShowKop(e.target.checked)}
                                className="mt-0.5 rounded text-teal-700"
                            />
                            <span>Tampilkan Kop Resmi Lembaga</span>
                        </label>
                        <label className="flex items-start gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={showManualBoxes}
                                onChange={(e) => setShowManualBoxes(e.target.checked)}
                                className="mt-0.5 rounded text-teal-700"
                            />
                            <span>
                                <strong>Kotak Skor &amp; Ceklis Manual</strong>
                                <span className="block text-[10px] text-slate-500">
                                    Tambahkan pilihan <em>Benar / Salah</em> dan kolom skor tulis tangan di tiap soal.
                                </span>
                            </span>
                        </label>
                        <label className="flex items-start gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={showKeys}
                                onChange={(e) => setShowKeys(e.target.checked)}
                                className="mt-0.5 rounded text-teal-700"
                            />
                            <span>
                                Tampilkan Kunci Jawaban (bila ada)
                                <span className="block text-[10px] text-slate-500">
                                    Nonaktifkan untuk koreksi manual murni tanpa melihat kunci sistem.
                                </span>
                            </span>
                        </label>
                        <label className="flex items-start gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={showAutoScores}
                                onChange={(e) => setShowAutoScores(e.target.checked)}
                                className="mt-0.5 rounded text-teal-700"
                            />
                            <span>Tampilkan Skor Sementara / Otomatis</span>
                        </label>
                        <label className="flex items-start gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={showExaminerSign}
                                onChange={(e) => setShowExaminerSign(e.target.checked)}
                                className="mt-0.5 rounded text-teal-700"
                            />
                            <span>Tampilkan Kolom Total Nilai &amp; Paraf Penguji</span>
                        </label>
                    </div>

                    <div
                        className={`p-3 rounded-xl border text-[11px] leading-relaxed ${
                            keyModeSummary.hasAnyAutoKey
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                                : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                    >
                        <i
                            className={`bi mr-1 ${
                                keyModeSummary.hasAnyAutoKey
                                    ? 'bi-check-circle-fill text-emerald-600'
                                    : 'bi-pencil-square text-amber-600'
                            }`}
                        ></i>
                        {keyModeSummary.hasAnyAutoKey ? (
                            <>
                                <strong>Kunci jawaban terdeteksi</strong> — skor otomatis &amp; kunci aktif secara default (bisa dimatikan di atas).
                            </>
                        ) : (
                            <>
                                <strong>Tidak ada kunci jawaban</strong> — koreksi otomatis dimatikan default &amp; lembar siap dikoreksi manual.
                            </>
                        )}
                    </div>

                    {hasAnyArabic && (
                        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 space-y-1.5">
                            <div className="font-bold flex items-center gap-1.5 text-emerald-900">
                                <i className="bi bi-translate text-emerald-700"></i>
                                Penomoran Soal Arab
                            </div>
                            <select
                                value={numberingMode}
                                onChange={(e) => setNumberingMode(e.target.value as WrittenTestNumberingMode)}
                                className="w-full border border-emerald-300 rounded-lg px-2 py-1.5 text-[11px] font-semibold bg-white text-slate-800"
                            >
                                <option value="auto">Otomatis (Ikuti Bahasa Soal)</option>
                                <option value="arabic">Arab (١، ٢ · أ، ب، ج، د)</option>
                                <option value="latin">Latin (1, 2 · A, B, C, D)</option>
                            </select>
                        </div>
                    )}

                    <div className="p-3 rounded-xl bg-slate-100 border border-slate-200 text-[11px] text-slate-700 leading-relaxed">
                        <i className="bi bi-info-circle-fill text-slate-500 mr-1"></i>
                        Saat dicetak massal, tiap peserta otomatis dimulai di <strong>halaman baru</strong>.
                    </div>
                </aside>

                {/* Preview Canvas */}
                <div
                    className={`${
                        mobileView === 'preview' ? 'flex' : 'hidden'
                    } lg:flex flex-1 bg-slate-200/80 overflow-y-auto p-4 sm:p-6 justify-center items-start`}
                >
                    <div
                        id="psb-written-test-submission-print-sheet"
                        className={`w-full ${paperMaxWidthClass} bg-white shadow-xl border border-slate-300 text-slate-900`}
                    >
                        {submissions.map((sub, subIdx) => {
                            const tpl = templates.find((t) => t.id === sub.testId) || templates[0];
                            const questions = tpl?.questions || [];
                            const useArabicNumbers = shouldUseArabicNumberingForQuestions(questions, numberingMode);
                            const totalMax = questions.reduce((acc, q) => acc + Math.max(0, Number(q.points) || 0), 0);
                            const passing = tpl?.passingScore ?? passingScoreDefault;
                            const graded = gradeWrittenTestSubmission(
                                tpl,
                                sub.answers || {},
                                sub.essayScores || {},
                                passing,
                                sub.manualOverrideScore
                            );
                            const isLast = subIdx === submissions.length - 1;
                            const yearLabel = sub.tahunAjaran || tpl?.tahunAjaranAktif || currentYear || '';

                            return (
                                <div
                                    key={sub.id}
                                    className={`p-6 sm:p-8 space-y-4 ${!isLast ? 'wt-sub-print-page border-b-2 border-dashed border-slate-300' : ''}`}
                                >
                                    {/* Kop Resmi Lengkap */}
                                    {showKop && <PrintHeader settings={settings} compact />}

                                    {/* Document Title */}
                                    <div className="text-center border-b border-slate-400 pb-2">
                                        <h1 className="text-sm sm:text-base font-extrabold uppercase tracking-wider text-slate-900">
                                            Lembar Jawaban Peserta — Koreksi Manual
                                        </h1>
                                        <div className="text-xs font-semibold text-slate-700 mt-0.5">
                                            {sub.testName || tpl?.name || 'Tes Tertulis PSB'}
                                            {yearLabel ? ` · TA ${yearLabel}` : ''}
                                        </div>
                                    </div>

                                    {/* Participant Metadata */}
                                    <div className="border border-slate-400 rounded-md p-3 bg-slate-50/70 grid grid-cols-2 gap-x-6 gap-y-1 text-[11px]">
                                        <div className="flex gap-1.5">
                                            <span className="text-slate-600 w-24 shrink-0">Nama Peserta</span>
                                            <span>: <strong className="text-slate-900">{sub.namaLengkap || '-'}</strong></span>
                                        </div>
                                        <div className="flex gap-1.5">
                                            <span className="text-slate-600 w-24 shrink-0">No. Registrasi</span>
                                            <span>: <strong className="font-mono">{sub.nomorRegistrasi || '-'}</strong></span>
                                        </div>
                                        <div className="flex gap-1.5">
                                            <span className="text-slate-600 w-24 shrink-0">Tanggal Lahir</span>
                                            <span>: <strong className="font-mono">{formatIsoDateToDmy(sub.tanggalLahir) || '-'}</strong></span>
                                        </div>
                                        <div className="flex gap-1.5">
                                            <span className="text-slate-600 w-24 shrink-0">No. WA / HP</span>
                                            <span>: <strong className="font-mono">{sub.noHp || '-'}</strong></span>
                                        </div>
                                        <div className="flex gap-1.5">
                                            <span className="text-slate-600 w-24 shrink-0">Waktu Kirim</span>
                                            <span>: <span className="font-mono">{formatSubmittedAt(sub.submittedAt)}</span></span>
                                        </div>
                                        <div className="flex gap-1.5">
                                            <span className="text-slate-600 w-24 shrink-0">Status Kirim</span>
                                            <span>: <strong>{formatSubmitReasonLabel(sub.submitReason, sub.leaveWarningCount)}</strong></span>
                                        </div>
                                    </div>

                                    {/* Questions + Participant Answers */}
                                    <div className="space-y-3">
                                        {questions.length === 0 ? (
                                            <div className="p-4 border border-dashed border-slate-400 rounded-md text-xs text-slate-600 text-center">
                                                Template soal tidak ditemukan untuk hasil tes ini (kemungkinan input manual atau template telah dihapus).
                                            </div>
                                        ) : (
                                            (() => {
                                                let lastSection = '';
                                                return questions.map((q, qIdx) => {
                                                const sectionLabel = q.section?.trim() || '';
                                                const showSectionBanner = Boolean(sectionLabel && sectionLabel !== lastSection);
                                                if (sectionLabel) lastSection = sectionLabel;

                                                const ans = sub.answers?.[q.id];
                                                const bd = graded.breakdown.find((b) => b.questionId === q.id);
                                                const promptHasAr = containsArabicText(q.prompt);
                                                const promptDir = getAutoTextDir(q.prompt);
                                                const headerDir = numberingMode === 'arabic' ? 'rtl' : numberingMode === 'latin' ? 'ltr' : getFirstLineDir(q.prompt);
                                                const useArabicOptions =
                                                    numberingMode === 'arabic'
                                                        ? true
                                                        : numberingMode === 'latin'
                                                        ? false
                                                        : promptDir === 'rtl';
                                                const qNumLabel = formatQuestionNumber(qIdx + 1, useArabicNumbers);
                                                const safeImg = sanitizeQuestionImageUrl(q.imageDataUrl);
                                                const typeLabel =
                                                    q.type === 'multiple_choice'
                                                        ? 'PG'
                                                        : q.type === 'multiple_select'
                                                        ? 'PG Kompleks'
                                                        : q.type === 'true_false'
                                                        ? 'Benar/Salah'
                                                        : q.type === 'matching'
                                                        ? 'Menjodohkan'
                                                        : 'Isian';

                                                return (
                                                    <React.Fragment key={q.id}>
                                                    {showSectionBanner && (
                                                        <div
                                                            dir={getAutoTextDir(sectionLabel)}
                                                            className={`pt-2 pb-1 border-b-2 border-slate-800 text-xs font-extrabold uppercase tracking-wide text-slate-900 ${
                                                                containsArabicText(sectionLabel) ? `${ARABIC_PRINT_CLASS} text-[14px]` : ''
                                                            } ${getAutoTextDir(sectionLabel) === 'rtl' ? 'text-right' : 'text-left'}`}
                                                        >
                                                            <FormattedQuestionText text={sectionLabel} inline dir={getAutoTextDir(sectionLabel)} />
                                                        </div>
                                                    )}
                                                    <div
                                                        className="wt-print-question border border-slate-300 rounded-md p-3 space-y-2 text-[11px]"
                                                    >
                                                        {/* Question Header */}
                                                        <div
                                                            dir={headerDir}
                                                            className="flex items-start justify-between gap-2 border-b border-slate-200 pb-1.5"
                                                        >
                                                            <div className="flex items-start gap-1.5 flex-1 min-w-0">
                                                                <span
                                                                    dir={useArabicNumbers ? 'rtl' : 'ltr'}
                                                                    style={{ unicodeBidi: 'isolate' }}
                                                                    className={`font-extrabold text-slate-900 shrink-0 ${
                                                                        useArabicNumbers ? `${ARABIC_PRINT_CLASS} text-[14px] leading-snug` : ''
                                                                    }`}
                                                                >
                                                                    <span dir="ltr">{qNumLabel}</span>.
                                                                </span>
                                                                <div className="flex-1 min-w-0 space-y-1.5">
                                                                    {q.stimulus?.trim() && (
                                                                        <div className="p-2 rounded border border-slate-300 bg-slate-50/70 text-[10.5px] leading-relaxed">
                                                                            <FormattedQuestionText text={q.stimulus} />
                                                                        </div>
                                                                    )}
                                                                    {safeImg && (
                                                                        <figure className="my-1 text-center">
                                                                            <img
                                                                                src={safeImg}
                                                                                alt={`Gambar soal ${qIdx + 1}`}
                                                                                className="max-h-56 mx-auto rounded border border-slate-300 object-contain"
                                                                                referrerPolicy="no-referrer"
                                                                            />
                                                                            {q.imageCaption?.trim() && (
                                                                                <figcaption className="text-[9.5px] text-slate-600 italic mt-0.5">
                                                                                    {q.imageCaption.trim()}
                                                                                </figcaption>
                                                                            )}
                                                                        </figure>
                                                                    )}
                                                                    <div
                                                                        className={`font-semibold text-slate-900 ${
                                                                            promptHasAr ? 'text-[13px] leading-relaxed' : ''
                                                                        }`}
                                                                    >
                                                                        <FormattedQuestionText text={q.prompt} />
                                                                    </div>
                                                                </div>
                                                            </div>
                                                            <span
                                                                dir="ltr"
                                                                className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-700 whitespace-nowrap"
                                                            >
                                                                {typeLabel} · {q.points} poin
                                                            </span>
                                                        </div>

                                                        {/* Body by Question Type */}
                                                        {(q.type === 'multiple_choice' || q.type === 'multiple_select') && (() => {
                                                            const opts = q.options || [];
                                                            const isMulti = q.type === 'multiple_select';
                                                            const pickedSet = isMulti
                                                                ? new Set(parseMultipleSelectAnswerIndices(ans))
                                                                : (() => {
                                                                      const pickedRaw = typeof ans === 'string' ? ans.trim() : '';
                                                                      const idx = /^\d+$/.test(pickedRaw)
                                                                          ? Number(pickedRaw)
                                                                          : opts.findIndex((o) => o.trim().toLowerCase() === pickedRaw.toLowerCase());
                                                                      return new Set(idx >= 0 ? [idx] : []);
                                                                  })();
                                                            const keySet = isMulti
                                                                ? new Set(hasValidMultipleSelectKey(q) ? getNormalizedMultipleSelectKeys(q) : [])
                                                                : new Set(hasValidMultipleChoiceKey(q) ? [q.correctOptionIndex as number] : []);

                                                            return (
                                                                <div
                                                                    dir={useArabicOptions ? 'rtl' : 'ltr'}
                                                                    className={`space-y-1.5 ${useArabicOptions ? 'pr-4' : 'pl-4'}`}
                                                                >
                                                                    <div className="space-y-1">
                                                                        {opts.map((opt, optIdx) => {
                                                                            const displayLetter = formatChoiceLetter(optIdx, useArabicOptions);
                                                                            const isPicked = pickedSet.has(optIdx);
                                                                            const isKey = showKeys && keySet.has(optIdx);
                                                                            const optAr = containsArabicText(opt);
                                                                            const optDir = getAutoTextDir(opt);
                                                                            return (
                                                                                <div
                                                                                    key={optIdx}
                                                                                    dir={useArabicOptions ? 'rtl' : 'ltr'}
                                                                                    className={`flex items-start gap-2 px-2 py-1 rounded border ${
                                                                                        isPicked
                                                                                            ? 'border-slate-900 bg-slate-100 font-bold'
                                                                                            : isKey
                                                                                            ? 'border-emerald-600 bg-emerald-50/70'
                                                                                            : 'border-transparent'
                                                                                    }`}
                                                                                >
                                                                                    <span
                                                                                        className={`inline-flex items-center justify-center border border-slate-800 shrink-0 text-[9px] font-bold ${
                                                                                            isMulti ? 'w-3.5 h-3.5 rounded-sm mt-0.5' : 'w-3.5 h-3.5 rounded-full mt-0.5'
                                                                                        }`}
                                                                                    >
                                                                                        {isPicked ? '✓' : ''}
                                                                                    </span>
                                                                                    <span
                                                                                        style={{ unicodeBidi: 'isolate' }}
                                                                                        className={`font-bold shrink-0 ${
                                                                                            useArabicOptions ? `${ARABIC_PRINT_CLASS} text-[13.5px]` : 'font-mono'
                                                                                        }`}
                                                                                    >
                                                                                        {displayLetter}.
                                                                                    </span>
                                                                                    <span
                                                                                        dir={optDir}
                                                                                        className={`flex-1 ${
                                                                                            optAr ? `${ARABIC_PRINT_CLASS} text-[13.5px]` : ''
                                                                                        } ${optDir === 'rtl' ? 'text-right' : 'text-left'}`}
                                                                                    >
                                                                                        <FormattedQuestionText text={opt} inline dir={optDir} />
                                                                                    </span>
                                                                                    <span dir="ltr" className="shrink-0 flex items-center gap-1 text-[9.5px] font-bold">
                                                                                        {isPicked && (
                                                                                            <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white">
                                                                                                Jawaban
                                                                                            </span>
                                                                                        )}
                                                                                        {isKey && (
                                                                                            <span className="px-1.5 py-0.5 rounded border border-emerald-700 text-emerald-800 bg-emerald-50">
                                                                                                Kunci
                                                                                            </span>
                                                                                        )}
                                                                                    </span>
                                                                                </div>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                    {pickedSet.size === 0 && (
                                                                        <div dir="ltr" className="text-[10.5px] italic text-slate-500">
                                                                            — Peserta tidak menjawab —
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            );
                                                        })()}

                                                        {q.type === 'true_false' && (() => {
                                                            const norm = typeof ans === 'string' ? ans.trim().toLowerCase() : '';
                                                            const pickedBool =
                                                                norm === 'true' || norm === 'benar' || norm === '1' || norm === 'صحيح'
                                                                    ? true
                                                                    : norm === 'false' || norm === 'salah' || norm === '0' || norm === 'خطأ'
                                                                    ? false
                                                                    : undefined;
                                                            const hasKey = hasValidTrueFalseKey(q);
                                                            const pairs = [
                                                                { val: true, label: useArabicOptions ? 'صحيح (Benar)' : 'Benar' },
                                                                { val: false, label: useArabicOptions ? 'خطأ (Salah)' : 'Salah' },
                                                            ];
                                                            return (
                                                                <div className="flex flex-wrap gap-2 pl-4">
                                                                    {pairs.map((p) => {
                                                                        const isPicked = pickedBool === p.val;
                                                                        const isKey = showKeys && hasKey && q.trueFalseAnswer === p.val;
                                                                        return (
                                                                            <span
                                                                                key={String(p.val)}
                                                                                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded border text-[11px] ${
                                                                                    isPicked
                                                                                        ? 'border-slate-900 bg-slate-100 font-bold'
                                                                                        : isKey
                                                                                        ? 'border-emerald-600 bg-emerald-50'
                                                                                        : 'border-slate-300 text-slate-500'
                                                                                }`}
                                                                            >
                                                                                <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-slate-800 text-[9px]">
                                                                                    {isPicked ? '✓' : ''}
                                                                                </span>
                                                                                <span>{p.label}</span>
                                                                                {isKey && (
                                                                                    <span className="text-[9px] font-bold px-1 rounded border border-emerald-700 text-emerald-800 bg-emerald-50">
                                                                                        Kunci
                                                                                    </span>
                                                                                )}
                                                                            </span>
                                                                        );
                                                                    })}
                                                                    {pickedBool === undefined && (
                                                                        <span className="text-[10.5px] italic text-slate-500 self-center">
                                                                            — Peserta tidak menjawab —
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            );
                                                        })()}

                                                        {q.type === 'matching' && (() => {
                                                            const map = ans && typeof ans === 'object' ? (ans as Record<string, string>) : {};
                                                            const pairs = q.matchingPairs || [];
                                                            return (
                                                                <table
                                                                    dir={useArabicOptions ? 'rtl' : 'ltr'}
                                                                    className="w-full border-collapse border border-slate-300 text-[10.5px]"
                                                                >
                                                                    <thead>
                                                                        <tr className="bg-slate-100">
                                                                            <th className={`border border-slate-300 px-2 py-1 w-[35%] ${useArabicOptions ? 'text-right' : 'text-left'}`}>
                                                                                {useArabicOptions ? 'العبارة' : 'Pernyataan'}
                                                                            </th>
                                                                            <th className={`border border-slate-300 px-2 py-1 ${useArabicOptions ? 'text-right' : 'text-left'}`}>
                                                                                Jawaban Peserta
                                                                            </th>
                                                                            {showKeys && (
                                                                                <th className={`border border-slate-300 px-2 py-1 w-[28%] ${useArabicOptions ? 'text-right' : 'text-left'}`}>
                                                                                    Kunci Benar
                                                                                </th>
                                                                            )}
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody>
                                                                        {pairs.map((pair) => {
                                                                            const pAns = map[pair.id] || '';
                                                                            const leftAr = containsArabicText(pair.left);
                                                                            const ansAr = containsArabicText(pAns);
                                                                            const rightAr = containsArabicText(pair.right);
                                                                            return (
                                                                                <tr key={pair.id}>
                                                                                    <td
                                                                                        dir={getAutoTextDir(pair.left)}
                                                                                        className={`border border-slate-300 px-2 py-1 font-medium ${leftAr ? `${ARABIC_PRINT_CLASS} text-[13px]` : ''}`}
                                                                                    >
                                                                                        <FormattedQuestionText text={pair.left} inline dir={getAutoTextDir(pair.left)} />
                                                                                    </td>
                                                                                    <td
                                                                                        dir={getAutoTextDir(pAns)}
                                                                                        className={`border border-slate-300 px-2 py-1 ${ansAr ? `${ARABIC_PRINT_CLASS} text-[13px]` : ''}`}
                                                                                    >
                                                                                        {pAns || <span className="italic text-slate-400">(Kosong)</span>}
                                                                                    </td>
                                                                                    {showKeys && (
                                                                                        <td
                                                                                            dir={getAutoTextDir(pair.right)}
                                                                                            className={`border border-slate-300 px-2 py-1 text-emerald-900 bg-emerald-50/40 ${rightAr ? `${ARABIC_PRINT_CLASS} text-[13px]` : ''}`}
                                                                                        >
                                                                                            <FormattedQuestionText text={pair.right} inline dir={getAutoTextDir(pair.right)} />
                                                                                        </td>
                                                                                    )}
                                                                                </tr>
                                                                            );
                                                                        })}
                                                                    </tbody>
                                                                </table>
                                                            );
                                                        })()}

                                                        {q.type === 'essay' && (() => {
                                                            const essayText = typeof ans === 'string' ? ans.trim() : '';
                                                            const ansAr = containsArabicText(essayText);
                                                            const ansDir = getAutoTextDir(essayText);
                                                            return (
                                                                <div className="space-y-1.5 pl-4">
                                                                    <div
                                                                        dir={ansDir}
                                                                        className={`min-h-[42px] p-2 rounded border border-slate-300 bg-slate-50/50 whitespace-pre-wrap ${
                                                                            ansAr ? `${ARABIC_PRINT_CLASS} text-[13.5px]` : ''
                                                                        } ${ansDir === 'rtl' ? 'text-right' : 'text-left'}`}
                                                                    >
                                                                        {essayText || (
                                                                            <span className="italic text-slate-400">— Peserta tidak menjawab —</span>
                                                                        )}
                                                                    </div>
                                                                    {showKeys && q.essayKeyNote?.trim() && (
                                                                        <div
                                                                            dir={getAutoTextDir(q.essayKeyNote)}
                                                                            className={`p-2 rounded border border-amber-300 bg-amber-50/70 text-[10px] text-amber-950 ${
                                                                                containsArabicText(q.essayKeyNote) ? `${ARABIC_PRINT_CLASS} text-[13px]` : ''
                                                                            }`}
                                                                        >
                                                                            <strong dir="ltr" className="font-sans">Rubrik / Kunci: </strong>
                                                                            <FormattedQuestionText text={q.essayKeyNote} dir={getAutoTextDir(q.essayKeyNote)} />
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            );
                                                        })()}

                                                        {/* Manual Grading Footer Row */}
                                                        {(showManualBoxes || showAutoScores) && (
                                                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-dashed border-slate-300 text-[10.5px]">
                                                                <div className="flex items-center gap-3 text-slate-700">
                                                                    {showManualBoxes && (
                                                                        <>
                                                                            <span className="inline-flex items-center gap-1">
                                                                                <span className="inline-block w-3 h-3 border border-slate-800"></span>
                                                                                Benar
                                                                            </span>
                                                                            <span className="inline-flex items-center gap-1">
                                                                                <span className="inline-block w-3 h-3 border border-slate-800"></span>
                                                                                Salah
                                                                            </span>
                                                                            <span className="inline-flex items-center gap-1">
                                                                                <span className="inline-block w-3 h-3 border border-slate-800"></span>
                                                                                Sebagian
                                                                            </span>
                                                                        </>
                                                                    )}
                                                                    {showAutoScores && bd && (
                                                                        bd.isAutoGraded ? (
                                                                            <span className="text-slate-600 font-mono">
                                                                                Skor sistem: <strong>{bd.earned}/{bd.max}</strong>
                                                                            </span>
                                                                        ) : (
                                                                            <span className="text-amber-800 font-semibold">
                                                                                Koreksi manual
                                                                            </span>
                                                                        )
                                                                    )}
                                                                </div>
                                                                {showManualBoxes && (
                                                                    <div className="font-semibold text-slate-800 whitespace-nowrap">
                                                                        Skor Manual: <span className="inline-block w-12 border-b border-slate-800">&nbsp;</span> / {q.points}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                    </React.Fragment>
                                                );
                                                });
                                            })()
                                        )}
                                    </div>

                                    {/* Summary & Examiner Signature */}
                                    {showExaminerSign && (
                                        <div className="wt-print-question border-t-2 border-slate-800 pt-3 mt-4 grid grid-cols-1 sm:grid-cols-12 gap-4 text-[11px]">
                                            <div className="sm:col-span-7 border border-slate-400 rounded-md p-2.5 space-y-1.5">
                                                <div className="font-bold text-slate-900">Rekap Koreksi Manual &amp; Catatan Penguji:</div>
                                                <div className="text-slate-700 flex flex-wrap gap-x-6 gap-y-1">
                                                    <span>Total Poin Soal: <strong>{totalMax}</strong></span>
                                                    {showAutoScores && (
                                                        graded.gradingStatus === 'menunggu_koreksi' ? (
                                                            <span>
                                                                Skor Otomatis Sementara: <strong>{graded.autoScoreEarned}/{graded.autoScoreMax}</strong>
                                                            </span>
                                                        ) : (
                                                            <span>Skor Sistem Saat Ini: <strong>{graded.finalScore}</strong></span>
                                                        )
                                                    )}
                                                </div>
                                                <div className="pt-1 space-y-2.5">
                                                    <div className="border-b border-dotted border-slate-400 min-h-[16px] text-[10px] text-slate-600">
                                                        {sub.catatanPenguji || '\u00A0'}
                                                    </div>
                                                    <div className="border-b border-dotted border-slate-400">&nbsp;</div>
                                                </div>
                                            </div>
                                            <div className="sm:col-span-5 border border-slate-400 rounded-md p-2.5 flex flex-col justify-between text-center">
                                                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-300">
                                                    <span className="font-bold uppercase text-[10px] text-slate-700">Nilai Akhir</span>
                                                    <div className="w-20 h-9 border-2 border-slate-900 rounded flex items-center justify-center font-black text-base">
                                                        {showAutoScores && graded.gradingStatus === 'selesai' ? graded.finalScore : ''}
                                                    </div>
                                                </div>
                                                <div className="pt-2">
                                                    <div className="text-[10px] text-slate-600">Penguji / Korektor,</div>
                                                    <div className="h-10"></div>
                                                    <div className="border-t border-slate-700 pt-0.5 text-[10px] text-slate-500">
                                                        Nama &amp; Paraf
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};
