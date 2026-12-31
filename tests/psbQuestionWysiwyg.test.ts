import { describe, expect, it } from 'vitest';
import {
    editorElementToQuestionMarkup,
    questionMarkupToEditorHtml,
    syncEditorBlockDirections,
} from '../components/psb/utils/psbQuestionWysiwyg';
import { formatWrittenTestTextToSafeHtml } from '../components/psb/utils/psbQuestionFormat';

interface FakeNode {
    nodeType: number;
    nodeValue?: string;
    tagName?: string;
    style?: Record<string, string>;
    classList?: { contains: (cls: string) => boolean };
    childNodes: FakeNode[];
    children: FakeNode[];
    lastChild: FakeNode | null;
    textContent: string;
}

function text(val: string): FakeNode {
    return {
        nodeType: 3,
        nodeValue: val,
        childNodes: [],
        children: [],
        lastChild: null,
        textContent: val,
    };
}

function el(
    tagName: string,
    children: FakeNode[] = [],
    opts?: { style?: Record<string, string>; classes?: string[] }
): FakeNode {
    const clsSet = new Set(opts?.classes || []);
    return {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        style: opts?.style || {},
        classList: { contains: (c: string) => clsSet.has(c) },
        childNodes: children,
        children: children.filter((c) => c.nodeType === 1),
        lastChild: children.length > 0 ? children[children.length - 1] : null,
        textContent: children.map((c) => c.textContent).join(''),
    };
}

describe('psbQuestionWysiwyg', () => {
    it('converts canonical markup into safe WYSIWYG HTML with RTL and math chips', () => {
        const raw = [
            'Pilih **tebal**, *miring*, <u>garis</u>, ~~coret~~, ==sorot==, H~2~O, x^2^, `kode`.',
            '> **قواعد النحو**',
            '- Poin satu',
            '- Poin dua',
            '1. Langkah satu',
            '2. Langkah dua',
            'Nilai $\\frac{1}{2}$ adalah:',
        ].join('\n');

        const html = questionMarkupToEditorHtml(raw);
        expect(html).toContain('<strong>tebal</strong>');
        expect(html).toContain('<em>miring</em>');
        expect(html).toContain('<u>garis</u>');
        expect(html).toContain('<s>coret</s>');
        expect(html).toContain('<mark class="wt-wys-mark">sorot</mark>');
        expect(html).toContain('<sub>2</sub>');
        expect(html).toContain('<sup>2</sup>');
        expect(html).toContain('<code class="wt-wys-code" dir="ltr">kode</code>');
        expect(html).toContain('<blockquote dir="rtl"><strong>قواعد النحو</strong></blockquote>');
        expect(html).toContain('<ul dir="ltr"><li dir="ltr">Poin satu</li><li dir="ltr">Poin dua</li></ul>');
        expect(html).toContain('<ol dir="ltr"><li dir="ltr">Langkah satu</li><li dir="ltr">Langkah dua</li></ol>');
        expect(html).toContain('<span class="wt-wys-math" dir="ltr">$\\frac{1}{2}$</span>');
    });

    it('escapes raw XSS payloads when rendering editor HTML', () => {
        const html = questionMarkupToEditorHtml('<script>alert(1)</script><img src=x onerror=alert(1)>');
        expect(html).not.toContain('<script>');
        expect(html).not.toContain('<img');
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    });

    it('serializes rich DOM back to clean canonical markup without HTML injection', () => {
        const root = el('div', [
            el('div', [
                text('Pilih '),
                el('strong', [text('tebal')]),
                text(' '),
                el('b', [el('i', [text('miring')])]),
                text(' '),
                el('u', [text('garis')]),
                text(' '),
                el('s', [text('coret')]),
                text(' '),
                el('mark', [text('sorot')]),
                text(' '),
                el('span', [text('bold-css')], { style: { fontWeight: '700' } }),
                text(' H'),
                el('sub', [text('2')]),
                text('O x'),
                el('sup', [text('2')]),
                text(' '),
                el('code', [text('**raw**')]),
                text(' '),
                el('span', [text('$\\frac{a}{b}$')], { classes: ['wt-wys-math'] }),
            ]),
            el('blockquote', [text('Ayat penting')]),
            el('ul', [el('li', [text('Satu')]), el('li', [text('Dua')])]),
            el('ol', [el('li', [text('Pertama')]), el('li', [text('Kedua')])]),
            el('script', [text('evil()')]),
        ]);

        const markup = editorElementToQuestionMarkup(root as unknown as HTMLElement);
        expect(markup).toBe(
            [
                'Pilih **tebal** ***miring*** <u>garis</u> ~~coret~~ ==sorot== **bold-css** H~2~O x^2^ `**raw**` $\\frac{a}{b}$',
                '> Ayat penting',
                '- Satu',
                '- Dua',
                '1. Pertama',
                '2. Kedua',
            ].join('\n')
        );
        expect(questionMarkupToEditorHtml('***tebalmiring***', true)).toBe('<strong><em>tebalmiring</em></strong>');
    });

    it('handles inline mode cleanly for choice/matching inputs', () => {
        const root = el('div', [
            el('div', [el('strong', [text('Benar')]), text(' sekali')]),
        ]);
        expect(editorElementToQuestionMarkup(root as unknown as HTMLElement, true)).toBe('**Benar** sekali');
        expect(questionMarkupToEditorHtml('**Benar**\nsekali', true)).toBe('<strong>Benar</strong> sekali');
    });

    it('keeps trailing single empty <br> out of serialized empty blocks', () => {
        const root = el('div', [el('div', [el('br')])]);
        expect(editorElementToQuestionMarkup(root as unknown as HTMLElement)).toBe('');
    });

    it('renders nested bold and italic markers cleanly without stray asterisks', () => {
        const editorBoldItalic = questionMarkupToEditorHtml('**tebal *miring***', true);
        const editorItalicBold = questionMarkupToEditorHtml('*miring **tebal***', true);
        expect(editorBoldItalic).toBe('<strong>tebal <em>miring</em></strong>');
        expect(editorItalicBold).toBe('<em>miring <strong>tebal</strong></em>');

        const safeBoldItalic = formatWrittenTestTextToSafeHtml('**tebal *miring***');
        const safeItalicBold = formatWrittenTestTextToSafeHtml('*miring **tebal***');
        expect(safeBoldItalic).toContain('<strong>tebal <em>miring</em></strong>');
        expect(safeItalicBold).toContain('<em>miring <strong>tebal</strong></em>');
        expect(safeBoldItalic).not.toContain('*');
        expect(safeItalicBold).not.toContain('*');
    });

    it('strips stale math chip and block classes when delimiters are removed or currency-only', () => {
        const makeEditable = (textContent: string, initialClasses: string[], initialAttrs: Record<string, string> = {}) => {
            const cls = new Set(initialClasses);
            const attrs = new Map(Object.entries(initialAttrs));
            return {
                textContent,
                classList: {
                    contains: (c: string) => cls.has(c),
                    add: (c: string) => cls.add(c),
                    remove: (c: string) => cls.delete(c),
                },
                getAttribute: (k: string) => attrs.get(k) ?? null,
                setAttribute: (k: string, v: string) => attrs.set(k, v),
                removeAttribute: (k: string) => attrs.delete(k),
            };
        };

        const brokenInline = makeEditable('\\frac{1}{2}', ['wt-wys-math'], { dir: 'ltr' });
        const currencyInline = makeEditable('$100$', ['wt-wys-math'], { dir: 'ltr' });
        const validInline = makeEditable('$x+1$', ['wt-wys-math'], { dir: 'ltr' });
        const brokenBlock = makeEditable('Σ x_i', ['wt-wys-math-block']);
        const validBlock = makeEditable('$$x^2$$', ['wt-wys-math-block']);

        const fakeRoot = {
            querySelectorAll: (sel: string) => {
                if (sel === '.wt-wys-math') return [brokenInline, currencyInline, validInline];
                if (sel === '.wt-wys-math-block') return [brokenBlock, validBlock];
                if (sel === 'div, p, li, blockquote') return [brokenBlock, validBlock];
                return [];
            },
        };

        syncEditorBlockDirections(fakeRoot as unknown as HTMLElement);

        expect(brokenInline.classList.contains('wt-wys-math')).toBe(false);
        expect(brokenInline.getAttribute('dir')).toBeNull();
        expect(currencyInline.classList.contains('wt-wys-math')).toBe(false);
        expect(validInline.classList.contains('wt-wys-math')).toBe(true);
        expect(brokenBlock.classList.contains('wt-wys-math-block')).toBe(false);
        expect(brokenBlock.getAttribute('dir')).toBe('ltr');
        expect(validBlock.classList.contains('wt-wys-math-block')).toBe(true);
    });
});
