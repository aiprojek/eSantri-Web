import { db } from '../db';
import { AuditLog } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { isAuditSecretKeyName } from '../utils/secretSanitizer';

let isSyncingMuted = false;
const recentLogKeys = new Map<string, number>();
let hooksInitialized = false;

/**
 * Mutes or unmutes automatic audit logging during background cloud sync / restore operations.
 */
export const setAuditSyncMute = (muted: boolean) => {
    isSyncingMuted = muted;
};

/**
 * Resolves the currently active username from localStorage session or falls back to 'Admin'.
 */
export const resolveActiveUsername = (providedUsername?: string): string => {
    if (providedUsername && providedUsername !== 'System' && providedUsername.trim() !== '') {
        return providedUsername.trim();
    }
    if (typeof window !== 'undefined') {
        try {
            const raw = localStorage.getItem('eSantriCurrentUser');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed?.username) return String(parsed.username);
                if (parsed?.fullName) return String(parsed.fullName);
            }
        } catch {
            // ignore parse errors
        }
    }
    return providedUsername || 'Admin';
};

const safeClone = <T>(val: T): T => {
    if (val === null || val === undefined || typeof val !== 'object') return val;
    if (typeof structuredClone === 'function') {
        try {
            return structuredClone(val);
        } catch {
            // Fallback for objects with non-cloneable values
        }
    }
    return JSON.parse(JSON.stringify(val));
};

const buildCandidateSnapshot = (obj: any, mods: Record<string, any>) => {
    if (!obj) return safeClone(mods);
    const next: Record<string, any> = { ...obj };
    if (!mods || typeof mods !== 'object') return next;
    for (const [keyPath, value] of Object.entries(mods)) {
        if (!keyPath.includes('.')) {
            if (value === undefined) delete next[keyPath];
            else next[keyPath] = value;
        } else {
            const parts = keyPath.split('.');
            let cur: any = next;
            for (let i = 0; i < parts.length - 1; i++) {
                const p = parts[i];
                cur[p] = cur[p] && typeof cur[p] === 'object' ? { ...cur[p] } : {};
                cur = cur[p];
            }
            const lastKey = parts[parts.length - 1];
            if (value === undefined) delete cur[lastKey];
            else cur[lastKey] = value;
        }
    }
    return next;
};

const SNAPSHOT_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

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

const sanitizeSnapshot = (data: any): any => {
    if (!data || typeof data !== 'object') return data;
    return sanitizeSnapshotValue(data, 0);
};

/**
 * Computes a granular diff between two objects.
 * Returns an object containing the changed fields and their old/new values.
 */
export const computeDiff = (oldData: any, newData: any) => {
    if (!oldData) return { _status: 'CREATED', data: newData };
    if (!newData) return { _status: 'DELETED', data: oldData };

    const diff: { [key: string]: { old: any, new: any } } = {};
    const allKeys = new Set([...Object.keys(oldData), ...Object.keys(newData)]);

    allKeys.forEach(key => {
        if (['lastModified', 'updated_at', 'created_at', 'updatedAt', 'createdAt'].includes(key)) return;

        const valOld = oldData[key];
        const valNew = newData[key];

        if (JSON.stringify(valOld) !== JSON.stringify(valNew)) {
            diff[key] = { old: valOld, new: valNew };
        }
    });

    return Object.keys(diff).length > 0 ? diff : null;
};

const markAndCheckDuplicate = (tableName: string, recordId: string, operation: string): boolean => {
    const now = Date.now();
    // Cleanup old entries
    if (recentLogKeys.size > 200) {
        for (const [k, ts] of recentLogKeys.entries()) {
            if (now - ts > 3000) recentLogKeys.delete(k);
        }
    }
    const baseKey = `${tableName}:${recordId}`;
    const lastTs = recentLogKeys.get(baseKey);
    if (lastTs && now - lastTs < 1500) {
        return true; // Duplicate within 1.5s window
    }
    recentLogKeys.set(baseKey, now);
    recentLogKeys.set(`${baseKey}:${operation}`, now);
    return false;
};

/**
 * Logs an activity to the system audit trail.
 */
export const logActivity = async (
    operation: 'INSERT' | 'UPDATE' | 'DELETE',
    tableName: string,
    recordId: string | number,
    oldData: any | null,
    newData: any | null,
    username?: string
) => {
    try {
        if (isSyncingMuted || tableName === 'auditLogs') return;
        const recIdStr = String(recordId ?? '');
        if (!recIdStr) return;

        if (markAndCheckDuplicate(tableName, recIdStr, operation)) {
            return;
        }

        const resolvedUser = resolveActiveUsername(username);
        const log: AuditLog = {
            id: uuidv4(),
            table_name: tableName,
            operation,
            record_id: recIdStr,
            old_data: sanitizeSnapshot(oldData),
            new_data: sanitizeSnapshot(newData),
            changed_by: resolvedUser,
            username: resolvedUser,
            created_at: new Date().toISOString(),
            lastModified: Date.now()
        };

        await db.auditLogs.put(log);
    } catch (error) {
        console.error("Failed to log activity:", error);
    }
};

export interface PruneAuditLogsOptions {
    maxAgeDays?: number;
    maxRecords?: number;
}

/**
 * Removes auditLogs older than maxAgeDays and caps total non-WhatsApp audit logs to maxRecords
 * so IndexedDB and cloud sync payloads stay bounded over long-running deployments.
 */
export const pruneOldAuditLogs = async (options: PruneAuditLogsOptions = {}): Promise<number> => {
    const maxAgeDays = options.maxAgeDays ?? 90;
    const maxRecords = options.maxRecords ?? 5000;
    try {
        const cutoffIso = new Date(Date.now() - maxAgeDays * 86400000).toISOString();
        const deleteIds = new Set<string>();

        const oldLogs = await db.auditLogs.where('created_at').below(cutoffIso).toArray();
        for (const log of oldLogs) {
            if (log.table_name !== 'whatsapp_logs' && log.id) {
                deleteIds.add(log.id);
            }
        }

        const totalCount = await db.auditLogs.count();
        if (totalCount - deleteIds.size > maxRecords) {
            const ordered = await db.auditLogs.orderBy('created_at').reverse().toArray();
            let keptNonWa = 0;
            for (const log of ordered) {
                if (!log.id || deleteIds.has(log.id)) continue;
                if (log.table_name === 'whatsapp_logs') continue;
                keptNonWa += 1;
                if (keptNonWa > maxRecords) {
                    deleteIds.add(log.id);
                }
            }
        }

        if (deleteIds.size === 0) return 0;
        await db.auditLogs.bulkDelete(Array.from(deleteIds));
        return deleteIds.size;
    } catch (error) {
        console.warn('pruneOldAuditLogs failed:', error);
        return 0;
    }
};

interface PendingAutoAuditItem {
    operation: 'INSERT' | 'UPDATE' | 'DELETE';
    tableName: string;
    resolveRecordId: () => string;
    oldData: any | null;
    newData: any | null;
}

const pendingAutoAuditBuffer: PendingAutoAuditItem[] = [];
let autoAuditFlushTimer: ReturnType<typeof setTimeout> | null = null;

const enqueueAutoAuditLog = (item: PendingAutoAuditItem) => {
    if (isSyncingMuted || item.tableName === 'auditLogs') return;
    pendingAutoAuditBuffer.push(item);
    if (autoAuditFlushTimer) return;

    autoAuditFlushTimer = setTimeout(() => {
        autoAuditFlushTimer = null;
        if (isSyncingMuted || pendingAutoAuditBuffer.length === 0) {
            pendingAutoAuditBuffer.length = 0;
            return;
        }
        const items = pendingAutoAuditBuffer.splice(0, pendingAutoAuditBuffer.length);
        const resolvedUser = resolveActiveUsername();
        const nowIso = new Date().toISOString();
        const nowTs = Date.now();
        const batch: AuditLog[] = [];

        for (const entry of items) {
            const recIdStr = entry.resolveRecordId();
            if (!recIdStr) continue;
            if (markAndCheckDuplicate(entry.tableName, recIdStr, entry.operation)) continue;
            batch.push({
                id: uuidv4(),
                table_name: entry.tableName,
                operation: entry.operation,
                record_id: recIdStr,
                old_data: sanitizeSnapshot(entry.oldData),
                new_data: sanitizeSnapshot(entry.newData),
                changed_by: resolvedUser,
                username: resolvedUser,
                created_at: nowIso,
                lastModified: nowTs,
            });
        }

        if (batch.length > 0) {
            db.auditLogs.bulkPut(batch).catch((error) => {
                console.error('Failed to flush batched audit logs:', error);
            });
        }
    }, 90);
};

const AUDITED_TABLES = [
    'santri', 'tagihan', 'pembayaran', 'saldoSantri', 'transaksiSaldo',
    'transaksiKas', 'chartOfAccounts', 'payrollRecords', 'users', 'raporRecords',
    'absensi', 'tahfizh', 'inventaris', 'calendarEvents', 'buku', 'sirkulasi',
    'kesehatanRecords', 'bkSessions', 'bukuTamu', 'suratTemplates', 'arsipSurat',
    'produkKoperasi', 'transaksiKoperasi', 'riwayatStok', 'keuanganKoperasi',
    'pembayaranHutang', 'diskon', 'suppliers', 'warehouses', 'stockTransfers',
    'jurnalMengajar', 'pendaftar', 'settings'
];

/**
 * Registers non-blocking Dexie hooks across all operational tables so any create, update,
 * soft-delete, or hard-delete is automatically recorded in db.auditLogs even if a module
 * does not manually invoke logActivity().
 */
export const setupGlobalAuditHooks = () => {
    if (hooksInitialized) return;
    hooksInitialized = true;

    AUDITED_TABLES.forEach((tableName) => {
        const table = (db as any)[tableName];
        if (!table || !table.hook) return;

        table.hook('creating', function (this: any, primKey: any, obj: any) {
            if (isSyncingMuted) return;
            const snapshot = obj ? safeClone(obj) : null;
            let resolvedKey = primKey ?? obj?.id ?? obj?.santriId;
            if ((resolvedKey === undefined || resolvedKey === null) && this && typeof this === 'object') {
                const prevOnSuccess = this.onsuccess;
                this.onsuccess = (pk: any) => {
                    resolvedKey = pk;
                    if (typeof prevOnSuccess === 'function') prevOnSuccess(pk);
                };
            }
            enqueueAutoAuditLog({
                operation: 'INSERT',
                tableName,
                resolveRecordId: () => {
                    const finalId = resolvedKey ?? obj?.id ?? obj?.santriId ?? snapshot?.id ?? snapshot?.santriId;
                    return finalId !== undefined && finalId !== null ? String(finalId) : '';
                },
                oldData: null,
                newData: snapshot,
            });
        });

        table.hook('updating', function (mods: any, primKey: any, obj: any) {
            if (isSyncingMuted) return;
            const candidateNew = buildCandidateSnapshot(obj, mods);

            // Check meaningful changes BEFORE cloning old/new snapshots
            const diff = computeDiff(obj, candidateNew);
            if (!diff) return;

            const resolvedKey = primKey ?? obj?.id ?? obj?.santriId;
            if (resolvedKey === undefined || resolvedKey === null) return;

            const isSoftDelete = Boolean(candidateNew?.deleted && !obj?.deleted);
            const op: 'UPDATE' | 'DELETE' = isSoftDelete ? 'DELETE' : 'UPDATE';
            const oldSnapshot = obj ? safeClone(obj) : null;
            const newSnapshot = isSoftDelete ? null : safeClone(candidateNew);

            enqueueAutoAuditLog({
                operation: op,
                tableName,
                resolveRecordId: () => String(resolvedKey),
                oldData: oldSnapshot,
                newData: newSnapshot,
            });
        });

        table.hook('deleting', function (primKey: any, obj: any) {
            if (isSyncingMuted) return;
            const resolvedKey = primKey ?? obj?.id ?? obj?.santriId;
            if (resolvedKey === undefined || resolvedKey === null) return;
            const oldSnapshot = obj ? safeClone(obj) : null;
            enqueueAutoAuditLog({
                operation: 'DELETE',
                tableName,
                resolveRecordId: () => String(resolvedKey),
                oldData: oldSnapshot,
                newData: null,
            });
        });
    });

    if (typeof window !== 'undefined' && (import.meta as any)?.env?.MODE !== 'test') {
        const pruneTimer = setTimeout(() => {
            void pruneOldAuditLogs();
        }, 8000);
        if (typeof (pruneTimer as any)?.unref === 'function') {
            (pruneTimer as any).unref();
        }
    }
};
