import { ESantriDatabase } from '../../db';
import {
    FileGetResult,
    FileListEntry,
    FilePutOptions,
    FilePutResult,
    FileStorageStats,
    FileStoreAdapter,
    MasterVersionConflictError,
} from '../../services/syncProviders/types';
import { CloudSyncConfig } from '../../types';
import { recordServerTimeSample } from '../../utils/clockSkewMonitor';

interface StoredFileEntry {
    bytes: Uint8Array;
    etag: string;
    lastModified: string;
    serverTimeMs: number;
}

export interface AdapterCallLogEntry {
    method: 'putFile' | 'getFile' | 'listFiles' | 'deleteFile' | 'deleteMany' | 'exists' | 'getStorageStats';
    path: string;
    options?: FilePutOptions;
}

/**
 * Backend Hub & Spoke in-memory deterministik untuk pengujian multi-perangkat (Bagian 2.3 & Bagian 5).
 * Mendukung ETag/ifMatch optimistic concurrency, autorename inbox, dan pencatatan jejak panggilan.
 */
export class InMemoryFileStoreAdapter implements FileStoreAdapter {
    readonly providerId: string;
    readonly files = new Map<string, StoredFileEntry>();
    readonly callLog: AdapterCallLogEntry[] = [];
    private revCounter = 0;
    private serverNowFn: () => number;

    constructor(options?: { providerId?: string; serverNowFn?: () => number }) {
        this.providerId = options?.providerId ?? 'dropbox';
        this.serverNowFn = options?.serverNowFn ?? (() => Date.now());
    }

    private nextEtag(): string {
        this.revCounter += 1;
        return `rev-${this.revCounter}`;
    }

    private cloneBytes(bytes: Uint8Array): Uint8Array {
        return new Uint8Array(bytes);
    }

    async putFile(path: string, bytes: Uint8Array, options: FilePutOptions): Promise<FilePutResult> {
        this.callLog.push({ method: 'putFile', path, options: { ...options } });

        const serverTimeMs = this.serverNowFn();
        recordServerTimeSample(serverTimeMs, this.providerId, serverTimeMs);

        let targetPath = path;
        const existing = this.files.get(targetPath);

        if (options.ifMatch) {
            if (!existing || existing.etag !== options.ifMatch) {
                throw new MasterVersionConflictError('Master di cloud berubah, tarik dan proses inbox dulu.');
            }
        } else if (!options.overwrite && existing) {
            if (options.autorename) {
                let idx = 1;
                const dotIdx = path.lastIndexOf('.');
                const base = dotIdx >= 0 ? path.slice(0, dotIdx) : path;
                const ext = dotIdx >= 0 ? path.slice(dotIdx) : '';
                while (this.files.has(`${base}_(${idx})${ext}`)) {
                    idx += 1;
                }
                targetPath = `${base}_(${idx})${ext}`;
            } else {
                throw new Error(`File sudah ada di cloud: ${targetPath}`);
            }
        }

        const etag = this.nextEtag();
        this.files.set(targetPath, {
            bytes: this.cloneBytes(bytes),
            etag,
            lastModified: new Date(serverTimeMs).toISOString(),
            serverTimeMs,
        });

        return {
            path: targetPath,
            etag,
            serverTimeMs,
        };
    }

    async getFile(path: string): Promise<FileGetResult | null> {
        this.callLog.push({ method: 'getFile', path });
        const entry = this.files.get(path);
        if (!entry) return null;
        return {
            bytes: this.cloneBytes(entry.bytes),
            etag: entry.etag,
            serverTimeMs: entry.serverTimeMs,
            lastModified: entry.lastModified,
        };
    }

    async listFiles(folder: string): Promise<FileListEntry[]> {
        this.callLog.push({ method: 'listFiles', path: folder });
        const normalizedFolder = folder.endsWith('/') ? folder : `${folder}/`;
        const out: FileListEntry[] = [];
        for (const [fullPath, entry] of this.files.entries()) {
            if (!fullPath.startsWith(normalizedFolder)) continue;
            const name = fullPath.slice(normalizedFolder.length);
            if (!name || name.includes('/') || !name.endsWith('.json')) continue;
            out.push({
                id: fullPath,
                name,
                path: fullPath,
                lastModified: entry.lastModified,
                size: entry.bytes.byteLength,
            });
        }
        out.sort((a, b) => a.name.localeCompare(b.name));
        return out;
    }

    async deleteFile(path: string): Promise<void> {
        this.callLog.push({ method: 'deleteFile', path });
        this.files.delete(path);
    }

    async deleteMany(paths: string[]): Promise<void> {
        this.callLog.push({ method: 'deleteMany', path: paths.join(',') });
        for (const p of paths) {
            this.files.delete(p);
        }
    }

    async exists(path: string): Promise<boolean> {
        this.callLog.push({ method: 'exists', path });
        return this.files.has(path);
    }

    async getStorageStats(): Promise<FileStorageStats> {
        this.callLog.push({ method: 'getStorageStats', path: '/' });
        let used = 0;
        for (const entry of this.files.values()) {
            used += entry.bytes.byteLength;
        }
        const total = 2 * 1024 * 1024 * 1024;
        return { used, total, percent: (used / total) * 100 };
    }
}

export interface VirtualSyncDevice {
    name: string;
    username: string;
    database: ESantriDatabase;
    config: CloudSyncConfig;
    clockMs: number;
    setClock: (ms: number) => void;
    advanceClock: (deltaMs: number) => number;
    getDeps: (adapter: FileStoreAdapter) => {
        adapter: FileStoreAdapter;
        database: ESantriDatabase;
        now: () => number;
    };
}

export const createVirtualSyncDevice = async (options: {
    name: string;
    username: string;
    provider?: 'dropbox' | 'webdav' | 'cloudflare_r2';
    initialClockMs?: number;
    r2WorkerUrl?: string;
    r2StaffKey?: string;
    r2AdminKey?: string;
}): Promise<VirtualSyncDevice> => {
    const uniqueDbName = `eSantriTest_${options.name}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const database = new ESantriDatabase(uniqueDbName);
    await database.open();

    let clockMs = options.initialClockMs ?? Date.parse('2026-06-01T08:00:00.000Z');
    const provider = options.provider ?? 'dropbox';

    const config: CloudSyncConfig = {
        provider,
        syncModel: 'hub_spoke',
        dropboxToken: provider === 'dropbox' ? 'test-token' : undefined,
        webdavUrl: provider === 'webdav' ? 'https://dav.test.local' : undefined,
        webdavUsername: provider === 'webdav' ? options.username : undefined,
        webdavPassword: provider === 'webdav' ? 'test-pass' : undefined,
        r2WorkerUrl: provider === 'cloudflare_r2' ? (options.r2WorkerUrl ?? 'https://worker.test') : undefined,
        r2StaffKey: provider === 'cloudflare_r2' ? options.r2StaffKey : undefined,
        r2AdminKey: provider === 'cloudflare_r2' ? options.r2AdminKey : undefined,
    };

    return {
        name: options.name,
        username: options.username,
        database,
        config,
        get clockMs() {
            return clockMs;
        },
        setClock(ms: number) {
            clockMs = ms;
        },
        advanceClock(deltaMs: number) {
            clockMs += deltaMs;
            return clockMs;
        },
        getDeps(adapter: FileStoreAdapter) {
            return {
                adapter,
                database,
                now: () => clockMs,
            };
        },
    };
};

export const destroyVirtualSyncDevice = async (device: VirtualSyncDevice): Promise<void> => {
    try {
        device.database.close();
        await device.database.delete();
    } catch {
        // Abaikan error pembersihan di akhir tes
    }
};

export const normalizeRecordForConvergenceCompare = (tableName: string, row: any): Record<string, any> => {
    const cloned = { ...row };
    delete cloned.lastModified;
    if (tableName === 'settings') {
        delete cloned.cloudSyncConfig;
    }
    return cloned;
};
