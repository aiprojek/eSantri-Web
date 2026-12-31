import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PsbWrittenTestQuestion, PsbWrittenTestQuestionType } from '../../../types';
import {
    DEFAULT_QUESTION_TYPE_RATIOS,
    distributeWrittenTestPoints,
    getSuggestedTypePercentages,
    PointDistributionMode,
    TypeWeightMap,
} from '../utils/psbWrittenTestUtils';

interface PsbWrittenTestPointsModalProps {
    isOpen: boolean;
    onClose: () => void;
    questions: PsbWrittenTestQuestion[];
    onApply: (updatedQuestions: PsbWrittenTestQuestion[], actualTotal: number) => void;
}

const TYPE_META: Record<PsbWrittenTestQuestionType, { label: string; shortLabel: string; badgeClass: string }> = {
    multiple_choice: {
        label: 'Pilihan Ganda',
        shortLabel: 'PG',
        badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    },
    multiple_select: {
        label: 'PG Kompleks',
        shortLabel: 'PGK',
        badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    },
    true_false: {
        label: 'Benar / Salah',
        shortLabel: 'B/S',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    },
    matching: {
        label: 'Menjodohkan',
        shortLabel: 'Jodoh',
        badgeClass: 'bg-purple-50 text-purple-700 border-purple-200',
    },
    essay: {
        label: 'Isian',
        shortLabel: 'Isian',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
    },
};

export const PsbWrittenTestPointsModal: React.FC<PsbWrittenTestPointsModalProps> = ({
    isOpen,
    onClose,
    questions,
    onApply,
}) => {
    const [targetTotal, setTargetTotal] = useState<number>(100);
    const [targetTotalDraft, setTargetTotalDraft] = useState<string>('100');
    const [mode, setMode] = useState<PointDistributionMode>('ratio');
    const [ratios, setRatios] = useState<TypeWeightMap>({ ...DEFAULT_QUESTION_TYPE_RATIOS });
    const [ratioDrafts, setRatioDrafts] = useState<Partial<Record<PsbWrittenTestQuestionType, string>>>({});
    const [percentages, setPercentages] = useState<TypeWeightMap>(() =>
        getSuggestedTypePercentages(questions, DEFAULT_QUESTION_TYPE_RATIOS)
    );

    const counts = useMemo<TypeWeightMap>(() => {
        const res: TypeWeightMap = { multiple_choice: 0, multiple_select: 0, true_false: 0, matching: 0, essay: 0 };
        for (const q of questions) {
            res[q.type] = (res[q.type] || 0) + 1;
        }
        return res;
    }, [questions]);

    const presentTypes = useMemo(
        () =>
            (['multiple_choice', 'multiple_select', 'true_false', 'matching', 'essay'] as PsbWrittenTestQuestionType[]).filter(
                (t) => counts[t] > 0
            ),
        [counts]
    );

    const wasOpenRef = useRef<boolean>(false);

    useEffect(() => {
        if (!isOpen) {
            wasOpenRef.current = false;
            return;
        }
        if (wasOpenRef.current) return;
        wasOpenRef.current = true;
        setPercentages(getSuggestedTypePercentages(questions, ratios));
        setTargetTotalDraft(String(targetTotal));
        setRatioDrafts({});
    }, [isOpen, questions, ratios, targetTotal]);

    const preview = useMemo(
        () =>
            distributeWrittenTestPoints(questions, {
                targetTotal,
                mode,
                ratios,
                percentages,
            }),
        [questions, targetTotal, mode, ratios, percentages]
    );

    if (!isOpen) return null;

    const currentTotal = questions.reduce((acc, q) => acc + Math.max(0, Number(q.points) || 0), 0);
    const pctSum = presentTypes.reduce((acc, t) => acc + (Number(percentages[t]) || 0), 0);
    const targetTooSmall = targetTotal < questions.length;

    const handleResetSuggestedPct = () => {
        setPercentages(getSuggestedTypePercentages(questions, ratios));
    };

    const handleConfirm = () => {
        onApply(preview.questions, preview.actualTotal);
        onClose();
    };

    return createPortal(
        <div className="fixed inset-0 z-[120] bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-teal-600 flex items-center justify-center shrink-0">
                            <i className="bi bi-calculator-fill text-white text-sm"></i>
                        </div>
                        <div className="min-w-0">
                            <h3 className="font-bold text-sm truncate">Atur &amp; Rekomendasikan Poin Soal</h3>
                            <p className="text-[11px] text-slate-300 truncate">
                                Total saat ini: {currentTotal} poin ({questions.length} soal)
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold"
                    >
                        Tutup
                    </button>
                </div>

                {/* Body */}
                <div className="p-5 space-y-4 overflow-y-auto text-xs text-slate-700">
                    {/* Target Total */}
                    <div className="space-y-1.5">
                        <label className="block font-bold text-slate-800">Target Total Poin</label>
                        <div className="flex flex-wrap items-center gap-2">
                            <input
                                type="number"
                                min={1}
                                max={1000}
                                value={targetTotalDraft}
                                onChange={(e) => {
                                    const raw = e.target.value;
                                    setTargetTotalDraft(raw);
                                    const parsed = Number(raw);
                                    if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 1) {
                                        setTargetTotal(Math.min(1000, Math.round(parsed)));
                                    }
                                }}
                                onBlur={() => {
                                    const parsed = Number(targetTotalDraft);
                                    const nextVal = Number.isFinite(parsed) && parsed >= 1 ? Math.min(1000, Math.round(parsed)) : 100;
                                    setTargetTotal(nextVal);
                                    setTargetTotalDraft(String(nextVal));
                                }}
                                className="w-28 border border-slate-300 rounded-xl px-3 py-2 text-sm font-black text-slate-900"
                            />
                            {[50, 100, 200].map((preset) => (
                                <button
                                    key={preset}
                                    type="button"
                                    onClick={() => {
                                        setTargetTotal(preset);
                                        setTargetTotalDraft(String(preset));
                                    }}
                                    className={`px-3 py-1.5 rounded-lg border font-bold transition ${
                                        targetTotal === preset
                                            ? 'bg-teal-600 text-white border-teal-600'
                                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                    }`}
                                >
                                    {preset}
                                </button>
                            ))}
                        </div>
                        {targetTooSmall && (
                            <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                                Target lebih kecil dari jumlah soal ({questions.length}). Sebagian soal bisa mendapat poin 0 — disarankan minimal {questions.length} poin.
                            </p>
                        )}
                    </div>

                    {/* Mode Selector */}
                    <div className="space-y-1.5">
                        <label className="block font-bold text-slate-800">Metode Pembagian Poin</label>
                        <div className="grid grid-cols-3 gap-2">
                            {(
                                [
                                    { id: 'ratio', label: 'Rasio Jenis', desc: 'Bobot relatif' },
                                    { id: 'percentage', label: 'Persentase', desc: '% per kategori' },
                                    { id: 'equal', label: 'Bagi Rata', desc: 'Semua sama' },
                                ] as const
                            ).map((m) => (
                                <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => setMode(m.id)}
                                    className={`p-2.5 rounded-xl border text-center transition ${
                                        mode === m.id
                                            ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-500 text-teal-900'
                                            : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                                    }`}
                                >
                                    <div className="font-bold text-xs">{m.label}</div>
                                    <div className="text-[10px] text-slate-500">{m.desc}</div>
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Mode Inputs */}
                    {mode === 'ratio' && (
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-slate-800">Rasio Bobot per 1 Soal</span>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setRatios({ ...DEFAULT_QUESTION_TYPE_RATIOS });
                                        setRatioDrafts({});
                                    }}
                                    className="text-[11px] font-bold text-teal-700 hover:underline"
                                >
                                    Reset (1 : 2 : 3)
                                </button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                {presentTypes.map((type) => (
                                    <div key={type} className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1">
                                        <div className="flex items-center justify-between gap-1">
                                            <span className="font-bold text-[11px] text-slate-700">{TYPE_META[type].label}</span>
                                            <span className="text-[10px] text-slate-400">×{counts[type]}</span>
                                        </div>
                                        <input
                                            type="number"
                                            min={0.5}
                                            max={20}
                                            step={0.5}
                                            value={ratioDrafts[type] ?? String(ratios[type])}
                                            onChange={(e) => {
                                                const raw = e.target.value;
                                                setRatioDrafts((prev) => ({ ...prev, [type]: raw }));
                                                const parsed = Number(raw);
                                                if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 0.5) {
                                                    setRatios((prev) => ({
                                                        ...prev,
                                                        [type]: Math.min(20, parsed),
                                                    }));
                                                }
                                            }}
                                            onBlur={() => {
                                                const raw = ratioDrafts[type];
                                                if (raw !== undefined) {
                                                    const parsed = Number(raw);
                                                    const nextVal = Number.isFinite(parsed) && parsed >= 0.5 ? Math.min(20, parsed) : 1;
                                                    setRatios((prev) => ({ ...prev, [type]: nextVal }));
                                                    setRatioDrafts((prev) => {
                                                        const copy = { ...prev };
                                                        delete copy[type];
                                                        return copy;
                                                    });
                                                }
                                            }}
                                            className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-center"
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {mode === 'percentage' && (
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold text-slate-800">
                                    Alokasi Persentase per Kategori{' '}
                                    <span className={pctSum === 100 ? 'text-emerald-700' : 'text-amber-700'}>
                                        (Total: {pctSum}%)
                                    </span>
                                </span>
                                <button
                                    type="button"
                                    onClick={handleResetSuggestedPct}
                                    className="text-[11px] font-bold text-teal-700 hover:underline"
                                >
                                    Sarankan Otomatis
                                </button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                {presentTypes.map((type) => (
                                    <div key={type} className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1">
                                        <div className="flex items-center justify-between gap-1">
                                            <span className="font-bold text-[11px] text-slate-700">{TYPE_META[type].label}</span>
                                            <span className="text-[10px] text-slate-400">×{counts[type]}</span>
                                        </div>
                                        <div className="relative">
                                            <input
                                                type="number"
                                                min={0}
                                                max={100}
                                                value={percentages[type]}
                                                onChange={(e) =>
                                                    setPercentages((prev) => ({
                                                        ...prev,
                                                        [type]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                                                    }))
                                                }
                                                className="w-full border border-slate-300 rounded-lg pl-2.5 pr-6 py-1.5 text-xs font-bold text-center"
                                            />
                                            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-400 font-bold">
                                                %
                                            </span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                            {pctSum !== 100 && (
                                <p className="text-[10.5px] text-amber-800">
                                    Jumlah persentase tidak tepat 100% — sistem akan otomatis menormalisasikannya agar total poin tetap pas <strong>{targetTotal}</strong>.
                                </p>
                            )}
                        </div>
                    )}

                    {/* Live Preview Summary */}
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <div className="bg-slate-100 px-3.5 py-2 font-bold text-slate-800 flex items-center justify-between">
                            <span>Pratinjau Saran Poin</span>
                            <span className={`px-2 py-0.5 rounded-full text-[11px] ${preview.actualTotal === targetTotal ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                Total Baru: {preview.actualTotal} poin
                            </span>
                        </div>
                        <table className="w-full text-[11.5px]">
                            <thead>
                                <tr className="border-b border-slate-200 bg-white text-slate-500">
                                    <th className="text-left px-3.5 py-2 font-semibold">Jenis Soal</th>
                                    <th className="text-center px-2 py-2 font-semibold">Jumlah</th>
                                    <th className="text-center px-2 py-2 font-semibold">Poin / Soal</th>
                                    <th className="text-right px-3.5 py-2 font-semibold">Subtotal</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {preview.summary.map((row) => (
                                    <tr key={row.type}>
                                        <td className="px-3.5 py-2">
                                            <span className={`inline-block px-2 py-0.5 rounded-full border text-[10.5px] font-bold ${TYPE_META[row.type].badgeClass}`}>
                                                {TYPE_META[row.type].label}
                                            </span>
                                        </td>
                                        <td className="text-center px-2 py-2 font-semibold">{row.count}</td>
                                        <td className="text-center px-2 py-2 font-bold text-slate-800">
                                            {row.minPoints === row.maxPoints
                                                ? `${row.minPoints} poin`
                                                : `${row.minPoints}–${row.maxPoints} poin`}
                                        </td>
                                        <td className="text-right px-3.5 py-2 font-bold text-slate-900">
                                            {row.subtotal} poin
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <p className="text-[11px] text-slate-500 leading-relaxed flex items-start gap-1.5">
                        <i className="bi bi-info-circle-fill text-teal-600 mt-0.5"></i>
                        <span>
                            Pembulatan dihitung rapi sehingga total tepat <strong>{preview.actualTotal} poin</strong>. Setelah diterapkan, Anda tetap bebas mengubah poin masing-masing soal secara manual.
                        </span>
                    </p>
                </div>

                {/* Footer */}
                <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700"
                    >
                        Batal
                    </button>
                    <button
                        type="button"
                        onClick={handleConfirm}
                        className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs"
                    >
                        <i className="bi bi-check2-circle"></i> Terapkan Poin ({preview.actualTotal})
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};
