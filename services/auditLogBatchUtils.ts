import type { AuditLog, AuditLogSyncIntervalMinutes, CloudSyncConfig } from '../types';

export const DEFAULT_AUDIT_LOG_SYNC_INTERVAL_MINUTES: AuditLogSyncIntervalMinutes = 15;
export const VALID_AUDIT_LOG_SYNC_INTERVALS: readonly AuditLogSyncIntervalMinutes[] = [0, 10, 15, 30] as const;

export const DEFAULT_MAX_AUDIT_ENTRIES_PER_BUNDLE = 40;
export const DEFAULT_MAX_AUDIT_BUNDLE_BYTES = 350_000;

export interface AuditLogBundleDoc {
    id: string;
    __auditBundle: true;
    v: 1;
    created_at: string;
    lastModified: number;
    entries: AuditLog[];
}

export interface PackedAuditLogBundle {
    bundle: AuditLogBundleDoc;
    sourceIds: string[];
}

export const resolveAuditLogSyncIntervalMinutes = (
    cfg?: Partial<CloudSyncConfig> | null
): AuditLogSyncIntervalMinutes => {
    const raw = cfg?.auditLogSyncIntervalMinutes;
    if (raw === undefined || raw === null) {
        return DEFAULT_AUDIT_LOG_SYNC_INTERVAL_MINUTES;
    }
    const parsed = Number(raw);
    if (parsed === 0 || parsed === 10 || parsed === 15 || parsed === 30) {
        return parsed;
    }
    return DEFAULT_AUDIT_LOG_SYNC_INTERVAL_MINUTES;
};

export const resolveAuditLogSyncIntervalMs = (
    cfg?: Partial<CloudSyncConfig> | null
): number => resolveAuditLogSyncIntervalMinutes(cfg) * 60_000;

export const isAuditLogBundle = (doc: any): doc is AuditLogBundleDoc => {
    return Boolean(
        doc &&
            typeof doc === 'object' &&
            doc.__auditBundle === true &&
            Array.isArray(doc.entries)
    );
};

export const extractAuditLogEntries = (doc: any): AuditLog[] => {
    if (isAuditLogBundle(doc)) {
        return doc.entries.filter(
            (entry): entry is AuditLog =>
                Boolean(entry && typeof entry === 'object' && entry.id && entry.table_name && entry.operation)
        );
    }
    if (doc && typeof doc === 'object' && doc.id && doc.table_name && doc.operation) {
        return [doc as AuditLog];
    }
    return [];
};

const utf8ByteLength = (text: string): number => {
    if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(text).byteLength;
    }
    return text.length * 2;
};

const makeBundleId = (nowMs: number, seqIdx: number): string => {
    const rand = Math.floor(Math.random() * 0xffffff)
        .toString(16)
        .padStart(6, '0');
    return `bundle_${Math.floor(nowMs)}_${seqIdx}_${rand}`;
};

/**
 * Mengemas array AuditLog ke dalam satu atau beberapa bundel aman (maks 40 entri dan <= 350 KB/bundel)
 * sehingga Firebase / Cloudflare D1 / Supabase cukup menulis 1 dokumen/baris per batch alih-alih 1 per aksi.
 */
export const packAuditLogBundles = (
    logs: AuditLog[],
    options?: {
        maxEntriesPerBundle?: number;
        maxBytesPerBundle?: number;
        nowMs?: number;
    }
): PackedAuditLogBundle[] => {
    const maxEntries = Math.max(1, options?.maxEntriesPerBundle ?? DEFAULT_MAX_AUDIT_ENTRIES_PER_BUNDLE);
    const maxBytes = Math.max(4096, options?.maxBytesPerBundle ?? DEFAULT_MAX_AUDIT_BUNDLE_BYTES);
    const baseNow = options?.nowMs ?? Date.now();

    const validLogs = logs
        .filter((l): l is AuditLog => Boolean(l && typeof l === 'object' && l.id && l.table_name && l.operation))
        .slice()
        .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));

    if (validLogs.length === 0) return [];

    const out: PackedAuditLogBundle[] = [];
    let currentEntries: AuditLog[] = [];
    let currentBytes = 200; // overhead wrapper metadata
    let bundleSeq = 0;

    const flushChunk = () => {
        if (currentEntries.length === 0) return;
        const latestCreatedAt =
            currentEntries[currentEntries.length - 1]?.created_at || new Date(baseNow).toISOString();
        let maxLastMod = baseNow;
        for (const entry of currentEntries) {
            const lm = Number(entry.lastModified || 0);
            if (Number.isFinite(lm) && lm > maxLastMod) {
                maxLastMod = lm;
            }
        }
        const id = makeBundleId(baseNow, bundleSeq++);
        out.push({
            bundle: {
                id,
                __auditBundle: true,
                v: 1,
                created_at: latestCreatedAt,
                lastModified: maxLastMod,
                entries: currentEntries,
            },
            sourceIds: currentEntries.map((e) => String(e.id)),
        });
        currentEntries = [];
        currentBytes = 200;
    };

    for (const entry of validLogs) {
        const entrySize = utf8ByteLength(JSON.stringify(entry)) + 4;
        if (
            currentEntries.length > 0 &&
            (currentEntries.length >= maxEntries || currentBytes + entrySize > maxBytes)
        ) {
            flushChunk();
        }
        currentEntries.push(entry);
        currentBytes += entrySize;
    }
    flushChunk();

    return out;
};
