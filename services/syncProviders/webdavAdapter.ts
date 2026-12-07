import { createClient, WebDAVClient } from 'webdav';
import { CloudSyncConfig } from '../../types';
import { recordServerDateHeader } from '../../utils/clockSkewMonitor';
import {
    FileGetResult,
    FileListEntry,
    FilePutOptions,
    FilePutResult,
    FileStorageStats,
    FileStoreAdapter,
    MasterVersionConflictError,
} from './types';

const CLOUD_ROOT = '/eSantri_Cloud';
const INBOX_FOLDER = `${CLOUD_ROOT}/inbox_staff`;

const toExactArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
    if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
        return bytes.buffer;
    }
    return bytes.slice().buffer;
};

const toBytes = (contents: unknown): Uint8Array => {
    if (contents instanceof Uint8Array) return contents;
    if (contents instanceof ArrayBuffer) return new Uint8Array(contents);
    if (typeof contents === 'string') return new TextEncoder().encode(contents);
    if (ArrayBuffer.isView(contents)) {
        return new Uint8Array(contents.buffer, contents.byteOffset, contents.byteLength);
    }
    return new TextEncoder().encode(String(contents ?? ''));
};

const extractHeaderDate = (headers: any): string | undefined => {
    if (!headers || typeof headers !== 'object') return undefined;
    if (typeof headers.get === 'function') {
        return headers.get('date') || headers.get('Date') || undefined;
    }
    return headers.date || headers.Date || undefined;
};

const extractHeaderEtag = (headers: any): string | undefined => {
    if (!headers || typeof headers !== 'object') return undefined;
    if (typeof headers.get === 'function') {
        return headers.get('etag') || headers.get('ETag') || undefined;
    }
    return headers.etag || headers.ETag || undefined;
};

export const createWebDAVClientFromConfig = (config: CloudSyncConfig): WebDAVClient => {
    if (!config.webdavUrl || !config.webdavUsername || !config.webdavPassword) {
        throw new Error('Konfigurasi WebDAV belum lengkap.');
    }
    return createClient(config.webdavUrl, {
        username: config.webdavUsername,
        password: config.webdavPassword,
    });
};

export class WebDavFileStoreAdapter implements FileStoreAdapter {
    readonly providerId = 'webdav';
    private client: WebDAVClient | null = null;

    constructor(
        private readonly config: CloudSyncConfig,
        clientOverride?: WebDAVClient
    ) {
        if (clientOverride) {
            this.client = clientOverride;
        }
    }

    private getClient(): WebDAVClient {
        if (!this.client) {
            this.client = createWebDAVClientFromConfig(this.config);
        }
        return this.client;
    }

    private async ensureFolders(path: string): Promise<void> {
        const client = this.getClient();
        if (path.startsWith(CLOUD_ROOT)) {
            if (!(await client.exists(CLOUD_ROOT))) {
                await client.createDirectory(CLOUD_ROOT);
            }
            if (path.startsWith(INBOX_FOLDER) && !(await client.exists(INBOX_FOLDER))) {
                await client.createDirectory(INBOX_FOLDER);
            }
        }
    }

    private async readRemoteStat(path: string): Promise<{ etag?: string; lastmod?: string; serverTimeMs?: number } | null> {
        const client = this.getClient();
        try {
            const statRes: any = await client.stat(path);
            const statData = statRes?.data ?? statRes;
            const dateHeader = extractHeaderDate(statRes?.headers);
            const clockStatus = dateHeader ? recordServerDateHeader(dateHeader, 'WebDAV') : undefined;
            return {
                etag: typeof statData?.etag === 'string' && statData.etag ? statData.etag : undefined,
                lastmod: typeof statData?.lastmod === 'string' ? statData.lastmod : undefined,
                serverTimeMs: clockStatus?.serverTimeMs ?? undefined,
            };
        } catch {
            return null;
        }
    }

    async putFile(path: string, bytes: Uint8Array, options: FilePutOptions): Promise<FilePutResult> {
        const client = this.getClient();
        await this.ensureFolders(path);

        if (options.ifMatch) {
            const currentStat = await this.readRemoteStat(path);
            if (currentStat?.etag && currentStat.etag !== options.ifMatch) {
                throw new MasterVersionConflictError('Master di cloud berubah, tarik dan proses inbox dulu.');
            }
        }

        const putOpts: Record<string, any> = {
            overwrite: options.overwrite,
        };
        if (options.ifMatch) {
            putOpts.headers = { 'If-Match': options.ifMatch };
        }

        try {
            await client.putFileContents(path, toExactArrayBuffer(bytes), putOpts as any);
        } catch (err: any) {
            const msg = String(err?.message || '');
            const status = Number(err?.status ?? err?.response?.status ?? 0);
            if (options.ifMatch && (status === 412 || msg.includes('412') || msg.toLowerCase().includes('precondition'))) {
                throw new MasterVersionConflictError('Master di cloud berubah, tarik dan proses inbox dulu.');
            }
            throw err;
        }

        const afterStat = await this.readRemoteStat(path);
        return {
            path,
            etag: afterStat?.etag,
            serverTimeMs: afterStat?.serverTimeMs,
        };
    }

    async getFile(path: string): Promise<FileGetResult | null> {
        const client = this.getClient();
        if (!(await client.exists(path))) {
            return null;
        }

        let contents: any;
        let etag: string | undefined;
        let serverTimeMs: number | undefined;
        try {
            contents = await client.getFileContents(path, { details: true } as any);
        } catch {
            contents = await client.getFileContents(path);
        }

        if (contents && typeof contents === 'object' && 'data' in contents && !(contents instanceof Uint8Array) && !(contents instanceof ArrayBuffer)) {
            const dateHeader = extractHeaderDate(contents.headers);
            if (dateHeader) {
                const skew = recordServerDateHeader(dateHeader, 'WebDAV');
                serverTimeMs = skew.serverTimeMs ?? undefined;
            }
            etag = extractHeaderEtag(contents.headers);
            contents = contents.data;
        }

        const stat = (!etag || !serverTimeMs) ? await this.readRemoteStat(path) : null;
        return {
            bytes: toBytes(contents),
            etag: etag || stat?.etag,
            serverTimeMs: serverTimeMs ?? stat?.serverTimeMs,
            lastModified: stat?.lastmod,
        };
    }

    async listFiles(folder: string): Promise<FileListEntry[]> {
        const client = this.getClient();
        await this.ensureFolders(folder);
        const raw = await client.getDirectoryContents(folder);
        const files = Array.isArray(raw) ? raw : (raw as any)?.data ?? [];
        if ((raw as any)?.headers) {
            recordServerDateHeader(extractHeaderDate((raw as any).headers), 'WebDAV');
        }
        return (files as any[])
            .filter((f) => f.type === 'file' && typeof f.basename === 'string' && f.basename.endsWith('.json'))
            .map((f) => ({
                id: f.filename,
                name: f.basename,
                path: f.filename,
                lastModified: f.lastmod,
                size: f.size,
            }));
    }

    async deleteFile(path: string): Promise<void> {
        const client = this.getClient();
        await client.deleteFile(path);
    }

    async deleteMany(paths: string[]): Promise<void> {
        for (const path of paths) {
            try {
                await this.deleteFile(path);
            } catch (e) {
                console.warn(`Failed to delete ${path}`, e);
            }
        }
    }

    async exists(path: string): Promise<boolean> {
        const client = this.getClient();
        return await client.exists(path);
    }

    async getStorageStats(): Promise<FileStorageStats> {
        const client = this.getClient();
        try {
            const quota = (await client.getQuota()) as any;
            if (quota) {
                const used = typeof quota.used === 'number' ? quota.used : 0;
                const available = typeof quota.available === 'number' ? quota.available : 0;
                const total = used + available;
                return { used, total, percent: total > 0 ? (used / total) * 100 : 0 };
            }
        } catch (e) {
            console.warn('WebDAV quota check failed', e);
        }
        return { used: 0, total: 0, percent: 0 };
    }
}
