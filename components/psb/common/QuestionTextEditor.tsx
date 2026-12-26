import React, { useRef, useState } from 'react';
import { containsArabicText, getAutoTextDir } from '../utils/psbWrittenTestUtils';
import { FormattedQuestionText } from '../utils/psbQuestionFormat';

interface QuestionTextEditorProps {
    label: string;
    value: string;
    onChange: (next: string) => void;
    placeholder?: string;
    rows?: number;
    variant?: 'default' | 'amber';
    labelClassName?: string;
    showHint?: boolean;
}

export const QuestionTextEditor: React.FC<QuestionTextEditorProps> = ({
    label,
    value,
    onChange,
    placeholder,
    rows = 2,
    variant = 'default',
    labelClassName,
    showHint = false,
}) => {
    const [showPreview, setShowPreview] = useState(false);
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    const hasArabic = containsArabicText(value);
    const textDir = getAutoTextDir(value);

    const wrapSelection = (before: string, after: string, fallbackText: string) => {
        const el = textareaRef.current;
        if (!el) {
            onChange(`${value}${before}${fallbackText}${after}`);
            return;
        }
        const start = el.selectionStart ?? value.length;
        const end = el.selectionEnd ?? value.length;
        const selected = value.slice(start, end);

        // Toggle off if selection is already wrapped with the exact markers
        if (
            selected.startsWith(before) &&
            selected.endsWith(after) &&
            selected.length >= before.length + after.length
        ) {
            const unwrapped = selected.slice(before.length, selected.length - after.length);
            const next = value.slice(0, start) + unwrapped + value.slice(end);
            onChange(next);
            requestAnimationFrame(() => {
                el.focus();
                el.setSelectionRange(start, start + unwrapped.length);
            });
            return;
        }

        const beforeSurrounding = value.slice(Math.max(0, start - before.length), start);
        const afterSurrounding = value.slice(end, end + after.length);
        if (beforeSurrounding === before && afterSurrounding === after) {
            const next = value.slice(0, start - before.length) + selected + value.slice(end + after.length);
            onChange(next);
            requestAnimationFrame(() => {
                el.focus();
                el.setSelectionRange(start - before.length, end - before.length);
            });
            return;
        }

        const inner = selected || fallbackText;
        const next = value.slice(0, start) + before + inner + after + value.slice(end);
        onChange(next);
        requestAnimationFrame(() => {
            el.focus();
            el.setSelectionRange(start + before.length, start + before.length + inner.length);
        });
    };

    const toggleLinePrefix = (mode: 'bullet' | 'number' | 'quote') => {
        const el = textareaRef.current;
        if (!el) return;

        const start = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? 0;
        const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
        const lineEndRaw = value.indexOf('\n', end);
        const lineEnd = lineEndRaw === -1 ? value.length : lineEndRaw;

        const block = value.slice(lineStart, lineEnd);
        const lines = block.split('\n');

        const isBulletAll = lines.every((l) => !l.trim() || /^[-*•]\s+/.test(l.trimStart()));
        const isNumberAll = lines.every((l) => !l.trim() || /^\d+\.\s+/.test(l.trimStart()));
        const isQuoteAll = lines.every((l) => !l.trim() || /^>\s?/.test(l.trimStart()));

        let counter = 1;
        const nextLines = lines.map((line) => {
            const stripped = line.replace(/^\s*(?:[-*•]\s+|\d+\.\s+|>\s?)/, '');
            if (!line.trim()) {
                return lines.length === 1
                    ? mode === 'bullet'
                        ? '- '
                        : mode === 'number'
                        ? '1. '
                        : '> '
                    : line;
            }
            if (mode === 'bullet') {
                return isBulletAll ? stripped : `- ${stripped}`;
            }
            if (mode === 'number') {
                return isNumberAll ? stripped : `${counter++}. ${stripped}`;
            }
            return isQuoteAll ? stripped : `> ${stripped}`;
        });

        const replacement = nextLines.join('\n');
        const next = value.slice(0, lineStart) + replacement + value.slice(lineEnd);
        onChange(next);
        requestAnimationFrame(() => {
            el.focus();
            el.setSelectionRange(lineStart, lineStart + replacement.length);
        });
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
        const key = e.key.toLowerCase();
        if (key === 'b') {
            e.preventDefault();
            wrapSelection('**', '**', 'teks tebal');
        } else if (key === 'i') {
            e.preventDefault();
            wrapSelection('*', '*', 'teks miring');
        } else if (key === 'u') {
            e.preventDefault();
            wrapSelection('<u>', '</u>', 'garis bawah');
        }
    };

    const isAmber = variant === 'amber';
    const wrapperBorder = isAmber ? 'border-amber-300 bg-amber-50/30' : 'border-slate-300 bg-white';
    const toolbarBg = isAmber
        ? 'bg-amber-100/60 border-amber-200'
        : 'bg-slate-50 border-slate-200';
    const btnCls = isAmber
        ? 'text-amber-900 hover:bg-amber-200/70'
        : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900';

    return (
        <div>
            <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                <label className={labelClassName || (isAmber ? 'text-[11px] font-bold text-amber-700' : 'text-[11px] font-bold text-slate-500')}>
                    {label}
                </label>
                <button
                    type="button"
                    onClick={() => setShowPreview((p) => !p)}
                    className={`px-2 py-0.5 rounded-md border text-[10.5px] font-bold transition flex items-center gap-1 ${
                        showPreview
                            ? isAmber
                                ? 'bg-amber-600 border-amber-600 text-white'
                                : 'bg-teal-600 border-teal-600 text-white'
                            : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                    }`}
                    title={showPreview ? 'Kembali ke mode tulis' : 'Lihat hasil format teks'}
                >
                    <i className={`bi ${showPreview ? 'bi-pencil-fill' : 'bi-eye-fill'}`}></i>
                    {showPreview ? 'Edit' : 'Pratinjau'}
                </button>
            </div>

            <div className={`rounded-xl border overflow-hidden focus-within:ring-2 ${
                isAmber ? 'focus-within:ring-amber-300/60' : 'focus-within:ring-teal-500/30 focus-within:border-teal-500'
            } ${wrapperBorder}`}>
                {!showPreview && (
                    <div className={`flex flex-wrap items-center gap-0.5 px-1.5 py-1 border-b ${toolbarBg}`}>
                        <button
                            type="button"
                            onClick={() => wrapSelection('**', '**', 'teks tebal')}
                            className={`w-7 h-6 rounded flex items-center justify-center text-xs font-extrabold transition ${btnCls}`}
                            title="Tebal (**teks**) — Ctrl+B"
                            aria-label="Tebal"
                        >
                            B
                        </button>
                        <button
                            type="button"
                            onClick={() => wrapSelection('*', '*', 'teks miring')}
                            className={`w-7 h-6 rounded flex items-center justify-center text-xs italic font-serif font-bold transition ${btnCls}`}
                            title="Miring (*teks*) — Ctrl+I"
                            aria-label="Miring"
                        >
                            I
                        </button>
                        <button
                            type="button"
                            onClick={() => wrapSelection('<u>', '</u>', 'garis bawah')}
                            className={`w-7 h-6 rounded flex items-center justify-center text-xs underline font-bold transition ${btnCls}`}
                            title="Garis Bawah (<u>teks</u>) — Ctrl+U"
                            aria-label="Garis bawah"
                        >
                            U
                        </button>
                        <button
                            type="button"
                            onClick={() => wrapSelection('~~', '~~', 'teks coret')}
                            className={`w-7 h-6 rounded flex items-center justify-center text-xs line-through font-bold transition ${btnCls}`}
                            title="Coret (~~teks~~)"
                            aria-label="Coret"
                        >
                            S
                        </button>
                        <span className={`w-px h-4 mx-1 ${isAmber ? 'bg-amber-300' : 'bg-slate-300'}`} aria-hidden="true"></span>
                        <button
                            type="button"
                            onClick={() => toggleLinePrefix('bullet')}
                            className={`w-7 h-6 rounded flex items-center justify-center text-xs transition ${btnCls}`}
                            title="Daftar poin (- item)"
                            aria-label="Daftar poin"
                        >
                            <i className="bi bi-list-ul"></i>
                        </button>
                        <button
                            type="button"
                            onClick={() => toggleLinePrefix('number')}
                            className={`w-7 h-6 rounded flex items-center justify-center text-xs transition ${btnCls}`}
                            title="Daftar bernomor (1. item)"
                            aria-label="Daftar bernomor"
                        >
                            <i className="bi bi-list-ol"></i>
                        </button>
                        <button
                            type="button"
                            onClick={() => toggleLinePrefix('quote')}
                            className={`w-7 h-6 rounded flex items-center justify-center text-xs transition ${btnCls}`}
                            title="Kutipan (> teks)"
                            aria-label="Kutipan"
                        >
                            <i className="bi bi-quote"></i>
                        </button>
                        <button
                            type="button"
                            onClick={() => wrapSelection('`', '`', 'istilah')}
                            className={`w-7 h-6 rounded flex items-center justify-center text-xs transition ${btnCls}`}
                            title="Sorot / Kode (`teks`)"
                            aria-label="Sorot atau kode"
                        >
                            <i className="bi bi-code"></i>
                        </button>
                        {showHint && (
                            <span className="ml-auto hidden sm:inline text-[10px] text-slate-400 pr-1">
                                Format teks ikut tercetak &amp; tampil di HTML
                            </span>
                        )}
                    </div>
                )}

                {showPreview ? (
                    <div
                        dir={textDir}
                        className={`min-h-[60px] px-3 py-2 text-slate-800 ${
                            isAmber ? 'bg-amber-50/50 text-xs' : 'bg-white text-sm'
                        } ${hasArabic ? 'font-serif text-base leading-loose' : 'leading-relaxed'} ${
                            textDir === 'rtl' ? 'text-right' : 'text-left'
                        }`}
                    >
                        {value.trim() ? (
                            <FormattedQuestionText text={value} dir={textDir} />
                        ) : (
                            <span className="italic text-slate-400 text-xs">(Belum ada teks untuk dipratinjau)</span>
                        )}
                    </div>
                ) : (
                    <textarea
                        ref={textareaRef}
                        rows={rows}
                        dir="auto"
                        value={value}
                        onChange={(e) => onChange(e.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder={placeholder}
                        className={`w-full border-0 outline-none bg-transparent px-3 py-2 resize-y ${
                            isAmber ? 'text-xs' : 'text-sm'
                        } ${hasArabic ? 'font-serif text-base leading-loose' : ''} ${
                            textDir === 'rtl' ? 'text-right' : ''
                        }`}
                    />
                )}
            </div>
        </div>
    );
};
