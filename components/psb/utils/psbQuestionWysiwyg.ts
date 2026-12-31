import { detectLineDir } from './psbQuestionFormat';

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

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
        .replace(/\u200B/g, '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');
}

function convertInlineMarkupToHtml(segment: string): string {
    const tokens: string[] = [];
    const stash = (html: string) => {
        const idx = tokens.length;
        tokens.push(html);
        return `\uE000${idx}\uE001`;
    };

    // Protect inline code spans first
    let working = segment.replace(/`([^`\n]+)`/g, (_m, code) =>
        stash(`<code class="wt-wys-code" dir="ltr">${escapeHtml(code)}</code>`)
    );

    // Protect inline math $...$ as editable styled chips so LaTeX remains clean on round-trip
    working = working.replace(/\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (_m, expr) => {
        if (/^\d+(?:[.,]\d+)?$/.test(expr.trim())) return _m;
        return stash(`<span class="wt-wys-math" dir="ltr">$${escapeHtml(expr)}$</span>`);
    });

    let out = escapeHtml(working);
    out = out
        .replace(/&lt;u&gt;([\s\S]+?)&lt;\/u&gt;/gi, '<u>$1</u>')
        .replace(/\*\*\*([^*\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
        .replace(/\*\*((?:(?!\*\*).)*?(?<!\*)\*[^*\n]+?\*)\*\*/g, '<strong>$1</strong>')
        .replace(/\*\*((?:(?!\*\*).)+?)\*\*/g, '<strong>$1</strong>')
        .replace(/==([^\n]+?)==/g, '<mark class="wt-wys-mark">$1</mark>')
        .replace(/~~([^\n]+?)~~/g, '<s>$1</s>')
        .replace(/\^([^\s^\n]+)\^/g, '<sup>$1</sup>')
        .replace(/(^|[^~])~([^\s~\n]+)~(?!~)/g, '$1<sub>$2</sub>')
        .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');

    out = out.replace(/\uE000(\d+)\uE001/g, (_m, idx) => tokens[Number(idx)] ?? '');
    return out;
}

/**
 * Converts canonical stored question markup (**bold**, *italic*, <u>underline</u>,
 * ~~strike~~, ==highlight==, ^sup^, ~sub~, `code`, > quote, - bullet, 1. list, $math$)
 * into XSS-safe HTML for direct WYSIWYG editing inside contentEditable.
 */
export function questionMarkupToEditorHtml(raw?: string, inline = false): string {
    const normalized = normalizeText(raw);
    if (!normalized) return '';

    if (inline) {
        return convertInlineMarkupToHtml(normalized).replace(/\n/g, ' ');
    }

    const lines = normalized.split('\n');
    const blocks: string[] = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
            // Preserve intentional blank lines between paragraphs
            if (blocks.length > 0) {
                blocks.push('<div><br></div>');
            }
            i++;
            continue;
        }

        // Display math block $$...$$
        if (trimmed.startsWith('$$')) {
            if (trimmed.endsWith('$$') && trimmed.length > 4) {
                blocks.push(
                    `<div class="wt-wys-math-block" dir="ltr">${escapeHtml(trimmed)}</div>`
                );
                i++;
                continue;
            }
            const mathLines: string[] = [line];
            i++;
            while (i < lines.length) {
                mathLines.push(lines[i]);
                if (lines[i].trim().endsWith('$$')) {
                    i++;
                    break;
                }
                i++;
            }
            blocks.push(
                `<div class="wt-wys-math-block" dir="ltr">${mathLines
                    .map((ml) => escapeHtml(ml))
                    .join('<br>')}</div>`
            );
            continue;
        }

        // Blockquote > ...
        if (/^>\s?/.test(trimmed)) {
            const quoteLines: string[] = [];
            let rawQuote = '';
            while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
                const content = lines[i].trim().replace(/^>\s?/, '');
                rawQuote += ` ${content}`;
                quoteLines.push(convertInlineMarkupToHtml(content));
                i++;
            }
            const dir = detectLineDir(rawQuote);
            blocks.push(`<blockquote dir="${dir}">${quoteLines.join('<br>')}</blockquote>`);
            continue;
        }

        // Bullet list - ...
        if (/^[-*•]\s+/.test(trimmed)) {
            const items: string[] = [];
            let rawItems = '';
            while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
                const content = lines[i].trim().replace(/^[-*•]\s+/, '');
                rawItems += ` ${content}`;
                const iDir = detectLineDir(content);
                items.push(`<li dir="${iDir}">${convertInlineMarkupToHtml(content)}</li>`);
                i++;
            }
            const dir = detectLineDir(rawItems);
            blocks.push(`<ul dir="${dir}">${items.join('')}</ul>`);
            continue;
        }

        // Numbered list 1. ...
        if (/^\d+\.\s+/.test(trimmed)) {
            const items: string[] = [];
            let rawItems = '';
            while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
                const content = lines[i].trim().replace(/^\d+\.\s+/, '');
                rawItems += ` ${content}`;
                const iDir = detectLineDir(content);
                items.push(`<li dir="${iDir}">${convertInlineMarkupToHtml(content)}</li>`);
                i++;
            }
            const dir = detectLineDir(rawItems);
            blocks.push(`<ol dir="${dir}">${items.join('')}</ol>`);
            continue;
        }

        // Plain paragraph line
        const dir = detectLineDir(line);
        const cls = ARABIC_CHAR_REGEX.test(line) && dir === 'rtl' ? ' class="wt-wys-ar"' : '';
        blocks.push(`<div dir="${dir}"${cls}>${convertInlineMarkupToHtml(line)}</div>`);
        i++;
    }

    return blocks.join('');
}

interface ActiveFormats {
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
    mark: boolean;
    sup: boolean;
    sub: boolean;
    code: boolean;
}

const EMPTY_FORMATS: ActiveFormats = {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    mark: false,
    sup: false,
    sub: false,
    code: false,
};

function isStyleBold(el: HTMLElement): boolean {
    const fw = (el.style?.fontWeight || '').toLowerCase().trim();
    if (!fw) return false;
    if (fw === 'bold' || fw === 'bolder') return true;
    const n = Number(fw);
    return Number.isFinite(n) && n >= 600;
}

function isStyleHighlight(el: HTMLElement): boolean {
    const bg = (el.style?.backgroundColor || '').toLowerCase().replace(/\s+/g, '');
    if (!bg || bg === 'transparent' || bg === 'rgba(0,0,0,0)' || bg === 'inherit') return false;
    return (
        bg.includes('yellow') ||
        bg.includes('254,240,138') ||
        bg.includes('254,249,195') ||
        bg.includes('253,224,71') ||
        bg.includes('252,211,77') ||
        bg.includes('255,255,0') ||
        bg.includes('255,235,59') ||
        bg.includes('254,215,170') ||
        bg.includes('253,230,138')
    );
}

function wrapClean(inner: string, before: string, after: string): string {
    if (!inner) return '';
    const leadingMatch = inner.match(/^(\s*)/);
    const trailingMatch = inner.match(/(\s*)$/);
    const leading = leadingMatch ? leadingMatch[1] : '';
    const trailing = trailingMatch ? trailingMatch[1] : '';
    const core = inner.slice(leading.length, inner.length - trailing.length);
    if (!core) return inner;
    // Keep line breaks outside inline markers so regex renderers always match cleanly
    if (core.includes('\n')) {
        return (
            leading +
            core
                .split('\n')
                .map((part) => {
                    const pLead = part.match(/^(\s*)/)?.[1] || '';
                    const pTrail = part.match(/(\s*)$/)?.[1] || '';
                    const pCore = part.slice(pLead.length, part.length - pTrail.length);
                    return pCore ? `${pLead}${before}${pCore}${after}${pTrail}` : part;
                })
                .join('\n') +
            trailing
        );
    }
    return `${leading}${before}${core}${after}${trailing}`;
}

function serializeInlineNode(node: Node, active: ActiveFormats): string {
    if (node.nodeType === 3) {
        return (node.nodeValue || '').replace(/\u00A0/g, ' ').replace(/\u200B/g, '');
    }
    if (node.nodeType !== 1) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (tag === 'BR') return '\n';
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return '';

    const nextActive: ActiveFormats = { ...active };
    let addBold = false;
    let addItalic = false;
    let addUnderline = false;
    let addStrike = false;
    let addMark = false;
    let addSup = false;
    let addSub = false;
    let addCode = false;

    const td = (el.style?.textDecoration || el.style?.textDecorationLine || '').toLowerCase();

    if ((tag === 'STRONG' || tag === 'B' || isStyleBold(el)) && !active.bold) {
        addBold = true;
        nextActive.bold = true;
    }
    if ((tag === 'EM' || tag === 'I' || el.style?.fontStyle === 'italic') && !active.italic) {
        addItalic = true;
        nextActive.italic = true;
    }
    if ((tag === 'U' || td.includes('underline')) && !active.underline) {
        addUnderline = true;
        nextActive.underline = true;
    }
    if ((tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || td.includes('line-through')) && !active.strike) {
        addStrike = true;
        nextActive.strike = true;
    }
    if ((tag === 'MARK' || isStyleHighlight(el)) && !active.mark) {
        addMark = true;
        nextActive.mark = true;
    }
    if (tag === 'SUP' && !active.sup) {
        addSup = true;
        nextActive.sup = true;
    }
    if (tag === 'SUB' && !active.sub) {
        addSub = true;
        nextActive.sub = true;
    }
    if (tag === 'CODE' && !active.code) {
        addCode = true;
        nextActive.code = true;
    }

    // Inline math spans already store raw `$...$` text inside them
    if (el.classList?.contains('wt-wys-math')) {
        return Array.from(el.childNodes)
            .map((c) => serializeInlineNode(c, active))
            .join('');
    }

    if (addCode) {
        const rawCode = (el.textContent || '').replace(/\u00A0/g, ' ').replace(/\u200B/g, '');
        return wrapClean(rawCode, '`', '`');
    }

    let content = Array.from(el.childNodes)
        .map((c) => serializeInlineNode(c, nextActive))
        .join('');

    if (addSub) content = wrapClean(content, '~', '~');
    if (addSup) content = wrapClean(content, '^', '^');
    if (addStrike) content = wrapClean(content, '~~', '~~');
    if (addMark) content = wrapClean(content, '==', '==');
    if (addUnderline) content = wrapClean(content, '<u>', '</u>');
    if (addItalic) content = wrapClean(content, '*', '*');
    if (addBold) content = wrapClean(content, '**', '**');

    return content;
}

const BLOCK_TAGS = new Set(['DIV', 'P', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE']);

function serializeRootChildren(root: Node): string[] {
    const lines: string[] = [];
    let inlineBuffer = '';

    const flushInlineBuffer = () => {
        if (inlineBuffer.length > 0) {
            const parts = inlineBuffer.split('\n');
            lines.push(...parts);
            inlineBuffer = '';
        }
    };

    const childNodes = Array.from(root.childNodes);
    for (const child of childNodes) {
        if (child.nodeType === 3) {
            const text = (child.nodeValue || '').replace(/\u00A0/g, ' ').replace(/\u200B/g, '');
            inlineBuffer += text;
            continue;
        }
        if (child.nodeType !== 1) continue;
        const el = child as HTMLElement;
        const tag = el.tagName.toUpperCase();

        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') continue;

        if (!BLOCK_TAGS.has(tag)) {
            inlineBuffer += serializeInlineNode(el, EMPTY_FORMATS);
            continue;
        }

        flushInlineBuffer();

        if (tag === 'BLOCKQUOTE') {
            const innerLines = serializeRootChildren(el);
            const cleaned = innerLines.length > 0 ? innerLines : [''];
            for (const qLine of cleaned) {
                const stripped = qLine.replace(/^\s*>\s?/, '');
                lines.push(stripped.length > 0 ? `> ${stripped}` : '> ');
            }
            continue;
        }

        if (tag === 'UL') {
            const liNodes = Array.from(el.children).filter((c) => c.tagName.toUpperCase() === 'LI');
            if (liNodes.length === 0) {
                const fallback = serializeRootChildren(el);
                for (const l of fallback) lines.push(`- ${l}`);
            } else {
                for (const li of liNodes) {
                    const text = serializeRootChildren(li).join(' ').replace(/^\s*[-*•]\s+/, '').trim();
                    lines.push(`- ${text}`);
                }
            }
            continue;
        }

        if (tag === 'OL') {
            const liNodes = Array.from(el.children).filter((c) => c.tagName.toUpperCase() === 'LI');
            let counter = 1;
            if (liNodes.length === 0) {
                const fallback = serializeRootChildren(el);
                for (const l of fallback) lines.push(`${counter++}. ${l}`);
            } else {
                for (const li of liNodes) {
                    const text = serializeRootChildren(li).join(' ').replace(/^\s*\d+\.\s+/, '').trim();
                    lines.push(`${counter++}. ${text}`);
                }
            }
            continue;
        }

        // DIV / P / headings / etc.
        // Detect browser placeholder <br> inside empty block: <div><br></div> -> ''
        if (el.childNodes.length === 1 && el.childNodes[0].nodeType === 1 && (el.childNodes[0] as HTMLElement).tagName.toUpperCase() === 'BR') {
            lines.push('');
            continue;
        }
        const subLines = serializeRootChildren(el);
        if (subLines.length === 0) {
            lines.push('');
        } else {
            // If block ends with a sentinel trailing empty newline caused by inner <br>, trim only single trailing empty line
            if (
                subLines.length > 1 &&
                subLines[subLines.length - 1] === '' &&
                el.lastChild?.nodeType === 1 &&
                (el.lastChild as HTMLElement).tagName.toUpperCase() === 'BR'
            ) {
                subLines.pop();
            }
            lines.push(...subLines);
        }
    }

    flushInlineBuffer();
    return lines;
}

/**
 * Serializes a contentEditable HTMLElement (or raw HTML string) back to canonical
 * stored question markup without keeping raw HTML tags or unsafe styles.
 */
export function editorElementToQuestionMarkup(root: HTMLElement, inline = false): string {
    if (inline) {
        const raw = serializeRootChildren(root).join(' ');
        return raw.replace(/\u200B/g, '').replace(/\u00A0/g, ' ').replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').replace(/^\s+|\s+$/g, (m) => (m === ' ' ? ' ' : ''));
    }

    const lines = serializeRootChildren(root);
    // Remove a single trailing blank line injected by contentEditable when empty
    while (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
    }
    if (lines.length === 0) return '';
    return lines.join('\n').replace(/\u200B/g, '');
}

/**
 * Convenience string wrapper (useful for pasted HTML conversion and unit tests).
 */
export function editorHtmlToQuestionMarkup(html: string, inline = false): string {
    if (!html) return '';
    if (typeof DOMParser !== 'undefined') {
        const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
        const wrapper = doc.body.firstElementChild as HTMLElement | null;
        if (!wrapper) return '';
        return editorElementToQuestionMarkup(wrapper, inline);
    }
    // Minimal fallback for non-DOM environments
    return normalizeText(html.replace(/<[^>]+>/g, ''));
}

/**
 * Applies automatic RTL/LTR direction and Arabic font class to block elements inside
 * a contentEditable editor as the user types, without disturbing the cursor position.
 */
export function syncEditorBlockDirections(root: HTMLElement): void {
    // Clear stale math chip styling first so former math blocks immediately re-sync dir
    const mathChips = root.querySelectorAll('.wt-wys-math');
    mathChips.forEach((node) => {
        const el = node as HTMLElement;
        const txt = (el.textContent || '').trim();
        if (!/^\$(?!\s)[^$\n]+?(?<!\s)\$$/.test(txt) || /^\$\d+(?:[.,]\d+)?\$$/.test(txt)) {
            el.classList.remove('wt-wys-math');
            el.removeAttribute('dir');
        }
    });

    const mathBlocks = root.querySelectorAll('.wt-wys-math-block');
    mathBlocks.forEach((node) => {
        const el = node as HTMLElement;
        const txt = (el.textContent || '').trim();
        if (!txt.startsWith('$$') || !txt.endsWith('$$') || txt.length <= 4) {
            el.classList.remove('wt-wys-math-block');
        }
    });

    const blocks = root.querySelectorAll('div, p, li, blockquote');
    blocks.forEach((node) => {
        const el = node as HTMLElement;
        if (el.classList.contains('wt-wys-math-block')) return;
        const txt = el.textContent || '';
        if (!txt.trim()) {
            el.removeAttribute('dir');
            el.classList.remove('wt-wys-ar');
            return;
        }
        const dir = detectLineDir(txt);
        if (el.getAttribute('dir') !== dir) {
            el.setAttribute('dir', dir);
        }
        if (dir === 'rtl' && ARABIC_CHAR_REGEX.test(txt)) {
            el.classList.add('wt-wys-ar');
        } else {
            el.classList.remove('wt-wys-ar');
        }
    });
}
