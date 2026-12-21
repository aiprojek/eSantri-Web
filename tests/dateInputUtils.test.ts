import { describe, it, expect } from 'vitest';
import {
    isoToDdMmYyyy,
    ddMmYyyyToIso,
    maskDdMmYyyyInput,
    isValidCalendarDate,
    isDateWithinBounds,
    splitDateInputClasses,
} from '../utils/dateInputUtils';

describe('dateInputUtils', () => {
    it('formats ISO dates and timestamps into DD/MM/YYYY', () => {
        expect(isoToDdMmYyyy('2026-08-17')).toBe('17/08/2026');
        expect(isoToDdMmYyyy('2010-01-05T07:30:00.000Z')).toBe('05/01/2010');
        expect(isoToDdMmYyyy('')).toBe('');
        expect(isoToDdMmYyyy('2026-02-31')).toBe('');
    });

    it('parses DD/MM/YYYY, dashed/dotted variants, and ISO back to YYYY-MM-DD', () => {
        expect(ddMmYyyyToIso('17/08/2026')).toBe('2026-08-17');
        expect(ddMmYyyyToIso('5-1-2010')).toBe('2010-01-05');
        expect(ddMmYyyyToIso('09.12.2025')).toBe('2025-12-09');
        expect(ddMmYyyyToIso('2026-08-17')).toBe('2026-08-17');
        expect(ddMmYyyyToIso('31/02/2026')).toBe('');
        expect(ddMmYyyyToIso('15/13/2026')).toBe('');
        expect(ddMmYyyyToIso('15/08')).toBe('');
    });

    it('validates leap years and calendar boundaries accurately', () => {
        expect(isValidCalendarDate(29, 2, 2024)).toBe(true);
        expect(isValidCalendarDate(29, 2, 2026)).toBe(false);
        expect(isValidCalendarDate(31, 4, 2026)).toBe(false);
        expect(isValidCalendarDate(31, 3, 2026)).toBe(true);
    });

    it('masks user typing and converts pasted ISO dates into DD/MM/YYYY', () => {
        expect(maskDdMmYyyyInput('1')).toBe('1');
        expect(maskDdMmYyyyInput('15')).toBe('15');
        expect(maskDdMmYyyyInput('1508')).toBe('15/08');
        expect(maskDdMmYyyyInput('15082010')).toBe('15/08/2010');
        expect(maskDdMmYyyyInput('1508201099')).toBe('15/08/2010');
        expect(maskDdMmYyyyInput('2010-08-15')).toBe('15/08/2010');
        expect(maskDdMmYyyyInput('2010-08-15T12:00:00Z')).toBe('15/08/2010');
    });

    it('checks min/max ISO date bounds', () => {
        expect(isDateWithinBounds('2026-05-10', '2026-05-01', '2026-05-31')).toBe(true);
        expect(isDateWithinBounds('2026-04-30', '2026-05-01', '2026-05-31')).toBe(false);
        expect(isDateWithinBounds('2026-06-01', '2026-05-01', '2026-05-31')).toBe(false);
    });

    it('splits layout classes to wrapper while keeping visual classes on input', () => {
        const split = splitDateInputClasses('flex-1 w-[108px] border border-gray-300 rounded p-2 text-sm');
        expect(split.wrapperClassName).toContain('flex-1');
        expect(split.wrapperClassName).toContain('w-[108px]');
        expect(split.inputClassName).toContain('border');
        expect(split.inputClassName).toContain('rounded');
        expect(split.inputClassName).not.toContain('flex-1');
        expect(split.inputClassName).not.toContain('w-[108px]');
    });
});
