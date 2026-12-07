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

export type DropboxTokenResolver = (config: CloudSyncConfig) => Promise<string>;
export type FetchWithRetryFn = (
    url: string,
    options: RequestInit,
    retries?: number,
    backoff?: number
) => Promise<Response>;

const toExactArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
    if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
        return bytes.buffer;
    }
    return bytes.slice().buffer;
};

const captureResponseClock = (response: Response | undefined, provider: string): number | undefined => {
    const dateHeader = response?.headers?.get?.('date');
    if (!dateHeader) return undefined;
    const status = recordServerDateHeader(dateHeader, provider);
    return status.serverTimeMs ?? undefined;
};

export class DropboxFileStoreAdapter implements FileStoreAdapter {
    readonly providerId = 'dropbox';

    constructor(
        private readonly config: CloudSyncConfig,
        private readonly resolveToken: DropboxTokenResolver,
        private readonly fetchRetry: FetchWithRetryFn
    ) {}

    async putFile(path: string, bytes: Uint8Array, options: FilePutOptions): Promise<FilePutResult> {
        const token = await this.resolveToken(this.config);
        const mode: Record<string, any> | string = options.ifMatch
            ? { '.tag': 'update', update: options.ifMatch }
            : options.overwrite
            ? 'overwrite'
            : 'add';

        const argPayload: Record<string, any> = {
            path,
            mode,
            mute: true,
        };
        if (options.autorename !== undefined) {
            argPayload.autorename = options.autorename;
        }

        let response: Response;
        try {
            response = await this.fetchRetry('https://content.dropboxapi.com/2/files/upload', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Dropbox-API-Arg': JSON.stringify(argPayload),
                    'Content-Type': 'application/octet-stream',
                },
                body: toExactArrayBuffer(bytes),
            });
        } catch (err: any) {
            const msg = String(err?.message || '');
            if (options.ifMatch && (msg.includes('409') || msg.includes('conflict'))) {
                throw new MasterVersionConflictError('Master di cloud berubah, tarik dan proses inbox dulu.');
            }
            throw err;
        }

        const serverTimeMs = captureResponseClock(response, 'Dropbox');
        let rev: string | undefined;
        let uploadedPath = path;
        try {
            const meta = await response.clone().json();
            if (typeof meta?.rev === 'string' && meta.rev) rev = meta.rev;
            if (typeof meta?.path_display === 'string') uploadedPath = meta.path_display;
        } catch {
            // Abaikan jika mock tidak mengembalikan metadata JSON lengkap
        }

        return { path: uploadedPath, etag: rev, serverTimeMs };
    }

    async getFile(path: string): Promise<FileGetResult | null> {
        const token = await this.resolveToken(this.config);
        let response: Response;
        try {
            response = await this.fetchRetry('https://content.dropboxapi.com/2/files/download', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Dropbox-API-Arg': JSON.stringify({ path }),
                },
            });
        } catch (err: any) {
            const msg = String(err?.message || '');
            if (msg.includes('HTTP Error 409') && msg.includes('not_found')) {
                return null;
            }
            throw err;
        }

        if (!response.ok) {
            if (response.status === 409) return null;
            throw new Error('Gagal download file dari Cloud Storage (Dropbox)');
        }

        const serverTimeMs = captureResponseClock(response, 'Dropbox');
        let etag: string | undefined;
        let lastModified: string | undefined;
        try {
            const apiResult = response.headers?.get?.('dropbox-api-result');
            if (apiResult) {
                const parsed = JSON.parse(apiResult);
                if (typeof parsed?.rev === 'string') etag = parsed.rev;
                if (typeof parsed?.client_modified === 'string') lastModified = parsed.client_modified;
            }
        } catch {
            // ignore
        }

        const buffer = await response.arrayBuffer();
        return {
            bytes: new Uint8Array(buffer),
            etag,
            serverTimeMs,
            lastModified,
        };
    }

    async listFiles(folder: string): Promise<FileListEntry[]> {
        const token = await this.resolveToken(this.config);
        const response = await this.fetchRetry('https://api.dropboxapi.com/2/files/list_folder', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                path: folder,
                recursive: false,
            }),
        });
        captureResponseClock(response, 'Dropbox');
        const data = await response.json();
        const entries = Array.isArray(data?.entries) ? data.entries : [];
        return entries
            .filter((e: any) => e['.tag'] === 'file' && typeof e.name === 'string' && e.name.endsWith('.json'))
            .map((e: any) => ({
                id: e.id,
                name: e.name,
                path: e.path_lower,
                lastModified: e.client_modified,
                size: e.size,
            }));
    }

    async deleteFile(path: string): Promise<void> {
        const token = await this.resolveToken(this.config);
        const res = await this.fetchRetry('https://api.dropboxapi.com/2/files/delete_v2', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ path }),
        });
        captureResponseClock(res, 'Dropbox');
    }

    async deleteMany(paths: string[]): Promise<void> {
        if (paths.length === 0) return;
        const token = await this.resolveToken(this.config);
        const res = await this.fetchRetry('https://api.dropboxapi.com/2/files/delete_batch', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ entries: paths.map((path) => ({ path })) }),
        });
        captureResponseClock(res, 'Dropbox');
    }

    async exists(path: string): Promise<boolean> {
        const token = await this.resolveToken(this.config);
        try {
            const res = await this.fetchRetry('https://api.dropboxapi.com/2/files/get_metadata', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ path }),
            });
            captureResponseClock(res, 'Dropbox');
            return res.ok;
        } catch (err: any) {
            const msg = String(err?.message || '');
            if (msg.includes('HTTP Error 409')) return false;
            throw err;
        }
    }

    async getStorageStats(): Promise<FileStorageStats> {
        const token = await this.resolveToken(this.config);
        const response = await this.fetchRetry('https://api.dropboxapi.com/2/users/get_space_usage', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
        });
        captureResponseClock(response, 'Dropbox');
        const data = await response.json();
        const used = data.used || 0;
        const total = data.allocation?.allocated || 0;
        return { used, total, percent: total > 0 ? (used / total) * 100 : 0 };
    }
}
