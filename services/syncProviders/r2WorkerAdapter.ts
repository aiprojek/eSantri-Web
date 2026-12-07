import { CloudSyncConfig } from '../../types';
import {
    FileListEntry,
    FilePutOptions,
    FilePutResult,
    FileGetResult,
    FileStorageStats,
    FileStoreAdapter,
    MasterVersionConflictError,
} from './types';

export interface R2WorkerAdapterOptions {
    workerUrl?: string;
    staffKey?: string;
    adminKey?: string;
    fetchFn?: typeof fetch;
}

const normalizeBaseUrl = (url?: string): string => {
    let clean = String(url || '').trim();
    if (!clean) return '';
    clean = clean.replace(/\/+$/, '');
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
        clean = `https://${clean}`;
    }
    return clean;
};

const normalizePath = (rawPath: string): string => {
    let clean = String(rawPath || '').trim();
    clean = clean.replace(/^\/+/, '');
    return clean;
};

export class R2WorkerFileStoreAdapter implements FileStoreAdapter {
    readonly providerId = 'cloudflare_r2';
    private readonly baseUrl: string;
    private readonly staffKey: string;
    private readonly adminKey: string;
    private readonly fetchImpl: typeof fetch;

    constructor(config: CloudSyncConfig | R2WorkerAdapterOptions, fetchFn?: typeof fetch) {
        const c = config as any;
        this.baseUrl = normalizeBaseUrl(c.r2WorkerUrl || c.workerUrl);
        this.staffKey = String(c.r2StaffKey || c.staffKey || '').trim();
        this.adminKey = String(c.r2AdminKey || c.adminKey || '').trim();
        this.fetchImpl = fetchFn || (c.fetchFn as typeof fetch) || fetch.bind(globalThis);
    }

    private getAuthHeaders(preferAdmin: boolean = false): Record<string, string> {
        const headers: Record<string, string> = {};
        if (preferAdmin && this.adminKey) {
            headers['X-Admin-Key'] = this.adminKey;
        } else if (this.adminKey) {
            headers['X-Admin-Key'] = this.adminKey;
        } else if (this.staffKey) {
            headers['X-Staff-Key'] = this.staffKey;
        }
        return headers;
    }

    private assertConfigured(): void {
        if (!this.baseUrl) {
            throw new Error('URL Cloudflare Worker R2 belum dikonfigurasi pada pengaturan sinkronisasi.');
        }
        if (!this.staffKey && !this.adminKey) {
            throw new Error('Kunci Worker R2 (Staff Key atau Admin Key) belum diisi.');
        }
    }

    async putFile(path: string, bytes: Uint8Array, options: FilePutOptions): Promise<FilePutResult> {
        this.assertConfigured();
        const cleanPath = normalizePath(path);
        const url = `${this.baseUrl}/obj/${encodeURI(cleanPath)}`;

        const isInbox = cleanPath.toLowerCase().includes('inbox');
        const headers: Record<string, string> = {
            ...this.getAuthHeaders(!isInbox),
            'Content-Type': 'application/octet-stream',
        };

        if (options.ifMatch) {
            headers['If-Match'] = options.ifMatch;
        }
        if (options.overwrite === false && !options.ifMatch) {
            headers['If-None-Match'] = '*';
        }

        const toBuf = (u8: Uint8Array): ArrayBuffer => {
            const copy = new Uint8Array(u8.byteLength);
            copy.set(u8);
            return copy.buffer;
        };

        const res = await this.fetchImpl(url, {
            method: 'PUT',
            headers,
            body: toBuf(bytes),
        });

        if (res.status === 412) {
            throw new MasterVersionConflictError('Master di cloud berubah, tarik dan proses inbox dulu.');
        }
        if (res.status === 401) {
            throw new Error('Autentikasi Worker R2 gagal: Kunci salah atau tidak valid.');
        }
        if (res.status === 403) {
            throw new Error('Akses ditolak: Peran perangkat tidak berwenang mengunggah berkas ini di R2.');
        }
        if (res.status === 413) {
            throw new Error('Ukuran berkas melebihi batas unggah Cloudflare Worker R2.');
        }
        if (!res.ok) {
            const errBody = await res.text().catch(() => '');
            throw new Error(`Gagal mengunggah berkas ke R2 (${res.status}): ${errBody || res.statusText}`);
        }

        const data = (await res.json().catch(() => ({}))) as {
            etag?: string;
            uploaded?: string;
            path?: string;
        };

        return {
            path: `/${cleanPath}`,
            etag: data.etag,
            serverTimeMs: data.uploaded ? Date.parse(data.uploaded) : Date.now(),
        };
    }

    async getFile(path: string): Promise<FileGetResult | null> {
        this.assertConfigured();
        const cleanPath = normalizePath(path);
        const url = `${this.baseUrl}/obj/${encodeURI(cleanPath)}`;

        const isInbox = cleanPath.toLowerCase().includes('inbox');
        const headers: Record<string, string> = this.getAuthHeaders(isInbox);

        const res = await this.fetchImpl(url, {
            method: 'GET',
            headers,
        });

        if (res.status === 404) {
            return null;
        }
        if (res.status === 401) {
            throw new Error('Autentikasi Worker R2 gagal: Kunci salah atau tidak valid.');
        }
        if (res.status === 403) {
            throw new Error('Akses ditolak: Perangkat Staff tidak diizinkan membaca berkas inbox.');
        }
        if (!res.ok) {
            throw new Error(`Gagal mengunduh berkas dari R2 (${res.status}): ${res.statusText}`);
        }

        const arrayBuf = await res.arrayBuffer();
        const etag = res.headers.get('ETag') || undefined;
        const lastModified = res.headers.get('Last-Modified') || undefined;
        const serverTimeMs = lastModified ? Date.parse(lastModified) : Date.now();

        return {
            bytes: new Uint8Array(arrayBuf),
            etag,
            lastModified,
            serverTimeMs,
        };
    }

    async listFiles(folder: string): Promise<FileListEntry[]> {
        this.assertConfigured();
        const cleanFolder = normalizePath(folder);
        const url = `${this.baseUrl}/list?prefix=${encodeURIComponent(cleanFolder)}`;

        const headers = this.getAuthHeaders(true); // Membutuhkan Admin Key

        const res = await this.fetchImpl(url, {
            method: 'GET',
            headers,
        });

        if (res.status === 401) {
            throw new Error('Autentikasi Worker R2 gagal: Kunci Admin salah atau tidak valid.');
        }
        if (res.status === 403) {
            throw new Error('Hanya Admin yang berwenang membaca daftar berkas inbox di Worker R2.');
        }
        if (!res.ok) {
            throw new Error(`Gagal membaca daftar berkas dari Worker R2 (${res.status}): ${res.statusText}`);
        }

        const json = (await res.json().catch(() => ({}))) as {
            objects?: Array<{
                key: string;
                size: number;
                etag: string;
                uploaded: string;
            }>;
        };

        const objects = json.objects || [];
        return objects.map((obj) => {
            const fileName = obj.key.split('/').pop() || obj.key;
            return {
                id: obj.key,
                name: fileName,
                path: `/${obj.key}`,
                lastModified: obj.uploaded,
                size: obj.size,
            };
        });
    }

    async deleteFile(path: string): Promise<void> {
        this.assertConfigured();
        const cleanPath = normalizePath(path);
        const url = `${this.baseUrl}/obj/${encodeURI(cleanPath)}`;

        const headers = this.getAuthHeaders(true); // Membutuhkan Admin Key

        const res = await this.fetchImpl(url, {
            method: 'DELETE',
            headers,
        });

        if (res.status === 404) return;
        if (res.status === 401) {
            throw new Error('Autentikasi Worker R2 gagal: Kunci Admin salah atau tidak valid.');
        }
        if (res.status === 403) {
            throw new Error('Hanya Admin yang berwenang menghapus berkas di Worker R2.');
        }
        if (!res.ok) {
            throw new Error(`Gagal menghapus berkas di Worker R2 (${res.status}): ${res.statusText}`);
        }
    }

    async deleteMany(paths: string[]): Promise<void> {
        for (const p of paths) {
            await this.deleteFile(p);
        }
    }

    async exists(path: string): Promise<boolean> {
        try {
            const file = await this.getFile(path);
            return file !== null;
        } catch {
            return false;
        }
    }

    async getStorageStats(): Promise<FileStorageStats | null> {
        if (!this.baseUrl || !this.adminKey) {
            return null;
        }
        try {
            const url = `${this.baseUrl}/stats`;
            const res = await this.fetchImpl(url, {
                method: 'GET',
                headers: this.getAuthHeaders(true),
            });
            if (!res.ok) return null;
            const data = (await res.json()) as { used?: number; total?: number };
            const used = Number(data.used) || 0;
            const total = Number(data.total) || 10 * 1024 * 1024 * 1024;
            const percent = total > 0 ? (used / total) * 100 : 0;
            return { used, total, percent };
        } catch {
            return null;
        }
    }
}
