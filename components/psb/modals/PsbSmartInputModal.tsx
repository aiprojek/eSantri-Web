import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { PsbWrittenTestQuestion, PsbWrittenTestQuestionType } from '../../../types';
import { containsArabicText, formatChoiceLetter, getAutoTextDir } from '../utils/psbWrittenTestUtils';
import {
    convertSmartQuestionType,
    ParsedSmartQuestion,
    parseSmartQuestionsText,
    SMART_INPUT_SAMPLE_TEXT,
    splitSmartEssaySubItems,
    toWrittenTestQuestions,
} from '../utils/psbSmartQuestionParser';

interface PsbSmartInputModalProps {
    isOpen: boolean;
    onClose: () => void;
    existingCount: number;
    onApply: (questions: PsbWrittenTestQuestion[], mode: 'append' | 'replace') => void;
}

export const PsbSmartInputModal: React.FC<PsbSmartInputModalProps> = ({
    isOpen,
    onClose,
    existingCount,
    onApply,
}) => {
    const [rawText, setRawText] = useState<string>('');
    const [parsedItems, setParsedItems] = useState<ParsedSmartQuestion[]>([]);
    const [hasParsed, setHasParsed] = useState<boolean>(false);
    const [applyMode, setApplyMode] = useState<'append' | 'replace'>('append');
    const [mobileTab, setMobileTab] = useState<'input' | 'preview'>('input');

    const stats = useMemo(() => {
        let mc = 0;
        let matching = 0;
        let essay = 0;
        let review = 0;
        for (const item of parsedItems) {
            if (item.type === 'multiple_choice') mc += 1;
            else if (item.type === 'matching') matching += 1;
            else essay += 1;
            if (item.needsReview) review += 1;
        }
        return { mc, matching, essay, review, total: parsedItems.length };
    }, [parsedItems]);

    if (!isOpen) return null;

    const runParse = (text: string) => {
        const result = parseSmartQuestionsText(text);
        setParsedItems(result);
        setHasParsed(true);
        if (result.length > 0) {
            setMobileTab('preview');
        }
    };

    const handleLoadSample = () => {
        setRawText(SMART_INPUT_SAMPLE_TEXT);
        runParse(SMART_INPUT_SAMPLE_TEXT);
    };

    const handleClear = () => {
        setRawText('');
        setParsedItems([]);
        setHasParsed(false);
        setApplyMode('append');
        setMobileTab('input');
    };

    const handleClose = () => {
        setApplyMode('append');
        onClose();
    };

    const handleTypeChange = (tempId: string, nextType: PsbWrittenTestQuestionType) => {
        setParsedItems((prev) =>
            prev.map((item) => (item.tempId === tempId ? convertSmartQuestionType(item, nextType) : item))
        );
    };

    const handlePointsChange = (tempId: string, points: number) => {
        setParsedItems((prev) =>
            prev.map((item) => (item.tempId === tempId ? { ...item, points: Math.max(1, points || 1) } : item))
        );
    };

    const handleMcKeyChange = (tempId: string, optIdx: number) => {
        setParsedItems((prev) =>
            prev.map((item) =>
                item.tempId === tempId
                    ? {
                          ...item,
                          correctOptionIndex: optIdx,
                          hasExplicitKey: true,
                          needsReview: false,
                          reviewHint: undefined,
                      }
                    : item
            )
        );
    };

    const handleSplitSubItems = (tempId: string) => {
        setParsedItems((prev) => {
            const next: ParsedSmartQuestion[] = [];
            for (const item of prev) {
                if (item.tempId === tempId) {
                    next.push(...splitSmartEssaySubItems(item));
                } else {
                    next.push(item);
                }
            }
            return next;
        });
    };

    const handleRemoveItem = (tempId: string) => {
        setParsedItems((prev) => prev.filter((item) => item.tempId !== tempId));
    };

    const handleConfirmApply = () => {
        if (parsedItems.length === 0) return;
        const questions = toWrittenTestQuestions(parsedItems);
        onApply(questions, existingCount > 0 ? applyMode : 'replace');
        handleClear();
        onClose();
    };

    return createPortal(
        <div className="fixed inset-0 z-[120] bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-6xl h-[92vh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center shrink-0">
                            <i className="bi bi-magic text-white text-sm"></i>
                        </div>
                        <div className="min-w-0">
                            <h3 className="font-bold text-sm truncate">Smart Input Soal (Paste dari Word / Teks)</h3>
                            <p className="text-[11px] text-slate-300 truncate">
                                Deteksi otomatis Pilihan Ganda, Menjodohkan, dan Isian (termasuk sub-poin a/b) secara offline.
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <div className="flex lg:hidden bg-slate-800 rounded-lg p-0.5 text-[11px] font-bold">
                            <button
                                type="button"
                                onClick={() => setMobileTab('input')}
                                className={`px-2.5 py-1 rounded-md ${mobileTab === 'input' ? 'bg-indigo-600 text-white' : 'text-slate-300'}`}
                            >
                                Teks Word
                            </button>
                            <button
                                type="button"
                                onClick={() => setMobileTab('preview')}
                                className={`px-2.5 py-1 rounded-md ${mobileTab === 'preview' ? 'bg-indigo-600 text-white' : 'text-slate-300'}`}
                            >
                                Pratinjau ({stats.total})
                            </button>
                        </div>
                        <button
                            type="button"
                            onClick={handleClose}
                            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold"
                        >
                            Tutup
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 min-h-0 overflow-hidden">
                    {/* Left: Input Textarea */}
                    <section
                        className={`${
                            mobileTab === 'input' ? 'flex' : 'hidden'
                        } lg:flex flex-col p-4 gap-3 border-r border-slate-200 min-h-0 bg-slate-50/60`}
                    >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800">
                                1. Tempel Soal dari Word / Ketik Langsung
                            </span>
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={handleLoadSample}
                                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold"
                                >
                                    Muat Contoh Format
                                </button>
                                <button
                                    type="button"
                                    onClick={handleClear}
                                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-semibold"
                                >
                                    Bersihkan
                                </button>
                            </div>
                        </div>

                        <textarea
                            dir="auto"
                            value={rawText}
                            onChange={(e) => setRawText(e.target.value)}
                            placeholder={`Tempel soal di sini...\n\nContoh:\n1. Rukun Islam berjumlah...\na. Tiga\n*b. Lima\nc. Enam\n\n2. Jelaskan istilah berikut:\na. Koperasi\nb. Puskesmas`}
                            className={`flex-1 w-full rounded-xl border border-slate-300 bg-white p-3.5 text-xs leading-relaxed resize-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none ${
                                containsArabicText(rawText) ? 'font-serif text-sm leading-loose' : 'font-mono'
                            }`}
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[10.5px] text-slate-500 leading-snug max-w-md">
                                Tips: Kunci PG bisa pakai <code>*b.</code>, <code>(benar)</code>, atau <code>Kunci: B</code>. Menjodohkan pakai <code>→</code>, <code>-&gt;</code>, <code>=</code>, <code>|</code>, atau <strong>Tab</strong> dari tabel Word.
                            </div>
                            <button
                                type="button"
                                onClick={() => runParse(rawText)}
                                disabled={!rawText.trim()}
                                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 shadow-2xs"
                            >
                                <i className="bi bi-search"></i> Deteksi Soal Otomatis
                            </button>
                        </div>
                    </section>

                    {/* Right: Preview Parsed Results */}
                    <section
                        className={`${
                            mobileTab === 'preview' ? 'flex' : 'hidden'
                        } lg:flex flex-col p-4 gap-3 min-h-0 bg-white overflow-hidden`}
                    >
                        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                            <span className="text-xs font-bold text-slate-800">
                                2. Hasil Deteksi ({stats.total} soal)
                            </span>
                            {stats.total > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-bold">
                                    <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                                        PG: {stats.mc}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
                                        Jodoh: {stats.matching}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                                        Isian: {stats.essay}
                                    </span>
                                    {stats.review > 0 && (
                                        <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 border border-orange-300">
                                            Perlu dicek: {stats.review}
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>

                        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
                            {parsedItems.length === 0 ? (
                                <div className="h-full min-h-[220px] rounded-xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-center p-6 space-y-2 text-slate-500">
                                    <i className="bi bi-card-checklist text-4xl text-slate-300"></i>
                                    <div className="text-sm font-bold text-slate-700">
                                        {hasParsed ? 'Tidak Ada Soal yang Terbaca' : 'Belum Ada Pratinjau'}
                                    </div>
                                    <p className="text-xs max-w-sm">
                                        {hasParsed
                                            ? 'Pastikan soal dipisahkan dengan nomor (1., 2., ...) atau baris kosong, lalu klik Deteksi Soal Otomatis lagi.'
                                            : 'Tempel soal di panel kiri lalu klik "Deteksi Soal Otomatis" (atau coba "Muat Contoh Format").'}
                                    </p>
                                </div>
                            ) : (
                                parsedItems.map((item, idx) => (
                                    <div
                                        key={item.tempId}
                                        className={`rounded-xl border p-3 space-y-2 text-xs ${
                                            item.needsReview
                                                ? 'border-orange-300 bg-orange-50/30'
                                                : 'border-slate-200 bg-slate-50/40'
                                        }`}
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="w-6 h-6 rounded-md bg-slate-800 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                                                    {idx + 1}
                                                </span>
                                                <select
                                                    value={item.type}
                                                    onChange={(e) =>
                                                        handleTypeChange(item.tempId, e.target.value as PsbWrittenTestQuestionType)
                                                    }
                                                    className="border border-slate-300 rounded-lg px-2 py-1 text-[11px] font-bold bg-white"
                                                >
                                                    <option value="multiple_choice">Pilihan Ganda</option>
                                                    <option value="matching">Menjodohkan</option>
                                                    <option value="essay">Isian</option>
                                                </select>
                                                <span className="text-[10px] text-slate-500">{item.detectedReason}</span>
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                                <label className="flex items-center gap-1 text-[11px] text-slate-600 font-semibold">
                                                    Poin:
                                                    <input
                                                        type="number"
                                                        min={1}
                                                        value={item.points}
                                                        onChange={(e) =>
                                                            handlePointsChange(item.tempId, Number(e.target.value) || 1)
                                                        }
                                                        className="w-12 border border-slate-300 rounded-md px-1.5 py-0.5 text-center font-bold bg-white"
                                                    />
                                                </label>
                                                <button
                                                    type="button"
                                                    onClick={() => handleRemoveItem(item.tempId)}
                                                    className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                                    title="Hapus item ini"
                                                >
                                                    <i className="bi bi-trash"></i>
                                                </button>
                                            </div>
                                        </div>

                                        {item.needsReview && item.reviewHint && (
                                            <div className="text-[10.5px] text-orange-900 bg-orange-100/80 border border-orange-200 rounded-lg px-2.5 py-1 flex flex-wrap items-center justify-between gap-2">
                                                <span>
                                                    <i className="bi bi-exclamation-circle-fill mr-1"></i>
                                                    {item.reviewHint}
                                                </span>
                                                {item.type === 'essay' && item.subItems.length >= 2 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleSplitSubItems(item.tempId)}
                                                        className="px-2 py-0.5 rounded bg-white hover:bg-amber-50 border border-amber-400 text-amber-900 font-bold text-[10px] whitespace-nowrap"
                                                    >
                                                        Pecah Sub-soal ({item.subItems.length})
                                                    </button>
                                                )}
                                            </div>
                                        )}

                                        {!item.needsReview && item.type === 'essay' && item.subItems.length >= 2 && (
                                            <div className="flex justify-end">
                                                <button
                                                    type="button"
                                                    onClick={() => handleSplitSubItems(item.tempId)}
                                                    className="px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-[10px]"
                                                >
                                                    <i className="bi bi-scissors mr-1"></i> Pecah Sub-soal ({item.subItems.length})
                                                </button>
                                            </div>
                                        )}

                                        <div
                                            dir={getAutoTextDir(item.prompt)}
                                            className={`whitespace-pre-line font-semibold text-slate-800 leading-relaxed ${
                                                containsArabicText(item.prompt) ? 'font-serif text-sm leading-loose' : ''
                                            } ${getAutoTextDir(item.prompt) === 'rtl' ? 'text-right' : ''}`}
                                        >
                                            {item.prompt || '(Kosong)'}
                                        </div>

                                        {item.type === 'multiple_choice' && (() => {
                                            const isRtlPrompt = getAutoTextDir(item.prompt) === 'rtl';
                                            return (
                                            <div dir={isRtlPrompt ? 'rtl' : 'ltr'} className={`space-y-1 ${isRtlPrompt ? 'pr-1' : 'pl-1'}`}>
                                                {item.options.map((opt, oIdx) => {
                                                    const isKey = oIdx === item.correctOptionIndex;
                                                    const optDir = getAutoTextDir(opt);
                                                    return (
                                                        <label
                                                            key={oIdx}
                                                            dir={isRtlPrompt ? 'rtl' : 'ltr'}
                                                            className={`flex items-start gap-2 px-2 py-1 rounded-lg border cursor-pointer ${
                                                                isKey
                                                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-semibold'
                                                                    : 'bg-white border-slate-200 text-slate-700'
                                                            }`}
                                                        >
                                                            <input
                                                                type="radio"
                                                                name={`smart_key_${item.tempId}`}
                                                                checked={isKey}
                                                                onChange={() => handleMcKeyChange(item.tempId, oIdx)}
                                                                className="mt-1 accent-emerald-600 shrink-0"
                                                            />
                                                            <span className={`font-bold shrink-0 ${isRtlPrompt ? 'font-serif text-sm' : ''}`}>
                                                                {formatChoiceLetter(oIdx, isRtlPrompt)}.
                                                            </span>
                                                            <span
                                                                dir={optDir}
                                                                className={`flex-1 ${
                                                                    containsArabicText(opt) ? 'font-serif text-sm leading-loose' : ''
                                                                } ${optDir === 'rtl' ? 'text-right' : ''}`}
                                                            >
                                                                {opt || '-'}
                                                            </span>
                                                        </label>
                                                    );
                                                })}
                                            </div>
                                            );
                                        })()}

                                        {item.type === 'matching' && (
                                            <div className="space-y-1">
                                                {item.matchingPairs.map((pair) => (
                                                    <div
                                                        key={pair.id}
                                                        className="grid grid-cols-[1fr_auto_1fr] gap-2 items-center bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-[11px]"
                                                    >
                                                        <span dir={getAutoTextDir(pair.left)} className={getAutoTextDir(pair.left) === 'rtl' ? 'text-right font-serif' : ''}>
                                                            {pair.left || '-'}
                                                        </span>
                                                        <i className="bi bi-arrow-left-right text-purple-500"></i>
                                                        <span dir={getAutoTextDir(pair.right)} className={`font-semibold text-emerald-800 ${getAutoTextDir(pair.right) === 'rtl' ? 'text-right font-serif' : ''}`}>
                                                            {pair.right || '-'}
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {item.type === 'essay' && item.essayKeyNote && (
                                            <div className="text-[11px] bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 text-amber-950">
                                                <span className="font-bold">Rubrik / Kunci:</span>{' '}
                                                <span dir={getAutoTextDir(item.essayKeyNote)} className="whitespace-pre-line">
                                                    {item.essayKeyNote}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    </section>
                </div>

                {/* Footer */}
                <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                        {existingCount > 0 ? (
                            <>
                                <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                                    <input
                                        type="radio"
                                        name="smart_apply_mode"
                                        checked={applyMode === 'append'}
                                        onChange={() => setApplyMode('append')}
                                        className="accent-teal-600"
                                    />
                                    Tambahkan ke daftar ({existingCount} soal lama tetap aman)
                                </label>
                                <label className="flex items-center gap-1.5 font-semibold text-rose-700 cursor-pointer">
                                    <input
                                        type="radio"
                                        name="smart_apply_mode"
                                        checked={applyMode === 'replace'}
                                        onChange={() => setApplyMode('replace')}
                                        className="accent-rose-600"
                                    />
                                    Ganti semua soal lama
                                </label>
                            </>
                        ) : (
                            <span className="text-slate-500">
                                Soal yang diterapkan tetap bisa diedit penuh di Desainer Tes (dan diatur bobotnya ke 100).
                            </span>
                        )}
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={handleClose}
                            className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700"
                        >
                            Batal
                        </button>
                        <button
                            type="button"
                            onClick={handleConfirmApply}
                            disabled={stats.total === 0}
                            className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                        >
                            <i className="bi bi-check2-circle"></i> Terapkan {stats.total} Soal
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};
