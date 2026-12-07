/**
 * Kontrak antarmuka penyedia sinkronisasi eSantri-Web (Fase 0).
 * - FileStoreAdapter: abstraksi penyimpanan file untuk model Hub & Spoke (Dropbox, WebDAV, dan R2 di Fase R).
 * - RecordStoreAdapter: kontrak baris/record terurut untuk model Real-Time (implementasi di Fase D/S).
 */

export class MasterVersionConflictError extends Error {
    readonly code = 'MASTER_VERSION_CONFLICT' as const;

    constructor(message: string = 'Master di cloud berubah, tarik dan proses inbox dulu.') {
        super(message);
        this.name = 'MasterVersionConflictError';
    }
}

export interface FilePutOptions {
    /** Jika true dan tidak ada ifMatch, timpa file tujuan; jika false, fail bila sudah ada (mode add). */
    overwrite: boolean;
    /** ETag / Dropbox rev yang diharapkan untuk optimistic concurrency control. */
    ifMatch?: string;
    /** Untuk file inbox baru (mode add), izinkan provider mengganti nama jika bertabrakan. */
    autorename?: boolean;
}

export interface FilePutResult {
    path: string;
    etag?: string;
    serverTimeMs?: number;
}

export interface FileGetResult {
    bytes: Uint8Array;
    etag?: string;
    serverTimeMs?: number;
    lastModified?: string;
}

export interface FileListEntry {
    id: string;
    name: string;
    path: string;
    lastModified: string;
    size: number;
}

export interface FileStorageStats {
    used: number;
    total: number;
    percent: number;
}

export interface FileStoreAdapter {
    readonly providerId: string;
    putFile(path: string, bytes: Uint8Array, options: FilePutOptions): Promise<FilePutResult>;
    getFile(path: string): Promise<FileGetResult | null>;
    listFiles(folder: string): Promise<FileListEntry[]>;
    deleteFile(path: string): Promise<void>;
    deleteMany?(paths: string[]): Promise<void>;
    exists(path: string): Promise<boolean>;
    getStorageStats?(): Promise<FileStorageStats | null>;
}

/**
 * Representasi satu record tabel untuk penyedia RecordStore (Fase D & Fase S).
 * Bila E2EE modul Sync aktif, `data` harus berupa amplop terenkripsi buram sehingga server
 * hanya melihat metadata: `id`, `table`, `serverSeq`, `lastModified`, dan `deleted`.
 */
export interface SyncRecordEnvelope {
    id: string | number;
    table: string;
    data: Record<string, any> | string;
    serverSeq: number;
    lastModified: number;
    deleted: boolean;
}

export interface RecordPullResult {
    records: SyncRecordEnvelope[];
    nextCursor: string | number | null;
    hasMore: boolean;
    serverTime: number;
}

export type RecordPushItemResult =
    | {
          status: 'accepted';
          table: string;
          id: string | number;
          serverSeq: number;
      }
    | {
          status: 'rejected';
          table: string;
          id: string | number;
          reason: 'version_conflict' | 'permission_denied' | 'validation_error';
          currentRecord?: SyncRecordEnvelope;
      };

/**
 * Kontrak adapter berbasis record untuk penyedia database (D1, Supabase).
 * Catatan Fase 0: hanya definisi tipe & dokumentasi; implementasi akan hadir di Fase D & Fase S.
 */
export interface RecordStoreAdapter {
    readonly providerId: string;
    pullChanges(sinceCursor: string | number | null, limit: number): Promise<RecordPullResult>;
    pushBatch(records: Omit<SyncRecordEnvelope, 'serverSeq'>[]): Promise<RecordPushItemResult[]>;
    subscribe?(
        onChanges: (event: {
            records: SyncRecordEnvelope[];
            cursor: string | number | null;
            serverTime: number;
        }) => void,
        onError?: (error: Error) => void
    ): () => void;
}
