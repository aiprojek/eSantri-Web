import { isAuditSecretKeyName } from './secretSanitizer';

export const DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS = 8_000;
export const DEFAULT_AUDIT_SYNC_MAX_NON_WA = 250;
export const DEFAULT_AUDIT_BACKUP_MAX_NON_WA = 2_000;

const SNAPSHOT_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VOLATILE_DIFF_KEYS = new Set(['lastModified', 'updated_at', 'created_at', 'updatedAt', 'createdAt']);

const isPlainObject = (val: unknown): val is Record<string, any> =>
    Boolean(val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date) && !(val instanceof RegExp));

/**
 * Sanitizes large binary/base64 strings, secret keys, and special objects from audit snapshots
 * in a single O(N) pass to keep IndexedDB & Cloud sync lightweight.
 */
const sanitizeSnapshotValue = (val: any, depth: number, seen: WeakSet<object> = new WeakSet()): any => {
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') {
        if (val.length > 500 && /^data:(?:image|application|[a-z]+\/[a-z0-9.+-]+;base64)/i.test(val)) {
            return '[Data Berkas/Gambar Base64]';
        }
        if (val.length > 2000) {
            return val.substring(0, 2000) + '...[dipotong]';
        }
        return val;
    }
    if (typeof val !== 'object') return val;
    if (val instanceof Date) {
        return Number.isFinite(val.getTime()) ? val.toISOString() : null;
    }
    if (val instanceof RegExp) {
        return val.toString();
    }
    if (val instanceof ArrayBuffer || ArrayBuffer.isView(val)) {
        return '[Data Biner]';
    }
    if ((typeof Blob !== 'undefined' && val instanceof Blob) || (typeof File !== 'undefined' && val instanceof File)) {
        return '[Berkas Biner]';
    }
    if (depth > 6) return '[Objek Terlalu Dalam]';
    if (seen.has(val)) return '[Referensi Melingkar]';

    seen.add(val);
    try {
        if (Array.isArray(val)) {
            const sliced = val.length > 30 ? val.slice(0, 30) : val;
            const mapped = sliced.map((item) => sanitizeSnapshotValue(item, depth + 1, seen));
            if (val.length > 30) {
                mapped.push(`...(${val.length - 30} item lainnya)`);
            }
            return mapped;
        }

        const clone: Record<string, any> = {};
        for (const [k, v] of Object.entries(val)) {
            if (SNAPSHOT_PROTO_KEYS.has(k)) continue;
            if (isAuditSecretKeyName(k) && typeof v === 'string' && v.trim() !== '') {
                clone[k] = '[REDACTED]';
            } else {
                clone[k] = sanitizeSnapshotValue(v, depth + 1, seen);
            }
        }
        return clone;
    } finally {
        seen.delete(val);
    }
};

export const sanitizeAuditSnapshot = (data: any): any => {
    if (data === null || data === undefined) return data;
    return sanitizeSnapshotValue(data, 0);
};

const safeJsonLengthAndString = (value: unknown): { ok: true; text: string; length: number } | { ok: false } => {
    try {
        const text = JSON.stringify(value);
        if (text === undefined) return { ok: true, text: 'null', length: 4 };
        return { ok: true, text, length: text.length };
    } catch {
        return { ok: false };
    }
};

/**
 * Strips unchanged keys between sanitized old/new objects (used primarily for `settings` updates)
 * so every settings save does not duplicate the entire multi-megabyte settings object twice.
 */
export const narrowDiffAuditSnapshots = (
    sanitizedOld: any,
    sanitizedNew: any
): { oldData: any; newData: any } => {
    if (!isPlainObject(sanitizedOld) || !isPlainObject(sanitizedNew)) {
        return { oldData: sanitizedOld, newData: sanitizedNew };
    }
    const allKeys = new Set([...Object.keys(sanitizedOld), ...Object.keys(sanitizedNew)]);
    const diffOld: Record<string, any> = {};
    const diffNew: Record<string, any> = {};
    let hasChanged = false;

    for (const key of allKeys) {
        if (SNAPSHOT_PROTO_KEYS.has(key)) continue;
        const hasOld = Object.prototype.hasOwnProperty.call(sanitizedOld, key);
        const hasNew = Object.prototype.hasOwnProperty.call(sanitizedNew, key);
        if (VOLATILE_DIFF_KEYS.has(key) && hasOld && hasNew) continue;
        const a = safeJsonLengthAndString(sanitizedOld[key]);
        const b = safeJsonLengthAndString(sanitizedNew[key]);
        const same = hasOld === hasNew && a.ok && b.ok && a.text === b.text;
        if (!same) {
            hasChanged = true;
            if (hasOld) diffOld[key] = sanitizedOld[key];
            if (hasNew) diffNew[key] = sanitizedNew[key];
        }
    }

    if (!hasChanged) {
        return { oldData: {}, newData: {} };
    }
    return { oldData: diffOld, newData: diffNew };
};

/**
 * Sanitizes and bounds a single `old_data` / `new_data` snapshot to `maxChars`.
 */
export const compactAuditSnapshot = (
    data: any,
    maxChars: number = DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS
): any => {
    if (data === null || data === undefined) return data;
    const sanitized = sanitizeAuditSnapshot(data);
    const measured = safeJsonLengthAndString(sanitized);
    if (measured.ok && measured.length <= maxChars) {
        return sanitized;
    }
    if (typeof sanitized === 'string') {
        const cap = Math.max(64, maxChars - 32);
        return sanitized.slice(0, cap) + '...[dipotong]';
    }
    if (Array.isArray(sanitized)) {
        return {
            _compacted: true,
            type: 'array',
            length: sanitized.length,
            note: 'Snapshot audit dipangkas otomatis untuk menghemat ruang.',
        };
    }
    if (isPlainObject(sanitized)) {
        const compactObj: Record<string, any> = { _compacted: true };
        const keys = Object.keys(sanitized);
        let budget = Math.max(256, maxChars - 160);
        let omitted = 0;
        for (const k of keys) {
            if (SNAPSHOT_PROTO_KEYS.has(k)) continue;
            const val = sanitized[k];
            const entry = safeJsonLengthAndString({ [k]: val });
            if (entry.ok && entry.length <= Math.min(budget, 800)) {
                compactObj[k] = val;
                budget -= entry.length;
            } else if (typeof val === 'string' && budget > 120) {
                compactObj[k] = val.slice(0, 80) + '...';
                budget -= 100;
            } else {
                omitted++;
            }
        }
        if (omitted > 0) {
            compactObj._omittedKeys = omitted;
        }
        return compactObj;
    }
    return {
        _compacted: true,
        note: 'Snapshot audit dipangkas otomatis untuk menghemat ruang.',
    };
};

export const prepareAuditLogSnapshots = (
    tableName: string,
    operation: 'INSERT' | 'UPDATE' | 'DELETE',
    oldData: any | null,
    newData: any | null,
    maxChars: number = DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS
): { old_data: any; new_data: any } => {
    const sanitizedOld = sanitizeAuditSnapshot(oldData);
    const sanitizedNew = sanitizeAuditSnapshot(newData);
    if (operation === 'UPDATE' && tableName === 'settings' && isPlainObject(sanitizedOld) && isPlainObject(sanitizedNew)) {
        const narrowed = narrowDiffAuditSnapshots(sanitizedOld, sanitizedNew);
        return {
            old_data: compactAuditSnapshot(narrowed.oldData, maxChars),
            new_data: compactAuditSnapshot(narrowed.newData, maxChars),
        };
    }
    return {
        old_data: compactAuditSnapshot(sanitizedOld, maxChars),
        new_data: compactAuditSnapshot(sanitizedNew, maxChars),
    };
};

export const isAuditLogRowOversized = (
    log: Record<string, any> | null | undefined,
    maxSnapshotChars: number = DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS
): boolean => {
    if (!log || typeof log !== 'object') return false;
    if (log.table_name === 'whatsapp_logs') return false;
    const fields = ['old_data', 'new_data', 'details'] as const;
    for (const field of fields) {
        if (log[field] === undefined || log[field] === null) continue;
        const measured = safeJsonLengthAndString(log[field]);
        if (!measured.ok || measured.length > maxSnapshotChars) {
            return true;
        }
    }
    return false;
};

export const compactAuditLogRow = <T extends Record<string, any>>(
    log: T,
    maxSnapshotChars: number = DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS
): T => {
    if (!log || typeof log !== 'object') return log;
    if (log.table_name === 'whatsapp_logs') return log;
    if (!isAuditLogRowOversized(log, maxSnapshotChars)) return log;

    const next: Record<string, any> = { ...log };
    if (next.table_name === 'settings' && next.operation === 'UPDATE' && isPlainObject(next.old_data) && isPlainObject(next.new_data)) {
        const sOld = sanitizeAuditSnapshot(next.old_data);
        const sNew = sanitizeAuditSnapshot(next.new_data);
        const narrowed = narrowDiffAuditSnapshots(sOld, sNew);
        next.old_data = compactAuditSnapshot(narrowed.oldData, maxSnapshotChars);
        next.new_data = compactAuditSnapshot(narrowed.newData, maxSnapshotChars);
    } else {
        if (next.old_data !== undefined && next.old_data !== null) {
            next.old_data = compactAuditSnapshot(next.old_data, maxSnapshotChars);
        }
        if (next.new_data !== undefined && next.new_data !== null) {
            next.new_data = compactAuditSnapshot(next.new_data, maxSnapshotChars);
        }
    }

    if (next.details !== undefined) {
        const dMeasured = safeJsonLengthAndString(next.details);
        if (!dMeasured.ok || dMeasured.length > maxSnapshotChars) {
            next.details = {
                _compacted: true,
                note: 'Detail audit dipangkas otomatis untuk menghemat ruang.',
            };
        }
    }

    return next as T;
};

const getAuditSortTime = (log: Record<string, any>): number => {
    if (!log || typeof log !== 'object') return 0;
    if (typeof log.lastModified === 'number' && Number.isFinite(log.lastModified)) {
        return log.lastModified;
    }
    if (typeof log.created_at === 'string') {
        const parsed = Date.parse(log.created_at);
        if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
};

export interface CompactAuditLogsListOptions {
    maxNonWa?: number;
    maxSnapshotChars?: number;
}

/**
 * Compacts a list of audit logs for backup export or cloud sync publishing.
 * Always keeps all `whatsapp_logs` entries completely intact and bounds non-WhatsApp rows
 * to the most recent `maxNonWa` entries with bounded `old_data`/`new_data`.
 */
export const compactAuditLogsList = <T extends Record<string, any>>(
    logs: T[],
    options: CompactAuditLogsListOptions = {}
): T[] => {
    if (!Array.isArray(logs) || logs.length === 0) return [];
    const maxSnapshotChars = options.maxSnapshotChars ?? DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS;
    const maxNonWa = options.maxNonWa;

    const waLogs: T[] = [];
    const nonWaLogs: T[] = [];

    for (const log of logs) {
        if (!log || typeof log !== 'object') continue;
        if (log.table_name === 'whatsapp_logs') {
            waLogs.push(log);
        } else {
            nonWaLogs.push(log);
        }
    }

    let keptNonWa = nonWaLogs;
    if (typeof maxNonWa === 'number' && maxNonWa >= 0 && nonWaLogs.length > maxNonWa) {
        keptNonWa = [...nonWaLogs]
            .sort((a, b) => getAuditSortTime(a) - getAuditSortTime(b))
            .slice(nonWaLogs.length - maxNonWa);
    }

    const compactedNonWa = keptNonWa.map((row) => compactAuditLogRow(row, maxSnapshotChars));
    return [...waLogs, ...compactedNonWa];
};
