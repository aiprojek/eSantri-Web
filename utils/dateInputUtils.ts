const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/;
const DMY_SEPARATED_RE = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/;

/**
 * Validates that day, month, and year represent a real Gregorian calendar date.
 */
export function isValidCalendarDate(day: number, month: number, year: number): boolean {
    if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)) {
        return false;
    }
    if (year < 1000 || year > 9999) return false;
    if (month < 1 || month > 12) return false;
    if (day < 1) return false;
    const probe = new Date(year, month - 1, day);
    return (
        probe.getFullYear() === year &&
        probe.getMonth() === month - 1 &&
        probe.getDate() === day
    );
}

/**
 * Converts canonical ISO date (`YYYY-MM-DD` or ISO datetime) to Indonesian display format (`DD/MM/YYYY`).
 * Returns `''` for empty or invalid values.
 */
export function isoToDdMmYyyy(iso?: string | null): string {
    if (!iso || typeof iso !== 'string') return '';
    const trimmed = iso.trim();
    if (!trimmed) return '';
    const match = trimmed.match(ISO_DATE_RE);
    if (!match) return '';
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!isValidCalendarDate(day, month, year)) return '';
    return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

/**
 * Parses `DD/MM/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY`, or canonical `YYYY-MM-DD` into canonical `YYYY-MM-DD`.
 * Validates real calendar dates (rejects e.g. `31/02/2026`). Returns `''` if invalid or incomplete.
 */
export function ddMmYyyyToIso(raw?: string | null): string {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';

    const isoMatch = trimmed.match(ISO_DATE_RE);
    if (isoMatch) {
        const year = Number(isoMatch[1]);
        const month = Number(isoMatch[2]);
        const day = Number(isoMatch[3]);
        if (!isValidCalendarDate(day, month, year)) return '';
        return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    const dmyMatch = trimmed.match(DMY_SEPARATED_RE);
    if (dmyMatch) {
        const day = Number(dmyMatch[1]);
        const month = Number(dmyMatch[2]);
        const year = Number(dmyMatch[3]);
        if (!isValidCalendarDate(day, month, year)) return '';
        return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    return '';
}

/**
 * Normalizes a date value to canonical `YYYY-MM-DD` for native `<input type="date">` pickers and comparisons.
 */
export function normalizeIsoDate(raw?: string | null): string {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const match = trimmed.match(ISO_DATE_RE);
    if (!match) return '';
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!isValidCalendarDate(day, month, year)) return '';
    return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Masks free-form user typing or pasted strings into `dd/mm/yyyy`.
 * Automatically converts pasted `YYYY-MM-DD` (or ISO timestamps) and `DD-MM-YYYY` into `DD/MM/YYYY`.
 */
export function maskDdMmYyyyInput(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';

    const isoMatch = trimmed.match(ISO_DATE_RE);
    if (isoMatch) {
        const year = Number(isoMatch[1]);
        const month = Number(isoMatch[2]);
        const day = Number(isoMatch[3]);
        if (isValidCalendarDate(day, month, year)) {
            return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
        }
    }

    const digits = raw.replace(/\D/g, '').slice(0, 8);
    if (digits.length <= 2) return digits;
    if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
    return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/**
 * Compares canonical `YYYY-MM-DD` against optional ISO `min` / `max` bounds.
 */
export function isDateWithinBounds(iso: string, min?: string, max?: string): boolean {
    const clean = normalizeIsoDate(iso);
    if (!clean) return false;
    const cleanMin = min ? normalizeIsoDate(min) : '';
    const cleanMax = max ? normalizeIsoDate(max) : '';
    if (cleanMin && clean < cleanMin) return false;
    if (cleanMax && clean > cleanMax) return false;
    return true;
}

const WRAPPER_TOKEN_RE = /^(?:(?:sm|md|lg|xl|2xl):)?(?:w-|min-w-|max-w-|flex-\d|flex-auto|flex-none|flex-1|grow|shrink|self-|basis-|col-span-|m-|mx-|my-|mt-|mr-|mb-|ml-|hidden$|block$|inline-block$|inline-flex$)/;

/**
 * Splits caller `className` tokens so sizing/margin/flex classes sit on the outer DateInput wrapper
 * while border/background/padding/text classes stay on the visible `<input>`.
 */
export function splitDateInputClasses(className?: string): {
    wrapperClassName: string;
    inputClassName: string;
} {
    if (!className || !className.trim()) {
        return {
            wrapperClassName: 'w-full',
            inputClassName: '',
        };
    }

    const wrapperTokens: string[] = [];
    const inputTokens: string[] = [];
    let hasWidthOrFlex = false;

    for (const token of className.trim().split(/\s+/)) {
        if (!token) continue;
        if (token === 'w-full' || token.startsWith('flex-1') || token.startsWith('w-') || token.startsWith('min-w-') || token.startsWith('max-w-')) {
            hasWidthOrFlex = true;
        }
        if (WRAPPER_TOKEN_RE.test(token)) {
            wrapperTokens.push(token);
        } else {
            inputTokens.push(token);
        }
    }

    if (!hasWidthOrFlex) {
        wrapperTokens.push('w-full');
    }

    return {
        wrapperClassName: wrapperTokens.join(' '),
        inputClassName: inputTokens.join(' '),
    };
}
