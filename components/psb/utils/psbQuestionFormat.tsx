import React from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_RUN_REGEX = /([\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF](?:[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\u064B-\u065F\u0670\s،؛؟«»﴾﴿.,:!?'"()-]*[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF»﴿])?)/g;

export const ARABIC_FONT_STACK_CLASS =
    "font-['Amiri','Traditional_Arabic','Scheherazade_New',serif] leading-loose";

export function detectLineDir(line: string): 'rtl' | 'ltr' {
    const arMatches = line.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g);
    if (!arMatches || arMatches.length === 0) return 'ltr';
    const latinMatches = line.match(/[A-Za-z]/g);
    return arMatches.length >= (latinMatches ? latinMatches.length : 0) ? 'rtl' : 'ltr';
}

export function getFirstLineDir(raw?: string): 'rtl' | 'ltr' {
    const lines = normalizeText(raw).split('\n');
    const firstNonEmpty = lines.find((l) => l.trim().length > 0) || '';
    return detectLineDir(firstNonEmpty);
}

function escapeHtml(raw: string): string {
    return raw
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function normalizeText(raw?: string): string {
    return String(raw ?? '')
        .replace(/\0/g, '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');
}

/**
 * Only allow safe HTTP(S) URLs or raster base64 data URLs for question images.
 */
export function sanitizeQuestionImageUrl(raw?: string): string {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return '';
    if (/^https?:\/\/[^\s<>"']+$/i.test(trimmed)) return trimmed;
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return trimmed;
    return '';
}

/**
 * Returns true if the text appears to contain inline ($...$) or display ($$...$$) LaTeX math.
 */
export function hasMathFormula(raw?: string): boolean {
    const s = normalizeText(raw);
    if (!s || !s.includes('$')) return false;
    return /\$\$[\s\S]+?\$\$|\$(?!\s)([^$\n]+?)(?<!\s)\$/.test(s);
}

function renderKatexSafe(expr: string, displayMode: boolean): string {
    try {
        return katex.renderToString(expr.trim(), {
            displayMode,
            throwOnError: false,
            trust: false,
            strict: 'ignore',
            output: 'html',
        });
    } catch {
        return escapeHtml(displayMode ? `$$${expr}$$` : `$${expr}$`);
    }
}

/**
 * Pure XSS-safe formatter that converts standard question-text markers into
 * allowlisted HTML. Always escapes all HTML entities FIRST before activating
 * only: **bold**, *italic*, <u>underline</u>, ~~strike~~, ==highlight==,
 * ^sup^, ~sub~, `code`, $math$ / $$math$$, > quote, - bullet, and 1. numbered list.
 */
export function formatWrittenTestTextToSafeHtml(raw?: string, inline = false): string {
    const normalized = normalizeText(raw);
    if (!normalized) return '';

    const applyInline = (segment: string): string => {
        const tokens: string[] = [];
        const stash = (html: string) => {
            const idx = tokens.length;
            tokens.push(html);
            return `\uE000${idx}\uE001`;
        };

        // 1. Protect code spans first (no markdown/math inside code)
        let working = segment.replace(/`([^`\n]+)`/g, (_m, code) =>
            stash(`<code class="wt-fmt-code">${escapeHtml(code)}</code>`)
        );

        // 2. Protect inline math $...$ (strict: non-empty, no leading/trailing space, avoids plain currency like "$ 5")
        working = working.replace(/\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (_m, expr) => {
            if (/^\d+(?:[.,]\d+)?$/.test(expr.trim())) return _m;
            return stash(`<span class="wt-fmt-math" dir="ltr">${renderKatexSafe(expr, false)}</span>`);
        });

        let out = escapeHtml(working);
        out = out
            .replace(/&lt;u&gt;([\s\S]+?)&lt;\/u&gt;/gi, '<u>$1</u>')
            .replace(/\*\*\*([^*\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
            .replace(/\*\*((?:(?!\*\*).)*?(?<!\*)\*[^*\n]+?\*)\*\*/g, '<strong>$1</strong>')
            .replace(/\*\*((?:(?!\*\*).)+?)\*\*/g, '<strong>$1</strong>')
            .replace(/==([^\n]+?)==/g, '<mark class="wt-fmt-mark">$1</mark>')
            .replace(/~~([^\n]+?)~~/g, '<s>$1</s>')
            .replace(/\^([^\s^\n]+)\^/g, '<sup>$1</sup>')
            .replace(/(^|[^~])~([^\s~\n]+)~(?!~)/g, '$1<sub>$2</sub>')
            .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');

        out = out.replace(/\uE000(\d+)\uE001/g, (_m, idx) => tokens[Number(idx)] ?? '');
        return out;
    };

    if (inline) {
        return applyInline(normalized).replace(/\n/g, '<br>');
    }

    const lines = normalized.split('\n');
    const blocks: string[] = [];
    let i = 0;

    while (i < lines.length) {
        const trimmed = lines[i].trim();

        if (!trimmed) {
            i++;
            continue;
        }

        // Display math block $$...$$
        if (trimmed.startsWith('$$')) {
            if (trimmed.endsWith('$$') && trimmed.length > 4) {
                const expr = trimmed.slice(2, -2);
                blocks.push(`<div class="wt-fmt-math-block" dir="ltr">${renderKatexSafe(expr, true)}</div>`);
                i++;
                continue;
            }
            const mathLines: string[] = [trimmed.slice(2)];
            i++;
            while (i < lines.length) {
                const lt = lines[i].trim();
                if (lt.endsWith('$$')) {
                    mathLines.push(lt.slice(0, -2));
                    i++;
                    break;
                }
                mathLines.push(lines[i]);
                i++;
            }
            blocks.push(
                `<div class="wt-fmt-math-block" dir="ltr">${renderKatexSafe(mathLines.join('\n'), true)}</div>`
            );
            continue;
        }

        if (/^>\s?/.test(trimmed)) {
            const quoteLines: string[] = [];
            let rawQuote = '';
            while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
                const content = lines[i].trim().replace(/^>\s?/, '');
                rawQuote += ` ${content}`;
                quoteLines.push(applyInline(content));
                i++;
            }
            const dirAttr = detectLineDir(rawQuote) === 'rtl' ? ' dir="rtl"' : ' dir="ltr"';
            blocks.push(`<blockquote class="wt-fmt-quote"${dirAttr}>${quoteLines.join('<br>')}</blockquote>`);
            continue;
        }

        if (/^[-*•]\s+/.test(trimmed)) {
            const items: string[] = [];
            let rawItems = '';
            while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
                const content = lines[i].trim().replace(/^[-*•]\s+/, '');
                rawItems += ` ${content}`;
                items.push(`<li>${applyInline(content)}</li>`);
                i++;
            }
            const dirAttr = detectLineDir(rawItems) === 'rtl' ? ' dir="rtl"' : ' dir="ltr"';
            blocks.push(`<ul class="wt-fmt-ul"${dirAttr}>${items.join('')}</ul>`);
            continue;
        }

        if (/^\d+\.\s+/.test(trimmed)) {
            const items: string[] = [];
            let rawItems = '';
            while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
                const content = lines[i].trim().replace(/^\d+\.\s+/, '');
                rawItems += ` ${content}`;
                items.push(`<li>${applyInline(content)}</li>`);
                i++;
            }
            const dirAttr = detectLineDir(rawItems) === 'rtl' ? ' dir="rtl"' : ' dir="ltr"';
            blocks.push(`<ol class="wt-fmt-ol"${dirAttr}>${items.join('')}</ol>`);
            continue;
        }

        const firstLineDir = detectLineDir(lines[i]);
        const paraLines: string[] = [applyInline(lines[i])];
        i++;
        while (
            i < lines.length &&
            lines[i].trim() !== '' &&
            !lines[i].trim().startsWith('$$') &&
            !/^>\s?/.test(lines[i].trim()) &&
            !/^[-*•]\s+/.test(lines[i].trim()) &&
            !/^\d+\.\s+/.test(lines[i].trim()) &&
            detectLineDir(lines[i]) === firstLineDir
        ) {
            paraLines.push(applyInline(lines[i]));
            i++;
        }
        blocks.push(`<div dir="${firstLineDir}" class="${firstLineDir === 'rtl' ? 'wt-rtl wt-ar' : 'wt-ltr'}">${paraLines.join('<br>')}</div>`);
    }

    return blocks.join('');
}

/**
 * Checks whether a text string contains any supported formatting or math syntax.
 */
export function hasQuestionFormattingSyntax(raw?: string): boolean {
    const s = normalizeText(raw);
    if (!s) return false;
    return (
        /\*\*[^\n]+?\*\*/.test(s) ||
        /==[^\n]+?==/.test(s) ||
        /~~[^\n]+?~~/.test(s) ||
        /<u>[\s\S]+?<\/u>/i.test(s) ||
        /`[^`\n]+`/.test(s) ||
        /\^[^\s^\n]+\^/.test(s) ||
        /(^|[^~])~[^\s~\n]+~(?!~)/.test(s) ||
        /(^|[^*\w])\*[^*\n]+?\*(?!\*)/.test(s) ||
        hasMathFormula(s) ||
        /(^|\n)\s*(?:>\s?|[-*•]\s+|\d+\.\s+)/.test(s)
    );
}

/**
 * Isolates inline Arabic runs inside an LTR line so mixed Indonesian + Arabic
 * sentences render with Amiri serif and proper bidi isolation (no jumping punctuation!).
 */
function renderTextWithArabicIsolation(
    text: string,
    parentDir: 'rtl' | 'ltr' | 'auto' | undefined,
    keyPrefix: string
): React.ReactNode {
    if (!text) return null;
    if (parentDir === 'rtl' || !ARABIC_CHAR_REGEX.test(text)) {
        return text;
    }
    const parts: React.ReactNode[] = [];
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    ARABIC_RUN_REGEX.lastIndex = 0;
    let segIdx = 0;
    while ((match = ARABIC_RUN_REGEX.exec(text)) !== null) {
        if (match.index > lastIdx) {
            parts.push(text.slice(lastIdx, match.index));
        }
        parts.push(
            <span
                key={`${keyPrefix}_ar_${segIdx++}`}
                dir="rtl"
                className={`${ARABIC_FONT_STACK_CLASS} inline text-[1.12em]`}
                style={{ unicodeBidi: 'isolate' }}
            >
                {match[0]}
            </span>
        );
        lastIdx = match.index + match[0].length;
    }
    if (lastIdx < text.length) {
        parts.push(text.slice(lastIdx));
    }
    return parts.length === 1 ? parts[0] : parts;
}

/**
 * Safe KaTeX React node — renders strict HTML output from katex.renderToString
 * with trust: false (no links/raw HTML/macros allowed).
 */
const MathSpan: React.FC<{ expr: string; displayMode?: boolean }> = ({ expr, displayMode = false }) => {
    const html = React.useMemo(() => renderKatexSafe(expr, displayMode), [expr, displayMode]);
    if (displayMode) {
        return (
            <div
                dir="ltr"
                className="my-2 py-1 overflow-x-auto text-center"
                dangerouslySetInnerHTML={{ __html: html }}
            />
        );
    }
    return (
        <span
            dir="ltr"
            className="inline-block align-middle mx-0.5"
            dangerouslySetInnerHTML={{ __html: html }}
        />
    );
};

/**
 * Safe recursive React inline parser.
 * Supports: `code`, $math$, <u>underline</u>, **bold**, ==highlight==,
 * ~~strikethrough~~, ^sup^, ~sub~, *italic*, and isolated inline Arabic runs.
 */
function renderInlineNodes(
    text: string,
    keyPrefix: string,
    parentDir: 'rtl' | 'ltr' | 'auto' | undefined,
    depth = 0
): React.ReactNode[] {
    if (!text) return [];
    if (depth > 6) return [renderTextWithArabicIsolation(text, parentDir, keyPrefix)];

    const nodes: React.ReactNode[] = [];
    let remaining = text;
    let partIdx = 0;

    while (remaining.length > 0) {
        const candidates: Array<{
            index: number;
            length: number;
            kind: 'code' | 'math' | 'underline' | 'boldItalic' | 'bold' | 'highlight' | 'strike' | 'sup' | 'sub' | 'italic';
            inner: string;
        }> = [];

        const codeMatch = remaining.match(/`([^`\n]+)`/);
        if (codeMatch && codeMatch.index !== undefined) {
            candidates.push({ index: codeMatch.index, length: codeMatch[0].length, kind: 'code', inner: codeMatch[1] });
        }

        const mathMatch = remaining.match(/\$(?!\s)([^$\n]+?)(?<!\s)\$/);
        if (mathMatch && mathMatch.index !== undefined && !/^\d+(?:[.,]\d+)?$/.test(mathMatch[1].trim())) {
            candidates.push({ index: mathMatch.index, length: mathMatch[0].length, kind: 'math', inner: mathMatch[1] });
        }

        const underlineMatch = remaining.match(/<u>([\s\S]+?)<\/u>/i);
        if (underlineMatch && underlineMatch.index !== undefined) {
            candidates.push({ index: underlineMatch.index, length: underlineMatch[0].length, kind: 'underline', inner: underlineMatch[1] });
        }

        const boldItalicMatch = remaining.match(/\*\*\*([^*\n]+?)\*\*\*/);
        if (boldItalicMatch && boldItalicMatch.index !== undefined) {
            candidates.push({ index: boldItalicMatch.index, length: boldItalicMatch[0].length, kind: 'boldItalic', inner: boldItalicMatch[1] });
        }

        const boldNestedItalicMatch = remaining.match(/\*\*((?:(?!\*\*).)*?(?<!\*)\*[^*\n]+?\*)\*\*/);
        const boldPlainMatch = remaining.match(/\*\*((?:(?!\*\*).)+?)\*\*/);
        const boldMatch =
            boldNestedItalicMatch && boldPlainMatch
                ? (boldPlainMatch.index ?? 0) < (boldNestedItalicMatch.index ?? 0)
                    ? boldPlainMatch
                    : boldNestedItalicMatch
                : boldNestedItalicMatch || boldPlainMatch;
        if (boldMatch && boldMatch.index !== undefined) {
            candidates.push({ index: boldMatch.index, length: boldMatch[0].length, kind: 'bold', inner: boldMatch[1] });
        }

        const highlightMatch = remaining.match(/==([^\n]+?)==/);
        if (highlightMatch && highlightMatch.index !== undefined) {
            candidates.push({ index: highlightMatch.index, length: highlightMatch[0].length, kind: 'highlight', inner: highlightMatch[1] });
        }

        const strikeMatch = remaining.match(/~~([^\n]+?)~~/);
        if (strikeMatch && strikeMatch.index !== undefined) {
            candidates.push({ index: strikeMatch.index, length: strikeMatch[0].length, kind: 'strike', inner: strikeMatch[1] });
        }

        const supMatch = remaining.match(/\^([^\s^\n]+)\^/);
        if (supMatch && supMatch.index !== undefined) {
            candidates.push({ index: supMatch.index, length: supMatch[0].length, kind: 'sup', inner: supMatch[1] });
        }

        const subMatch = remaining.match(/(^|[^~])~([^\s~\n]+)~(?!~)/);
        if (subMatch && subMatch.index !== undefined) {
            const leadLen = subMatch[1].length;
            candidates.push({ index: subMatch.index + leadLen, length: subMatch[0].length - leadLen, kind: 'sub', inner: subMatch[2] });
        }

        const italicNestedBoldMatch = remaining.match(/(^|[^*\w])\*(?!\*)((?:(?!\*\*).)*?\*\*[^*\n]+?\*\*(?:(?!\*).)*?)\*/);
        const italicPlainMatch = remaining.match(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/);
        const italicMatch =
            italicNestedBoldMatch && italicPlainMatch
                ? (italicPlainMatch.index ?? 0) + italicPlainMatch[1].length <
                  (italicNestedBoldMatch.index ?? 0) + italicNestedBoldMatch[1].length
                    ? italicPlainMatch
                    : italicNestedBoldMatch
                : italicNestedBoldMatch || italicPlainMatch;
        if (italicMatch && italicMatch.index !== undefined) {
            const leadLen = italicMatch[1].length;
            candidates.push({ index: italicMatch.index + leadLen, length: italicMatch[0].length - leadLen, kind: 'italic', inner: italicMatch[2] });
        }

        if (candidates.length === 0) {
            nodes.push(renderTextWithArabicIsolation(remaining, parentDir, `${keyPrefix}_t_${partIdx++}`));
            break;
        }

        candidates.sort((a, b) => a.index - b.index || b.length - a.length);
        const best = candidates[0];

        if (best.index > 0) {
            nodes.push(
                renderTextWithArabicIsolation(
                    remaining.slice(0, best.index),
                    parentDir,
                    `${keyPrefix}_p_${partIdx}`
                )
            );
        }

        const key = `${keyPrefix}_${partIdx++}`;
        if (best.kind === 'code') {
            nodes.push(
                <code
                    key={key}
                    dir="ltr"
                    className="px-1 py-0.5 rounded border border-current/25 bg-black/[0.06] font-mono text-[0.9em]"
                >
                    {best.inner}
                </code>
            );
        } else if (best.kind === 'math') {
            nodes.push(<MathSpan key={key} expr={best.inner} />);
        } else if (best.kind === 'underline') {
            nodes.push(
                <u key={key} className="underline underline-offset-2 decoration-[1.5px]">
                    {renderInlineNodes(best.inner, key, parentDir, depth + 1)}
                </u>
            );
        } else if (best.kind === 'boldItalic') {
            nodes.push(
                <strong key={key} className="font-extrabold">
                    <em className="italic">
                        {renderInlineNodes(best.inner, key, parentDir, depth + 1)}
                    </em>
                </strong>
            );
        } else if (best.kind === 'bold') {
            nodes.push(
                <strong key={key} className="font-extrabold">
                    {renderInlineNodes(best.inner, key, parentDir, depth + 1)}
                </strong>
            );
        } else if (best.kind === 'highlight') {
            nodes.push(
                <mark key={key} className="px-1 rounded bg-amber-200/80 text-slate-900">
                    {renderInlineNodes(best.inner, key, parentDir, depth + 1)}
                </mark>
            );
        } else if (best.kind === 'strike') {
            nodes.push(
                <s key={key} className="line-through opacity-80">
                    {renderInlineNodes(best.inner, key, parentDir, depth + 1)}
                </s>
            );
        } else if (best.kind === 'sup') {
            nodes.push(
                <sup key={key} className="text-[0.75em] align-super">
                    {renderInlineNodes(best.inner, key, parentDir, depth + 1)}
                </sup>
            );
        } else if (best.kind === 'sub') {
            nodes.push(
                <sub key={key} className="text-[0.75em] align-sub">
                    {renderInlineNodes(best.inner, key, parentDir, depth + 1)}
                </sub>
            );
        } else {
            nodes.push(
                <em key={key} className="italic">
                    {renderInlineNodes(best.inner, key, parentDir, depth + 1)}
                </em>
            );
        }

        remaining = remaining.slice(best.index + best.length);
    }

    return nodes;
}

function renderInlineLines(
    lines: string[],
    keyPrefix: string,
    parentDir: 'rtl' | 'ltr' | 'auto' | undefined
): React.ReactNode[] {
    const out: React.ReactNode[] = [];
    lines.forEach((line, idx) => {
        if (idx > 0) {
            out.push(<br key={`${keyPrefix}_br_${idx}`} />);
        }
        const lineDir = ARABIC_CHAR_REGEX.test(line) ? detectLineDir(line) : 'ltr';
        if (parentDir === 'rtl' && lineDir === 'ltr' && lines.length > 1) {
            out.push(
                <span key={`${keyPrefix}_ld_${idx}`} dir="ltr" className="inline-block w-full text-left font-sans leading-relaxed">
                    {renderInlineNodes(line, `${keyPrefix}_ln_${idx}`, 'ltr')}
                </span>
            );
        } else {
            out.push(...renderInlineNodes(line, `${keyPrefix}_ln_${idx}`, parentDir === 'auto' ? lineDir : parentDir));
        }
    });
    return out;
}

interface FormattedQuestionTextProps {
    text?: string;
    /** Set true for single-line / inline contexts like MC options or matching cells. */
    inline?: boolean;
    className?: string;
    dir?: 'ltr' | 'rtl' | 'auto';
}

export const FormattedQuestionText: React.FC<FormattedQuestionTextProps> = ({
    text,
    inline = false,
    className,
    dir,
}) => {
    const normalized = normalizeText(text);
    if (!normalized) return null;

    if (inline) {
        const lines = normalized.split('\n');
        const resolvedDir = dir && dir !== 'auto' ? dir : detectLineDir(normalized);
        return (
            <span dir={resolvedDir} className={className}>
                {renderInlineLines(lines, 'inl', resolvedDir)}
            </span>
        );
    }

    const lines = normalized.split('\n');
    const blocks: React.ReactNode[] = [];
    let i = 0;
    let bIdx = 0;

    while (i < lines.length) {
        const trimmed = lines[i].trim();

        if (!trimmed) {
            i++;
            continue;
        }

        // Display math block $$...$$
        if (trimmed.startsWith('$$')) {
            if (trimmed.endsWith('$$') && trimmed.length > 4) {
                blocks.push(<MathSpan key={`b_${bIdx++}`} expr={trimmed.slice(2, -2)} displayMode />);
                i++;
                continue;
            }
            const mathLines: string[] = [trimmed.slice(2)];
            i++;
            while (i < lines.length) {
                const lt = lines[i].trim();
                if (lt.endsWith('$$')) {
                    mathLines.push(lt.slice(0, -2));
                    i++;
                    break;
                }
                mathLines.push(lines[i]);
                i++;
            }
            blocks.push(<MathSpan key={`b_${bIdx++}`} expr={mathLines.join('\n')} displayMode />);
            continue;
        }

        if (/^>\s?/.test(trimmed)) {
            const quoteLines: string[] = [];
            while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
                quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
                i++;
            }
            const qDir = detectLineDir(quoteLines.join(' '));
            const qHasAr = ARABIC_CHAR_REGEX.test(quoteLines.join(' '));
            blocks.push(
                <blockquote
                    key={`b_${bIdx++}`}
                    dir={qDir}
                    className={`my-1 px-2.5 py-1 bg-black/[0.04] italic ${
                        qDir === 'rtl'
                            ? `border-r-[3px] border-current/40 text-right ${qHasAr ? ARABIC_FONT_STACK_CLASS : ''}`
                            : 'border-l-[3px] border-current/40 text-left'
                    }`}
                >
                    {renderInlineLines(quoteLines, `q_${bIdx}`, qDir)}
                </blockquote>
            );
            continue;
        }

        if (/^[-*•]\s+/.test(trimmed)) {
            const items: string[] = [];
            while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
                items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
                i++;
            }
            const lDir = detectLineDir(items.join(' '));
            blocks.push(
                <ul
                    key={`b_${bIdx++}`}
                    dir={lDir}
                    className={`my-1 list-disc space-y-0.5 ${
                        lDir === 'rtl' ? 'pr-5 text-right' : 'pl-5 text-left'
                    }`}
                >
                    {items.map((item, idx) => {
                        const iDir = detectLineDir(item);
                        return (
                            <li key={idx} dir={iDir} className={iDir === 'rtl' ? `${ARABIC_FONT_STACK_CLASS} text-right` : 'text-left'}>
                                {renderInlineNodes(item, `ul_${bIdx}_${idx}`, iDir)}
                            </li>
                        );
                    })}
                </ul>
            );
            continue;
        }

        if (/^\d+\.\s+/.test(trimmed)) {
            const items: string[] = [];
            while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
                items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
                i++;
            }
            const lDir = detectLineDir(items.join(' '));
            blocks.push(
                <ol
                    key={`b_${bIdx++}`}
                    dir={lDir}
                    className={`my-1 list-decimal space-y-0.5 ${
                        lDir === 'rtl' ? 'pr-5 text-right' : 'pl-5 text-left'
                    }`}
                >
                    {items.map((item, idx) => {
                        const iDir = detectLineDir(item);
                        return (
                            <li key={idx} dir={iDir} className={iDir === 'rtl' ? `${ARABIC_FONT_STACK_CLASS} text-right` : 'text-left'}>
                                {renderInlineNodes(item, `ol_${bIdx}_${idx}`, iDir)}
                            </li>
                        );
                    })}
                </ol>
            );
            continue;
        }

        // Group consecutive lines with the SAME direction so mixed Indonesian + Arabic
        // prompts never flip Latin instruction lines into RTL!
        const firstLineDir = detectLineDir(lines[i]);
        const paraLines: string[] = [lines[i]];
        i++;
        while (
            i < lines.length &&
            lines[i].trim() !== '' &&
            !lines[i].trim().startsWith('$$') &&
            !/^>\s?/.test(lines[i].trim()) &&
            !/^[-*•]\s+/.test(lines[i].trim()) &&
            !/^\d+\.\s+/.test(lines[i].trim()) &&
            detectLineDir(lines[i]) === firstLineDir
        ) {
            paraLines.push(lines[i]);
            i++;
        }
        const isRtlBlock = firstLineDir === 'rtl';
        blocks.push(
            <div
                key={`b_${bIdx++}`}
                dir={firstLineDir}
                className={`${bIdx > 1 ? 'mt-1' : ''} ${
                    isRtlBlock ? `text-right ${ARABIC_FONT_STACK_CLASS}` : 'text-left'
                }`.trim()}
            >
                {renderInlineLines(paraLines, `p_${bIdx}`, firstLineDir)}
            </div>
        );
    }

    return (
        <div className={className}>
            {blocks}
        </div>
    );
};
