import { CloudSyncConfig, ConflictItem, E2eeConfig, SyncFileRecord } from '../types';
import { db, ESantriDatabase } from '../db';
import { migrateUserPermissions } from './permissionMigrationService';
import { setAuditSyncMute } from './logService';
import { mergePortalConfig } from './portalGasService';
import {
    decryptBytesSym,
    E2EE_CHANGED_EVENT,
    encryptBytesSym,
    ensureDeviceVaultHydrated,
    isDeviceUnlockedForConfig,
    tryParseE2eeEnvelope,
} from './e2eeService';
import { sanitizePendaftar } from '../utils/sanitizePendaftar';
import {
    findMatchingPendaftarInPool,
    mergePendaftarRecordsPreservingProgress,
    reconcileDuplicatePendaftarInDb,
} from '../utils/psbIdentity';
import { mergeSyncedUserCredentials, sanitizeUserForExternalSync } from './authService';
import {
    mergeSettingsPreservingLocalSecrets,
    sanitizeSettingsForExternalSync,
} from '../utils/secretSanitizer';
import {
    assertAnyDataSyncSupported,
    assertHubSpokeDataSyncSupported,
} from './syncProviderRegistry';
import {
    DropboxFileStoreAdapter,
    FileStoreAdapter,
    MasterVersionConflictError,
    R2WorkerFileStoreAdapter,
    WebDavFileStoreAdapter,
} from './syncProviders';
import { recordServerDateHeader } from '../utils/clockSkewMonitor';
import { autoReconcilePostSyncLedger, runPostSyncLedgerAudit } from './ledgerReconciliationService';
import { encodeJsonPartsToUint8Array, serializeObjectToJsonParts } from '../utils/chunkedJson';
import { compactAuditLogsList, DEFAULT_AUDIT_SYNC_MAX_NON_WA } from '../utils/auditLogCompact';
import { readBackupOrSyncBlob } from '../utils/streamingJsonBackup';

export { MasterVersionConflictError };

const MASTER_FILENAME = 'master_data.json';
const MASTER_CONFIG_FILENAME = 'master_config.json';
const CLOUD_ROOT = '/eSantri_Cloud';
const INBOX_FOLDER = `${CLOUD_ROOT}/inbox_staff`;

export const HUB_SPOKE_STAFF_TABLES: readonly string[] = [
    'santri', 'settings', 'tagihan', 'pembayaran', 'saldoSantri', 'transaksiSaldo',
    'transaksiKas', 'chartOfAccounts', 'payrollRecords', 'produkKoperasi',
    'transaksiKoperasi', 'riwayatStok', 'keuanganKoperasi', 'suratTemplates',
    'arsipSurat', 'pendaftar', 'auditLogs', 'users', 'raporRecords', 'absensi',
    'jurnalMengajar', 'tahfizh', 'buku', 'sirkulasi', 'obat', 'kesehatanRecords', 'bkSessions',
    'bukuTamu', 'inventaris', 'calendarEvents', 'jadwalPelajaran', 'arsipJadwal', 'jadwalUjian',
    'piketSchedules', 'pendingOrders', 'diskon', 'suppliers', 'pembayaranHutang',
    'warehouses', 'stockTransfers', 'digitalAssets',
];

export const HUB_SPOKE_MASTER_TABLES: readonly string[] = [
    'santri', 'tagihan', 'pembayaran', 'saldoSantri', 'transaksiSaldo', 'transaksiKas', 'chartOfAccounts',
    'payrollRecords',
    'produkKoperasi', 'transaksiKoperasi', 'riwayatStok', 'keuanganKoperasi',
    'suratTemplates', 'arsipSurat', 'pendaftar', 'raporRecords', 'absensi', 'jurnalMengajar',
    'tahfizh', 'buku', 'sirkulasi', 'obat', 'kesehatanRecords', 'bkSessions', 'bukuTamu',
    'inventaris', 'calendarEvents', 'jadwalPelajaran', 'arsipJadwal', 'jadwalUjian', 'piketSchedules',
    'pendingOrders', 'diskon', 'suppliers', 'pembayaranHutang', 'warehouses', 'stockTransfers',
    'digitalAssets', 'settings', 'users', 'auditLogs',
];

export interface SyncServiceDeps {
    adapter?: FileStoreAdapter;
    database?: ESantriDatabase;
    now?: () => number;
}

const getDb = (deps?: SyncServiceDeps): ESantriDatabase => deps?.database ?? db;
const getNow = (deps?: SyncServiceDeps): number => (deps?.now ? deps.now() : Date.now());

let pendingAuditUnmuteTimer: ReturnType<typeof setTimeout> | null = null;
const muteAuditForDatabase = (database: ESantriDatabase) => {
    if (database !== db) return;
    if (pendingAuditUnmuteTimer) {
        clearTimeout(pendingAuditUnmuteTimer);
        pendingAuditUnmuteTimer = null;
    }
    setAuditSyncMute(true);
};
const unmuteAuditForDatabaseDeferred = (database: ESantriDatabase) => {
    if (database !== db) return;
    if (pendingAuditUnmuteTimer) {
        clearTimeout(pendingAuditUnmuteTimer);
    }
    pendingAuditUnmuteTimer = setTimeout(() => {
        pendingAuditUnmuteTimer = null;
        setAuditSyncMute(false);
    }, 120);
};

// --- HELPER: COMPRESSION & DECOMPRESSION ---

/**
 * Mengompresi objek JSON menjadi GZIP ArrayBuffer.
 * Jika E2EE modul Sync aktif, hasil GZIP dienkripsi AES-256-GCM sebelum diupload ke cloud.
 */
const compressData = async (
    data: any,
    options?: { attachPublicE2eeMeta?: E2eeConfig },
    database: ESantriDatabase = db
): Promise<ArrayBuffer> => {
    const jsonParts = serializeObjectToJsonParts(data ?? {});
    const stream = new Blob(jsonParts, { type: 'application/json' }).stream();
    const compressedStream = stream.pipeThrough(new CompressionStream('gzip'));
    const gzipBuffer = await new Response(compressedStream).arrayBuffer();

    const settingsList = await database.settings.toArray();
    const e2eeConfig = settingsList[0]?.e2eeConfig;
    if (e2eeConfig?.enabled && e2eeConfig?.modules?.sync) {
        await ensureDeviceVaultHydrated();
        const envelope: any = await encryptBytesSym(
            new Uint8Array(gzipBuffer),
            e2eeConfig,
            'sync-bundle',
            'gzip_b64'
        );
        if (options?.attachPublicE2eeMeta) {
            envelope.e2eeConfig = options.attachPublicE2eeMeta;
        }
        return encodeJsonPartsToUint8Array(serializeObjectToJsonParts(envelope)).buffer as ArrayBuffer;
    }

    return gzipBuffer;
};

export class E2eePlaintextRejectedError extends Error {
    code = 'E2EE_PLAINTEXT_REJECTED' as const;
    payload?: any;
    constructor(message: string, payload?: any) {
        super(message);
        this.name = 'E2eePlaintextRejectedError';
        this.payload = payload;
    }
}

const isSyncE2eeActive = async (database: ESantriDatabase = db): Promise<boolean> => {
    try {
        const settingsList = await database.settings.toArray();
        const cfg = settingsList[0]?.e2eeConfig;
        return Boolean(cfg?.enabled && cfg?.modules?.sync);
    } catch {
        return false;
    }
};

/**
 * Mendekompresi ArrayBuffer/Uint8Array/String.
 * Mendukung E2EE envelope + GZIP + Backward Compatibility JSON lama.
 * Saat rejectPlaintext=true (E2EE modul Sync aktif), payload tanpa amplop E2EE ditolak tanpa dihapus dari cloud.
 */
const decompressData = async (
    input: ArrayBuffer | Uint8Array | string,
    onLockedWithMeta?: (meta: E2eeConfig) => Promise<void>,
    options?: { rejectPlaintext?: boolean }
): Promise<any> => {
    let buffer: ArrayBuffer;
    if (typeof input === 'string') {
        buffer = new TextEncoder().encode(input).buffer;
    } else if (input instanceof Uint8Array) {
        buffer = input.slice().buffer;
    } else {
        buffer = input;
    }

    let wasEncrypted = false;

    // Cek apakah payload berupa amplop E2EE JSON (sniff 256 byte pertama agar payload >20MB non-E2EE tidak didecode utuh)
    try {
        const headBytes = new Uint8Array(buffer, 0, Math.min(256, buffer.byteLength));
        let offset = 0;
        if (headBytes.length >= 3 && headBytes[0] === 0xef && headBytes[1] === 0xbb && headBytes[2] === 0xbf) {
            offset = 3;
        }
        let firstNonWsByte = 0;
        for (let i = offset; i < headBytes.length; i++) {
            const b = headBytes[i];
            if (b !== 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) {
                firstNonWsByte = b;
                offset = i;
                break;
            }
        }
        const isGzipHeader = headBytes.length >= 2 && headBytes[0] === 0x1f && headBytes[1] === 0x8b;
        const headText = !isGzipHeader && firstNonWsByte === 0x7b
            ? new TextDecoder('utf-8', { fatal: false }).decode(headBytes.subarray(offset))
            : '';
        const looksLikeSymAesEnvelope = /"mode"\s*:\s*"sym_aes"/.test(headText);
        const shouldTryDirectJson =
            !isGzipHeader &&
            firstNonWsByte === 0x7b &&
            (looksLikeSymAesEnvelope || buffer.byteLength <= 20 * 1024 * 1024);

        if (shouldTryDirectJson) {
            const maybeText = new TextDecoder().decode(buffer).replace(/^\uFEFF/, '');
            const parsedJson = JSON.parse(maybeText);
            const env = tryParseE2eeEnvelope(parsedJson);
            if (env && env.mode === 'sym_aes') {
                wasEncrypted = true;
                await ensureDeviceVaultHydrated();
                try {
                    const plainBytes = await decryptBytesSym(env, { expectedContext: 'sync-bundle' });
                    if (env.encoding === 'json') {
                        if (plainBytes.byteLength > 20 * 1024 * 1024) {
                            const streamed = await readBackupOrSyncBlob(new Blob([plainBytes.slice().buffer]), {
                                compactAuditLogs: true,
                                maxNonWaAuditLogs: DEFAULT_AUDIT_SYNC_MAX_NON_WA * 2,
                            });
                            return streamed.data;
                        }
                        return JSON.parse(new TextDecoder().decode(plainBytes));
                    }
                    buffer = plainBytes.slice().buffer;
                } catch (decryptErr: any) {
                    if (parsedJson?.e2eeConfig && onLockedWithMeta) {
                        await onLockedWithMeta(parsedJson.e2eeConfig);
                    }
                    throw decryptErr;
                }
            } else if (!env && (parsedJson.santri || parsedJson.data || parsedJson.users || parsedJson.timestamp)) {
                if (options?.rejectPlaintext) {
                    throw new E2eePlaintextRejectedError(
                        'E2EE_PLAINTEXT_REJECTED: Data Cloud masih berupa plaintext (tidak terenkripsi E2EE) padahal E2EE modul Sync aktif.',
                        parsedJson
                    );
                }
                return parsedJson;
            }
        }
    } catch (e: any) {
        if (
            e instanceof E2eePlaintextRejectedError ||
            e?.code === 'E2EE_PLAINTEXT_REJECTED' ||
            e?.message?.includes('E2EE_LOCKED') ||
            e?.message?.includes('E2EE_PLAINTEXT_REJECTED') ||
            e?.message?.includes('mendekripsi')
        ) {
            throw e;
        }
        // bukan JSON amplop E2EE, lanjut ke pembacaan streaming GZIP/JSON
    }

    let decodedPayload: any;
    try {
        const readRes = await readBackupOrSyncBlob(new Blob([buffer]), {
            compactAuditLogs: true,
            maxNonWaAuditLogs: DEFAULT_AUDIT_SYNC_MAX_NON_WA * 2,
        });
        decodedPayload = readRes.data;
    } catch (readError) {
        console.error('Gagal dekompresi dan gagal parsing JSON:', readError);
        const detail = (readError as Error)?.message;
        throw new Error(detail ? `File rusak atau gagal dibaca: ${detail}` : 'File rusak atau format tidak dikenali.');
    }

    if (!wasEncrypted && options?.rejectPlaintext) {
        throw new E2eePlaintextRejectedError(
            'E2EE_PLAINTEXT_REJECTED: Paket data Cloud masih plaintext (tanpa amplop E2EE) padahal E2EE modul Sync aktif.',
            decodedPayload
        );
    }
    return decodedPayload;
};

export const decodeSyncPayload = async (
    input: ArrayBuffer | Uint8Array | string,
    options?: { rejectPlaintext?: boolean }
): Promise<any> => {
    return await decompressData(input, undefined, options);
};

const syncLockedE2eeMetaToLocal = async (meta?: E2eeConfig, database: ESantriDatabase = db) => {
    if (!meta || !meta.enabled) return;
    const localSettings = await database.settings.toArray();
    if (localSettings.length > 0) {
        const localCfg = localSettings[0].e2eeConfig;
        if (localCfg && localCfg.enabled === false && localCfg.keyId === meta.keyId) {
            const remoteTs = Date.parse(meta.updatedAt || '') || 0;
            const localTs = Date.parse(localCfg.disabledAt || localCfg.updatedAt || '') || 0;
            if (remoteTs <= localTs) {
                return;
            }
        }
        if (!localCfg?.enabled || localCfg.keyId !== meta.keyId) {
            await database.settings.update(localSettings[0].id!, { e2eeConfig: meta });
        }
    } else {
        await database.settings.add({ e2eeConfig: meta } as any);
    }
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(E2EE_CHANGED_EVENT));
    }
};

const getTime = (val: any) => {
    if (!val) return 0;
    if (typeof val === 'number') return val;
    return new Date(val).getTime();
};

// --- HELPER: RETRY FETCH & VALIDATION ---

const fetchWithRetry = async (url: string, options: RequestInit, retries: number = 3, backoff: number = 500): Promise<Response> => {
    try {
        const response = await fetch(url, options);
        const dateHeader = response?.headers?.get?.('date');
        if (dateHeader) {
            recordServerDateHeader(dateHeader, 'Dropbox');
        }
        if (response.ok) return response;

        let detailMessage = '';
        try {
            const contentType = response.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
                const errJson = await response.clone().json();
                detailMessage = errJson?.error_summary || errJson?.error_description || errJson?.error || JSON.stringify(errJson);
            } else {
                detailMessage = (await response.clone().text()).slice(0, 500);
            }
        } catch {
            detailMessage = '';
        }

        // Don't retry for 4xx client errors (except 429 too many requests)
        if (response.status >= 400 && response.status < 500 && response.status !== 429) {
            throw new Error(`HTTP Error ${response.status}: ${response.statusText}${detailMessage ? ` | ${detailMessage}` : ''}`);
        }
        throw new Error(`Server Error ${response.status}${detailMessage ? ` | ${detailMessage}` : ''}`);
    } catch (error) {
        if (retries > 0) {
            console.warn(`Fetch failed, retrying in ${backoff}ms... (${retries} left)`, error);
            await new Promise((resolve) => setTimeout(resolve, backoff));
            return fetchWithRetry(url, options, retries - 1, backoff * 2);
        }
        throw error;
    }
};

const validateSyncData = (data: any): boolean => {
    if (!data || typeof data !== 'object') return false;

    const requiredTables = ['santri', 'tagihan', 'pembayaran'];
    if (!data.data && !data.santri) return false;

    if (data.sender && data.timestamp && data.data) {
        return requiredTables.every((t) => Array.isArray(data.data[t]));
    }

    if (data.timestamp && data.santri) {
        return requiredTables.every((t) => Array.isArray(data[t]));
    }

    return false;
};

const getRecordKey = (tableName: string, item: any) => {
    if (!item) return undefined;
    return tableName === 'saldoSantri' ? item.santriId : item.id;
};

const mergeInventarisSubLogs = (baseWinner: any, secondaryItem: any) => {
    if (!baseWinner || !secondaryItem) return baseWinner;
    const merged = { ...baseWinner };

    // 1. Union merge riwayatServis by log.id
    const servisA = Array.isArray(secondaryItem.riwayatServis) ? secondaryItem.riwayatServis : [];
    const servisB = Array.isArray(baseWinner.riwayatServis) ? baseWinner.riwayatServis : [];
    if (servisA.length > 0 || servisB.length > 0) {
        const servisMap = new Map<string, any>();
        servisA.forEach((s: any) => { if (s?.id) servisMap.set(s.id, s); });
        servisB.forEach((s: any) => { if (s?.id) servisMap.set(s.id, s); });
        merged.riwayatServis = Array.from(servisMap.values()).sort((a, b) =>
            String(a.tanggal || '').localeCompare(String(b.tanggal || ''))
        );
    }

    // 2. Union merge riwayatPeminjaman by log.id (prefer 'Dikembalikan' if returned on either device)
    const pinjamA = Array.isArray(secondaryItem.riwayatPeminjaman) ? secondaryItem.riwayatPeminjaman : [];
    const pinjamB = Array.isArray(baseWinner.riwayatPeminjaman) ? baseWinner.riwayatPeminjaman : [];
    if (pinjamA.length > 0 || pinjamB.length > 0) {
        const pinjamMap = new Map<string, any>();
        pinjamA.forEach((p: any) => { if (p?.id) pinjamMap.set(p.id, p); });
        pinjamB.forEach((p: any) => {
            if (!p?.id) return;
            const existing = pinjamMap.get(p.id);
            if (existing && existing.status === 'Dikembalikan' && p.status !== 'Dikembalikan') {
                return;
            }
            pinjamMap.set(p.id, p);
        });
        const mergedLoans = Array.from(pinjamMap.values()).sort((a, b) =>
            String(a.tanggalPinjam || '').localeCompare(String(b.tanggalPinjam || ''))
        );
        merged.riwayatPeminjaman = mergedLoans;
        merged.statusPinjam = mergedLoans.some((l: any) => l.status === 'Dipinjam') ? 'Dipinjam' : 'Tersedia';
    }

    return merged;
};

export const getValidDropboxToken = async (
    config: CloudSyncConfig,
    database: ESantriDatabase = db
): Promise<string> => {
    const savedSettings = (await database.settings.toArray())[0];
    const mergedConfig: CloudSyncConfig = {
        ...config,
        dropboxRefreshToken: config.dropboxRefreshToken || savedSettings?.cloudSyncConfig?.dropboxRefreshToken,
        dropboxAppKey: config.dropboxAppKey || savedSettings?.cloudSyncConfig?.dropboxAppKey,
        dropboxAppSecret: config.dropboxAppSecret || savedSettings?.cloudSyncConfig?.dropboxAppSecret,
        dropboxToken: config.dropboxToken || savedSettings?.cloudSyncConfig?.dropboxToken,
        dropboxTokenExpiresAt: config.dropboxTokenExpiresAt || savedSettings?.cloudSyncConfig?.dropboxTokenExpiresAt,
    };

    if (!mergedConfig.dropboxRefreshToken || !mergedConfig.dropboxAppKey) {
        throw new Error('Dropbox belum dikonfigurasi sepenuhnya. Silakan cek menu Pengaturan > Sync Cloud.');
    }
    if (mergedConfig.dropboxToken && mergedConfig.dropboxTokenExpiresAt && Date.now() < mergedConfig.dropboxTokenExpiresAt - 300000) {
        return mergedConfig.dropboxToken;
    }

    const params: Record<string, string> = {
        grant_type: 'refresh_token',
        refresh_token: mergedConfig.dropboxRefreshToken,
        client_id: mergedConfig.dropboxAppKey,
    };

    if (mergedConfig.dropboxAppSecret) {
        params.client_secret = mergedConfig.dropboxAppSecret;
    }

    const response = await fetchWithRetry('https://api.dropboxapi.com/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params),
    });

    const data = await response.json();
    return data.access_token;
};

// Updated for Manual Code Flow with App Secret
export const exchangeCodeForToken = async (appKey: string, appSecret: string, code: string, redirectUri?: string) => {
    const params: Record<string, string> = {
        code,
        grant_type: 'authorization_code',
        client_id: appKey,
        client_secret: appSecret,
    };
    if (redirectUri) {
        params.redirect_uri = redirectUri;
    }

    const response = await fetch('https://api.dropboxapi.com/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params),
    });

    if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error_description || 'Gagal menukar token');
    }
    return await response.json();
};

const resolveFileStoreAdapter = (config: CloudSyncConfig, deps?: SyncServiceDeps): FileStoreAdapter => {
    const provider = assertHubSpokeDataSyncSupported(config?.provider);
    if (deps?.adapter) return deps.adapter;
    const database = getDb(deps);
    if (provider === 'dropbox') {
        return new DropboxFileStoreAdapter(
            config,
            (cfg) => getValidDropboxToken(cfg, database),
            fetchWithRetry
        );
    }
    if (provider === 'cloudflare_r2') {
        return new R2WorkerFileStoreAdapter(config);
    }
    return new WebDavFileStoreAdapter(config);
};

export const getCloudStorageStats = async (config: CloudSyncConfig, deps?: SyncServiceDeps) => {
    const adapter = resolveFileStoreAdapter(config, deps);
    if (!adapter.getStorageStats) return null;
    return await adapter.getStorageStats();
};

export interface FetchPsbFromDropboxReport {
    rows: any[];
    rejectedPlaintextFiles: string[];
}

export const fetchPsbFromDropboxWithReport = async (
    token: string,
    options?: { allowPlaintext?: boolean }
): Promise<FetchPsbFromDropboxReport> => {
    try {
        const response = await fetchWithRetry('https://api.dropboxapi.com/2/files/list_folder', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ path: INBOX_FOLDER }),
        });

        const listData = await response.json();

        const files = listData.entries
            .filter((e: any) => e['.tag'] === 'file' && e.name.endsWith('.json'))
            .sort((a: any, b: any) => new Date(b.client_modified).getTime() - new Date(a.client_modified).getTime())
            .slice(0, 10);

        const allPendaftar: any[] = [];
        const rejectedPlaintextFiles: string[] = [];
        const seenIds = new Set();
        const settingsRows = await db.settings.toArray();
        const activeCfg = settingsRows[0]?.e2eeConfig;
        const activeKeyId = activeCfg?.enabled ? activeCfg?.keyId : null;
        const rejectPlaintext = Boolean(activeCfg?.enabled && activeCfg?.modules?.sync && !options?.allowPlaintext);
        let encryptedFileCount = 0;
        let lockedErrorCount = 0;
        let firstLockedError: Error | null = null;

        for (const file of files) {
            const dlResponse = await fetchWithRetry('https://content.dropboxapi.com/2/files/download', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Dropbox-API-Arg': JSON.stringify({ path: file.path_lower }),
                },
            });
            if (dlResponse.ok) {
                const buffer = await dlResponse.arrayBuffer();
                let json: any;
                try {
                    json = await decompressData(buffer, (meta) => syncLockedE2eeMetaToLocal(meta, db), { rejectPlaintext });
                } catch (fileErr: any) {
                    if (fileErr instanceof E2eePlaintextRejectedError || fileErr?.code === 'E2EE_PLAINTEXT_REJECTED') {
                        rejectedPlaintextFiles.push(file.name);
                        console.warn(`Menolak file inbox PSB plaintext (${file.name}) karena E2EE Sync aktif.`);
                        continue;
                    }
                    const msg = String(fileErr?.message || '');
                    if (msg.includes('E2EE_LOCKED')) {
                        encryptedFileCount++;
                        lockedErrorCount++;
                        if (!firstLockedError) firstLockedError = fileErr instanceof Error ? fileErr : new Error(msg);
                        if (activeKeyId && msg.includes(`(${activeKeyId})`)) {
                            throw fileErr;
                        }
                        console.warn(`Lewati file inbox PSB terenkripsi (${file.name}):`, msg);
                        continue;
                    }
                    console.warn(`Lewati file inbox PSB rusak (${file.name}):`, msg);
                    continue;
                }

                if (json.data && Array.isArray(json.data.pendaftar)) {
                    json.data.pendaftar.forEach((p: any) => {
                        const itemToPush = tryParseE2eeEnvelope(p) ? p : sanitizePendaftar(p);
                        const key = `${String(itemToPush.tahunAjaran || '').trim().toLowerCase()}|${String(itemToPush.namaLengkap || '').trim().toLowerCase()}|${String(itemToPush.nik || itemToPush.nomorHpWali || itemToPush.tanggalLahir || itemToPush.id || '').trim().toLowerCase()}`;
                        if (!seenIds.has(key)) {
                            allPendaftar.push(itemToPush);
                            seenIds.add(key);
                        }
                    });
                }
            }
        }

        if (encryptedFileCount > 0 && lockedErrorCount === encryptedFileCount && allPendaftar.length === 0 && firstLockedError) {
            throw firstLockedError;
        }

        return { rows: allPendaftar, rejectedPlaintextFiles };
    } catch (error: any) {
        console.error('Error fetching PSB from Cloud:', error);
        if (error?.message?.includes('E2EE_LOCKED')) {
            throw error;
        }
        throw new Error('Gagal mengambil data dari Dropbox. Cek koneksi internet.');
    }
};

export const fetchPsbFromDropbox = async (token: string): Promise<any[]> => {
    const report = await fetchPsbFromDropboxWithReport(token);
    return report.rows;
};

// Helper to filter data for incremental sync
const getIncrementalData = async (database: ESantriDatabase, tableName: string, since?: number) => {
    const table = (database as any)[tableName];
    if (!since) return await table.toArray();
    return await table.where('lastModified').above(since).toArray();
};

export const getEffectivePushBaseline = (config?: CloudSyncConfig): number => {
    if (!config) return 0;
    const pushTs = config.lastPushAt ? new Date(config.lastPushAt).getTime() : 0;
    const syncTs = config.lastSync ? new Date(config.lastSync).getTime() : 0;
    const validPush = Number.isFinite(pushTs) ? pushTs : 0;
    const validSync = Number.isFinite(syncTs) ? syncTs : 0;
    return Math.max(validPush, validSync);
};

// ... uploadStaffChanges ...
export const uploadStaffChanges = async (
    config: CloudSyncConfig,
    username: string,
    forceFull: boolean = false,
    deps?: SyncServiceDeps
) => {
    const adapter = resolveFileStoreAdapter(config, deps);
    const database = getDb(deps);
    const nowMs = getNow(deps);
    const lastSyncTime = !forceFull ? getEffectivePushBaseline(config) : 0;

    const data: any = {};
    const tableEntries = await Promise.all(
        HUB_SPOKE_STAFF_TABLES.map(async (table) => [table, await getIncrementalData(database, table, lastSyncTime)] as const)
    );
    for (const [table, rows] of tableEntries) {
        data[table] = rows;
    }
    const changedTableEntries = Object.entries(data)
        .map(([table, rows]: [string, any]) => ({ table, count: Array.isArray(rows) ? rows.length : 0 }))
        .filter((item) => item.count > 0);
    const totalChanges = changedTableEntries.reduce((acc, item) => acc + item.count, 0);

    if (totalChanges === 0 && !forceFull) {
        return {
            skipped: true,
            timestamp: new Date(nowMs).toISOString(),
            totalChanges: 0,
            changedTables: [] as { table: string; count: number }[],
        };
    }

    const payload = {
        sender: username,
        timestamp: new Date(nowMs).toISOString(),
        isIncremental: lastSyncTime > 0,
        data,
    };

    const settingsRows = await database.settings.toArray();
    const e2eeMeta = settingsRows[0]?.e2eeConfig;
    const e2eeSyncEnabled = Boolean(e2eeMeta?.enabled && e2eeMeta?.modules?.sync);
    if (Array.isArray(data.users)) {
        data.users = data.users.map((u: any) => sanitizeUserForExternalSync(u, e2eeSyncEnabled));
    }
    if (Array.isArray(data.settings)) {
        data.settings = data.settings.map((s: any) => sanitizeSettingsForExternalSync(s));
    }
    if (Array.isArray(data.auditLogs)) {
        data.auditLogs = compactAuditLogsList(data.auditLogs, { maxNonWa: DEFAULT_AUDIT_SYNC_MAX_NON_WA });
    }

    const compressedBuffer = await compressData(
        payload,
        e2eeSyncEnabled ? { attachPublicE2eeMeta: e2eeMeta } : undefined,
        database
    );

    const filename = `${nowMs}_${username.replace(/\s+/g, '_')}.json`;
    const fullPath = `${INBOX_FOLDER}/${filename}`;

    await adapter.putFile(fullPath, new Uint8Array(compressedBuffer), {
        overwrite: false,
        autorename: true,
    });

    return {
        filename,
        timestamp: payload.timestamp,
        totalChanges,
        changedTables: changedTableEntries,
    };
};

// ... downloadAndMergeMaster ...
export const downloadAndMergeMaster = async (
    config: CloudSyncConfig,
    options?: { allowPlaintext?: boolean; skipAutoReconcile?: boolean; forceApplySettings?: boolean },
    deps?: SyncServiceDeps
) => {
    const adapter = resolveFileStoreAdapter(config, deps);
    const database = getDb(deps);
    const nowMs = getNow(deps);
    const rejectPlaintext = (await isSyncE2eeActive(database)) && !options?.allowPlaintext;

    const masterFile = await adapter.getFile(`${CLOUD_ROOT}/${MASTER_FILENAME}`);
    if (!masterFile) {
        return { status: 'no_master' as const };
    }

    const masterData = await decompressData(
        masterFile.bytes,
        (meta) => syncLockedE2eeMetaToLocal(meta, database),
        { rejectPlaintext }
    );

    if (!validateSyncData(masterData)) {
        throw new Error('Format data master tidak valid atau rusak.');
    }

    const effectivePushBaseline = getEffectivePushBaseline(config);
    const parsedMasterTs = masterData.timestamp ? new Date(masterData.timestamp).getTime() : nowMs;
    const masterTimestampMs = Number.isFinite(parsedMasterTs) ? parsedMasterTs : nowMs;
    const newWatermarkMs = Math.max(effectivePushBaseline, masterTimestampMs);
    let preservedLocalChanges = 0;

    await (database as any).transaction('rw', HUB_SPOKE_MASTER_TABLES.map((t) => (database as any)[t]), async () => {
        const mergeTable = async (tableName: string, masterItems: any[]) => {
            const table = (database as any)[tableName];
            const localItems = await table.toArray();
            const localMap = new Map(localItems.map((i: any) => [getRecordKey(tableName, i), i]));
            const safeMasterItems = Array.isArray(masterItems) ? masterItems : [];
            const masterMap = new Map(safeMasterItems.map((i: any) => [getRecordKey(tableName, i), i]));

            const itemsToPut: any[] = [];

            const workingPendaftarPool = tableName === 'pendaftar' ? [...localItems] : [];

            for (const mItem of safeMasterItems) {
                const key = getRecordKey(tableName, mItem);
                if (key === undefined) continue;
                const lItem = localMap.get(key) as any;
                if (lItem) {
                    const lTime = lItem.lastModified || 0;
                    const mTime = mItem.lastModified || 0;
                    if (mTime >= lTime) {
                        let chosen = tableName === 'inventaris' ? mergeInventarisSubLogs(mItem, lItem) : mItem;
                        if (tableName === 'users') chosen = mergeSyncedUserCredentials(chosen, lItem);
                        itemsToPut.push(
                            tableName === 'pendaftar' && !chosen.deleted
                                ? mergePendaftarRecordsPreservingProgress(lItem, chosen, {
                                      sourceType: 'peer_sync',
                                      existingTime: lTime,
                                      incomingTime: mTime,
                                      preserveTargetId: lItem.id,
                                  })
                                : tableName === 'pendaftar'
                                  ? sanitizePendaftar(chosen)
                                  : chosen
                        );
                    } else if (tableName === 'inventaris') {
                        const mergedInv = mergeInventarisSubLogs(lItem, mItem);
                        if (effectivePushBaseline > 0 && lTime > effectivePushBaseline && lTime <= newWatermarkMs) {
                            mergedInv.lastModified = newWatermarkMs + 1;
                            preservedLocalChanges++;
                        }
                        itemsToPut.push(mergedInv);
                    }
                } else if (tableName === 'pendaftar' && !mItem.deleted) {
                    const identityMatch = findMatchingPendaftarInPool(workingPendaftarPool, mItem);
                    if (identityMatch) {
                        const merged = mergePendaftarRecordsPreservingProgress(identityMatch, mItem, {
                            sourceType: 'peer_sync',
                            existingTime: identityMatch.lastModified || 0,
                            incomingTime: mItem.lastModified || 0,
                            preserveTargetId: identityMatch.id,
                        });
                        if (JSON.stringify({ ...merged, lastModified: 0 }) !== JSON.stringify({ ...identityMatch, lastModified: 0 })) {
                            itemsToPut.push(merged);
                            const idx = workingPendaftarPool.findIndex((p: any) => p.id === merged.id);
                            if (idx >= 0) workingPendaftarPool[idx] = merged;
                        }
                    } else {
                        const cleanItem = sanitizePendaftar(mItem);
                        itemsToPut.push(cleanItem);
                        workingPendaftarPool.push(cleanItem);
                    }
                } else {
                    itemsToPut.push(tableName === 'pendaftar' ? sanitizePendaftar(mItem) : mItem);
                }
            }

            if (effectivePushBaseline > 0) {
                for (const lItem of localItems) {
                    const key = getRecordKey(tableName, lItem);
                    if (key === undefined) continue;
                    const lTime = lItem.lastModified || 0;
                    if (lTime <= effectivePushBaseline) continue;

                    const mItem = masterMap.get(key) as any;
                    const mTime = mItem?.lastModified || 0;
                    const isLocalUnpushedWinner = !mItem || lTime > mTime;

                    if (isLocalUnpushedWinner) {
                        if (tableName !== 'inventaris' || !mItem) {
                            if (tableName !== 'auditLogs' && tableName !== 'users' && tableName !== 'settings') {
                                preservedLocalChanges++;
                            }
                            if (lTime <= newWatermarkMs) {
                                itemsToPut.push({ ...lItem, lastModified: newWatermarkMs + 1 });
                            }
                        }
                    }
                }
            }

            if (itemsToPut.length > 0) {
                await table.bulkPut(itemsToPut);
            }
        };

        muteAuditForDatabase(database);
        try {
            for (const tableName of HUB_SPOKE_MASTER_TABLES) {
                if (tableName === 'settings' && masterData.settings) {
                    const mSettings = masterData.settings[0];
                    if (mSettings) {
                        const localSettings = await database.settings.toArray();
                        if (localSettings.length > 0) {
                            const lSettings = localSettings[0];
                            const lTime = getTime(lSettings.lastModified || 0);
                            const mTime = getTime(mSettings.lastModified || 0);
                            if (effectivePushBaseline === 0 || options?.forceApplySettings || mTime >= lTime) {
                                const { id: _, ...rest } = mSettings;
                                const mergedSettings = mergeSettingsPreservingLocalSecrets(rest, lSettings, mergePortalConfig);
                                const nextSettingsTs = mTime > 0 ? Math.min(mTime, newWatermarkMs) : masterTimestampMs;
                                await database.settings.update(lSettings.id!, {
                                    ...mergedSettings,
                                    lastModified: nextSettingsTs,
                                });
                            }
                        } else {
                            await database.settings.add(mSettings);
                        }
                    }
                } else {
                    await mergeTable(tableName, masterData[tableName]);
                }
            }
        } finally {
            unmuteAuditForDatabaseDeferred(database);
        }
    });

    await reconcileDuplicatePendaftarInDb(database).catch(() => 0);

    if (!options?.skipAutoReconcile) {
        await autoReconcilePostSyncLedger(database).catch(() => undefined);
    }

    return {
        status: 'merged' as const,
        timestamp: masterData.timestamp,
        effectiveWatermark: new Date(newWatermarkMs).toISOString(),
        preservedLocalChanges,
        masterVersionTag: masterFile.etag,
    };
};

export const listInboxFiles = async (config: CloudSyncConfig, deps?: SyncServiceDeps): Promise<SyncFileRecord[]> => {
    const adapter = resolveFileStoreAdapter(config, deps);
    const entries = await adapter.listFiles(INBOX_FOLDER);
    return entries.map((e) => ({
        id: e.id,
        name: e.name,
        path_lower: e.path,
        client_modified: e.lastModified,
        size: e.size,
        status: 'pending',
    }));
};

export interface InboxFileInspection {
    sender: string;
    timestamp: string;
    isIncremental: boolean;
    totalRecords: number;
    tableBreakdown: { tableName: string; label: string; count: number }[];
}

const TABLE_LABELS: Record<string, string> = {
    santri: 'Data Santri',
    tagihan: 'Tagihan Keuangan',
    pembayaran: 'Pembayaran SPP/Tagihan',
    saldoSantri: 'Saldo Tabungan Santri',
    transaksiSaldo: 'Mutasi Tabungan',
    transaksiKas: 'Buku Kas Umum',
    chartOfAccounts: 'Akun Keuangan (COA)',
    payrollRecords: 'Slip Gaji / Bisyaroh',
    produkKoperasi: 'Produk Koperasi',
    transaksiKoperasi: 'Transaksi Koperasi',
    riwayatStok: 'Riwayat Stok Koperasi',
    keuanganKoperasi: 'Kas Koperasi',
    suratTemplates: 'Template Surat',
    arsipSurat: 'Arsip Surat Keluar',
    pendaftar: 'Pendaftar PSB',
    auditLogs: 'Log Audit Aktivitas',
    users: 'Akun Pengguna',
    raporRecords: 'Nilai Rapor',
    absensi: 'Absensi Santri',
    jurnalMengajar: 'Jurnal Mengajar Guru',
    tahfizh: 'Setoran Tahfizh',
    buku: 'Katalog Perpustakaan',
    sirkulasi: 'Peminjaman Buku',
    obat: 'Stok Obat UKS',
    kesehatanRecords: 'Rekam Medis Santri',
    bkSessions: 'Sesi Konseling BK',
    bukuTamu: 'Buku Tamu & Paket',
    inventaris: 'Inventaris Sarpras',
    calendarEvents: 'Kalender Akademik',
    jadwalPelajaran: 'Jadwal Pelajaran',
    arsipJadwal: 'Arsip Jadwal',
    jadwalUjian: 'Jadwal Ujian',
    piketSchedules: 'Jadwal Piket',
    pendingOrders: 'Antrean Kasir Koperasi',
    diskon: 'Master Diskon',
    suppliers: 'Data Supplier',
    pembayaranHutang: 'Pembayaran Piutang',
    warehouses: 'Gudang Koperasi',
    stockTransfers: 'Transfer Stok Gudang',
    digitalAssets: 'Aset Tanda Tangan & Stempel',
    settings: 'Pengaturan Pondok',
};

export const inspectInboxFile = async (
    config: CloudSyncConfig,
    file: SyncFileRecord,
    options?: { allowPlaintext?: boolean },
    deps?: SyncServiceDeps
): Promise<InboxFileInspection> => {
    const adapter = resolveFileStoreAdapter(config, deps);
    const database = getDb(deps);
    const rejectPlaintext = (await isSyncE2eeActive(database)) && !options?.allowPlaintext;

    const fileRes = await adapter.getFile(file.path_lower);
    if (!fileRes) {
        throw new Error('File dari staff tidak ditemukan di Cloud Storage.');
    }

    const fileContent = await decompressData(
        fileRes.bytes,
        (meta) => syncLockedE2eeMetaToLocal(meta, database),
        { rejectPlaintext }
    );

    if (!validateSyncData(fileContent)) {
        throw new Error('File dari staff rusak atau format tidak dikenali.');
    }

    const data = fileContent.data || {};
    const tableBreakdown: { tableName: string; label: string; count: number }[] = [];
    let totalRecords = 0;

    for (const [tableName, items] of Object.entries(data)) {
        if (Array.isArray(items) && items.length > 0) {
            tableBreakdown.push({
                tableName,
                label: TABLE_LABELS[tableName] || tableName,
                count: items.length,
            });
            totalRecords += items.length;
        }
    }

    tableBreakdown.sort((a, b) => b.count - a.count);

    return {
        sender: fileContent.sender || 'Staff',
        timestamp: fileContent.timestamp || file.client_modified,
        isIncremental: Boolean(fileContent.isIncremental),
        totalRecords,
        tableBreakdown,
    };
};

// ... processInboxFile (updated for validation & decompression) ...
export const processInboxFile = async (
    config: CloudSyncConfig,
    file: SyncFileRecord,
    resolvedConflicts?: ConflictItem[],
    options?: { allowPlaintext?: boolean; skipAutoReconcile?: boolean },
    deps?: SyncServiceDeps
) => {
    const adapter = resolveFileStoreAdapter(config, deps);
    const database = getDb(deps);
    const rejectPlaintext = (await isSyncE2eeActive(database)) && !options?.allowPlaintext;

    const fileRes = await adapter.getFile(file.path_lower);
    if (!fileRes) {
        throw new Error('File dari staff tidak ditemukan di Cloud Storage.');
    }

    const fileContent = await decompressData(
        fileRes.bytes,
        (meta) => syncLockedE2eeMetaToLocal(meta, database),
        { rejectPlaintext }
    );

    if (!validateSyncData(fileContent)) {
        throw new Error('File dari staff rusak atau tidak valid.');
    }

    const data = fileContent.data;
    const conflicts: ConflictItem[] = [];

    if (resolvedConflicts) {
        resolvedConflicts.forEach((rc) => {
            if (rc.resolved) {
                const targetList = data[rc.tableName];
                if (targetList) {
                    const idx = targetList.findIndex((item: any) => getRecordKey(rc.tableName, item) === rc.recordId);
                    if (idx >= 0) {
                        targetList[idx] = rc.localData;
                    }
                }
            }
        });
    }

    let recordCount = 0;

    await (database as any).transaction('rw', HUB_SPOKE_MASTER_TABLES.map((t) => (database as any)[t]), async () => {
        const stagedPuts: { tableName: string; items: any[] }[] = [];
        let stagedSettingsUpdate: { id?: number; data: any; isNew: boolean } | null = null;

        const checkTableConflicts = async (tableName: string, incomingItems: any[]) => {
            if (!incomingItems || incomingItems.length === 0) return;
            const table = (database as any)[tableName];
            const localItems = await table.toArray();
            const localMap = new Map(localItems.map((i: any) => [getRecordKey(tableName, i), i]));
            const itemsToPut: any[] = [];

            const workingInboxPendaftarPool = tableName === 'pendaftar' ? [...localItems] : [];

            for (const incItem of incomingItems) {
                const recKey = getRecordKey(tableName, incItem);
                if (recKey === undefined) continue;
                const locItem = localMap.get(recKey) as any;

                if (locItem) {
                    const effectiveIncItem = tableName === 'users' ? mergeSyncedUserCredentials(incItem, locItem) : incItem;
                    const incTime = effectiveIncItem.lastModified || 0;
                    const locTime = locItem.lastModified || 0;

                    const { lastModified: _t1, ...contentInc } = effectiveIncItem;
                    const { lastModified: _t2, ...contentLoc } = locItem;
                    const isDiff = JSON.stringify(contentInc) !== JSON.stringify(contentLoc);

                    if (isDiff) {
                        if (incTime > locTime) {
                            const chosen = tableName === 'inventaris' ? mergeInventarisSubLogs(effectiveIncItem, locItem) : effectiveIncItem;
                            itemsToPut.push(
                                tableName === 'pendaftar' && !chosen.deleted
                                    ? mergePendaftarRecordsPreservingProgress(locItem, chosen, {
                                          sourceType: 'peer_sync',
                                          existingTime: locTime,
                                          incomingTime: incTime,
                                          preserveTargetId: locItem.id,
                                      })
                                    : tableName === 'pendaftar'
                                      ? sanitizePendaftar(chosen)
                                      : chosen
                            );
                        } else {
                            const alreadyResolved = resolvedConflicts?.find((r) => r.tableName === tableName && r.recordId === recKey);
                            if (!alreadyResolved) {
                                conflicts.push({
                                    id: `${tableName}-${recKey}`,
                                    tableName,
                                    recordId: recKey,
                                    localData: locItem,
                                    cloudData: effectiveIncItem,
                                    resolved: false,
                                });
                            } else {
                                const chosen = tableName === 'inventaris' ? mergeInventarisSubLogs(effectiveIncItem, locItem) : effectiveIncItem;
                                itemsToPut.push(
                                    tableName === 'pendaftar' && !chosen.deleted
                                        ? mergePendaftarRecordsPreservingProgress(locItem, chosen, {
                                              sourceType: 'peer_sync',
                                              existingTime: locTime,
                                              incomingTime: incTime,
                                              preserveTargetId: locItem.id,
                                          })
                                        : tableName === 'pendaftar'
                                          ? sanitizePendaftar(chosen)
                                          : chosen
                                );
                            }
                        }
                    }
                } else if (tableName === 'pendaftar' && !incItem.deleted) {
                    const identityMatch = findMatchingPendaftarInPool(workingInboxPendaftarPool, incItem);
                    if (identityMatch) {
                        const merged = mergePendaftarRecordsPreservingProgress(identityMatch, incItem, {
                            sourceType: 'peer_sync',
                            existingTime: identityMatch.lastModified || 0,
                            incomingTime: incItem.lastModified || 0,
                            preserveTargetId: identityMatch.id,
                        });
                        if (JSON.stringify({ ...merged, lastModified: 0 }) !== JSON.stringify({ ...identityMatch, lastModified: 0 })) {
                            itemsToPut.push(merged);
                            const idx = workingInboxPendaftarPool.findIndex((p: any) => p.id === merged.id);
                            if (idx >= 0) workingInboxPendaftarPool[idx] = merged;
                        }
                    } else {
                        const cleanInc = sanitizePendaftar(incItem);
                        itemsToPut.push(cleanInc);
                        workingInboxPendaftarPool.push(cleanInc);
                    }
                } else {
                    itemsToPut.push(tableName === 'pendaftar' ? sanitizePendaftar(incItem) : incItem);
                }
            }

            if (itemsToPut.length > 0) {
                stagedPuts.push({ tableName, items: itemsToPut });
            }
        };

        for (const tableName of HUB_SPOKE_MASTER_TABLES) {
            if (tableName === 'users' && data.users) {
                const staffUpdates = data.users.filter((u: any) => !u.isDefaultAdmin);
                await checkTableConflicts('users', staffUpdates);
            } else if (tableName === 'settings' && data.settings) {
                const incomingSettings = data.settings[0];
                if (incomingSettings) {
                    const localSettings = await database.settings.toArray();
                    if (localSettings.length > 0) {
                        const local = localSettings[0];
                        if (getTime(incomingSettings.lastModified) > getTime(local.lastModified)) {
                            const { id: _, ...rest } = incomingSettings;
                            const mergedSettings = mergeSettingsPreservingLocalSecrets(rest, local, mergePortalConfig);
                            stagedSettingsUpdate = { id: local.id!, data: mergedSettings, isNew: false };
                        }
                    } else {
                        stagedSettingsUpdate = { data: incomingSettings, isNew: true };
                    }
                }
            } else {
                await checkTableConflicts(tableName, data[tableName]);
            }
        }

        if (conflicts.length === 0) {
            muteAuditForDatabase(database);
            try {
                for (const batch of stagedPuts) {
                    const table = (database as any)[batch.tableName];
                    await table.bulkPut(batch.items);
                    recordCount += batch.items.length;
                }
                if (stagedSettingsUpdate) {
                    if (stagedSettingsUpdate.isNew) {
                        await database.settings.add(stagedSettingsUpdate.data);
                    } else if (stagedSettingsUpdate.id !== undefined) {
                        await database.settings.update(stagedSettingsUpdate.id, stagedSettingsUpdate.data);
                    }
                }
            } finally {
                unmuteAuditForDatabaseDeferred(database);
            }
            await reconcileDuplicatePendaftarInDb(database).catch(() => 0);
        }
    });

    if (conflicts.length > 0) {
        return { success: false, conflicts, recordCount: 0 };
    }

    if (!options?.skipAutoReconcile) {
        await autoReconcilePostSyncLedger(database).catch(() => undefined);
    }

    return { success: true, recordCount, sender: fileContent.sender };
};

// ... publishMasterData, updateAccountFromCloud ...
export const getPendingChangesCount = async (config: CloudSyncConfig, deps?: SyncServiceDeps) => {
    assertHubSpokeDataSyncSupported(config?.provider);
    const database = getDb(deps);
    const lastSyncTime = getEffectivePushBaseline(config);

    const counts = await Promise.all(
        HUB_SPOKE_STAFF_TABLES.map(async (tableName) => {
            const table = (database as any)[tableName];
            if (!table) return 0;
            return table.where('lastModified').above(lastSyncTime).count();
        })
    );
    return counts.reduce((sum, c) => sum + c, 0);
};

export const publishMasterData = async (config: CloudSyncConfig, deps?: SyncServiceDeps) => {
    const adapter = resolveFileStoreAdapter(config, deps);
    const database = getDb(deps);
    const nowMs = getNow(deps);

    const [
        settingsRows,
        santriRows,
        tagihanRows,
        pembayaranRows,
        saldoSantriRows,
        transaksiSaldoRows,
        transaksiKasRows,
        chartOfAccountsRows,
        payrollRecordsRows,
        produkKoperasiRows,
        transaksiKoperasiRows,
        riwayatStokRows,
        keuanganKoperasiRows,
        suratTemplatesRows,
        arsipSuratRows,
        pendaftarRows,
        auditLogsRows,
        raporRecordsRows,
        absensiRows,
        jurnalMengajarRows,
        tahfizhRows,
        bukuRows,
        sirkulasiRows,
        obatRows,
        kesehatanRecordsRows,
        bkSessionsRows,
        bukuTamuRows,
        inventarisRows,
        calendarEventsRows,
        jadwalPelajaranRows,
        arsipJadwalRows,
        jadwalUjianRows,
        piketSchedulesRows,
        pendingOrdersRows,
        diskonRows,
        suppliersRows,
        pembayaranHutangRows,
        warehousesRows,
        stockTransfersRows,
        digitalAssetsRows,
        userRows,
    ] = await Promise.all([
        database.settings.toArray(),
        database.santri.toArray(),
        database.tagihan.toArray(),
        database.pembayaran.toArray(),
        database.saldoSantri.toArray(),
        database.transaksiSaldo.toArray(),
        database.transaksiKas.toArray(),
        database.chartOfAccounts.toArray(),
        database.payrollRecords.toArray(),
        database.produkKoperasi.toArray(),
        database.transaksiKoperasi.toArray(),
        database.riwayatStok.toArray(),
        database.keuanganKoperasi.toArray(),
        database.suratTemplates.toArray(),
        database.arsipSurat.toArray(),
        database.pendaftar.toArray(),
        database.auditLogs.toArray(),
        database.raporRecords.toArray(),
        database.absensi.toArray(),
        database.jurnalMengajar.toArray(),
        database.tahfizh.toArray(),
        database.buku.toArray(),
        database.sirkulasi.toArray(),
        database.obat.toArray(),
        database.kesehatanRecords.toArray(),
        database.bkSessions.toArray(),
        database.bukuTamu.toArray(),
        database.inventaris.toArray(),
        database.calendarEvents.toArray(),
        database.jadwalPelajaran.toArray(),
        database.arsipJadwal.toArray(),
        database.jadwalUjian.toArray(),
        database.piketSchedules.toArray(),
        database.pendingOrders.toArray(),
        database.diskon.toArray(),
        database.suppliers.toArray(),
        database.pembayaranHutang.toArray(),
        database.warehouses.toArray(),
        database.stockTransfers.toArray(),
        database.digitalAssets.toArray(),
        database.users.toArray(),
    ]);

    const sanitizedSettingsRows = settingsRows.map((s) => sanitizeSettingsForExternalSync(s));
    const publishTimestamp = new Date(nowMs).toISOString();

    const sanitizedAuditLogsRows = compactAuditLogsList(auditLogsRows, {
        maxNonWa: DEFAULT_AUDIT_SYNC_MAX_NON_WA,
    });

    const masterData = {
        timestamp: publishTimestamp,
        santri: santriRows,
        tagihan: tagihanRows,
        pembayaran: pembayaranRows,
        saldoSantri: saldoSantriRows,
        transaksiSaldo: transaksiSaldoRows,
        transaksiKas: transaksiKasRows,
        chartOfAccounts: chartOfAccountsRows,
        payrollRecords: payrollRecordsRows,
        produkKoperasi: produkKoperasiRows,
        transaksiKoperasi: transaksiKoperasiRows,
        riwayatStok: riwayatStokRows,
        keuanganKoperasi: keuanganKoperasiRows,
        suratTemplates: suratTemplatesRows,
        arsipSurat: arsipSuratRows,
        pendaftar: pendaftarRows,
        auditLogs: sanitizedAuditLogsRows,
        raporRecords: raporRecordsRows,
        absensi: absensiRows,
        jurnalMengajar: jurnalMengajarRows,
        tahfizh: tahfizhRows,
        buku: bukuRows,
        sirkulasi: sirkulasiRows,
        obat: obatRows,
        kesehatanRecords: kesehatanRecordsRows,
        bkSessions: bkSessionsRows,
        bukuTamu: bukuTamuRows,
        inventaris: inventarisRows,
        calendarEvents: calendarEventsRows,
        jadwalPelajaran: jadwalPelajaranRows,
        arsipJadwal: arsipJadwalRows,
        jadwalUjian: jadwalUjianRows,
        piketSchedules: piketSchedulesRows,
        pendingOrders: pendingOrdersRows,
        diskon: diskonRows,
        suppliers: suppliersRows,
        pembayaranHutang: pembayaranHutangRows,
        warehouses: warehousesRows,
        stockTransfers: stockTransfersRows,
        digitalAssets: digitalAssetsRows,
        settings: sanitizedSettingsRows,
    };

    const e2eeMeta = settingsRows[0]?.e2eeConfig;
    const e2eeSyncEnabled = Boolean(e2eeMeta?.enabled && e2eeMeta?.modules?.sync);

    const masterConfig = {
        timestamp: publishTimestamp,
        users: userRows.map((u) => sanitizeUserForExternalSync(u, e2eeSyncEnabled)),
        settings: sanitizedSettingsRows,
    };

    const compressOpts = e2eeSyncEnabled ? { attachPublicE2eeMeta: e2eeMeta } : undefined;
    const compressedMaster = await compressData(masterData, compressOpts, database);
    const compressedConfig = await compressData(masterConfig, compressOpts, database);

    const masterPath = `${CLOUD_ROOT}/${MASTER_FILENAME}`;
    const configPath = `${CLOUD_ROOT}/${MASTER_CONFIG_FILENAME}`;

    // Optimistic concurrency control (Bagian 6.2)
    // Jika tidak memiliki ETag/rev, tapi pernah mencatat masterVersionTimestamp, cek file remote terlebih dahulu.
    if (!config.masterVersionTag && config.masterVersionTimestamp) {
        const remoteMaster = await adapter.getFile(masterPath);
        if (remoteMaster) {
            if (remoteMaster.etag) {
                throw new MasterVersionConflictError('Master di cloud berubah, tarik dan proses inbox dulu.');
            }
            const parsedRemote = await decompressData(remoteMaster.bytes, undefined, { rejectPlaintext: false });
            const remoteTs = Date.parse(parsedRemote?.timestamp || '') || 0;
            const localKnownTs = Date.parse(config.masterVersionTimestamp) || 0;
            if (remoteTs > localKnownTs) {
                throw new MasterVersionConflictError('Master di cloud berubah, tarik dan proses inbox dulu.');
            }
        }
    }

    const masterPutRes = await adapter.putFile(masterPath, new Uint8Array(compressedMaster), {
        overwrite: true,
        ifMatch: config.masterVersionTag || undefined,
    });
    await adapter.putFile(configPath, new Uint8Array(compressedConfig), {
        overwrite: true,
    });

    return {
        timestamp: masterData.timestamp,
        masterVersionTag: masterPutRes.etag,
    };
};

export const acceptAndReencryptMasterFromCloud = async (config: CloudSyncConfig, deps?: SyncServiceDeps) => {
    assertHubSpokeDataSyncSupported(config?.provider);
    const database = getDb(deps);
    await ensureDeviceVaultHydrated();
    const settingsRows = await database.settings.toArray();
    const cfg = settingsRows[0]?.e2eeConfig;
    if (cfg?.enabled && !isDeviceUnlockedForConfig(cfg)) {
        throw new Error('E2EE_LOCKED: Buka kunci Master Password E2EE terlebih dahulu sebelum menerima & mengenkripsi ulang data.');
    }
    const merged = await downloadAndMergeMaster(config, { allowPlaintext: true }, deps);
    if (merged.status === 'merged') {
        const rePublish = await publishMasterData(
            {
                ...config,
                masterVersionTag: merged.masterVersionTag ?? config.masterVersionTag,
                masterVersionTimestamp: merged.timestamp ?? config.masterVersionTimestamp,
            },
            deps
        );
        return {
            ...merged,
            masterVersionTag: rePublish.masterVersionTag ?? merged.masterVersionTag,
            timestamp: rePublish.timestamp,
        };
    }
    return merged;
};

export const updateAccountFromCloud = async (
    config: CloudSyncConfig,
    options?: { allowPlaintext?: boolean },
    deps?: SyncServiceDeps
) => {
    const validProvider = assertAnyDataSyncSupported(config?.provider);
    const database = getDb(deps);
    let data: any = null;
    const rejectPlaintext = (await isSyncE2eeActive(database)) && !options?.allowPlaintext;

    const handleLockedWithMeta = async (meta?: E2eeConfig) => {
        await syncLockedE2eeMetaToLocal(meta, database);
        throw new Error(
            'E2EE_LOCKED: Konfigurasi E2EE telah dimuat ke perangkat ini. Silakan masukkan Master Password E2EE pada banner/Pengaturan > User & Keamanan lalu ulangi sync.'
        );
    };

    if (validProvider === 'firebase') {
        const tenantId = config.firebasePairedTenantId;
        if (!tenantId) throw new Error('Tenant ID tidak ditemukan. Harap hubungkan Firebase terlebih dahulu.');

        const { db: fdb, collection, getDocs, query, doc, getDoc } = await import('../firebase');
        const path = `tenants/${tenantId}/users`;
        const q = query(collection(fdb, path));
        const snapshot = await getDocs(q);
        const rawUserDocs = snapshot.docs.map((d) => ({ id: d.id, data: d.data() }));

        let rawSettingsDoc: any = null;
        try {
            const settingsSnap = await getDoc(doc(fdb, `tenants/${tenantId}/settings`, 'main'));
            if (settingsSnap.exists()) {
                rawSettingsDoc = settingsSnap.data();
            }
        } catch (sErr) {
            console.warn('Could not fetch remote settings during updateAccountFromCloud:', sErr);
        }

        const { decryptAnyEnvelope } = await import('./e2eeService');

        if (rawSettingsDoc && tryParseE2eeEnvelope(rawSettingsDoc)) {
            try {
                rawSettingsDoc = await decryptAnyEnvelope(rawSettingsDoc, {
                    expectedContext: 'fs-settings',
                    expectedDocId: 'main',
                });
            } catch {
                await handleLockedWithMeta(rawSettingsDoc.e2eeConfig);
            }
        } else if (rawSettingsDoc && rejectPlaintext) {
            throw new E2eePlaintextRejectedError(
                'E2EE_PLAINTEXT_REJECTED: Dokumen pengaturan di Firestore berbentuk plaintext sedangkan E2EE modul Sync aktif.'
            );
        }

        const decryptedUsers: any[] = [];
        for (const uEntry of rawUserDocs) {
            const u = uEntry.data;
            if (tryParseE2eeEnvelope(u)) {
                try {
                    decryptedUsers.push(
                        await decryptAnyEnvelope(u, {
                            expectedContext: 'fs-users',
                            expectedDocId: uEntry.id,
                        })
                    );
                } catch {
                    await handleLockedWithMeta(rawSettingsDoc?.e2eeConfig);
                }
            } else {
                if (rejectPlaintext) {
                    console.warn(`Menolak dokumen users/${uEntry.id} plaintext di Firestore karena E2EE Sync aktif.`);
                    continue;
                }
                decryptedUsers.push(u);
            }
        }

        data = {
            users: decryptedUsers.length > 0 ? decryptedUsers : undefined,
            settings: rawSettingsDoc ? [rawSettingsDoc] : undefined,
        };
    } else if (validProvider === 'cloudflare_d1') {
        const { D1RecordStoreAdapter } = await import('./syncProviders/d1Adapter');
        const { pullRecordStoreChanges } = await import('./recordStoreSync');
        const adapter = D1RecordStoreAdapter.fromCloudConfig(config);
        const who = await adapter.whoami();
        if (who.role === 'staff' || who.role === 'viewer') {
            throw new Error(
                `Perangkat dengan role "${who.role}" tidak mengunduh tabel pengguna lokal. Gunakan tombol "Masuk dengan Kunci Perangkat D1".`
            );
        }
        await pullRecordStoreChanges(adapter, {
            tenantId: config.d1TenantId || who.tenantId || 'default',
            role: who.role,
            database,
        });
        return true;
    } else if (validProvider === 'supabase') {
        const { SupabaseRecordStoreAdapter } = await import('./syncProviders/supabaseAdapter');
        const { pullRecordStoreChanges } = await import('./recordStoreSync');
        const adapter = SupabaseRecordStoreAdapter.fromCloudConfig(config);
        const who = await adapter.whoami();
        if (who.role === 'staff' || who.role === 'viewer') {
            throw new Error(
                `Perangkat dengan role "${who.role}" tidak mengunduh tabel pengguna lokal. Gunakan login akun Supabase.`
            );
        }
        await pullRecordStoreChanges(adapter, {
            tenantId: config.supabasePairedTenantId || who.tenantId || 'default',
            role: who.role,
            database,
        });
        return true;
    } else {
        const adapter = resolveFileStoreAdapter(config, deps);
        const configFile = await adapter.getFile(`${CLOUD_ROOT}/${MASTER_CONFIG_FILENAME}`);
        if (!configFile) {
            throw new Error('File konfigurasi akun tidak ditemukan di Cloud Storage.');
        }
        data = await decompressData(configFile.bytes, handleLockedWithMeta, { rejectPlaintext });
    }

    if (data) {
        muteAuditForDatabase(database);
        try {
            if (Array.isArray(data.users) && data.users.length > 0) {
                const existingUsers = await database.users.toArray();
                const existingById = new Map(existingUsers.map((u) => [u.id, u]));
                const existingByUsername = new Map(existingUsers.map((u) => [String(u.username || '').toLowerCase(), u]));
                const normalizedUsers = (data.users as any[]).map((rawUser) => {
                    const localMatch =
                        existingById.get(rawUser?.id) ||
                        existingByUsername.get(String(rawUser?.username || '').toLowerCase());
                    const migratedRes = migrateUserPermissions(rawUser as any);
                    const preservedUserTs = getTime(rawUser?.lastModified);
                    const migrated = migratedRes.changed
                        ? { ...migratedRes.user, lastModified: preservedUserTs || getNow(deps) }
                        : migratedRes.user;
                    return mergeSyncedUserCredentials(migrated, localMatch);
                });
                await database.users.clear();
                await database.users.bulkPut(normalizedUsers);
            }
            if (data.settings && data.settings.length > 0) {
                const localSettings = await database.settings.toArray();
                const cloudSettings = data.settings[0];

                if (localSettings.length > 0) {
                    const { id: _id, ...rest } = cloudSettings;
                    const mergedSettings = mergeSettingsPreservingLocalSecrets(rest, localSettings[0], mergePortalConfig);
                    if (!mergedSettings.cloudSyncConfig?.firebasePairedTenantId && config.firebasePairedTenantId) {
                        mergedSettings.cloudSyncConfig = {
                            ...(mergedSettings.cloudSyncConfig || {}),
                            firebasePairedTenantId: config.firebasePairedTenantId,
                            provider: mergedSettings.cloudSyncConfig?.provider || config.provider || 'firebase',
                        };
                    }
                    const preservedLastModified =
                        getTime(cloudSettings.lastModified) || getTime(localSettings[0].lastModified) || undefined;
                    await database.settings.update(localSettings[0].id!, {
                        ...mergedSettings,
                        ...(preservedLastModified ? { lastModified: preservedLastModified } : {}),
                    });
                } else {
                    await database.settings.add(cloudSettings);
                }
            }
        } finally {
            unmuteAuditForDatabaseDeferred(database);
        }
    }
    return true;
};

export interface FullCloudSyncResult {
    provider: string;
    status: 'synced' | 'no_master';
    includesUsers: boolean;
    role?: string;
    appliedCount?: number;
    quarantinedCount?: number;
    missingPasswordUserCount?: number;
}

const countUsersMissingPasswordHash = async (database: ESantriDatabase): Promise<number> => {
    try {
        const users = await database.users.toArray();
        return users.filter((u) => !u.deleted && !u.passwordHash).length;
    } catch {
        return 0;
    }
};

const isNotFoundCloudError = (err: unknown): boolean => {
    const msg = String((err as Error)?.message || err || '');
    return /tidak ditemukan|not[_\s-]?found|404/i.test(msg);
};

const persistSyncWatermarkAfterFullPull = async (
    database: ESantriDatabase,
    patch: Partial<CloudSyncConfig>
): Promise<void> => {
    const rows = await database.settings.toArray();
    const current = rows[0];
    if (!current || current.id === undefined) return;
    muteAuditForDatabase(database);
    try {
        await database.settings.update(current.id, {
            cloudSyncConfig: {
                ...(current.cloudSyncConfig || {}),
                ...patch,
            },
            ...(current.lastModified !== undefined ? { lastModified: current.lastModified } : {}),
        });
    } finally {
        unmuteAuditForDatabaseDeferred(database);
    }
};

/**
 * Unified full account + master data pull across all 6 supported cloud providers
 * (`dropbox`, `webdav`, `cloudflare_r2`, `firebase`, `cloudflare_d1`, `supabase`).
 * Used during initial pairing, manual reconnect, and from the Login screen.
 */
export const syncFullCloudDataForDevice = async (
    config: CloudSyncConfig,
    options?: {
        allowPlaintext?: boolean;
        onStep?: (step: 'downloading_account' | 'downloading_data') => void;
        firebaseTenantId?: string;
        resetCursor?: boolean;
    },
    deps?: SyncServiceDeps
): Promise<FullCloudSyncResult> => {
    const validProvider = assertAnyDataSyncSupported(config?.provider);
    const database = getDb(deps);
    const nowIso = new Date(getNow(deps)).toISOString();

    if (validProvider === 'firebase') {
        options?.onStep?.('downloading_account');
        const { auth: fbAuth } = await import('../firebaseAuth');
        const currentFbUid = fbAuth.currentUser?.uid;
        if (!currentFbUid) {
            throw new Error('Silakan login dengan akun Google Firebase terlebih dahulu sebelum menarik data dari cloud.');
        }
        const tenantId = (config.firebasePairedTenantId || options?.firebaseTenantId || currentFbUid).trim();
        const { loadFirebasePairingRuntime, loadFirebaseRealtimeRuntime } = await import('../utils/lazyFirebaseRuntimes');
        const [{ resolveCurrentMemberRoleDetails }, { downloadAllFromFirebase }] = await Promise.all([
            loadFirebasePairingRuntime(),
            loadFirebaseRealtimeRuntime(),
        ]);
        const roleDetails = await resolveCurrentMemberRoleDetails(tenantId);
        if (roleDetails.isRevoked) {
            throw new Error(roleDetails.errorMessage || 'Akses Anda ke tenant Firebase ini telah dicabut.');
        }
        const canReadUsers = roleDetails.role === 'owner' || roleDetails.role === 'admin';
        if (canReadUsers) {
            try {
                await updateAccountFromCloud(
                    { ...config, firebasePairedTenantId: tenantId },
                    { allowPlaintext: options?.allowPlaintext },
                    deps
                );
            } catch (accErr: any) {
                const msg = String(accErr?.message || accErr?.code || '');
                if (!/permission[-_\s]?denied/i.test(msg)) {
                    throw accErr;
                }
            }
        }
        options?.onStep?.('downloading_data');
        await downloadAllFromFirebase(tenantId);
        await persistSyncWatermarkAfterFullPull(database, {
            provider: 'firebase',
            firebasePairedTenantId: tenantId,
            lastPullAt: nowIso,
            lastSync: nowIso,
        });
        return {
            provider: 'firebase',
            status: 'synced',
            includesUsers: canReadUsers,
            role: roleDetails.role,
            missingPasswordUserCount: canReadUsers ? await countUsersMissingPasswordHash(database) : 0,
        };
    }

    if (validProvider === 'cloudflare_d1') {
        options?.onStep?.('downloading_account');
        const [{ D1RecordStoreAdapter }, { clearRecordStoreCursor, pullRecordStoreChanges }] = await Promise.all([
            import('./syncProviders/d1Adapter'),
            import('./recordStoreSync'),
        ]);
        const adapter = D1RecordStoreAdapter.fromCloudConfig(config);
        const who = await adapter.whoami();
        const tenantId = (config.d1TenantId || who.tenantId || 'default').trim() || 'default';
        if (options?.resetCursor) {
            clearRecordStoreCursor(adapter.providerId, tenantId);
        }
        options?.onStep?.('downloading_data');
        const pullRes = await pullRecordStoreChanges(adapter, {
            tenantId,
            role: who.role,
            database,
            preferCloudSettings: Boolean(options?.resetCursor),
        });
        await persistSyncWatermarkAfterFullPull(database, {
            provider: 'cloudflare_d1',
            d1TenantId: tenantId,
            d1MemberRole: who.role,
            lastPullAt: nowIso,
            lastSync: nowIso,
        });
        const canReadUsers = who.role === 'owner' || who.role === 'admin';
        return {
            provider: 'cloudflare_d1',
            status: 'synced',
            includesUsers: canReadUsers,
            role: who.role,
            appliedCount: pullRes.appliedCount,
            quarantinedCount: pullRes.quarantinedCount,
            missingPasswordUserCount: canReadUsers ? await countUsersMissingPasswordHash(database) : 0,
        };
    }

    if (validProvider === 'supabase') {
        options?.onStep?.('downloading_account');
        const { getSupabaseSyncSession } = await import('./supabaseClient');
        if (!getSupabaseSyncSession(config.supabaseUrl)) {
            throw new Error('Sesi login Supabase belum aktif. Silakan masuk dengan akun Supabase terlebih dahulu sebelum menarik data.');
        }
        const [{ SupabaseRecordStoreAdapter }, { clearRecordStoreCursor, pullRecordStoreChanges }] = await Promise.all([
            import('./syncProviders/supabaseAdapter'),
            import('./recordStoreSync'),
        ]);
        const adapter = SupabaseRecordStoreAdapter.fromCloudConfig(config);
        const who = await adapter.whoami();
        const tenantId = (config.supabasePairedTenantId || who.tenantId || 'default').trim() || 'default';
        if (options?.resetCursor) {
            clearRecordStoreCursor(adapter.providerId, tenantId);
        }
        options?.onStep?.('downloading_data');
        const pullRes = await pullRecordStoreChanges(adapter, {
            tenantId,
            role: who.role,
            database,
            preferCloudSettings: Boolean(options?.resetCursor),
        });
        await persistSyncWatermarkAfterFullPull(database, {
            provider: 'supabase',
            supabasePairedTenantId: tenantId,
            supabaseMemberRole: who.role,
            lastPullAt: nowIso,
            lastSync: nowIso,
        });
        const canReadUsers = who.role === 'owner' || who.role === 'admin';
        return {
            provider: 'supabase',
            status: 'synced',
            includesUsers: canReadUsers,
            role: who.role,
            appliedCount: pullRes.appliedCount,
            quarantinedCount: pullRes.quarantinedCount,
            missingPasswordUserCount: canReadUsers ? await countUsersMissingPasswordHash(database) : 0,
        };
    }

    // Hub & Spoke providers: dropbox, webdav, cloudflare_r2
    options?.onStep?.('downloading_account');
    let accountMissing = false;
    try {
        await updateAccountFromCloud(config, { allowPlaintext: options?.allowPlaintext }, deps);
    } catch (accErr) {
        if (isNotFoundCloudError(accErr)) {
            accountMissing = true;
        } else {
            throw accErr;
        }
    }

    options?.onStep?.('downloading_data');
    const masterRes = await downloadAndMergeMaster(
        config,
        { allowPlaintext: options?.allowPlaintext, forceApplySettings: Boolean(options?.resetCursor) },
        deps
    );
    if (masterRes.status === 'no_master' && accountMissing) {
        return {
            provider: validProvider,
            status: 'no_master',
            includesUsers: false,
            missingPasswordUserCount: 0,
        };
    }

    if (masterRes.status === 'merged') {
        const effectiveWatermark = masterRes.effectiveWatermark || masterRes.timestamp || nowIso;
        await persistSyncWatermarkAfterFullPull(database, {
            lastPullAt: masterRes.timestamp || nowIso,
            lastSync: effectiveWatermark,
            ...(masterRes.masterVersionTag !== undefined ? { masterVersionTag: masterRes.masterVersionTag } : {}),
            masterVersionTimestamp: masterRes.timestamp || nowIso,
        });
    }

    return {
        provider: validProvider,
        status: 'synced',
        includesUsers: !accountMissing,
        missingPasswordUserCount: !accountMissing ? await countUsersMissingPasswordHash(database) : 0,
    };
};

export const deleteInboxFile = async (config: CloudSyncConfig, path: string, deps?: SyncServiceDeps) => {
    const adapter = resolveFileStoreAdapter(config, deps);
    await adapter.deleteFile(path);
};

export const deleteMultipleInboxFiles = async (config: CloudSyncConfig, paths: string[], deps?: SyncServiceDeps) => {
    const adapter = resolveFileStoreAdapter(config, deps);
    if (paths.length === 0) return;
    if (adapter.deleteMany) {
        await adapter.deleteMany(paths);
        return;
    }
    for (const path of paths) {
        try {
            await adapter.deleteFile(path);
        } catch (e) {
            console.warn(`Failed to delete ${path}`, e);
        }
    }
};
