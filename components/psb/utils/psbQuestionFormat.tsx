import React from 'react';

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

function detectLineDir(line: string): 'rtl' | 'ltr' {
    const arMatches = line.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g);
    if (!arMatches || arMatches.length === 0) return 'ltr';
    const latinMatches = line.match(/[A-Za-z]/g);
    return arMatches.length >= (latinMatches ? latinMatches.length : 0) ? 'rtl' : 'ltr';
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
 * Pure XSS-safe formatter that converts standard question-text markers into
 * allowlisted HTML. Always escapes all HTML entities FIRST before activating
 * only: **bold**, *italic*, <u>underline</u>, ~~strike~~, `code`, > quote,
 * - bullet list, and 1. numbered list.
 */
export function formatWrittenTestTextToSafeHtml(raw?: string, inline = false): string {
    const normalized = normalizeText(raw);
    if (!normalized) return '';

    const applyInline = (segment: string): string => {
        const codeTokens: string[] = [];
        let out = escapeHtml(segment).replace(/`([^`\n]+)`/g, (_m, code) => {
            const idx = codeTokens.length;
            codeTokens.push(
                `<code class="wt-fmt-code">${code}</code>`
            );
            return `\uE000${idx}\uE001`;
        });

        out = out
            .replace(/&lt;u&gt;([\s\S]+?)&lt;\/u&gt;/gi, '<u>$1</u>')
            .replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>')
            .replace(/~~([^\n]+?)~~/g, '<s>$1</s>')
            .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');

        out = out.replace(/\uE000(\d+)\uE001/g, (_m, idx) => codeTokens[Number(idx)] ?? '');
        return out;
    };

    if (inline) {
        return applyInline(normalized).replace(/\n/g, '<br>');
    }

    const lines = normalized.split('\n');
    const blocks: string[] = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
            i++;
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
            const dirAttr = detectLineDir(rawQuote) === 'rtl' ? ' dir="rtl"' : '';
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
            const dirAttr = detectLineDir(rawItems) === 'rtl' ? ' dir="rtl"' : '';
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
            const dirAttr = detectLineDir(rawItems) === 'rtl' ? ' dir="rtl"' : '';
            blocks.push(`<ol class="wt-fmt-ol"${dirAttr}>${items.join('')}</ol>`);
            continue;
        }

        const paraLines: string[] = [];
        while (
            i < lines.length &&
            lines[i].trim() !== '' &&
            !/^>\s?/.test(lines[i].trim()) &&
            !/^[-*•]\s+/.test(lines[i].trim()) &&
            !/^\d+\.\s+/.test(lines[i].trim())
        ) {
            paraLines.push(applyInline(lines[i]));
            i++;
        }
        blocks.push(paraLines.join('<br>'));
    }

    return blocks.join('<br>');
}

/**
 * Checks whether a text string contains any supported formatting syntax.
 */
export function hasQuestionFormattingSyntax(raw?: string): boolean {
    const s = normalizeText(raw);
    if (!s) return false;
    return (
        /\*\*[^\n]+?\*\*/.test(s) ||
        /~~[^\n]+?~~/.test(s) ||
        /<u>[\s\S]+?<\/u>/i.test(s) ||
        /`[^`\n]+`/.test(s) ||
        /(^|[^*\w])\*[^*\n]+?\*(?!\*)/.test(s) ||
        /(^|\n)\s*(?:>\s?|[-*•]\s+|\d+\.\s+)/.test(s)
    );
}

/**
 * Safe recursive React inline parser — never uses dangerouslySetInnerHTML.
 * Supports: `code`, <u>underline</u>, **bold**, ~~strikethrough~~, *italic*.
 */
function renderInlineNodes(text: string, keyPrefix: string, depth = 0): React.ReactNode[] {
    if (!text) return [];
    if (depth > 6) return [text];

    const nodes: React.ReactNode[] = [];
    let remaining = text;
    let partIdx = 0;

    while (remaining.length > 0) {
        // Find earliest valid token match
        const candidates: Array<{
            index: number;
            length: number;
            kind: 'code' | 'underline' | 'bold' | 'strike' | 'italic';
            inner: string;
        }> = [];

        const codeMatch = remaining.match(/`([^`\n]+)`/);
        if (codeMatch && codeMatch.index !== undefined) {
            candidates.push({
                index: codeMatch.index,
                length: codeMatch[0].length,
                kind: 'code',
                inner: codeMatch[1],
            });
        }

        const underlineMatch = remaining.match(/<u>([\s\S]+?)<\/u>/i);
        if (underlineMatch && underlineMatch.index !== undefined) {
            candidates.push({
                index: underlineMatch.index,
                length: underlineMatch[0].length,
                kind: 'underline',
                inner: underlineMatch[1],
            });
        }

        const boldMatch = remaining.match(/\*\*([^\n]+?)\*\*/);
        if (boldMatch && boldMatch.index !== undefined) {
            candidates.push({
                index: boldMatch.index,
                length: boldMatch[0].length,
                kind: 'bold',
                inner: boldMatch[1],
            });
        }

        const strikeMatch = remaining.match(/~~([^\n]+?)~~/);
        if (strikeMatch && strikeMatch.index !== undefined) {
            candidates.push({
                index: strikeMatch.index,
                length: strikeMatch[0].length,
                kind: 'strike',
                inner: strikeMatch[1],
            });
        }

        const italicMatch = remaining.match(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/);
        if (italicMatch && italicMatch.index !== undefined) {
            const leadLen = italicMatch[1].length;
            candidates.push({
                index: italicMatch.index + leadLen,
                length: italicMatch[0].length - leadLen,
                kind: 'italic',
                inner: italicMatch[2],
            });
        }

        if (candidates.length === 0) {
            nodes.push(remaining);
            break;
        }

        candidates.sort((a, b) => a.index - b.index || b.length - a.length);
        const best = candidates[0];

        if (best.index > 0) {
            nodes.push(remaining.slice(0, best.index));
        }

        const key = `${keyPrefix}_${partIdx++}`;
        if (best.kind === 'code') {
            nodes.push(
                <code
                    key={key}
                    className="px-1 py-0.5 rounded border border-current/25 bg-black/[0.06] font-mono text-[0.9em]"
                >
                    {best.inner}
                </code>
            );
        } else if (best.kind === 'underline') {
            nodes.push(
                <u key={key} className="underline underline-offset-2 decoration-[1.5px]">
                    {renderInlineNodes(best.inner, key, depth + 1)}
                </u>
            );
        } else if (best.kind === 'bold') {
            nodes.push(
                <strong key={key} className="font-extrabold">
                    {renderInlineNodes(best.inner, key, depth + 1)}
                </strong>
            );
        } else if (best.kind === 'strike') {
            nodes.push(
                <s key={key} className="line-through opacity-80">
                    {renderInlineNodes(best.inner, key, depth + 1)}
                </s>
            );
        } else {
            nodes.push(
                <em key={key} className="italic">
                    {renderInlineNodes(best.inner, key, depth + 1)}
                </em>
            );
        }

        remaining = remaining.slice(best.index + best.length);
    }

    return nodes;
}

function renderInlineLines(lines: string[], keyPrefix: string): React.ReactNode[] {
    const out: React.ReactNode[] = [];
    lines.forEach((line, idx) => {
        if (idx > 0) {
            out.push(<br key={`${keyPrefix}_br_${idx}`} />);
        }
        out.push(...renderInlineNodes(line, `${keyPrefix}_ln_${idx}`));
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
        return (
            <span dir={dir} className={className}>
                {renderInlineLines(lines, 'inl')}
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

        if (/^>\s?/.test(trimmed)) {
            const quoteLines: string[] = [];
            while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
                quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
                i++;
            }
            const qDir = detectLineDir(quoteLines.join(' '));
            blocks.push(
                <blockquote
                    key={`b_${bIdx++}`}
                    dir={qDir}
                    className={`my-1 px-2.5 py-1 bg-black/[0.04] italic ${
                        qDir === 'rtl'
                            ? 'border-r-[3px] border-current/40 text-right'
                            : 'border-l-[3px] border-current/40 text-left'
                    }`}
                >
                    {renderInlineLines(quoteLines, `q_${bIdx}`)}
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
                    {items.map((item, idx) => (
                        <li key={idx}>{renderInlineNodes(item, `ul_${bIdx}_${idx}`)}</li>
                    ))}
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
                    {items.map((item, idx) => (
                        <li key={idx}>{renderInlineNodes(item, `ol_${bIdx}_${idx}`)}</li>
                    ))}
                </ol>
            );
            continue;
        }

        const paraLines: string[] = [];
        while (
            i < lines.length &&
            lines[i].trim() !== '' &&
            !/^>\s?/.test(lines[i].trim()) &&
            !/^[-*•]\s+/.test(lines[i].trim()) &&
            !/^\d+\.\s+/.test(lines[i].trim())
        ) {
            paraLines.push(lines[i]);
            i++;
        }
        const pDir = ARABIC_CHAR_REGEX.test(paraLines.join(' '))
            ? detectLineDir(paraLines.join(' '))
            : dir;
        blocks.push(
            <div key={`b_${bIdx++}`} dir={pDir} className={bIdx > 1 ? 'mt-1' : undefined}>
                {renderInlineLines(paraLines, `p_${bIdx}`)}
            </div>
        );
    }

    return (
        <div dir={dir} className={className}>
            {blocks}
        </div>
    );
};
