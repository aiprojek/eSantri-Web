import React, { useCallback, useEffect, useRef, useState } from 'react';
import { containsArabicText, getAutoTextDir } from '../utils/psbWrittenTestUtils';
import { FormattedQuestionText, hasMathFormula } from '../utils/psbQuestionFormat';
import {
    editorElementToQuestionMarkup,
    editorHtmlToQuestionMarkup,
    questionMarkupToEditorHtml,
    syncEditorBlockDirections,
} from '../utils/psbQuestionWysiwyg';

interface QuestionTextEditorProps {
    label: string;
    value: string;
    onChange: (next: string) => void;
    placeholder?: string;
    rows?: number;
    variant?: 'default' | 'amber' | 'teal';
    labelClassName?: string;
    showHint?: boolean;
    /** Optional identifier used for focusing a newly created question prompt. */
    editorId?: string;
}

interface InlineQuestionTextEditorProps {
    value: string;
    onChange: (next: string) => void;
    placeholder?: string;
    className?: string;
}

const MATH_SYMBOLS = ['×', '÷', '±', '≈', '≠', '≤', '≥', '√', 'π', '°', '∞', '½', '¼', '¾', '∑', '∫', '∈', '∪', '∩', '∠', '△', '→'];
const ARABIC_SYMBOLS = ['«', '»', '،', '؛', '؟', '﴾', '﴿', 'ﷺ', 'َ', 'ُ', 'ِ', 'ْ', 'ّ', 'ً', 'ٌ', 'ٍ', 'ـ'];
const MATH_SNIPPETS = [
    { label: 'Pecahan', code: '$\\frac{a}{b}$' },
    { label: 'Akar', code: '$\\sqrt{x}$' },
    { label: 'Pangkat', code: '$x^{2}$' },
    { label: 'Indeks', code: '$H_2O$' },
    { label: 'Sigma', code: '$$\\sum_{i=1}^{n} x_i$$' },
];

interface ActiveToolbarState {
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
    sup: boolean;
    sub: boolean;
    mark: boolean;
    code: boolean;
    ul: boolean;
    ol: boolean;
    quote: boolean;
}

const DEFAULT_ACTIVE_STATE: ActiveToolbarState = {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    sup: false,
    sub: false,
    mark: false,
    code: false,
    ul: false,
    ol: false,
    quote: false,
};

function readActiveStateInside(root: HTMLElement | null): ActiveToolbarState {
    if (!root || typeof window === 'undefined' || typeof document === 'undefined') {
        return DEFAULT_ACTIVE_STATE;
    }
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return DEFAULT_ACTIVE_STATE;
    const anchor = sel.anchorNode;
    if (!anchor || !root.contains(anchor)) return DEFAULT_ACTIVE_STATE;

    const el = anchor.nodeType === 1 ? (anchor as HTMLElement) : anchor.parentElement;
    const qcs = (cmd: string): boolean => {
        try {
            return document.queryCommandState(cmd);
        } catch {
            return false;
        }
    };

    return {
        bold: qcs('bold'),
        italic: qcs('italic'),
        underline: qcs('underline'),
        strike: qcs('strikeThrough'),
        sup: qcs('superscript'),
        sub: qcs('subscript'),
        mark: Boolean(el?.closest('mark')),
        code: Boolean(el?.closest('code')),
        ul: qcs('insertUnorderedList'),
        ol: qcs('insertOrderedList'),
        quote: Boolean(el?.closest('blockquote')),
    };
}

function toggleInlineTagWrap(
    root: HTMLElement,
    tagName: 'mark' | 'code',
    className: string,
    fallbackText: string
): void {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;

    const startEl =
        range.startContainer.nodeType === 1
            ? (range.startContainer as HTMLElement)
            : range.startContainer.parentElement;
    const existingTag = startEl?.closest(tagName);
    if (existingTag && root.contains(existingTag)) {
        const parent = existingTag.parentNode;
        if (parent) {
            const firstMoved = existingTag.firstChild;
            const lastMoved = existingTag.lastChild;
            while (existingTag.firstChild) {
                parent.insertBefore(existingTag.firstChild, existingTag);
            }
            parent.removeChild(existingTag);
            if (firstMoved && lastMoved) {
                const nextRange = document.createRange();
                nextRange.setStartBefore(firstMoved);
                nextRange.setEndAfter(lastMoved);
                sel.removeAllRanges();
                sel.addRange(nextRange);
            }
        }
        return;
    }

    const wrapper = document.createElement(tagName);
    wrapper.className = className;
    if (tagName === 'code') wrapper.setAttribute('dir', 'ltr');

    if (range.collapsed) {
        const txt = document.createTextNode(fallbackText);
        wrapper.appendChild(txt);
        range.insertNode(wrapper);
        const nextRange = document.createRange();
        nextRange.selectNodeContents(txt);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        return;
    }

    try {
        range.surroundContents(wrapper);
    } catch {
        const frag = range.extractContents();
        wrapper.appendChild(frag);
        range.insertNode(wrapper);
    }
    const nextRange = document.createRange();
    nextRange.selectNodeContents(wrapper);
    sel.removeAllRanges();
    sel.addRange(nextRange);
}

function insertPlainTextInEditor(root: HTMLElement, text: string): void {
    root.focus();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !root.contains(sel.anchorNode)) {
        root.appendChild(document.createTextNode(text));
        return;
    }
    // Prefer native insertText so browser undo/redo stack remains intact
    let inserted = false;
    try {
        inserted = document.execCommand('insertText', false, text);
    } catch {
        inserted = false;
    }
    if (!inserted) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const node = document.createTextNode(text);
        range.insertNode(node);
        range.setStartAfter(node);
        range.setEndAfter(node);
        sel.removeAllRanges();
        sel.addRange(range);
    }
}

function toggleBlockquoteInEditor(root: HTMLElement): void {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const anchor = sel.anchorNode;
    if (!anchor || !root.contains(anchor)) return;
    const el = anchor.nodeType === 1 ? (anchor as HTMLElement) : anchor.parentElement;
    const existingQuote = el?.closest('blockquote');
    try {
        if (existingQuote && root.contains(existingQuote)) {
            document.execCommand('formatBlock', false, 'div');
        } else {
            document.execCommand('formatBlock', false, 'blockquote');
        }
    } catch {
        // Fallback manual toggle if formatBlock is unsupported
        if (existingQuote && root.contains(existingQuote) && existingQuote.parentNode) {
            const div = document.createElement('div');
            while (existingQuote.firstChild) div.appendChild(existingQuote.firstChild);
            existingQuote.parentNode.replaceChild(div, existingQuote);
        }
    }
}

function unwrapInlineTagsInSelection(root: HTMLElement, tagNames: ReadonlyArray<'mark' | 'code'>): void {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const tagSet = new Set(tagNames.map((t) => t.toUpperCase()));

    const unwrapEl = (target: HTMLElement) => {
        if (!target.parentNode || !root.contains(target)) return;
        while (target.firstChild) {
            target.parentNode.insertBefore(target.firstChild, target);
        }
        target.parentNode.removeChild(target);
    };

    if (range.collapsed) {
        const node = sel.anchorNode;
        const startEl = node ? (node.nodeType === 1 ? (node as HTMLElement) : node.parentElement) : null;
        if (!startEl || !root.contains(startEl)) return;
        let cur: HTMLElement | null = startEl;
        while (cur && cur !== root) {
            const parent: HTMLElement | null = cur.parentElement;
            if (tagSet.has(cur.tagName)) {
                unwrapEl(cur);
            }
            cur = parent;
        }
        return;
    }

    const selector = tagNames.join(',');
    const candidates = Array.from(root.querySelectorAll<HTMLElement>(selector));
    const intersecting = candidates.filter((el) => {
        try {
            return range.intersectsNode(el);
        } catch {
            return false;
        }
    });
    // Also unwrap ancestor tag(s) enclosing the selection if querySelectorAll missed an outer element
    const ancestor = range.commonAncestorContainer.nodeType === 1
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement;
    let cur = ancestor;
    while (cur && cur !== root) {
        if (tagSet.has(cur.tagName) && !intersecting.includes(cur)) {
            intersecting.push(cur);
        }
        cur = cur.parentElement;
    }
    for (const el of intersecting) {
        unwrapEl(el);
    }
}

function handleRichPaste(
    e: React.ClipboardEvent<HTMLDivElement>,
    root: HTMLElement,
    inline: boolean,
    onAfterPaste: () => void
): void {
    e.preventDefault();
    const html = e.clipboardData?.getData('text/html') || '';
    const plain = e.clipboardData?.getData('text/plain') || '';

    if (html && /<(strong|b|em|i|u|s|strike|del|mark|sup|sub|ul|ol|li|blockquote|code|p|div)\b/i.test(html)) {
        const markup = editorHtmlToQuestionMarkup(html, inline);
        const isSingleInlinePaste =
            inline ||
            (!markup.includes('\n') && !/^(\s*(?:>\s?|[-*•]\s+|\d+\.\s+)|\$\$)/.test(markup));
        const safeEditorHtml = questionMarkupToEditorHtml(markup, isSingleInlinePaste);
        if (safeEditorHtml) {
            let inserted = false;
            try {
                inserted = document.execCommand('insertHTML', false, safeEditorHtml);
            } catch {
                inserted = false;
            }
            if (!inserted) {
                insertPlainTextInEditor(root, markup);
            }
            onAfterPaste();
            return;
        }
    }

    if (plain) {
        insertPlainTextInEditor(root, inline ? plain.replace(/\r?\n+/g, ' ') : plain);
        onAfterPaste();
    }
}

const WYSIWYG_STYLE_TAG_ID = 'wt-wysiwyg-styles';
const WYSIWYG_SHARED_STYLES = `
.wt-wys-surface:empty:before {
    content: attr(data-placeholder);
    color: #94a3b8;
    pointer-events: none;
}
.wt-wys-surface strong, .wt-wys-surface b { font-weight: 800; }
.wt-wys-surface em, .wt-wys-surface i { font-style: italic; }
.wt-wys-surface u { text-decoration: underline; text-underline-offset: 2px; text-decoration-thickness: 1.5px; }
.wt-wys-surface s, .wt-wys-surface strike, .wt-wys-surface del { text-decoration: line-through; opacity: 0.85; }
.wt-wys-surface mark, .wt-wys-surface .wt-wys-mark { background-color: rgba(253, 230, 138, 0.85); color: #0f172a; padding: 0 3px; border-radius: 3px; }
.wt-wys-surface sup { font-size: 0.75em; vertical-align: super; }
.wt-wys-surface sub { font-size: 0.75em; vertical-align: sub; }
.wt-wys-surface code, .wt-wys-surface .wt-wys-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; padding: 1px 4px; border-radius: 4px; background: rgba(15, 23, 42, 0.07); border: 1px solid rgba(15, 23, 42, 0.14); direction: ltr; unicode-bidi: isolate; }
.wt-wys-surface .wt-wys-math { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; padding: 0 4px; border-radius: 4px; background: rgba(79, 70, 229, 0.09); color: #3730a3; border: 1px solid rgba(99, 102, 241, 0.25); direction: ltr; unicode-bidi: isolate; }
.wt-wys-surface .wt-wys-math-block { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; padding: 6px 10px; margin: 4px 0; border-radius: 8px; background: rgba(79, 70, 229, 0.06); color: #3730a3; border: 1px dashed rgba(99, 102, 241, 0.35); direction: ltr; text-align: center; }
.wt-wys-surface ul { list-style-type: disc; padding-left: 1.4em; margin: 0.25em 0; }
.wt-wys-surface ul[dir="rtl"] { padding-left: 0; padding-right: 1.4em; text-align: right; }
.wt-wys-surface ol { list-style-type: decimal; padding-left: 1.4em; margin: 0.25em 0; }
.wt-wys-surface ol[dir="rtl"] { padding-left: 0; padding-right: 1.4em; text-align: right; }
.wt-wys-surface blockquote { margin: 0.3em 0; padding: 0.25em 0.65em; border-left: 3px solid rgba(15, 23, 42, 0.32); background: rgba(15, 23, 42, 0.04); font-style: italic; border-radius: 0 6px 6px 0; }
.wt-wys-surface blockquote[dir="rtl"] { border-left: none; border-right: 3px solid rgba(15, 23, 42, 0.32); text-align: right; border-radius: 6px 0 0 6px; }
.wt-wys-surface .wt-wys-ar, .wt-wys-surface [dir="rtl"] { font-family: 'Amiri', 'Traditional Arabic', 'Scheherazade New', serif; line-height: 1.9; text-align: right; }
`;

function ensureWysiwygStyles(): void {
    if (typeof document === 'undefined') return;
    if (document.getElementById(WYSIWYG_STYLE_TAG_ID)) return;
    const styleEl = document.createElement('style');
    styleEl.id = WYSIWYG_STYLE_TAG_ID;
    styleEl.textContent = WYSIWYG_SHARED_STYLES;
    document.head.appendChild(styleEl);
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
    editorId,
}) => {
    const [mode, setMode] = useState<'wysiwyg' | 'raw'>('wysiwyg');
    const [showSymbols, setShowSymbols] = useState(false);
    const [activeState, setActiveState] = useState<ActiveToolbarState>(DEFAULT_ACTIVE_STATE);
    const editorRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const isInternalChangeRef = useRef(false);

    const hasArabic = containsArabicText(value);
    const hasMath = hasMathFormula(value);
    const textDir = getAutoTextDir(value);

    useEffect(() => {
        ensureWysiwygStyles();
    }, []);

    // Sync external value -> contentEditable (only when NOT driven by internal typing)
    useEffect(() => {
        if (mode !== 'wysiwyg') return;
        const el = editorRef.current;
        if (!el) return;
        if (isInternalChangeRef.current) return;
        const currentMarkup = editorElementToQuestionMarkup(el, false);
        if (currentMarkup !== value) {
            el.innerHTML = questionMarkupToEditorHtml(value, false);
        }
    }, [value, mode]);

    // Track active toolbar formatting states when cursor moves
    useEffect(() => {
        if (mode !== 'wysiwyg') return;
        const onSelectionChange = () => {
            const el = editorRef.current;
            if (!el) return;
            const sel = window.getSelection();
            if (sel && sel.anchorNode && el.contains(sel.anchorNode)) {
                setActiveState(readActiveStateInside(el));
            }
        };
        document.addEventListener('selectionchange', onSelectionChange);
        return () => document.removeEventListener('selectionchange', onSelectionChange);
    }, [mode]);

    const emitFromEditor = useCallback(() => {
        const el = editorRef.current;
        if (!el) return;
        // Clean completely empty residue (<br>, <div><br></div>, <p><br></p>, etc.) so placeholder reappears
        if (!(el.textContent || '').trim() && !el.querySelector('ul,ol,blockquote')) {
            el.innerHTML = '';
        }
        syncEditorBlockDirections(el);
        const nextMarkup = editorElementToQuestionMarkup(el, false);
        isInternalChangeRef.current = true;
        onChange(nextMarkup);
        setActiveState(readActiveStateInside(el));
        setTimeout(() => {
            isInternalChangeRef.current = false;
        }, 0);
    }, [onChange]);

    const execWysiwyg = (command: string, cmdArg?: string) => {
        const el = editorRef.current;
        if (!el) return;
        el.focus();
        try {
            document.execCommand(command, false, cmdArg);
        } catch {
            // ignore unsupported command
        }
        emitFromEditor();
    };

    const insertAtCursorRaw = (snippet: string) => {
        const el = textareaRef.current;
        if (!el) {
            onChange(`${value}${snippet}`);
            return;
        }
        const start = el.selectionStart ?? value.length;
        const end = el.selectionEnd ?? value.length;
        const next = value.slice(0, start) + snippet + value.slice(end);
        onChange(next);
        requestAnimationFrame(() => {
            el.focus();
            el.setSelectionRange(start + snippet.length, start + snippet.length);
        });
    };

    const insertSnippet = (snippet: string) => {
        if (mode === 'raw') {
            insertAtCursorRaw(snippet);
            return;
        }
        const el = editorRef.current;
        if (!el) {
            onChange(`${value}${snippet}`);
            return;
        }
        insertPlainTextInEditor(el, snippet);
        emitFromEditor();
    };

    const wrapRawSelection = (before: string, after: string, fallbackText: string) => {
        const el = textareaRef.current;
        if (!el) {
            onChange(`${value}${before}${fallbackText}${after}`);
            return;
        }
        const start = el.selectionStart ?? value.length;
        const end = el.selectionEnd ?? value.length;
        const selected = value.slice(start, end);
        const inner = selected || fallbackText;
        const next = value.slice(0, start) + before + inner + after + value.slice(end);
        onChange(next);
        requestAnimationFrame(() => {
            el.focus();
            el.setSelectionRange(start + before.length, start + before.length + inner.length);
        });
    };

    const handleFormulaClick = () => {
        if (mode === 'raw') {
            wrapRawSelection('$', '$', '\\frac{a}{b}');
            return;
        }
        const el = editorRef.current;
        if (!el) return;
        el.focus();
        const sel = window.getSelection();
        const selectedText = sel ? sel.toString().trim() : '';
        insertPlainTextInEditor(el, `$${selectedText || '\\frac{a}{b}'}$`);
        emitFromEditor();
    };

    const handleRawKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
        const key = e.key.toLowerCase();
        if (key === 'b') {
            e.preventDefault();
            wrapRawSelection('**', '**', 'teks tebal');
        } else if (key === 'i') {
            e.preventDefault();
            wrapRawSelection('*', '*', 'teks miring');
        } else if (key === 'u') {
            e.preventDefault();
            wrapRawSelection('<u>', '</u>', 'garis bawah');
        }
    };

    const handleWysiwygKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
        const key = e.key.toLowerCase();
        if (!e.shiftKey && key === 'b') {
            e.preventDefault();
            execWysiwyg('bold');
        } else if (!e.shiftKey && key === 'i') {
            e.preventDefault();
            execWysiwyg('italic');
        } else if (!e.shiftKey && key === 'u') {
            e.preventDefault();
            execWysiwyg('underline');
        } else if (e.shiftKey && key === 'x') {
            e.preventDefault();
            execWysiwyg('strikeThrough');
        }
    };

    const isAmber = variant === 'amber';
    const isTeal = variant === 'teal';
    const wrapperBorder = isAmber
        ? 'border-amber-300 bg-amber-50/30'
        : isTeal
        ? 'border-teal-300 bg-teal-50/20'
        : 'border-slate-300 bg-white';
    const toolbarBg = isAmber
        ? 'bg-amber-100/60 border-amber-200'
        : isTeal
        ? 'bg-teal-50 border-teal-200'
        : 'bg-slate-50 border-slate-200';
    const baseBtnCls = isAmber
        ? 'text-amber-900 hover:bg-amber-200/70'
        : isTeal
        ? 'text-teal-900 hover:bg-teal-100'
        : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900';
    const activeBtnCls = isAmber
        ? 'bg-amber-600 text-white shadow-2xs'
        : 'bg-teal-600 text-white shadow-2xs';

    const btnStateCls = (isActive: boolean) =>
        `w-7 h-6 rounded flex items-center justify-center text-xs transition ${
            mode === 'wysiwyg' && isActive ? activeBtnCls : baseBtnCls
        }`;

    const minHeightClass = rows >= 4 ? 'min-h-[112px]' : rows === 3 ? 'min-h-[88px]' : 'min-h-[64px]';

    return (
        <div>
            <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                <label
                    className={
                        labelClassName ||
                        (isAmber
                            ? 'text-[11px] font-bold text-amber-700'
                            : isTeal
                            ? 'text-[11px] font-bold text-teal-800'
                            : 'text-[11px] font-bold text-slate-500')
                    }
                >
                    {label}
                </label>
                <button
                    type="button"
                    onClick={() => setMode((m) => (m === 'wysiwyg' ? 'raw' : 'wysiwyg'))}
                    className={`px-2 py-0.5 rounded-md border text-[10.5px] font-bold transition flex items-center gap-1 ${
                        mode === 'raw'
                            ? isAmber
                                ? 'bg-amber-600 border-amber-600 text-white'
                                : 'bg-slate-800 border-slate-800 text-white'
                            : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                    }`}
                    title={
                        mode === 'wysiwyg'
                            ? 'Beralih ke mode teks mentah (Markdown / LaTeX)'
                            : 'Kembali ke mode editor visual (WYSIWYG)'
                    }
                >
                    <i className={`bi ${mode === 'raw' ? 'bi-fonts' : 'bi-code-slash'}`}></i>
                    {mode === 'raw' ? 'Visual' : 'Teks Mentah'}
                </button>
            </div>

            <div
                className={`rounded-xl border overflow-hidden focus-within:ring-2 ${
                    isAmber
                        ? 'focus-within:ring-amber-300/60'
                        : 'focus-within:ring-teal-500/30 focus-within:border-teal-500'
                } ${wrapperBorder}`}
            >
                <div className={`flex flex-wrap items-center gap-0.5 px-1.5 py-1 border-b ${toolbarBg}`}>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() =>
                            mode === 'wysiwyg' ? execWysiwyg('bold') : wrapRawSelection('**', '**', 'teks tebal')
                        }
                        className={`${btnStateCls(activeState.bold)} font-extrabold`}
                        title="Tebal — Ctrl+B"
                        aria-label="Tebal"
                        aria-pressed={mode === 'wysiwyg' ? activeState.bold : undefined}
                    >
                        B
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() =>
                            mode === 'wysiwyg' ? execWysiwyg('italic') : wrapRawSelection('*', '*', 'teks miring')
                        }
                        className={`${btnStateCls(activeState.italic)} italic font-serif font-bold`}
                        title="Miring — Ctrl+I"
                        aria-label="Miring"
                        aria-pressed={mode === 'wysiwyg' ? activeState.italic : undefined}
                    >
                        I
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() =>
                            mode === 'wysiwyg' ? execWysiwyg('underline') : wrapRawSelection('<u>', '</u>', 'garis bawah')
                        }
                        className={`${btnStateCls(activeState.underline)} underline font-bold`}
                        title="Garis Bawah — Ctrl+U"
                        aria-label="Garis bawah"
                        aria-pressed={mode === 'wysiwyg' ? activeState.underline : undefined}
                    >
                        U
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() =>
                            mode === 'wysiwyg' ? execWysiwyg('strikeThrough') : wrapRawSelection('~~', '~~', 'teks coret')
                        }
                        className={`${btnStateCls(activeState.strike)} line-through font-bold`}
                        title="Coret — Ctrl+Shift+X"
                        aria-label="Coret"
                        aria-pressed={mode === 'wysiwyg' ? activeState.strike : undefined}
                    >
                        S
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() => {
                            if (mode === 'raw') {
                                wrapRawSelection('==', '==', 'sorot');
                                return;
                            }
                            const el = editorRef.current;
                            if (!el) return;
                            el.focus();
                            toggleInlineTagWrap(el, 'mark', 'wt-wys-mark', 'sorot');
                            emitFromEditor();
                        }}
                        className={btnStateCls(activeState.mark)}
                        title="Sorot Kuning"
                        aria-label="Sorot"
                        aria-pressed={mode === 'wysiwyg' ? activeState.mark : undefined}
                    >
                        <i className="bi bi-highlighter"></i>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() =>
                            mode === 'wysiwyg' ? execWysiwyg('superscript') : wrapRawSelection('^', '^', '2')
                        }
                        className={`${btnStateCls(activeState.sup)} text-[11px] font-bold`}
                        title="Pangkat / Superscript"
                        aria-label="Pangkat"
                        aria-pressed={mode === 'wysiwyg' ? activeState.sup : undefined}
                    >
                        x<sup>2</sup>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() =>
                            mode === 'wysiwyg' ? execWysiwyg('subscript') : wrapRawSelection('~', '~', '2')
                        }
                        className={`${btnStateCls(activeState.sub)} text-[11px] font-bold`}
                        title="Indeks / Subscript"
                        aria-label="Indeks"
                        aria-pressed={mode === 'wysiwyg' ? activeState.sub : undefined}
                    >
                        x<sub>2</sub>
                    </button>
                    <span
                        className={`w-px h-4 mx-0.5 ${isAmber ? 'bg-amber-300' : 'bg-slate-300'}`}
                        aria-hidden="true"
                    ></span>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() =>
                            mode === 'wysiwyg'
                                ? execWysiwyg('insertUnorderedList')
                                : insertAtCursorRaw('\n- ')
                        }
                        className={btnStateCls(activeState.ul)}
                        title="Daftar poin"
                        aria-label="Daftar poin"
                        aria-pressed={mode === 'wysiwyg' ? activeState.ul : undefined}
                    >
                        <i className="bi bi-list-ul"></i>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() =>
                            mode === 'wysiwyg'
                                ? execWysiwyg('insertOrderedList')
                                : insertAtCursorRaw('\n1. ')
                        }
                        className={btnStateCls(activeState.ol)}
                        title="Daftar bernomor"
                        aria-label="Daftar bernomor"
                        aria-pressed={mode === 'wysiwyg' ? activeState.ol : undefined}
                    >
                        <i className="bi bi-list-ol"></i>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() => {
                            if (mode === 'raw') {
                                insertAtCursorRaw('\n> ');
                                return;
                            }
                            const el = editorRef.current;
                            if (!el) return;
                            el.focus();
                            toggleBlockquoteInEditor(el);
                            emitFromEditor();
                        }}
                        className={btnStateCls(activeState.quote)}
                        title="Kutipan / Ayat"
                        aria-label="Kutipan"
                        aria-pressed={mode === 'wysiwyg' ? activeState.quote : undefined}
                    >
                        <i className="bi bi-quote"></i>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() => {
                            if (mode === 'raw') {
                                wrapRawSelection('`', '`', 'istilah');
                                return;
                            }
                            const el = editorRef.current;
                            if (!el) return;
                            el.focus();
                            toggleInlineTagWrap(el, 'code', 'wt-wys-code', 'istilah');
                            emitFromEditor();
                        }}
                        className={btnStateCls(activeState.code)}
                        title="Kode / Monospace"
                        aria-label="Kode"
                        aria-pressed={mode === 'wysiwyg' ? activeState.code : undefined}
                    >
                        <i className="bi bi-code"></i>
                    </button>
                    {mode === 'wysiwyg' && (
                        <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                                const el = editorRef.current;
                                if (!el) return;
                                el.focus();
                                try {
                                    document.execCommand('removeFormat', false);
                                } catch {
                                    // ignore unsupported command
                                }
                                unwrapInlineTagsInSelection(el, ['mark', 'code']);
                                emitFromEditor();
                            }}
                            className="w-7 h-6 rounded flex items-center justify-center text-xs text-rose-500 hover:bg-rose-50 transition"
                            title="Hapus Format"
                            aria-label="Hapus Format"
                        >
                            <i className="bi bi-eraser-fill"></i>
                        </button>
                    )}
                    <span
                        className={`w-px h-4 mx-0.5 ${isAmber ? 'bg-amber-300' : 'bg-slate-300'}`}
                        aria-hidden="true"
                    ></span>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={handleFormulaClick}
                        className={`px-1.5 h-6 rounded flex items-center justify-center gap-0.5 text-[11px] font-bold transition ${baseBtnCls}`}
                        title="Sisipkan rumus matematika LaTeX ($...$)"
                        aria-label="Rumus Matematika"
                    >
                        <span className="font-serif text-xs">Σ</span>
                        <span className="hidden sm:inline">Rumus</span>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => {
                            if (mode === 'wysiwyg') e.preventDefault();
                        }}
                        onClick={() => setShowSymbols((s) => !s)}
                        className={`px-1.5 h-6 rounded flex items-center justify-center gap-0.5 text-[11px] font-bold transition ${
                            showSymbols ? 'bg-teal-600 text-white' : baseBtnCls
                        }`}
                        title="Buka palet simbol matematika & tanda baca Arab / harakat"
                        aria-label="Simbol"
                    >
                        <span className="font-serif text-xs">Ω</span>
                        <span className="hidden sm:inline">Simbol</span>
                    </button>
                    {showHint && (
                        <span className="ml-auto hidden xl:inline text-[10px] text-slate-400 pr-1">
                            WYSIWYG · Arab RTL · Rumus $...$
                        </span>
                    )}
                </div>

                {showSymbols && (
                    <div className="px-2 py-2 bg-slate-50 border-b border-slate-200 space-y-1.5 text-[11px]">
                        <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[10px] font-bold text-slate-500 mr-1">Matematika:</span>
                            {MATH_SYMBOLS.map((sym) => (
                                <button
                                    key={sym}
                                    type="button"
                                    onMouseDown={(e) => {
                                        if (mode === 'wysiwyg') e.preventDefault();
                                    }}
                                    onClick={() => insertSnippet(sym)}
                                    className="w-6 h-6 rounded bg-white border border-slate-200 hover:border-teal-500 hover:bg-teal-50 font-semibold text-slate-800"
                                >
                                    {sym}
                                </button>
                            ))}
                            {MATH_SNIPPETS.map((sn) => (
                                <button
                                    key={sn.label}
                                    type="button"
                                    onMouseDown={(e) => {
                                        if (mode === 'wysiwyg') e.preventDefault();
                                    }}
                                    onClick={() => insertSnippet(sn.code)}
                                    className="px-1.5 h-6 rounded bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-[10px] font-bold text-indigo-800"
                                    title={sn.code}
                                >
                                    {sn.label}
                                </button>
                            ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[10px] font-bold text-slate-500 mr-1">Arab / Harakat:</span>
                            {ARABIC_SYMBOLS.map((sym) => (
                                <button
                                    key={sym}
                                    type="button"
                                    dir="rtl"
                                    onMouseDown={(e) => {
                                        if (mode === 'wysiwyg') e.preventDefault();
                                    }}
                                    onClick={() => insertSnippet(sym)}
                                    className="min-w-[24px] h-6 px-1 rounded bg-white border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50 font-serif text-sm text-slate-900"
                                >
                                    {sym}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {mode === 'wysiwyg' ? (
                    <div
                        ref={editorRef}
                        data-editor-id={editorId}
                        contentEditable
                        suppressContentEditableWarning
                        dir="auto"
                        onInput={emitFromEditor}
                        onBlur={emitFromEditor}
                        onKeyDown={handleWysiwygKeyDown}
                        onPaste={(e) => {
                            if (editorRef.current) {
                                handleRichPaste(e, editorRef.current, false, emitFromEditor);
                            }
                        }}
                        data-placeholder={placeholder}
                        className={`wt-wys-surface w-full outline-none bg-transparent px-3 py-2 text-slate-900 overflow-y-auto ${minHeightClass} ${
                            isAmber || isTeal ? 'text-xs' : 'text-sm'
                        } ${hasArabic ? 'leading-loose' : 'leading-relaxed'}`}
                    />
                ) : (
                    <textarea
                        ref={textareaRef}
                        data-editor-id={editorId}
                        rows={rows}
                        dir="auto"
                        value={value}
                        onChange={(e) => onChange(e.target.value)}
                        onKeyDown={handleRawKeyDown}
                        placeholder={placeholder}
                        className={`w-full border-0 outline-none bg-transparent px-3 py-2 resize-y font-mono ${
                            isAmber || isTeal ? 'text-xs' : 'text-sm'
                        } ${hasArabic ? 'font-serif text-base leading-loose' : ''} ${
                            textDir === 'rtl' ? 'text-right' : ''
                        }`}
                    />
                )}

                {hasMath && (
                    <div className="px-3 py-1.5 bg-indigo-50/60 border-t border-indigo-200/70 text-xs text-slate-900 flex items-start gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-700 shrink-0 pt-0.5">
                            Rumus:
                        </span>
                        <div className="flex-1 min-w-0">
                            <FormattedQuestionText text={value} dir="auto" />
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export const InlineQuestionTextEditor: React.FC<InlineQuestionTextEditorProps> = ({
    value,
    onChange,
    placeholder,
    className = '',
}) => {
    const [focused, setFocused] = useState(false);
    const [showSymbols, setShowSymbols] = useState(false);
    const [activeState, setActiveState] = useState<ActiveToolbarState>(DEFAULT_ACTIVE_STATE);
    const editorRef = useRef<HTMLDivElement>(null);
    const isInternalChangeRef = useRef(false);

    const hasArabic = containsArabicText(value);
    const hasMath = hasMathFormula(value);
    const textDir = getAutoTextDir(value);

    useEffect(() => {
        ensureWysiwygStyles();
    }, []);

    useEffect(() => {
        const el = editorRef.current;
        if (!el || isInternalChangeRef.current) return;
        const currentMarkup = editorElementToQuestionMarkup(el, true);
        if (currentMarkup !== value) {
            el.innerHTML = questionMarkupToEditorHtml(value, true);
        }
    }, [value]);

    useEffect(() => {
        if (!focused) return;
        const onSelectionChange = () => {
            const el = editorRef.current;
            if (!el) return;
            const sel = window.getSelection();
            if (sel && sel.anchorNode && el.contains(sel.anchorNode)) {
                setActiveState(readActiveStateInside(el));
            }
        };
        document.addEventListener('selectionchange', onSelectionChange);
        return () => document.removeEventListener('selectionchange', onSelectionChange);
    }, [focused]);

    const emitFromEditor = useCallback(() => {
        const el = editorRef.current;
        if (!el) return;
        if (!(el.textContent || '').trim()) {
            el.innerHTML = '';
        }
        const nextMarkup = editorElementToQuestionMarkup(el, true);
        isInternalChangeRef.current = true;
        onChange(nextMarkup);
        setActiveState(readActiveStateInside(el));
        setTimeout(() => {
            isInternalChangeRef.current = false;
        }, 0);
    }, [onChange]);

    const execInline = (command: string) => {
        const el = editorRef.current;
        if (!el) return;
        el.focus();
        try {
            document.execCommand(command, false);
        } catch {
            // ignore unsupported command
        }
        emitFromEditor();
    };

    const insertInline = (snippet: string) => {
        const el = editorRef.current;
        if (!el) {
            onChange(`${value}${snippet}`);
            return;
        }
        insertPlainTextInEditor(el, snippet);
        emitFromEditor();
    };

    const btnCls = (active: boolean) =>
        `w-6 h-5 rounded flex items-center justify-center text-[11px] transition ${
            active
                ? 'bg-teal-600 text-white'
                : 'text-slate-600 hover:bg-slate-200/80 hover:text-slate-900'
        }`;

    return (
        <div
            className="relative flex-1 min-w-0"
            onFocus={() => {
                setFocused(true);
                requestAnimationFrame(() => {
                    if (editorRef.current) {
                        setActiveState(readActiveStateInside(editorRef.current));
                    }
                });
            }}
            onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setFocused(false);
                    setShowSymbols(false);
                    emitFromEditor();
                }
            }}
        >
            {focused && (
                <div className="absolute bottom-full mb-1 left-0 z-20 flex flex-wrap items-center gap-0.5 max-w-[min(100vw-2rem,360px)] px-1 py-0.5 rounded-lg bg-white border border-slate-200 shadow-md">
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => execInline('bold')}
                        className={`${btnCls(activeState.bold)} font-extrabold`}
                        title="Tebal (Ctrl+B)"
                    >
                        B
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => execInline('italic')}
                        className={`${btnCls(activeState.italic)} italic font-serif font-bold`}
                        title="Miring (Ctrl+I)"
                    >
                        I
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => execInline('underline')}
                        className={`${btnCls(activeState.underline)} underline font-bold`}
                        title="Garis bawah (Ctrl+U)"
                    >
                        U
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => execInline('strikeThrough')}
                        className={`${btnCls(activeState.strike)} line-through font-bold`}
                        title="Coret"
                    >
                        S
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                            const el = editorRef.current;
                            if (!el) return;
                            el.focus();
                            toggleInlineTagWrap(el, 'mark', 'wt-wys-mark', 'sorot');
                            emitFromEditor();
                        }}
                        className={btnCls(activeState.mark)}
                        title="Sorot kuning"
                    >
                        <i className="bi bi-highlighter text-[10px]"></i>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => execInline('superscript')}
                        className={`${btnCls(activeState.sup)} font-bold`}
                        title="Pangkat"
                    >
                        x<sup>2</sup>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => execInline('subscript')}
                        className={`${btnCls(activeState.sub)} font-bold`}
                        title="Indeks"
                    >
                        x<sub>2</sub>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                            const el = editorRef.current;
                            if (!el) return;
                            el.focus();
                            try {
                                document.execCommand('removeFormat', false);
                            } catch {
                                // ignore unsupported command
                            }
                            unwrapInlineTagsInSelection(el, ['mark', 'code']);
                            emitFromEditor();
                        }}
                        className="w-6 h-5 rounded flex items-center justify-center text-[10px] text-rose-500 hover:bg-rose-50 transition"
                        title="Hapus Format"
                        aria-label="Hapus Format"
                    >
                        <i className="bi bi-eraser-fill"></i>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                            const el = editorRef.current;
                            if (!el) return;
                            el.focus();
                            const sel = window.getSelection();
                            const selectedText = sel ? sel.toString().trim() : '';
                            insertPlainTextInEditor(el, `$${selectedText || '\\frac{a}{b}'}$`);
                            emitFromEditor();
                        }}
                        className="px-1 h-5 rounded text-[10px] font-bold text-slate-600 hover:bg-indigo-50 hover:text-indigo-700"
                        title="Sisipkan rumus ($...$)"
                    >
                        Σ
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setShowSymbols((s) => !s)}
                        className={`px-1 h-5 rounded text-[10px] font-bold ${
                            showSymbols ? 'bg-teal-600 text-white' : 'text-slate-600 hover:bg-slate-200/80'
                        }`}
                        title="Simbol & Harakat Arab"
                    >
                        Ω
                    </button>
                </div>
            )}
            {focused && showSymbols && (
                <div className="absolute top-full left-0 right-0 mt-1 z-20 p-1.5 rounded-lg bg-white border border-slate-200 shadow-lg flex flex-wrap gap-1">
                    {MATH_SYMBOLS.slice(0, 12).map((sym) => (
                        <button
                            key={sym}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => insertInline(sym)}
                            className="w-5 h-5 rounded bg-slate-50 border border-slate-200 hover:border-teal-500 text-[11px] font-semibold"
                        >
                            {sym}
                        </button>
                    ))}
                    {ARABIC_SYMBOLS.slice(0, 10).map((sym) => (
                        <button
                            key={sym}
                            type="button"
                            dir="rtl"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => insertInline(sym)}
                            className="min-w-[20px] h-5 px-0.5 rounded bg-emerald-50/60 border border-emerald-200 hover:border-emerald-500 font-serif text-xs"
                        >
                            {sym}
                        </button>
                    ))}
                </div>
            )}
            <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                dir={textDir === 'rtl' ? 'rtl' : 'auto'}
                data-placeholder={placeholder}
                onInput={emitFromEditor}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        return;
                    }
                    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
                    const key = e.key.toLowerCase();
                    if (!e.shiftKey && key === 'b') {
                        e.preventDefault();
                        execInline('bold');
                    } else if (!e.shiftKey && key === 'i') {
                        e.preventDefault();
                        execInline('italic');
                    } else if (!e.shiftKey && key === 'u') {
                        e.preventDefault();
                        execInline('underline');
                    } else if (e.shiftKey && key === 'x') {
                        e.preventDefault();
                        execInline('strikeThrough');
                    }
                }}
                onPaste={(e) => {
                    if (editorRef.current) {
                        handleRichPaste(e, editorRef.current, true, emitFromEditor);
                    }
                }}
                className={`wt-wys-surface w-full border rounded-lg px-3 py-1.5 outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500 min-h-[32px] ${
                    hasArabic ? 'font-serif text-sm leading-loose' : 'text-xs leading-relaxed'
                } ${textDir === 'rtl' ? 'text-right' : ''} ${className}`}
            />
            {hasMath && (
                <div className="mt-0.5 px-2 py-0.5 rounded bg-indigo-50/60 border border-indigo-200/60 text-[11px]">
                    <FormattedQuestionText text={value} inline dir={textDir === 'rtl' ? 'rtl' : 'ltr'} />
                </div>
            )}
        </div>
    );
};
