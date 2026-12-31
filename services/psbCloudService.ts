import { PsbCloudProvider } from '../types';
import { obfuscateSecretToCodeArray } from './raporCloudService';
import { buildStandaloneHybridEncryptJsHelper, decryptAnyEnvelope, tryParseE2eeEnvelope } from './e2eeService';

export interface PsbCloudProviderMeta {
    id: PsbCloudProvider;
    name: string;
    shortName: string;
    storageLabel: string;
    attachmentLabel: string;
    endpointLabel: string;
    endpointPlaceholder: string;
    requiresApiKey: boolean;
    supportsApiKey: boolean;
    apiKeyLabel: string;
    apiKeyPlaceholder: string;
    apiKeyHelp: string;
    usesDriveFolder: boolean;
    usesSupabaseBucket: boolean;
    scriptButtonLabel: string;
    scriptBadge: string;
    helperSummary: string;
}

export const getPsbCloudProviderMeta = (
    provider?: PsbCloudProvider | string
): PsbCloudProviderMeta => {
    switch (provider) {
        case 'cloudflare_d1':
            return {
                id: 'cloudflare_d1',
                name: 'Cloudflare D1 + R2',
                shortName: 'CF D1+R2',
                storageLabel: 'Cloudflare D1 SQLite',
                attachmentLabel: 'Cloudflare R2 Bucket (Privat)',
                endpointLabel: 'URL Cloudflare Worker PSB (D1 + R2)',
                endpointPlaceholder: 'https://psb-api.namapondok.workers.dev',
                requiresApiKey: false,
                supportsApiKey: false,
                apiKeyLabel: 'Worker Secret (Gunakan Dual Key: PUBLIC_WRITE_KEY & ADMIN_KEY)',
                apiKeyPlaceholder: '',
                apiKeyHelp: 'Keamanan Worker D1+R2 v2 memakai 2 kunci terpisah: PUBLIC_WRITE_KEY untuk formulir HTML & ADMIN_KEY untuk Admin eSantri Web.',
                usesDriveFolder: false,
                usesSupabaseBucket: false,
                scriptButtonLabel: 'Kode Worker Cloudflare D1 + R2 & Panduan',
                scriptBadge: 'CF Worker D1+R2 v2 (Privat)',
                helperSummary: 'Data teks pendaftar masuk ke tabel SQLite Cloudflare D1; berkas upload (KK/Akta/Foto) disimpan langsung ke Cloudflare R2 Bucket privat.'
            };
        case 'cloudflare_r2':
            return {
                id: 'cloudflare_r2',
                name: 'Cloudflare R2',
                shortName: 'CF R2',
                storageLabel: 'Cloudflare R2 Object Storage',
                attachmentLabel: 'Cloudflare R2 Bucket (Privat)',
                endpointLabel: 'URL Cloudflare Worker R2 PSB',
                endpointPlaceholder: 'https://psb-r2.namapondok.workers.dev',
                requiresApiKey: false,
                supportsApiKey: false,
                apiKeyLabel: 'Worker Secret (Gunakan Dual Key: PUBLIC_WRITE_KEY & ADMIN_KEY)',
                apiKeyPlaceholder: '',
                apiKeyHelp: 'Keamanan Worker R2 v2 memakai 2 kunci terpisah: PUBLIC_WRITE_KEY untuk formulir HTML & ADMIN_KEY untuk Admin eSantri Web.',
                usesDriveFolder: false,
                usesSupabaseBucket: false,
                scriptButtonLabel: 'Kode Worker Cloudflare R2 & Panduan',
                scriptBadge: 'CF Worker R2 v2 (Privat)',
                helperSummary: 'Tanpa database SQL terpisah: data pendaftar & seluruh berkas lampiran disimpan langsung di 1 Bucket Cloudflare R2 privat (Gratis 10 GB/bln).'
            };
        case 'supabase':
            return {
                id: 'supabase',
                name: 'Supabase + Storage',
                shortName: 'Supabase',
                storageLabel: 'Supabase PostgreSQL',
                attachmentLabel: 'Supabase Storage (Privat)',
                endpointLabel: 'URL Project Supabase (atau URL REST /rest/v1/psb_submissions)',
                endpointPlaceholder: 'https://xyzcompany.supabase.co',
                requiresApiKey: true,
                supportsApiKey: true,
                apiKeyLabel: 'Supabase Anon / Publishable Key (Wajib)',
                apiKeyPlaceholder: 'sb_publishable_... atau eyJhbGci...',
                apiKeyHelp: 'Tempel Publishable Key (sb_publishable_...) atau anon key legacy dari Supabase Dashboard > Settings > API. Jangan gunakan secret/service_role key!',
                usesDriveFolder: false,
                usesSupabaseBucket: true,
                scriptButtonLabel: 'SQL Tabel PSB & Storage Bucket Privat Supabase',
                scriptBadge: 'PostgreSQL + Storage Privat v3',
                helperSummary: 'Data pendaftar dikirim publik (hanya INSERT, dilindungi RLS & rate limit) ke psb_submissions; berkas disimpan di bucket privat psb-berkas dan hanya terbaca oleh Admin terdaftar di psb_admins.'
            };
        case 'gas':
        default:
            return {
                id: 'gas',
                name: 'Google Apps Script + Drive',
                shortName: 'GAS + Drive',
                storageLabel: 'Google Sheet',
                attachmentLabel: 'Google Drive Folder',
                endpointLabel: 'URL Google Apps Script (Web App /exec)',
                endpointPlaceholder: 'https://script.google.com/macros/s/.../exec',
                requiresApiKey: false,
                supportsApiKey: false,
                apiKeyLabel: 'API Key',
                apiKeyPlaceholder: '',
                apiKeyHelp: '',
                usesDriveFolder: true,
                usesSupabaseBucket: false,
                scriptButtonLabel: 'Kode Script GAS (Code.gs v4) & Panduan Drive',
                scriptBadge: 'v4 Smart Multi-Sheet & GDrive',
                helperSummary: '1 link GAS yang sama bisa dipakai lintas tahun: tab Google Sheets & folder Google Drive otomatis terpisah per tahun ajaran, dan penarikan data memfilter tahun ajaran aktif.'
            };
    }
};

export const buildPsbYearScopedSheetName = (
    baseSheetName: string,
    tahunAjaran?: string
): string => {
    const cleanBase = String(baseSheetName || 'Pendaftar Baru')
        .replace(/[:\\/?*[\]]+/g, '-')
        .replace(/\s+/g, ' ')
        .trim() || 'Pendaftar Baru';
    const rawTa = String(tahunAjaran || '').trim();
    if (!rawTa) {
        return cleanBase.slice(0, 95);
    }
    const taSlash = rawTa.replace(/\s+/g, '');
    const taDash = taSlash.replace(/[:\\/?*[\]]+/g, '-');
    const baseLower = cleanBase.toLowerCase();
    if (
        (taDash && baseLower.includes(taDash.toLowerCase())) ||
        (taSlash && baseLower.includes(taSlash.toLowerCase()))
    ) {
        return cleanBase.slice(0, 95);
    }
    const suffix = ` (${taDash})`;
    const maxBaseLen = Math.max(10, 95 - suffix.length);
    return `${cleanBase.slice(0, maxBaseLen).trim()}${suffix}`.slice(0, 95);
};

export const isPsbCloudEndpointValid = (
    rawUrl: string,
    provider: PsbCloudProvider = 'gas'
): boolean => {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed) return false;
    if (provider === 'gas') {
        return /^https:\/\/script\.google\.com\/(?:a\/(?:macros\/[^/\s]+\/|[^/\s]+\/macros\/)|macros\/)s\/[^/\s]+\/exec(?:\?.*)?$/i.test(trimmed);
    }
    return /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed);
};

export const extractPsbSupabaseBaseUrl = (rawUrl: string): string => {
    const clean = (rawUrl || '').trim().replace(/\/+$/, '');
    if (!clean) return '';
    return clean
        .replace(/\/rest\/v1\/.*$/i, '')
        .replace(/\/storage\/v1\/.*$/i, '')
        .replace(/\/+$/, '');
};

export const normalizePsbCloudEndpoint = (
    rawUrl: string,
    provider: PsbCloudProvider = 'gas'
): string => {
    const clean = (rawUrl || '').trim();
    if (!clean) return '';
    if (provider === 'supabase') {
        const noSlash = clean.replace(/\/+$/, '');
        if (/\/rest\/v1\//i.test(noSlash)) return noSlash;
        return `${extractPsbSupabaseBaseUrl(noSlash)}/rest/v1/psb_submissions`;
    }
    return clean;
};

export const isSupabaseJwtToken = (token?: string): boolean => {
    const clean = (token || '').trim();
    return Boolean(clean && clean.startsWith('eyJ') && !clean.startsWith('sb_'));
};

export const isSupabaseSecretKey = (key?: string): boolean => {
    const clean = (key || '').trim();
    return clean.startsWith('sb_secret_');
};

export const buildSupabaseHeaders = (
    apiKey?: string,
    bearerToken?: string,
    extra?: Record<string, string>
): Record<string, string> => {
    const key = (apiKey || '').trim();
    const bearer = (bearerToken || '').trim();
    const headers: Record<string, string> = { ...(extra || {}) };
    if (key) {
        headers['apikey'] = key;
    }
    // Authorization: Bearer HANYA dikirim bila nilainya JWT (diawali eyJ).
    // Jangan pernah mengirim sb_publishable_ atau sb_secret_ sebagai Bearer.
    if (isSupabaseJwtToken(bearer)) {
        headers['Authorization'] = `Bearer ${bearer}`;
    } else if (!bearer && isSupabaseJwtToken(key)) {
        headers['Authorization'] = `Bearer ${key}`;
    }
    return headers;
};

export const buildWorkerHeaders = (apiKey?: string, contentType?: string): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (contentType) headers['Content-Type'] = contentType;
    const key = (apiKey || '').trim();
    if (key) {
        headers['X-API-Key'] = key;
        headers['Authorization'] = `Bearer ${key}`;
    }
    return headers;
};

export const buildWorkerPublicHeaders = (publicKey?: string, contentType?: string): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (contentType) headers['Content-Type'] = contentType;
    const key = (publicKey || '').trim();
    if (key) {
        headers['X-Public-Key'] = key;
        headers['X-API-Key'] = key;
        headers['Authorization'] = `Bearer ${key}`;
    }
    return headers;
};

export const buildWorkerAdminHeaders = (adminKey?: string, contentType?: string): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (contentType) headers['Content-Type'] = contentType;
    const key = (adminKey || '').trim();
    if (key) {
        headers['X-Admin-Key'] = key;
        headers['X-API-Key'] = key;
        headers['Authorization'] = `Bearer ${key}`;
    }
    return headers;
};

/**
 * Menormalkan berbagai bentuk baris respons (GAS array, CF D1 rows, CF R2 records, Supabase rows with data_json)
 * menjadi objek flat siap diproses oleh importer di PsbRekap.
 */
export const normalizePsbCloudRows = (rawJson: any): any[] => {
    const rawList = Array.isArray(rawJson)
        ? rawJson
        : rawJson && Array.isArray(rawJson.records)
        ? rawJson.records
        : rawJson && Array.isArray(rawJson.data)
        ? rawJson.data
        : [];

    const out: any[] = [];
    for (const row of rawList) {
        if (!row || typeof row !== 'object') continue;
        // Lewati chunk portal config lama jika masih tersisa di Sheet lama
        if (row.partCount !== undefined && row.payloadPart1 !== undefined && !row.namaLengkap && !row.data_json) {
            continue;
        }

        const unpacked: Record<string, any> = { ...row };
        const nestedSources = [row.data_json, row.rawJson];
        for (const src of nestedSources) {
            if (!src) continue;
            try {
                const parsed = typeof src === 'string' ? JSON.parse(src) : src;
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    Object.keys(parsed).forEach((k) => {
                        if (unpacked[k] === undefined || unpacked[k] === '') {
                            unpacked[k] = parsed[k];
                        }
                    });
                }
            } catch {
                // Abaikan JSON nested korup
            }
        }
        delete unpacked.data_json;
        delete unpacked.rawJson;

        if (!unpacked.tanggalDaftar && (row.created_at || row.Timestamp || row.submitted_at)) {
            unpacked.tanggalDaftar = row.created_at || row.Timestamp || row.submitted_at;
        }
        if (!unpacked.tahunAjaranAktif && row.tahun_ajaran) {
            unpacked.tahunAjaranAktif = row.tahun_ajaran;
        }
        if (!unpacked.jenjangId && row.jenjang_id) {
            unpacked.jenjangId = row.jenjang_id;
        }
        if (!unpacked.namaLengkap && row.nama_lengkap) {
            unpacked.namaLengkap = row.nama_lengkap;
        }
        if (!unpacked.sheetName && row.sheet_name) {
            unpacked.sheetName = row.sheet_name;
        }

        out.push(unpacked);
    }
    return out;
};

export interface PsbCloudDecryptReport {
    rows: any[];
    failedCount: number;
    failedReasons: string[];
    rejectedPlaintextRows: any[];
    rejectedPlaintextCount: number;
}

export const decryptPsbCloudRowsWithReport = async (
    rows: any[],
    activeKeyId?: string | null,
    options?: { requireEncrypted?: boolean; allowPlaintext?: boolean }
): Promise<PsbCloudDecryptReport> => {
    const result: any[] = [];
    const failedReasons: string[] = [];
    const rejectedPlaintextRows: any[] = [];
    let encryptedCount = 0;
    let lockedActiveError: Error | null = null;
    let firstLockedError: Error | null = null;
    const requireEncrypted = Boolean(options?.requireEncrypted && !options?.allowPlaintext);

    for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const envBio = tryParseE2eeEnvelope(row.__e2ee_bio);
        let envCustomBio: ReturnType<typeof tryParseE2eeEnvelope> = null;
        let parsedCustomObj: Record<string, any> | null = null;
        if (!envBio && typeof row.customData === 'string' && row.customData.includes('__e2ee_bio')) {
            try {
                const parsedCustom = JSON.parse(row.customData);
                if (parsedCustom && typeof parsedCustom === 'object') {
                    envCustomBio = tryParseE2eeEnvelope(parsedCustom.__e2ee_bio);
                    if (envCustomBio) parsedCustomObj = parsedCustom;
                }
            } catch {
                // abaikan customData non-JSON
            }
        }
        const envRow = tryParseE2eeEnvelope(row);
        const env = envBio || envCustomBio || envRow;
        if (!env) {
            if (requireEncrypted) {
                rejectedPlaintextRows.push(row);
            } else {
                result.push(row);
            }
            continue;
        }
        encryptedCount++;
        try {
            if (envBio) {
                const plainBio = await decryptAnyEnvelope<Record<string, any>>(envBio, { expectedContext: 'psb' });
                const merged = { ...row, ...plainBio };
                delete merged.__e2ee_bio;
                result.push(merged);
            } else if (envCustomBio && parsedCustomObj) {
                const plainBio = await decryptAnyEnvelope<Record<string, any>>(envCustomBio, { expectedContext: 'psb' });
                const { __e2ee_bio: _drop, ...restCustom } = parsedCustomObj;
                const merged = {
                    ...row,
                    ...plainBio,
                    customData: JSON.stringify(restCustom),
                };
                result.push(merged);
            } else if (envRow) {
                const plainRow = await decryptAnyEnvelope<Record<string, any>>(
                    envRow,
                    envRow.mode === 'hybrid_rsa' ? { expectedContext: 'psb' } : undefined
                );
                result.push(plainRow);
            }
        } catch (err: any) {
            const msg = String(err?.message || 'Gagal mendekripsi data PSB.');
            if (msg.includes('E2EE_LOCKED')) {
                if (!firstLockedError) firstLockedError = err instanceof Error ? err : new Error(msg);
                if (activeKeyId && env.kid === activeKeyId && !lockedActiveError) {
                    lockedActiveError = err instanceof Error ? err : new Error(msg);
                }
            }
            failedReasons.push(`${row.namaLengkap || row.id || 'Baris PSB'} (${env.kid || '-'}): ${msg}`);
        }
    }

    if (lockedActiveError) {
        throw lockedActiveError;
    }
    if (encryptedCount > 0 && failedReasons.length === encryptedCount && result.length === 0 && firstLockedError) {
        throw firstLockedError;
    }

    return {
        rows: result,
        failedCount: failedReasons.length,
        failedReasons,
        rejectedPlaintextRows,
        rejectedPlaintextCount: rejectedPlaintextRows.length,
    };
};

export const decryptPsbCloudRows = async (
    rows: any[],
    activeKeyId?: string | null,
    options?: { requireEncrypted?: boolean; allowPlaintext?: boolean }
): Promise<any[]> => {
    const report = await decryptPsbCloudRowsWithReport(rows, activeKeyId, options);
    return report.rows;
};

export const CURRENT_PSB_GAS_SCRIPT_VERSION = 4;

const KEY_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

const generateRandomKeyString = (length: number): string => {
    const cryptoObj = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
        const bytes = new Uint8Array(length * 2);
        cryptoObj.getRandomValues(bytes);
        let out = '';
        for (let i = 0; i < bytes.length && out.length < length; i++) {
            out += KEY_CHARSET[bytes[i] % KEY_CHARSET.length];
        }
        return out.slice(0, length);
    }
    let fallback = '';
    while (fallback.length < length) {
        fallback += KEY_CHARSET[Math.floor(Math.random() * KEY_CHARSET.length)];
    }
    return fallback.slice(0, length);
};

export const generatePsbPublicKey = (): string => `pub_${generateRandomKeyString(24)}`;

export const generatePsbAdminKey = (publicKeyToAvoid?: string): string => {
    const avoid = (publicKeyToAvoid || '').trim();
    for (let i = 0; i < 5; i++) {
        const candidate = `adm_${generateRandomKeyString(36)}`; // total 40 chars (>= 32)
        if (candidate !== avoid && candidate.length >= 32) {
            return candidate;
        }
    }
    return `adm_${generateRandomKeyString(40)}`;
};

export interface PsbGasProbeResult {
    isLegacyGas: boolean;
    scriptVersion: number | null;
    probedAt: number;
    service?: string;
    versionErrorMessage?: string;
}

const psbGasProbeCache = new Map<string, PsbGasProbeResult>();

export const clearPsbGasProbeCache = (endpointUrl?: string): void => {
    if (!endpointUrl) {
        psbGasProbeCache.clear();
        return;
    }
    psbGasProbeCache.delete(endpointUrl.trim());
};

const isNetworkFetchError = (err: unknown): boolean => {
    const msg = String((err as any)?.message || '').toLowerCase();
    const name = String((err as any)?.name || '');
    return (
        name === 'TypeError' &&
        (msg.includes('failed to fetch') ||
            msg.includes('networkerror') ||
            msg.includes('load failed') ||
            msg.includes('fetch'))
    ) || msg.includes('failed to fetch') || msg.includes('networkerror');
};

export const PSB_CLOUD_FETCH_TIMEOUT_MS = 30_000;

const fetchWithCloudTimeout = async (
    url: string,
    init?: RequestInit,
    timeoutMs: number = PSB_CLOUD_FETCH_TIMEOUT_MS
): Promise<Response> => {
    const canAbort = typeof AbortController !== 'undefined' && timeoutMs > 0;
    if (!canAbort || init?.signal) {
        return fetch(url, init);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...(init || {}), signal: controller.signal });
    } catch (err: any) {
        if (err?.name === 'AbortError') {
            const timeoutErr = new Error(
                `Permintaan ke server Cloud PSB melebihi batas waktu (${Math.round(timeoutMs / 1000)} detik). Periksa koneksi internet dan coba lagi.`
            );
            (timeoutErr as any).isTimeout = true;
            throw timeoutErr;
        }
        throw err;
    } finally {
        clearTimeout(timer);
    }
};

const formatGasNetworkError = (stage: 'probe' | 'post' | 'get'): Error => {
    const stageLabel =
        stage === 'probe'
            ? 'pemeriksaan versi (?action=version)'
            : stage === 'post'
            ? 'verifikasi ADMIN_KEY (POST list)'
            : 'pengambilan data GET';
    return new Error(
        `Tidak dapat menghubungi Google Apps Script pada tahap ${stageLabel} (diblokir CORS / jaringan).\n` +
            `Pastikan di editor Apps Script:\n` +
            `1) Web App sudah di-deploy dengan "Execute as: Me" dan "Who has access: Anyone (Siapa saja)" (bukan "Only myself").\n` +
            `2) URL yang ditempel adalah URL Web App (/exec) aktif.\n` +
            `3) Browser/ekstensi privasi (misal Brave Shields / AdBlock) tidak memblokir redirect ke script.googleusercontent.com.`
    );
};

const detectHtmlGasError = (rawText: string, contentType?: string | null): string | null => {
    const trimmed = String(rawText || '').trim();
    const ct = String(contentType || '').toLowerCase();
    const looksHtml =
        ct.includes('text/html') ||
        /^<!doctype\s+html/i.test(trimmed) ||
        /^<html[\s>]/i.test(trimmed);
    if (!looksHtml) return null;

    if (/accounts\.google\.com|ServiceLogin|Sign in|Masuk\s*-\s*Akun Google/i.test(trimmed)) {
        return (
            'Google Apps Script mengarahkan ke halaman login Google. ' +
            'Pastikan Web App di-deploy dengan "Who has access: Anyone (Siapa saja)".'
        );
    }
    if (/Authorization is required|izin diperlukan|perlu otorisasi/i.test(trimmed)) {
        return (
            'Script Google Apps Script belum diotorisasi. Buka editor Apps Script lalu klik Run > makeExistingFilesPrivate ' +
            'atau Deploy ulang untuk menyetujui izin akses.'
        );
    }
    if (/Script function not found:\s*doGet/i.test(trimmed)) {
        return (
            'Fungsi doGet tidak ditemukan pada deployment GAS di URL ini. ' +
            'Salin ulang seluruh kode script lalu Deploy > Manage deployments > Edit > Version: New version.'
        );
    }
    return (
        'Server Google Apps Script mengembalikan halaman HTML, bukan JSON. ' +
        'Periksa URL /exec, izin akses "Anyone (Siapa saja)", dan pastikan deployment memakai Version: New version.'
    );
};

export const probePsbGasVersion = async (endpointUrl: string): Promise<PsbGasProbeResult> => {
    const cleanUrl = (endpointUrl || '').trim();
    const cached = psbGasProbeCache.get(cleanUrl);
    if (cached) {
        return cached;
    }

    const probeUrl = new URL(cleanUrl);
    probeUrl.searchParams.set('action', 'version');

    let res: Response;
    try {
        res = await fetchWithCloudTimeout(probeUrl.toString(), { method: 'GET' });
    } catch (err) {
        if (isNetworkFetchError(err)) {
            throw formatGasNetworkError('probe');
        }
        throw err;
    }

    if (!res.ok) {
        throw new Error(`Gagal menghubungi Google Apps Script (HTTP ${res.status}).`);
    }

    const rawText = await res.text();
    const contentType = res.headers?.get ? res.headers.get('content-type') : '';

    let parsed: any = null;
    try {
        parsed = JSON.parse(rawText);
    } catch {
        const htmlErr = detectHtmlGasError(rawText, contentType);
        if (htmlErr) {
            throw new Error(htmlErr);
        }
        const result: PsbGasProbeResult = { isLegacyGas: true, scriptVersion: null, probedAt: Date.now() };
        psbGasProbeCache.set(cleanUrl, result);
        return result;
    }

    if (
        !Array.isArray(parsed) &&
        parsed &&
        typeof parsed === 'object' &&
        typeof parsed.scriptVersion === 'number' &&
        parsed.scriptVersion >= CURRENT_PSB_GAS_SCRIPT_VERSION
    ) {
        const result: PsbGasProbeResult = {
            isLegacyGas: false,
            scriptVersion: parsed.scriptVersion,
            probedAt: Date.now(),
            service: typeof parsed.service === 'string' ? parsed.service : undefined,
        };
        psbGasProbeCache.set(cleanUrl, result);
        return result;
    }

    const versionErrorMessage =
        !Array.isArray(parsed) &&
        parsed &&
        typeof parsed === 'object' &&
        (parsed.success === false || parsed.result === 'error')
            ? String(parsed.message || parsed.error || '').trim() || undefined
            : undefined;

    const legacyResult: PsbGasProbeResult = {
        isLegacyGas: true,
        scriptVersion: !Array.isArray(parsed) && parsed && typeof parsed.scriptVersion === 'number' ? parsed.scriptVersion : null,
        probedAt: Date.now(),
        versionErrorMessage,
    };
    psbGasProbeCache.set(cleanUrl, legacyResult);
    return legacyResult;
};

export const CURRENT_PSB_WORKER_SCRIPT_VERSION = 2;

export interface PsbWorkerProbeResult {
    isLegacyWorker: boolean;
    scriptVersion: number | null;
    probedAt: number;
    service?: string;
    versionErrorMessage?: string;
}

const psbWorkerProbeCache = new Map<string, PsbWorkerProbeResult>();

export const clearPsbWorkerProbeCache = (endpointUrl?: string): void => {
    if (!endpointUrl) {
        psbWorkerProbeCache.clear();
        return;
    }
    const clean = endpointUrl.trim().replace(/\/+$/, '');
    psbWorkerProbeCache.delete(endpointUrl.trim());
    psbWorkerProbeCache.delete(clean);
};

export const probePsbWorkerVersion = async (endpointUrl: string): Promise<PsbWorkerProbeResult> => {
    const cleanUrl = (endpointUrl || '').trim().replace(/\/+$/, '');
    if (!cleanUrl) {
        throw new Error('URL Cloudflare Worker PSB belum diisi.');
    }
    const cached = psbWorkerProbeCache.get(cleanUrl);
    if (cached) {
        return cached;
    }

    const probeUrl = new URL(cleanUrl);
    probeUrl.searchParams.set('action', 'version');

    const res = await fetchWithCloudTimeout(probeUrl.toString(), { method: 'GET' });
    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const legacyRes: PsbWorkerProbeResult = {
            isLegacyWorker: true,
            scriptVersion: null,
            probedAt: Date.now(),
            versionErrorMessage: `HTTP ${res.status}${errText ? ': ' + errText.slice(0, 120) : ''}`,
        };
        psbWorkerProbeCache.set(cleanUrl, legacyRes);
        return legacyRes;
    }

    const rawText = await res.text().catch(() => '');
    let parsed: any = null;
    try {
        parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
        parsed = null;
    }

    if (
        !Array.isArray(parsed) &&
        parsed &&
        typeof parsed === 'object' &&
        typeof parsed.scriptVersion === 'number' &&
        parsed.scriptVersion >= CURRENT_PSB_WORKER_SCRIPT_VERSION
    ) {
        const result: PsbWorkerProbeResult = {
            isLegacyWorker: false,
            scriptVersion: parsed.scriptVersion,
            probedAt: Date.now(),
            service: typeof parsed.service === 'string' ? parsed.service : undefined,
        };
        psbWorkerProbeCache.set(cleanUrl, result);
        return result;
    }

    const legacyResult: PsbWorkerProbeResult = {
        isLegacyWorker: true,
        scriptVersion: !Array.isArray(parsed) && parsed && typeof parsed.scriptVersion === 'number' ? parsed.scriptVersion : null,
        probedAt: Date.now(),
    };
    psbWorkerProbeCache.set(cleanUrl, legacyResult);
    return legacyResult;
};

export const CURRENT_PSB_SUPABASE_SCHEMA_VERSION = 3;

export interface PsbSupabaseProbeResult {
    isLegacySchema: boolean;
    schemaVersion: number | null;
    probedAt: number;
    service?: string;
}

export interface PsbSupabaseAdminSession {
    baseUrl: string;
    email: string;
    accessToken: string;
    refreshToken: string;
    expiresAt: number; // unix ms
}

const SB_SESSION_STORAGE_KEY = 'esantri_psb_sb_admin_session_v1';
const psbSupabaseProbeCache = new Map<string, PsbSupabaseProbeResult>();
const psbSupabaseAdminSessions = new Map<string, PsbSupabaseAdminSession>();

const readSessionStorageJson = (): Record<string, PsbSupabaseAdminSession> => {
    try {
        if (typeof globalThis === 'undefined' || !(globalThis as any).sessionStorage) return {};
        const raw = (globalThis as any).sessionStorage.getItem(SB_SESSION_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

const writeSessionStorageJson = (mapObj: Record<string, PsbSupabaseAdminSession>): void => {
    try {
        if (typeof globalThis === 'undefined' || !(globalThis as any).sessionStorage) return;
        const keys = Object.keys(mapObj);
        if (keys.length === 0) {
            (globalThis as any).sessionStorage.removeItem(SB_SESSION_STORAGE_KEY);
        } else {
            (globalThis as any).sessionStorage.setItem(SB_SESSION_STORAGE_KEY, JSON.stringify(mapObj));
        }
    } catch {
        // abaikan bila sessionStorage tidak tersedia (SSR/test)
    }
};

const emitSupabaseSessionChanged = (): void => {
    try {
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('esantri:psb-supabase-session-changed'));
        }
    } catch {
        // abaikan
    }
};

export const clearPsbSupabaseProbeCache = (endpointUrl?: string): void => {
    if (!endpointUrl) {
        psbSupabaseProbeCache.clear();
        return;
    }
    const base = extractPsbSupabaseBaseUrl(endpointUrl);
    if (base) psbSupabaseProbeCache.delete(base);
    psbSupabaseProbeCache.delete(endpointUrl.trim());
};

export const getPsbSupabaseAdminSession = (endpointUrl?: string): PsbSupabaseAdminSession | null => {
    const base = extractPsbSupabaseBaseUrl(endpointUrl || '');
    if (!base) return null;
    const inMem = psbSupabaseAdminSessions.get(base);
    if (inMem) return inMem;
    const stored = readSessionStorageJson()[base];
    if (stored && stored.accessToken) {
        psbSupabaseAdminSessions.set(base, stored);
        return stored;
    }
    return null;
};

const savePsbSupabaseAdminSession = (session: PsbSupabaseAdminSession): void => {
    psbSupabaseAdminSessions.set(session.baseUrl, session);
    const stored = readSessionStorageJson();
    stored[session.baseUrl] = session;
    writeSessionStorageJson(stored);
    emitSupabaseSessionChanged();
};

export const clearPsbSupabaseAdminSession = (endpointUrl?: string): void => {
    if (!endpointUrl) {
        psbSupabaseAdminSessions.clear();
        writeSessionStorageJson({});
        emitSupabaseSessionChanged();
        return;
    }
    const base = extractPsbSupabaseBaseUrl(endpointUrl);
    if (base) {
        psbSupabaseAdminSessions.delete(base);
        const stored = readSessionStorageJson();
        delete stored[base];
        writeSessionStorageJson(stored);
    }
    emitSupabaseSessionChanged();
};

export const verifyPsbSupabaseAdminSession = async (
    endpointUrl: string,
    apiKey: string,
    bearerToken: string
): Promise<'admin' | 'not_admin' | 'unsupported'> => {
    const base = extractPsbSupabaseBaseUrl(endpointUrl);
    if (!base || !isSupabaseJwtToken(bearerToken)) return 'unsupported';

    const res = await fetchWithCloudTimeout(`${base}/rest/v1/rpc/psb_is_admin_session`, {
        method: 'POST',
        headers: buildSupabaseHeaders(apiKey, bearerToken, { 'Content-Type': 'application/json' }),
        body: '{}',
    });

    if (res.status === 404) {
        return 'unsupported';
    }

    const rawText = await res.text().catch(() => '');
    let parsed: any = null;
    try {
        parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
        parsed = null;
    }

    if (!res.ok) {
        const errCode = String(parsed?.code || '');
        if (errCode === 'PGRST202' || /could not find the function/i.test(rawText)) {
            return 'unsupported';
        }
        throw new Error(`Gagal memeriksa status admin Supabase (HTTP ${res.status})${rawText ? ': ' + rawText.slice(0, 120) : ''}`);
    }

    if (parsed === false) return 'not_admin';
    if (parsed === true) return 'admin';
    return 'unsupported';
};

export const signInPsbSupabaseAdmin = async (params: {
    endpointUrl: string;
    apiKey: string;
    email: string;
    password: string;
}): Promise<PsbSupabaseAdminSession> => {
    const base = extractPsbSupabaseBaseUrl(params.endpointUrl);
    const apiKey = (params.apiKey || '').trim();
    const email = (params.email || '').trim();
    const password = params.password || '';
    if (!base) throw new Error('URL Project Supabase belum diisi.');
    if (!apiKey) throw new Error('Supabase Anon / Publishable Key wajib diisi.');
    if (isSupabaseSecretKey(apiKey)) {
        throw new Error('Dilarang memasukkan sb_secret_ key di aplikasi! Gunakan Anon / Publishable Key.');
    }
    if (!email || !password) throw new Error('Email dan kata sandi Admin Supabase wajib diisi.');

    const res = await fetchWithCloudTimeout(`${base}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: buildSupabaseHeaders(apiKey, undefined, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ email, password }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || !isSupabaseJwtToken(body.access_token)) {
        const msg = body?.error_description || body?.msg || body?.message || body?.error || `HTTP ${res.status}`;
        throw new Error(`Login Admin Supabase gagal: ${msg}`);
    }

    const accessToken = String(body.access_token).trim();
    const adminCheck = await verifyPsbSupabaseAdminSession(base, apiKey, accessToken);
    if (adminCheck === 'not_admin') {
        clearPsbSupabaseAdminSession(base);
        throw new Error(
            'Akun ini belum terdaftar sebagai admin PSB di Supabase. Jalankan perintah INSERT ke psb_admins (lihat panduan).'
        );
    }

    const expiresInSec = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600;
    const session: PsbSupabaseAdminSession = {
        baseUrl: base,
        email: String(body?.user?.email || email),
        accessToken,
        refreshToken: String(body.refresh_token || '').trim(),
        expiresAt: Date.now() + expiresInSec * 1000,
    };
    savePsbSupabaseAdminSession(session);
    clearPsbSupabaseProbeCache(base);
    return session;
};

export const signOutPsbSupabaseAdmin = async (endpointUrl: string, apiKey?: string): Promise<void> => {
    const base = extractPsbSupabaseBaseUrl(endpointUrl);
    const current = getPsbSupabaseAdminSession(base);
    if (base && apiKey && current?.accessToken) {
        try {
            await fetchWithCloudTimeout(`${base}/auth/v1/logout`, {
                method: 'POST',
                headers: buildSupabaseHeaders(apiKey, current.accessToken, { 'Content-Type': 'application/json' }),
            });
        } catch {
            // abaikan kegagalan logout remote
        }
    }
    clearPsbSupabaseAdminSession(base);
    clearPsbSupabaseProbeCache(base);
};

export const ensureValidPsbSupabaseAdminToken = async (
    endpointUrl: string,
    apiKey: string
): Promise<string | null> => {
    const base = extractPsbSupabaseBaseUrl(endpointUrl);
    if (!base) return null;
    const session = getPsbSupabaseAdminSession(base);
    if (!session) return null;

    if (isSupabaseJwtToken(session.accessToken) && session.expiresAt > Date.now() + 30_000) {
        return session.accessToken;
    }

    if (!session.refreshToken) {
        clearPsbSupabaseAdminSession(base);
        return null;
    }

    try {
        const res = await fetchWithCloudTimeout(`${base}/auth/v1/token?grant_type=refresh_token`, {
            method: 'POST',
            headers: buildSupabaseHeaders(apiKey, undefined, { 'Content-Type': 'application/json' }),
            body: JSON.stringify({ refresh_token: session.refreshToken }),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok || !body || !isSupabaseJwtToken(body.access_token)) {
            clearPsbSupabaseAdminSession(base);
            return null;
        }
        const expiresInSec = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600;
        const refreshed: PsbSupabaseAdminSession = {
            baseUrl: base,
            email: String(body?.user?.email || session.email),
            accessToken: String(body.access_token).trim(),
            refreshToken: String(body.refresh_token || session.refreshToken).trim(),
            expiresAt: Date.now() + expiresInSec * 1000,
        };
        savePsbSupabaseAdminSession(refreshed);
        return refreshed.accessToken;
    } catch {
        return null;
    }
};

export const probePsbSupabaseSchema = async (
    endpointUrl: string,
    apiKey: string,
    bearerToken?: string
): Promise<PsbSupabaseProbeResult> => {
    const base = extractPsbSupabaseBaseUrl(endpointUrl);
    if (!base) {
        throw new Error('URL Project Supabase belum valid.');
    }
    const cached = psbSupabaseProbeCache.get(base);
    if (cached) return cached;

    const res = await fetchWithCloudTimeout(`${base}/rest/v1/rpc/psb_schema_version`, {
        method: 'POST',
        headers: buildSupabaseHeaders(apiKey, bearerToken, { 'Content-Type': 'application/json' }),
        body: '{}',
    });

    if (res.status === 404) {
        const legacyRes: PsbSupabaseProbeResult = {
            isLegacySchema: true,
            schemaVersion: null,
            probedAt: Date.now(),
        };
        psbSupabaseProbeCache.set(base, legacyRes);
        return legacyRes;
    }

    const rawText = await res.text().catch(() => '');
    let parsed: any = null;
    try {
        parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
        parsed = null;
    }

    if (!res.ok) {
        const errCode = String(parsed?.code || '');
        if (errCode === 'PGRST202' || /could not find the function/i.test(rawText)) {
            const legacyRes: PsbSupabaseProbeResult = {
                isLegacySchema: true,
                schemaVersion: null,
                probedAt: Date.now(),
            };
            psbSupabaseProbeCache.set(base, legacyRes);
            return legacyRes;
        }
        throw new Error(`Gagal memeriksa versi skema Supabase (HTTP ${res.status})${rawText ? ': ' + rawText.slice(0, 120) : ''}`);
    }

    const versionNum =
        parsed && typeof parsed === 'object' && typeof parsed.schemaVersion === 'number'
            ? parsed.schemaVersion
            : null;
    const result: PsbSupabaseProbeResult = {
        isLegacySchema: versionNum === null || versionNum < CURRENT_PSB_SUPABASE_SCHEMA_VERSION,
        schemaVersion: versionNum,
        probedAt: Date.now(),
        service: parsed && typeof parsed.service === 'string' ? parsed.service : undefined,
    };
    psbSupabaseProbeCache.set(base, result);
    return result;
};

export interface PsbCloudConnectionParams {
    endpointUrl: string;
    backendProvider?: PsbCloudProvider;
    apiKey?: string;
    publicKey?: string;
    adminKey?: string;
    includeDiagnostics?: boolean;
}

export interface PsbGasDiagnostics {
    hasPublicKey?: boolean;
    hasPublicWriteKey?: boolean;
    hasAdminKey?: boolean;
    keysEqual?: boolean;
    hasSpreadsheet?: boolean;
    hasDriveFolder?: boolean;
    driveFolderAccessible?: boolean | null;
    hasDbBinding?: boolean;
    hasR2Binding?: boolean;
    hasRateLimiter?: boolean;
}

export interface PsbCloudFetchResult {
    rows: any[];
    isLegacyGas: boolean;
    isLegacyWorker?: boolean;
    isLegacySchema?: boolean;
    scriptVersion: number | null;
    diagnostics?: PsbGasDiagnostics;
}

export const fetchPsbFromCloudWithMeta = async (
    params: PsbCloudConnectionParams
): Promise<PsbCloudFetchResult> => {
    const provider: PsbCloudProvider = params.backendProvider || 'gas';
    const baseUrl = normalizePsbCloudEndpoint(params.endpointUrl, provider);
    if (!baseUrl) {
        throw new Error('URL Endpoint Cloud PSB belum diisi.');
    }

    if (provider === 'supabase') {
        const apiKey = (params.apiKey || '').trim();
        if (!apiKey) {
            throw new Error('Supabase Anon / Publishable Key wajib diisi.');
        }
        if (isSupabaseSecretKey(apiKey)) {
            throw new Error('Kunci sb_secret_ tidak boleh dipakai di aplikasi klien. Gunakan Anon / Publishable Key dan Login Admin Supabase.');
        }

        const sbBase = extractPsbSupabaseBaseUrl(baseUrl);
        const explicitJwt = isSupabaseJwtToken(params.adminKey) ? (params.adminKey || '').trim() : null;
        const sessionJwt = explicitJwt || (await ensureValidPsbSupabaseAdminToken(sbBase, apiKey));
        const probe = await probePsbSupabaseSchema(sbBase, apiKey, sessionJwt || undefined);

        if ((!probe.isLegacySchema || (probe.schemaVersion !== null && probe.schemaVersion >= 2)) && !sessionJwt) {
            throw new Error(
                'Sesi Admin Supabase belum login. Buka Pengaturan Koneksi Cloud PSB lalu masuk dengan Email & Password Admin Supabase terlebih dahulu.'
            );
        }

        if (sessionJwt && probe.schemaVersion !== null && probe.schemaVersion >= CURRENT_PSB_SUPABASE_SCHEMA_VERSION) {
            const adminCheck = await verifyPsbSupabaseAdminSession(sbBase, apiKey, sessionJwt);
            if (adminCheck === 'not_admin') {
                throw new Error(
                    'Akun ini belum terdaftar sebagai admin PSB di Supabase. Jalankan perintah INSERT ke psb_admins (lihat panduan).'
                );
            }
        }

        const sep = baseUrl.includes('?') ? '&' : '?';
        const res = await fetchWithCloudTimeout(`${baseUrl}${sep}select=*&order=created_at.asc`, {
            method: 'GET',
            headers: buildSupabaseHeaders(apiKey, sessionJwt || undefined),
        });
        if (!res.ok) {
            const errTxt = await res.text().catch(() => '');
            if (res.status === 401 || res.status === 403) {
                if (sessionJwt && !explicitJwt) {
                    clearPsbSupabaseAdminSession(sbBase);
                }
                throw new Error(
                    `Akses Supabase ditolak (HTTP ${res.status}). Pastikan Anda sudah Login sebagai Admin Supabase dan akun tersebut aktif.`
                );
            }
            throw new Error(`Gagal mengambil data dari Supabase (HTTP ${res.status})${errTxt ? ': ' + errTxt.slice(0, 140) : ''}`);
        }
        const rawJson = await res.json();
        return {
            rows: normalizePsbCloudRows(rawJson),
            isLegacyGas: false,
            isLegacySchema: probe.isLegacySchema,
            scriptVersion: probe.schemaVersion,
        };
    }

    if (provider === 'gas') {
        const meta = getPsbCloudProviderMeta(provider);
        const probe = await probePsbGasVersion(baseUrl);

        if (!probe.isLegacyGas) {
            const adminKey = (params.adminKey || '').trim();
            if (!adminKey) {
                throw new Error('Kunci Admin GAS (ADMIN_KEY) belum diisi di Pengaturan Koneksi Cloud PSB.');
            }
            const publicKey = (params.publicKey || '').trim();
            if (publicKey && adminKey === publicKey) {
                throw new Error('ADMIN_KEY tidak boleh sama dengan PUBLIC_KEY.');
            }

            let response: Response;
            try {
                response = await fetchWithCloudTimeout(baseUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify({
                        action: 'list',
                        adminKey,
                        ...(params.includeDiagnostics ? { includeDiagnostics: true } : {}),
                    }),
                });
            } catch (err) {
                if (isNetworkFetchError(err)) {
                    throw formatGasNetworkError('post');
                }
                throw err;
            }

            if (!response.ok) {
                throw new Error(`Gagal menghubungi ${meta.name} (HTTP ${response.status}).`);
            }

            const rawPostText = await response.text();
            let parsed: any;
            try {
                parsed = JSON.parse(rawPostText);
            } catch {
                const htmlErr = detectHtmlGasError(rawPostText, response.headers?.get ? response.headers.get('content-type') : '');
                if (htmlErr) {
                    throw new Error(htmlErr);
                }
                throw new Error(`Respons POST ${meta.name} bukan JSON yang valid (${rawPostText.slice(0, 120)}).`);
            }

            if (parsed && (parsed.result === 'error' || parsed.success === false)) {
                if (
                    parsed.errorCode === 'UNAUTHORIZED' ||
                    parsed.errorCode === 'ADMIN_KEY_MISMATCH' ||
                    parsed.errorCode === 'MISSING_ADMIN_KEY' ||
                    parsed.errorCode === 'ADMIN_EQUALS_PUBLIC'
                ) {
                    throw new Error(
                        'Akses ditolak GAS: kredensial ADMIN_KEY tidak valid atau belum siap di Script GAS.\n' +
                            'Pastikan:\n' +
                            '1) ADMIN_KEY dan PUBLIC_KEY di Script GAS terisi dan tidak sama.\n' +
                            '2) Setelah menyalin kode baru ke Code.gs, wajib klik Deploy > Manage deployments > Edit > Version: New version.\n' +
                            '3) Nilai ADMIN_KEY di Apps Script (Code.gs / Script Properties) sama persis dengan kolom ADMIN_KEY di aplikasi.'
                    );
                }
                throw new Error(parsed.error || parsed.message || `Server ${meta.name} menolak akses baca data.`);
            }
            if (Array.isArray(parsed) || (parsed && (Array.isArray(parsed.records) || Array.isArray(parsed.data)))) {
                const diag: PsbGasDiagnostics | undefined =
                    parsed && parsed.diagnostics && typeof parsed.diagnostics === 'object'
                        ? parsed.diagnostics
                        : undefined;
                if (diag && diag.hasSpreadsheet === false) {
                    throw new Error(
                        'Project Google Apps Script di URL ini tidak terikat ke Google Sheets (getActiveSpreadsheet() kosong). ' +
                            'Buka file Google Spreadsheet Anda lalu masuk via Ekstensi > Apps Script, tempel kode script, dan deploy ulang.'
                    );
                }
                return {
                    rows: normalizePsbCloudRows(parsed),
                    isLegacyGas: false,
                    scriptVersion: probe.scriptVersion,
                    diagnostics: diag,
                };
            }
            throw new Error(`Format respons ${meta.name} bukan daftar pendaftar.`);
        }

        // Jalur fallback GET untuk script GAS versi lama (JANGAN kirim POST list ke script lama)
        let response: Response;
        try {
            response = await fetchWithCloudTimeout(baseUrl, { method: 'GET' });
        } catch (err) {
            if (isNetworkFetchError(err)) {
                throw formatGasNetworkError('get');
            }
            throw err;
        }
        if (!response.ok) {
            throw new Error(`Gagal menghubungi ${meta.name} (HTTP ${response.status}).`);
        }

        const rawGetText = await response.text();
        let parsed: any;
        try {
            parsed = JSON.parse(rawGetText);
        } catch {
            const htmlErr = detectHtmlGasError(rawGetText, response.headers?.get ? response.headers.get('content-type') : '');
            if (htmlErr) {
                throw new Error(htmlErr);
            }
            throw new Error(`Respons ${meta.name} bukan JSON valid (${rawGetText.slice(0, 120)}).`);
        }

        // Kompatibilitas dengan script Portal GAS v2 lama jika user mengarahkannya ke endpoint Portal
        if (!Array.isArray(parsed) && parsed && typeof parsed === 'object' && !Array.isArray(parsed.records)) {
            const subUrl = new URL(baseUrl);
            subUrl.searchParams.set('action', 'getPsbSubmissions');
            const legacyKey = (params.publicKey || params.apiKey || '').trim();
            if (legacyKey) {
                subUrl.searchParams.set('apiKey', legacyKey);
            }
            const subRes = await fetchWithCloudTimeout(subUrl.toString(), { method: 'GET' });
            if (subRes.ok) {
                const subText = await subRes.text();
                try {
                    const subParsed = JSON.parse(subText);
                    if (Array.isArray(subParsed) || Array.isArray(subParsed?.records)) {
                        parsed = subParsed;
                    }
                } catch {
                    // abaikan non-JSON dari endpoint lama
                }
            }
        }

        if (Array.isArray(parsed) || (parsed && (Array.isArray(parsed.records) || Array.isArray(parsed.data)))) {
            return {
                rows: normalizePsbCloudRows(parsed),
                isLegacyGas: true,
                scriptVersion: probe.scriptVersion,
            };
        }
        if (parsed && (parsed.result === 'error' || parsed.success === false)) {
            const rawErr = String(parsed.error || parsed.message || probe.versionErrorMessage || '').trim();
            throw new Error(
                `Deployment GAS pada URL ini masih menjalankan script versi lama dan belum mengenali v${CURRENT_PSB_GAS_SCRIPT_VERSION} (${rawErr || 'GET ditolak'}). ` +
                    `Jika Anda sudah menempel script terbaru ke Code.gs, klik Deploy > Manage deployments > Edit (ikon pensil) > pilih Version: "New version" lalu Deploy.`
            );
        }

        throw new Error(
            `Format respons ${meta.name} bukan daftar pendaftar dan belum melaporkan scriptVersion >= ${CURRENT_PSB_GAS_SCRIPT_VERSION}. ` +
                `Pastikan Anda sudah menyalin script terbaru dan melakukan Deploy > Manage deployments > Edit > Version: New version.`
        );
    }

    const meta = getPsbCloudProviderMeta(provider);
    const probe = await probePsbWorkerVersion(baseUrl);

    const supportsDualKeyProtocol = !probe.isLegacyWorker || (probe.scriptVersion !== null && probe.scriptVersion >= 1);

    if (supportsDualKeyProtocol) {
        const adminKey = (params.adminKey || '').trim();
        if (!adminKey) {
            throw new Error(`Kunci Admin Worker (${meta.name} - ADMIN_KEY) belum diisi di Pengaturan Koneksi Cloud PSB.`);
        }
        const publicKey = (params.publicKey || '').trim();
        if (publicKey && adminKey === publicKey) {
            throw new Error('ADMIN_KEY tidak boleh sama dengan PUBLIC_WRITE_KEY.');
        }

        let diagnostics: PsbGasDiagnostics | undefined;
        if (params.includeDiagnostics) {
            const diagUrl = new URL(baseUrl);
            diagUrl.searchParams.set('action', 'diagnose');
            const diagRes = await fetchWithCloudTimeout(diagUrl.toString(), {
                method: 'POST',
                headers: buildWorkerAdminHeaders(adminKey, 'application/json'),
                body: JSON.stringify({ action: 'diagnose' }),
            });
            if (diagRes.status === 401 || diagRes.status === 403) {
                throw new Error(
                    `Akses ditolak ${meta.name} (HTTP ${diagRes.status}): ADMIN_KEY tidak valid atau belum dikonfigurasi di Cloudflare Worker Secrets.`
                );
            }
            if (diagRes.ok) {
                const diagJson = await diagRes.json().catch(() => null);
                if (diagJson && diagJson.diagnostics && typeof diagJson.diagnostics === 'object') {
                    const workerDiag: PsbGasDiagnostics = diagJson.diagnostics;
                    diagnostics = workerDiag;
                    if (provider === 'cloudflare_d1' && workerDiag.hasDbBinding === false) {
                        throw new Error('Binding D1 database ("DB") belum terpasang pada Worker Cloudflare D1 + R2.');
                    }
                    if (provider === 'cloudflare_r2' && workerDiag.hasR2Binding === false) {
                        throw new Error('Binding R2 bucket ("R2_BUCKET") belum terpasang pada Worker Cloudflare R2.');
                    }
                }
            }
        }

        const pageLimit = provider === 'cloudflare_r2' ? 100 : 200;
        const allRawRows: any[] = [];
        let cursor: string | null = null;
        for (let page = 0; page < 200; page++) {
            const pageUrl = new URL(baseUrl);
            pageUrl.searchParams.set('limit', String(pageLimit));
            if (cursor) {
                pageUrl.searchParams.set('cursor', cursor);
            }
            const response = await fetchWithCloudTimeout(pageUrl.toString(), {
                method: 'GET',
                headers: buildWorkerAdminHeaders(adminKey),
            });
            if (response.status === 401 || response.status === 403) {
                throw new Error(
                    `Akses ditolak ${meta.name} (HTTP ${response.status}): periksa kecocokan ADMIN_KEY antara Worker Cloudflare dan aplikasi eSantri.`
                );
            }
            if (!response.ok) {
                const errJson = await response.json().catch(() => null);
                throw new Error(
                    (errJson && (errJson.error || errJson.message)) ||
                        `Gagal menghubungi ${meta.name} (HTTP ${response.status}).`
                );
            }

            const parsed = await response.json();
            if (parsed && parsed.result === 'error') {
                throw new Error(parsed.error || parsed.message || `Server ${meta.name} mengembalikan error.`);
            }
            const pageRows = Array.isArray(parsed)
                ? parsed
                : parsed && Array.isArray(parsed.records)
                ? parsed.records
                : parsed && Array.isArray(parsed.data)
                ? parsed.data
                : null;
            if (!pageRows) {
                throw new Error(`Format respons ${meta.name} bukan daftar pendaftar.`);
            }
            allRawRows.push(...pageRows);

            const nextCursor = parsed && typeof parsed.nextCursor === 'string' && parsed.nextCursor.trim() ? parsed.nextCursor.trim() : null;
            if (parsed && parsed.truncated && nextCursor && nextCursor !== cursor) {
                cursor = nextCursor;
            } else {
                break;
            }
        }

        return {
            rows: normalizePsbCloudRows(allRawRows),
            isLegacyGas: false,
            isLegacyWorker: probe.isLegacyWorker,
            scriptVersion: probe.scriptVersion,
            diagnostics,
        };
    }

    // Fallback untuk Worker Cloudflare versi lama (sebelum hardening v1)
    const legacyKey = (params.apiKey || params.adminKey || '').trim();
    const response = await fetchWithCloudTimeout(baseUrl, { method: 'GET', headers: buildWorkerHeaders(legacyKey) });
    if (!response.ok) {
        throw new Error(`Gagal menghubungi ${meta.name} versi lama (HTTP ${response.status}).`);
    }

    const parsed = await response.json();
    if (Array.isArray(parsed) || (parsed && (Array.isArray(parsed.records) || Array.isArray(parsed.data)))) {
        return {
            rows: normalizePsbCloudRows(parsed),
            isLegacyGas: false,
            isLegacyWorker: true,
            scriptVersion: probe.scriptVersion,
        };
    }
    if (parsed && parsed.result === 'error') {
        throw new Error(parsed.error || parsed.message || `Server ${meta.name} mengembalikan error.`);
    }

    throw new Error(`Format respons ${meta.name} bukan daftar pendaftar.`);
};

export const fetchPsbFromCloudAdapter = async (
    params: PsbCloudConnectionParams
): Promise<any[]> => {
    const res = await fetchPsbFromCloudWithMeta(params);
    return res.rows;
};

export const testPsbCloudConnection = async (
    params: PsbCloudConnectionParams
): Promise<{
    ok: boolean;
    rowCount: number;
    message: string;
    isLegacyGas?: boolean;
    isLegacyWorker?: boolean;
    isLegacySchema?: boolean;
    scriptVersion?: number | null;
}> => {
    const provider: PsbCloudProvider = params.backendProvider || 'gas';
    const cleanUrl = (params.endpointUrl || '').trim();
    if (!cleanUrl) {
        throw new Error('Masukkan URL Endpoint Cloud terlebih dahulu.');
    }
    if (!isPsbCloudEndpointValid(cleanUrl, provider)) {
        if (provider === 'gas') {
            throw new Error('Format URL GAS belum valid. URL Web App harus berakhiran "/exec" (bukan link editor atau /dev).');
        }
        throw new Error('Format URL Endpoint harus diawali https:// yang valid.');
    }
    if (provider === 'supabase') {
        const cleanKey = (params.apiKey || '').trim();
        if (!cleanKey) {
            throw new Error('Masukkan Supabase Anon / Publishable Key terlebih dahulu.');
        }
        if (isSupabaseSecretKey(cleanKey)) {
            throw new Error('Dilarang memakai sb_secret_ key di aplikasi klien. Gunakan Anon / Publishable Key lalu Login Admin Supabase.');
        }
        clearPsbSupabaseProbeCache(cleanUrl);
    }
    if (provider === 'gas') {
        const cleanAdmin = (params.adminKey || '').trim();
        const cleanPub = (params.publicKey || '').trim();
        if (!cleanAdmin) {
            throw new Error('Masukkan Kunci Admin (ADMIN_KEY) terlebih dahulu sebelum menguji koneksi GAS.');
        }
        if (cleanPub && cleanAdmin === cleanPub) {
            throw new Error('ADMIN_KEY tidak boleh sama dengan PUBLIC_KEY.');
        }
        clearPsbGasProbeCache(cleanUrl);
    }
    if (provider === 'cloudflare_d1' || provider === 'cloudflare_r2') {
        const cleanAdmin = (params.adminKey || '').trim();
        const cleanPub = (params.publicKey || '').trim();
        const cleanLegacyApi = (params.apiKey || '').trim();
        if (!cleanAdmin && !cleanLegacyApi) {
            throw new Error('Masukkan Kunci Admin Worker (ADMIN_KEY) terlebih dahulu sebelum menguji koneksi Cloudflare.');
        }
        if (cleanPub && cleanAdmin && cleanAdmin === cleanPub) {
            throw new Error('ADMIN_KEY tidak boleh sama dengan PUBLIC_WRITE_KEY.');
        }
        clearPsbWorkerProbeCache(cleanUrl);
    }

    const res = await fetchPsbFromCloudWithMeta({
        endpointUrl: cleanUrl,
        backendProvider: provider,
        apiKey: params.apiKey,
        publicKey: params.publicKey,
        adminKey: params.adminKey,
        includeDiagnostics: provider === 'gas' || provider === 'cloudflare_d1' || provider === 'cloudflare_r2',
    });

    const meta = getPsbCloudProviderMeta(provider);
    const warnings: string[] = [];
    if (res.isLegacyGas) {
        warnings.push('PERINGATAN: Script GAS masih versi lama (data dapat terbaca lewat GET publik). Segera perbarui script & deploy versi baru.');
    }
    if (res.isLegacyWorker) {
        if (res.scriptVersion !== null && res.scriptVersion !== undefined && res.scriptVersion >= 1) {
            warnings.push(
                `PERINGATAN: Worker ${meta.name} masih v${res.scriptVersion} (belum v${CURRENT_PSB_WORKER_SCRIPT_VERSION}: honeypot belum membalas sukses palsu dan rate limit belum berjalan sebelum parse body). Segera salin kode Worker v${CURRENT_PSB_WORKER_SCRIPT_VERSION} terbaru dan deploy ulang.`
            );
        } else {
            warnings.push(
                `PERINGATAN: Worker ${meta.name} masih versi lama (belum memiliki proteksi Dual Key & bucket privat). Segera salin kode Worker v${CURRENT_PSB_WORKER_SCRIPT_VERSION} terbaru dan deploy ulang.`
            );
        }
    }
    if (res.isLegacySchema) {
        warnings.push(
            'PERINGATAN: Skrip SQL Supabase masih versi lama. Policy admin Supabase Anda belum membatasi akun: siapa pun yang punya akun Supabase di proyek ini dapat membaca data PSB. Jalankan SQL terbaru dan daftarkan admin di psb_admins.'
        );
    }
    if (res.diagnostics) {
        if (res.diagnostics.hasPublicKey === false) {
            warnings.push('Catatan: PUBLIC_KEY belum diset di Script GAS — formulir publik tidak dapat mengirim pendaftar sebelum PUBLIC_KEY diisi.');
        }
        if (res.diagnostics.hasPublicWriteKey === false) {
            warnings.push('Catatan: Secret PUBLIC_WRITE_KEY belum diset di Cloudflare Worker — formulir publik tidak dapat mengirim pendaftar sebelum PUBLIC_WRITE_KEY dipasang.');
        }
        if ((provider === 'cloudflare_d1' || provider === 'cloudflare_r2') && res.diagnostics.hasRateLimiter === false) {
            warnings.push('Catatan opsional: Binding RATE_LIMITER belum dipasang pada Worker ini — tambahkan di Cloudflare Dashboard untuk proteksi anti-spam per IP.');
        }
        if (res.diagnostics.hasDriveFolder && res.diagnostics.driveFolderAccessible === false) {
            warnings.push('Peringatan: Folder Google Drive induk yang dikonfigurasi tidak dapat diakses oleh akun GAS; unggahan akan otomatis masuk ke folder My Drive/berkas-psb-<tahun>.');
        }
    }
    const warningNote = warnings.length > 0 ? ' ' + warnings.join(' ') : '';
    return {
        ok: true,
        rowCount: res.rows.length,
        message: `Terhubung ke ${meta.name}! Terbaca ${res.rows.length} baris data pendaftar.${warningNote}`,
        isLegacyGas: res.isLegacyGas,
        isLegacyWorker: res.isLegacyWorker,
        isLegacySchema: res.isLegacySchema,
        scriptVersion: res.scriptVersion,
    };
};

/* ============================================================================
 * HELPER JS MANDIRI UNTUK FILE HTML FORMULIR PSB OFFLINE/STANDALONE
 * Mendukung upload lampiran ke Google Drive (via GAS), Cloudflare R2, & Supabase Storage
 * ============================================================================ */
export const buildPsbStandaloneCloudHelperJs = (options: {
    provider: PsbCloudProvider;
    endpointObfuscatedExpr: string;
    driveFolderObfuscatedExpr?: string;
    apiKey?: string;
    publicKey?: string;
    supabaseBucket?: string;
    tahunAjaranAktif?: string;
    jenjangId?: number;
    gelombang?: number;
    sheetName: string;
    fieldLabelMapJson: string;
    e2eePublicKey?: string;
    e2eeKeyId?: string;
    e2eeFingerprint?: string;
    recordType?: string;
}): string => {
    const providerLiteral = JSON.stringify(options.provider || 'gas');
    const rawSupabaseKey = options.provider === 'supabase' ? (options.apiKey || '').trim() : '';
    if (options.provider === 'supabase' && isSupabaseSecretKey(rawSupabaseKey)) {
        throw new Error('Dilarang menyematkan sb_secret_ key ke dalam file HTML publik! Gunakan Supabase Anon / Publishable Key.');
    }
    const embeddedClientKey =
        options.provider === 'supabase'
            ? rawSupabaseKey
            : (options.publicKey || options.apiKey || '').trim();
    const apiKeyBytesJson = JSON.stringify(obfuscateSecretToCodeArray(embeddedClientKey));
    const bucketLiteral = JSON.stringify((options.supabaseBucket || 'psb-berkas').trim() || 'psb-berkas');
    const taLiteral = JSON.stringify(options.tahunAjaranAktif || '');
    const jenjangLiteral = JSON.stringify(options.jenjangId ? String(options.jenjangId) : '');
    const gelombangNum =
        typeof options.gelombang === 'number' && Number.isFinite(options.gelombang) && options.gelombang >= 1
            ? Math.floor(options.gelombang)
            : 1;
    const sheetLiteral = JSON.stringify(options.sheetName || 'Pendaftar Baru');
    const e2eeSnippet =
        options.e2eePublicKey && options.e2eeKeyId
            ? buildStandaloneHybridEncryptJsHelper(
                  options.e2eePublicKey,
                  options.e2eeKeyId,
                  'psb',
                  options.e2eeFingerprint
              )
            : '';

    return `
${e2eeSnippet}
const FIELD_LABEL_MAP = ${options.fieldLabelMapJson};
const PSB_CLOUD_PROVIDER = ${providerLiteral};
const PSB_SUPABASE_BUCKET = ${bucketLiteral};
const PSB_TAHUN_AJARAN = ${taLiteral};
const PSB_JENJANG_ID = ${jenjangLiteral};
const PSB_GELOMBANG = ${gelombangNum};
const PSB_SHEET_NAME = ${sheetLiteral};
const PSB_RECORD_TYPE = ${JSON.stringify(options.recordType || '')};

function _dParam(str){
    if(!str) return '';
    try{
        return decodeURIComponent(atob(str.split('').reverse().join('')));
    }catch(e){
        return str;
    }
}
const _SEC_TARGET_EP = _dParam(${options.endpointObfuscatedExpr});
const _SEC_API_KEY = (function(bytes){
    if(!Array.isArray(bytes) || bytes.length === 0) return '';
    const salt = 43;
    let out = '';
    for(let i = 0; i < bytes.length; i++){
        out += String.fromCharCode(bytes[i] ^ (salt + (i % 19)));
    }
    return out.trim();
})(${apiKeyBytesJson});

// Proteksi inspeksi kasual di file HTML standalone
try{
    document.addEventListener('contextmenu', function(e){
        if(e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
        e.preventDefault();
    });
    document.addEventListener('keydown', function(e){
        if(e.keyCode === 123 || (e.ctrlKey && e.shiftKey && (e.keyCode === 73 || e.keyCode === 74)) || (e.ctrlKey && (e.keyCode === 85 || e.keyCode === 83))){
            e.preventDefault();
        }
    });
}catch(e){}

function resolveFieldKey(rawKey){
    if(FIELD_LABEL_MAP[rawKey]) return FIELD_LABEL_MAP[rawKey];
    const noBracket = rawKey.replace(/\\[\\]$/, '');
    if(FIELD_LABEL_MAP[noBracket]) return FIELD_LABEL_MAP[noBracket];
    if(rawKey.startsWith('custom_')) return rawKey.replace(/^custom_/, '').replace(/\\[\\]$/, '');
    return rawKey;
}

function psbRandomCode(len){
    const chars = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const bytes = new Uint8Array(len);
    if(typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'){
        crypto.getRandomValues(bytes);
    }else{
        for(let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    let out = '';
    for(let i = 0; i < len; i++) out += chars[bytes[i] & 31];
    return out;
}

function psbMakeRegNumber(year){
    const y = year || new Date().getFullYear();
    return 'PSB-' + y + '-REG-' + psbRandomCode(6);
}

function psbMakeInitials(nama){
    const s = String(nama || '').trim();
    if(!s || s.toUpperCase() === '[TERENKRIPSI E2EE]') return 'X';
    const cleaned = s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/[^a-zA-Z0-9\\s]/g, ' ').trim();
    if(!cleaned) return 'X';
    const tokens = cleaned.split(/\\s+/).filter(Boolean);
    let out = '';
    for(let i = 0; i < tokens.length && i < 3; i++){
        out += tokens[i].charAt(0).toUpperCase();
    }
    return out || 'X';
}

function psbSlug(val){
    return String(val || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'santri';
}

function psbDocPrefix(fieldKey, fileName, fieldLabel){
    const s = (String(fieldKey || '') + ' ' + String(fileName || '') + ' ' + String(fieldLabel || '')).toLowerCase();
    if(s.indexOf('kartu keluarga') !== -1 || s.indexOf('kk') !== -1) return 'kk';
    if(s.indexOf('akta') !== -1) return 'akta';
    if(s.indexOf('ijazah') !== -1) return 'ijazah';
    if(s.indexOf('rapor') !== -1) return 'rapor';
    if(s.indexOf('foto') !== -1) return 'foto';
    if(s.indexOf('kip') !== -1) return 'kip';
    if(s.indexOf('ktp') !== -1) return 'ktp';
    return 'dokumen';
}

function psbExt(fileName, mimeType){
    const o = String(fileName || '');
    const dot = o.lastIndexOf('.');
    if(dot > -1 && dot < o.length - 1){
        const ext = o.substring(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
        if(ext) return ext === 'jpeg' ? 'jpg' : ext;
    }
    if(mimeType === 'application/pdf') return 'pdf';
    if(mimeType === 'image/jpeg' || mimeType === 'image/jpg') return 'jpg';
    if(mimeType === 'image/png') return 'png';
    if(mimeType === 'image/webp') return 'webp';
    return '';
}

function psbMakeFileName(regNo, nama, jenisBerkas, ext){
    const inisial = psbMakeInitials(nama);
    const slugJenis = String(jenisBerkas || 'dokumen').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'dokumen';
    const cleanExt = String(ext || '').trim().toLowerCase().replace(/^\\./, '').replace(/[^a-z0-9]/g, '');
    const base = String(regNo || psbMakeRegNumber()) + '_' + inisial + '_' + slugJenis + '-' + psbRandomCode(4);
    return cleanExt ? (base + '.' + cleanExt) : base;
}

function setPsbValidationBanner(msg){
    const banner = document.getElementById('psb-validation-banner');
    if(!banner) return;
    if(msg){
        banner.textContent = msg;
        banner.style.display = 'block';
    }else{
        banner.textContent = '';
        banner.style.display = 'none';
    }
}

function validatePsbForm(form){
    setPsbValidationBanner('');
    if(!form.checkValidity()){
        const firstInvalid = form.querySelector(':invalid');
        let fieldName = '';
        if(firstInvalid){
            const container = firstInvalid.closest('div');
            const lblEl = container ? container.querySelector('label') : null;
            fieldName = (lblEl && lblEl.textContent ? lblEl.textContent : (firstInvalid.getAttribute('name') || '')).replace(/\\*/g, '').trim();
            try{
                firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }catch(e){}
            try{
                firstInvalid.focus({ preventScroll: true });
            }catch(e){}
        }
        setPsbValidationBanner(fieldName ? ('Mohon lengkapi atau periksa kembali kolom wajib: ' + fieldName) : 'Mohon lengkapi seluruh kolom bertanda wajib (*) sebelum mengirim formulir.');
        form.reportValidity();
        return false;
    }
    // Validasi grup checkbox kustom yang ditandai wajib (data-required-group="true")
    const reqGroups = form.querySelectorAll('[data-required-checkbox-group="true"]');
    for(let i = 0; i < reqGroups.length; i++){
        const grp = reqGroups[i];
        const checked = grp.querySelectorAll('input[type="checkbox"]:checked');
        if(checked.length === 0){
            const lbl = grp.getAttribute('data-group-label') || 'Pilihan wajib';
            setPsbValidationBanner('Harap pilih minimal satu opsi pada: ' + lbl);
            try{ grp.scrollIntoView({ behavior: 'smooth', block: 'center' }); }catch(e){}
            alert('Harap pilih minimal satu opsi pada: ' + lbl);
            const firstCb = grp.querySelector('input[type="checkbox"]');
            if(firstCb) firstCb.focus();
            return false;
        }
    }
    return true;
}

async function psbFetchWithTimeout(url, fetchOpts, timeoutMs){
    const limit = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 35000;
    if(typeof AbortController === 'undefined'){
        return fetch(url, fetchOpts);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(function(){
        try{ ctrl.abort(); }catch(e){}
    }, limit);
    try{
        const opts = Object.assign({}, fetchOpts || {}, { signal: ctrl.signal });
        return await fetch(url, opts);
    }catch(err){
        if(err && err.name === 'AbortError'){
            const timeoutErr = new Error('Koneksi ke server melebihi batas waktu (' + Math.round(limit / 1000) + ' detik). Periksa jaringan internet atau coba kirim ulang.');
            timeoutErr.isTimeout = true;
            throw timeoutErr;
        }
        throw err;
    }finally{
        clearTimeout(timer);
    }
}

function readFileAsBase64Obj(file, fieldLabel){
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({
            name: file.name,
            mime: file.type || 'application/octet-stream',
            data: reader.result,
            isFile: true,
            fieldLabel: fieldLabel || ''
        });
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function getSupabaseBaseFromEndpoint(ep){
    const clean = String(ep || '').trim().replace(/\\/+$/, '');
    return clean.replace(/\\/rest\\/v1\\/.*$/i, '').replace(/\\/storage\\/v1\\/.*$/i, '').replace(/\\/+$/, '');
}

function buildStandaloneSupabaseHeaders(extraHeaders){
    const headers = Object.assign({}, extraHeaders || {});
    if(_SEC_API_KEY){
        headers['apikey'] = _SEC_API_KEY;
        // Authorization: Bearer hanya dikirim bila nilainya JWT (diawali eyJ), bukan sb_publishable_
        if(_SEC_API_KEY.indexOf('eyJ') === 0){
            headers['Authorization'] = 'Bearer ' + _SEC_API_KEY;
        }
    }
    return headers;
}

async function uploadFileToSupabaseStorage(baseUrl, bucketName, file, targetKey, fieldLabel, regNumber, santriName){
    const allowedMimes = {
        'application/pdf': 'pdf',
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp'
    };
    const rawMime = String(file.type || '').split(';')[0].trim().toLowerCase();
    const fallbackExt = psbExt(file.name, rawMime);
    const resolvedMime = allowedMimes[rawMime] ? (rawMime === 'image/jpg' ? 'image/jpeg' : rawMime) : '';
    if(!resolvedMime){
        throw new Error('Format berkas "' + (fieldLabel || file.name) + '" tidak didukung. Gunakan PDF, JPG, PNG, atau WebP.');
    }
    const finalExt = allowedMimes[resolvedMime] || fallbackExt;

    const yearFolder = psbSlug(PSB_TAHUN_AJARAN || String(new Date().getFullYear())).slice(0, 48);
    const prefix = psbDocPrefix(targetKey, file.name, fieldLabel);
    const fileName = psbMakeFileName(regNumber, santriName, prefix, finalExt);
    const objectPath = yearFolder + '/' + fileName;
    const uploadUrl = baseUrl + '/storage/v1/object/' + encodeURIComponent(bucketName) + '/' + objectPath;

    const headers = buildStandaloneSupabaseHeaders({
        'Content-Type': resolvedMime
    });

    const res = await psbFetchWithTimeout(uploadUrl, {
        method: 'POST',
        headers: headers,
        body: file
    }, 30000);
    if(!res.ok){
        const errText = await res.text().catch(() => '');
        throw new Error('Gagal unggah berkas "' + (fieldLabel || file.name) + '" ke Supabase Storage (HTTP ' + res.status + ')' + (errText ? ': ' + errText.slice(0, 100) : ''));
    }
    return baseUrl + '/storage/v1/object/authenticated/' + encodeURIComponent(bucketName) + '/' + objectPath;
}

async function compressPsbImageFileIfNeeded(file, maxDimension, quality){
    if(!file || !(file instanceof File)) return file;
    const type = String(file.type || '').toLowerCase();
    if(!type.startsWith('image/') || type.indexOf('svg') !== -1 || type.indexOf('gif') !== -1){
        return file;
    }
    if(file.size <= 250 * 1024){
        return file;
    }
    const maxDim = typeof maxDimension === 'number' && maxDimension > 0 ? maxDimension : 1600;
    const q = typeof quality === 'number' && quality > 0 && quality <= 1 ? quality : 0.82;
    try {
        let bmp = null;
        if(typeof createImageBitmap === 'function'){
            bmp = await createImageBitmap(file).catch(() => null);
        }
        let imgWidth = 0;
        let imgHeight = 0;
        let sourceElement = null;

        if(bmp){
            imgWidth = bmp.width;
            imgHeight = bmp.height;
            sourceElement = bmp;
        }else if(typeof Image !== 'undefined'){
            sourceElement = await new Promise((resolve, reject) => {
                const img = new Image();
                const url = URL.createObjectURL(file);
                img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
                img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
                img.src = url;
            });
            imgWidth = sourceElement.naturalWidth || sourceElement.width;
            imgHeight = sourceElement.naturalHeight || sourceElement.height;
        }

        if(!imgWidth || !imgHeight || !sourceElement){
            if(bmp && typeof bmp.close === 'function') bmp.close();
            return file;
        }

        let targetWidth = imgWidth;
        let targetHeight = imgHeight;
        if(targetWidth > maxDim || targetHeight > maxDim){
            if(targetWidth >= targetHeight){
                targetHeight = Math.round((targetHeight * maxDim) / targetWidth);
                targetWidth = maxDim;
            }else{
                targetWidth = Math.round((targetWidth * maxDim) / targetHeight);
                targetHeight = maxDim;
            }
        }

        if(typeof document === 'undefined'){
            if(bmp && typeof bmp.close === 'function') bmp.close();
            return file;
        }
        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if(!ctx){
            if(bmp && typeof bmp.close === 'function') bmp.close();
            return file;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetWidth, targetHeight);
        ctx.drawImage(sourceElement, 0, 0, targetWidth, targetHeight);
        if(bmp && typeof bmp.close === 'function') bmp.close();

        const blob = await new Promise((resolve) => {
            canvas.toBlob(resolve, 'image/jpeg', q);
        });

        if(blob && blob.size > 0 && blob.size < file.size){
            const cleanName = (file.name || 'foto.jpg').replace(/\\.[^.]+$/, '') + '.jpg';
            return new File([blob], cleanName, { type: 'image/jpeg', lastModified: Date.now() });
        }
    } catch(err) {
        console.warn('Gagal optimasi kompresi gambar, memakai berkas asli:', err);
    }
    return file;
}

async function collectPsbFormPayload(form, statusCallback){
    const formData = new FormData(form);
    const data = {};
    const pendingFiles = [];

    for(const [key, value] of formData.entries()){
        const targetKey = resolveFieldKey(key);
        if((key === '_hp' || key === 'website_hp' || targetKey === '_hp' || targetKey === 'website_hp') && !(value instanceof File)){
            if(String(value || '').trim()){
                data[targetKey] = String(value).trim();
            }
            continue;
        }
        if(value instanceof File){
            if(value.name && value.size === 0){
                const inputEl = form.querySelector('[name="' + key + '"]');
                const fieldLabel = FIELD_LABEL_MAP[key] || inputEl?.closest('div')?.querySelector('label')?.textContent?.replace('*', '')?.trim() || targetKey;
                throw new Error('Berkas "' + (fieldLabel || value.name) + '" kosong (0 byte). Silakan pilih ulang berkas yang valid.');
            }
            if(value.size > 0){
                const inputEl = form.querySelector('[name="' + key + '"]');
                const fieldLabel = FIELD_LABEL_MAP[key] || inputEl?.closest('div')?.querySelector('label')?.textContent?.replace('*', '')?.trim() || targetKey;

                let processedFile = value;
                if(String(value.type || '').toLowerCase().startsWith('image/')){
                    if(typeof statusCallback === 'function'){
                        statusCallback('Mengoptimalkan ukuran berkas: ' + (fieldLabel || value.name) + '...');
                    }
                    processedFile = await compressPsbImageFileIfNeeded(value, 1600, 0.82);
                }

                if(processedFile.size > 5 * 1024 * 1024){
                    alert('Berkas "' + (fieldLabel || processedFile.name) + '" melebihi batas maksimal 5MB. Silakan gunakan berkas dokumen/foto yang lebih kecil.');
                    throw new Error('Berkas "' + (fieldLabel || processedFile.name) + '" melebihi batas 5MB');
                }
                pendingFiles.push({ targetKey: targetKey, file: processedFile, fieldLabel: fieldLabel });
            }
        }else{
            if(data[targetKey]){
                data[targetKey] = data[targetKey] + ', ' + value;
            }else{
                data[targetKey] = value;
            }
        }
    }

    data.nomorRegistrasi = psbMakeRegNumber();
    data.tanggalDaftar = new Date().toISOString();
    data.jenjangId = PSB_JENJANG_ID;
    data.tahunAjaranAktif = PSB_TAHUN_AJARAN;
    if(!data.gelombang) data.gelombang = PSB_GELOMBANG;
    data.sheetName = PSB_SHEET_NAME;
    if(PSB_RECORD_TYPE) data.recordType = PSB_RECORD_TYPE;

    return { data: data, pendingFiles: pendingFiles };
}

async function buildEncryptedPsbWirePayload(rawData, attachmentKeys) {
    if (typeof window.__esantriEncryptHybrid !== 'function') {
        return rawData;
    }
    const metaKeys = ['nomorRegistrasi', 'tanggalDaftar', 'jenjangId', 'tahunAjaranAktif', 'gelombang', 'sheetName', 'status', '_hp', 'website_hp', 'recordType', 'testId'];
    const wirePayload = {};
    const sensitiveBio = {};
    const attSet = {};
    for (let i = 0; i < attachmentKeys.length; i++) {
        attSet[attachmentKeys[i]] = true;
    }

    const keys = Object.keys(rawData);
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = rawData[k];
        if (metaKeys.indexOf(k) !== -1 || attSet[k] || (v && typeof v === 'object' && v.isFile)) {
            wirePayload[k] = v;
        } else {
            sensitiveBio[k] = v;
        }
    }

    const envelope = await window.__esantriEncryptHybrid(sensitiveBio);
    wirePayload.__e2ee_bio = JSON.stringify(envelope);
    wirePayload.namaLengkap = '[TERENKRIPSI E2EE]';
    return wirePayload;
}

async function dispatchPsbToCloud(form, existingPayload, statusCallback){
    if(!_SEC_TARGET_EP){
        throw new Error('Endpoint Cloud belum diatur oleh panitia di Desain Formulir.');
    }
    const collected = existingPayload || await collectPsbFormPayload(form, statusCallback);
    const data = collected.data;
    const pendingFiles = collected.pendingFiles;
    const attachmentKeys = pendingFiles.map(function(pf){ return pf.targetKey; });
    const santriName = data.namaLengkap || data.namaSantri || 'santri';

    if(PSB_CLOUD_PROVIDER === 'supabase'){
        const sbBase = getSupabaseBaseFromEndpoint(_SEC_TARGET_EP);
        if(!sbBase) throw new Error('URL Supabase tidak valid.');
        const restUrl = /\\/rest\\/v1\\//i.test(_SEC_TARGET_EP) ? _SEC_TARGET_EP : (sbBase + '/rest/v1/psb_submissions');

        for(let i = 0; i < pendingFiles.length; i++){
            const pf = pendingFiles[i];
            if(typeof statusCallback === 'function'){
                statusCallback('Mengunggah lampiran (' + (i + 1) + '/' + pendingFiles.length + '): ' + (pf.fieldLabel || pf.file.name) + '...');
            }
            data[pf.targetKey] = await uploadFileToSupabaseStorage(
                sbBase,
                PSB_SUPABASE_BUCKET,
                pf.file,
                pf.targetKey,
                pf.fieldLabel,
                data.nomorRegistrasi,
                typeof window.__esantriEncryptHybrid === 'function' ? '' : santriName
            );
        }

        if(typeof statusCallback === 'function'){
            statusCallback('Mengirim data pendaftaran...');
        }
        const wireData = await buildEncryptedPsbWirePayload(data, attachmentKeys);
        const headers = buildStandaloneSupabaseHeaders({
            'Content-Type': 'application/json',
            'Prefer': 'return=minimal'
        });
        const rowId = 'psb_' + Date.now() + '_' + psbRandomCode(6).toLowerCase();
        const rowPayload = {
            id: rowId,
            tahun_ajaran: String(PSB_TAHUN_AJARAN || '').slice(0, 32),
            jenjang_id: String(PSB_JENJANG_ID || '').slice(0, 32),
            sheet_name: String(PSB_SHEET_NAME || '').slice(0, 100),
            nama_lengkap: String(wireData.namaLengkap || santriName || 'Santri').slice(0, 200),
            data_json: wireData,
            created_at: wireData.tanggalDaftar
        };

        const res = await psbFetchWithTimeout(restUrl, {
            method: 'POST',
            headers: headers,
            body: JSON.stringify(rowPayload)
        }, 25000);
        if(!res.ok){
            const errTxt = await res.text().catch(() => '');
            throw new Error('Gagal menyimpan ke Supabase (HTTP ' + res.status + ')' + (errTxt ? ': ' + errTxt.slice(0, 120) : ''));
        }
        return { success: true, data: data };
    }

    if(PSB_CLOUD_PROVIDER === 'gas'){
        if(!_SEC_API_KEY){
            throw new Error('Kunci kirim formulir (PUBLIC_KEY) belum diatur. Silakan terbitkan ulang formulir dari aplikasi eSantri Web.');
        }
        if(pendingFiles.length > 0 && typeof statusCallback === 'function'){
            statusCallback('Menyiapkan berkas lampiran...');
        }
        // GAS menerima lampiran sebagai Base64 JSON di body text/plain
        await Promise.all(pendingFiles.map(function(pf){
            return readFileAsBase64Obj(pf.file, pf.fieldLabel).then(function(fileObj){
                data[pf.targetKey] = fileObj;
            });
        }));
        if(typeof statusCallback === 'function'){
            statusCallback('Mengirim data pendaftaran...');
        }
        const wireData = await buildEncryptedPsbWirePayload(data, attachmentKeys);
        wireData.action = 'submit';
        wireData.publicKey = _SEC_API_KEY;
        try{
            const gasTimeout = pendingFiles.length > 0 ? 50000 : 30000;
            const res = await psbFetchWithTimeout(_SEC_TARGET_EP, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify(wireData)
            }, gasTimeout);
            if(!res || res.type === 'opaque'){
                throw new Error('Respons server Google Apps Script tidak dapat diverifikasi. Data dan berkas belum dipastikan tersimpan — silakan coba kirim ulang.');
            }
            if(!res.ok){
                throw new Error('Server Google Apps Script mengembalikan kesalahan HTTP ' + res.status + '.');
            }
            const txt = await res.text().catch(() => '');
            if(!txt || !txt.trim()){
                throw new Error('Server Google Apps Script mengembalikan respons kosong. Pastikan Web App sudah di-deploy dengan akses publik ("Anyone").');
            }
            let parsed;
            try{
                parsed = JSON.parse(txt);
            }catch(jsonErr){
                throw new Error('Respons server Google Apps Script tidak valid (bukan JSON). Kemungkinan izin Web App bermasalah, kuota tercapai, atau terjadi kesalahan di server.');
            }
            if(!parsed || parsed.result === 'error' || parsed.success === false || (parsed.result !== 'success' && parsed.success !== true)){
                throw new Error((parsed && (parsed.message || parsed.error)) || 'Server Google Apps Script menolak kiriman.');
            }
            if(pendingFiles.length > 0 && typeof parsed.uploadedFilesCount === 'number' && parsed.uploadedFilesCount < pendingFiles.length){
                throw new Error('Sebagian berkas gagal disimpan oleh server Google Drive (' + parsed.uploadedFilesCount + '/' + pendingFiles.length + '). Silakan coba kirim ulang.');
            }
            return { success: true, data: data, serverResponse: parsed };
        }catch(fetchErr){
            if(fetchErr && !fetchErr.isTimeout && fetchErr.name === 'TypeError'){
                throw new Error('Gagal terhubung ke server panitia atau pengiriman berkas ditolak oleh jaringan/browser. Data dan berkas belum tersimpan — periksa koneksi internet Anda dan coba kirim ulang.');
            }
            throw fetchErr;
        }
    }

    // Cloudflare D1+R2 & Cloudflare R2: kirim utama memakai multipart/form-data (biner langsung + JSON payload)
    if(typeof statusCallback === 'function'){
        statusCallback('Mengirim data pendaftaran...');
    }
    const wireData = await buildEncryptedPsbWirePayload(data, attachmentKeys);
    const multipart = new FormData();
    multipart.append('payload', JSON.stringify(wireData));
    const fieldLabelMap = {};
    for(let i = 0; i < pendingFiles.length; i++){
        const pf = pendingFiles[i];
        fieldLabelMap[pf.targetKey] = pf.fieldLabel || pf.targetKey;
    }
    multipart.append('fieldLabels', JSON.stringify(fieldLabelMap));
    for(let i = 0; i < pendingFiles.length; i++){
        const pf = pendingFiles[i];
        multipart.append(pf.targetKey, pf.file, pf.file.name || (pf.targetKey + '.bin'));
    }

    const workerHeaders = {};
    if(_SEC_API_KEY){
        workerHeaders['X-Public-Key'] = _SEC_API_KEY;
        workerHeaders['X-API-Key'] = _SEC_API_KEY;
        workerHeaders['Authorization'] = 'Bearer ' + _SEC_API_KEY;
    }
    const res = await psbFetchWithTimeout(_SEC_TARGET_EP, {
        method: 'POST',
        headers: workerHeaders,
        body: multipart
    }, pendingFiles.length > 0 ? 45000 : 25000);
    if(!res.ok){
        const errBody = await res.json().catch(() => null);
        throw new Error((errBody && (errBody.error || errBody.message)) || ('Gagal mengirim ke server (HTTP ' + res.status + ')'));
    }
    const json = await res.json().catch(() => ({}));
    if(json && (json.result === 'error' || json.success === false)){
        throw new Error(json.error || json.message || 'Terjadi kesalahan di Worker Cloud.');
    }
    return { success: true, data: data };
}
`;
};

/* ============================================================================
 * 1. GOOGLE APPS SCRIPT v4 (Fokus HTML Formulir + Google Drive + Multi-Tab)
 * ============================================================================ */
const escapeGasLiteral = (val: string = ''): string =>
    String(val || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();

export const buildPsbGasScriptV31 = (
    cleanDriveFolderId: string = '',
    defaultPublicKey: string = '',
    defaultAdminKey: string = ''
): string => {
    const safeFolderId = escapeGasLiteral(cleanDriveFolderId);
    const safePublicKey = escapeGasLiteral(defaultPublicKey);
    const safeAdminKey = escapeGasLiteral(defaultAdminKey);
    return `/* GOOGLE APPS SCRIPT FOR ESANTRI WEB - SMART PSB v4 (Formulir HTML + Google Drive + Multi-Sheet) */
var SCRIPT_VERSION = 4;
var PSB_INTERNAL_SHEETS = ['_psb_portal_config', 'portals', 'portal_sync_logs'];
var DEFAULT_DRIVE_FOLDER_ID = "${safeFolderId}";
var DEFAULT_PUBLIC_KEY = "${safePublicKey}";
var DEFAULT_ADMIN_KEY = "${safeAdminKey}";

function extractCleanFolderId(rawInput) {
  if (!rawInput) return "";
  var trimmed = String(rawInput).trim();
  if (!trimmed) return "";
  var folderMatch = trimmed.match(/\\/folders\\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch && folderMatch[1]) return folderMatch[1];
  var idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch && idParamMatch[1]) return idParamMatch[1];
  var clean = trimmed.split('?')[0].split('#')[0].replace(/\\/+$/, '');
  if (/^[a-zA-Z0-9_-]{15,}$/.test(clean)) return clean;
  return "";
}

function resolveConfiguredDriveFolderId() {
  var props = PropertiesService.getScriptProperties();
  var fromProp = extractCleanFolderId(props.getProperty('DRIVE_FOLDER_ID') || '');
  var fromDefault = extractCleanFolderId(DEFAULT_DRIVE_FOLDER_ID);
  var seed = extractCleanFolderId(props.getProperty('DRIVE_FOLDER_ID_SEED') || '');
  if (fromDefault && (!fromProp || fromDefault !== seed)) {
    try {
      props.setProperty('DRIVE_FOLDER_ID', fromDefault);
      props.setProperty('DRIVE_FOLDER_ID_SEED', fromDefault);
    } catch (e) {}
    return fromDefault;
  }
  if (!fromDefault && seed && fromProp === seed) {
    try {
      props.deleteProperty('DRIVE_FOLDER_ID');
      props.deleteProperty('DRIVE_FOLDER_ID_SEED');
    } catch (e) {}
    return '';
  }
  return fromProp || fromDefault;
}

function resolveConfiguredScriptKey(propName, defaultVal) {
  var props = PropertiesService.getScriptProperties();
  var fromProp = String(props.getProperty(propName) || '').trim();
  var fromDefault = String(defaultVal || '').trim();
  var seedPropName = propName + '_SEED';
  var fromSeed = String(props.getProperty(seedPropName) || '').trim();
  if (fromDefault && (!fromProp || fromDefault !== fromSeed)) {
    try {
      props.setProperty(propName, fromDefault);
      props.setProperty(seedPropName, fromDefault);
    } catch (e) {}
    return fromDefault;
  }
  return fromProp || fromDefault;
}

function resolvePublicKey() {
  return resolveConfiguredScriptKey('PUBLIC_KEY', DEFAULT_PUBLIC_KEY);
}

function resolveAdminKey() {
  return resolveConfiguredScriptKey('ADMIN_KEY', DEFAULT_ADMIN_KEY);
}

function diagnoseAdminKey(providedKey) {
  var adm = resolveAdminKey();
  var pub = resolvePublicKey();
  if (!adm || adm === pub || String(providedKey || '').trim() !== adm) {
    return {
      ok: false,
      errorCode: 'UNAUTHORIZED',
      message: 'Akses ditolak: kredensial admin tidak valid atau konfigurasi belum siap.'
    };
  }
  return { ok: true };
}

function verifyAdminKey(providedKey) {
  return diagnoseAdminKey(providedKey).ok;
}

function buildAuthenticatedAdminDiagnostics() {
  var pub = resolvePublicKey();
  var adm = resolveAdminKey();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var folderId = resolveConfiguredDriveFolderId();
  var driveFolderAccessible = null;
  if (folderId) {
    try {
      DriveApp.getFolderById(folderId).getName();
      driveFolderAccessible = true;
    } catch (e) {
      driveFolderAccessible = false;
    }
  }
  return {
    hasPublicKey: Boolean(pub),
    hasAdminKey: Boolean(adm),
    keysEqual: Boolean(adm && adm === pub),
    hasSpreadsheet: Boolean(ss),
    hasDriveFolder: Boolean(folderId),
    driveFolderAccessible: driveFolderAccessible
  };
}

function verifyPublicSubmitKey(providedKey) {
  var pub = resolvePublicKey();
  if (!pub) {
    return {
      ok: false,
      message: 'PUBLIC_KEY belum dikonfigurasi di script GAS. Salin script terbaru dan terbitkan ulang formulir.'
    };
  }
  if (String(providedKey || '').trim() !== pub) {
    return {
      ok: false,
      message: 'Kunci formulir (PUBLIC_KEY) tidak valid atau sudah diganti. Silakan terbitkan ulang formulir PSB.'
    };
  }
  return { ok: true };
}

function gasJsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function collectAllPsbSubmissions(ss, filterTa, filterRecordType) {
  var cleanTa = filterTa ? String(filterTa).trim() : '';
  var cleanType = filterRecordType ? String(filterRecordType).trim().toLowerCase() : '';
  var sheets = ss.getSheets();
  var combinedData = [];

  for (var s = 0; s < sheets.length; s++) {
    var sheet = sheets[s];
    if (PSB_INTERNAL_SHEETS.indexOf(sheet.getName()) !== -1) continue;
    var rows = sheet.getDataRange().getValues();
    if (rows.length < 2) continue;
    var headers = rows[0];

    for (var i = 1; i < rows.length; i++) {
      var row = rows[i];
      var record = {};
      for (var j = 0; j < headers.length; j++) {
        var val = row[j];
        if (val instanceof Date) {
          val = val.toISOString();
        } else if (typeof val === 'string' && val.charAt(0) === "'") {
          val = val.substring(1);
        }
        record[headers[j]] = val;
      }

      if (record.rawJson && typeof record.rawJson === 'string') {
        try {
          var parsedRaw = JSON.parse(record.rawJson);
          for (var rk in parsedRaw) {
            if (record[rk] === undefined || record[rk] === '') record[rk] = parsedRaw[rk];
          }
          delete record.rawJson;
        } catch (parseErr) {}
      }

      if (!record.sheetName) record.sheetName = sheet.getName();
      if (cleanTa && record.tahunAjaranAktif && String(record.tahunAjaranAktif).trim() !== cleanTa) continue;
      if (cleanType) {
        var rowType = String(record.recordType || '').trim().toLowerCase();
        var isTestRow = rowType === 'written_test' || String(record.sheetName || '').toLowerCase().indexOf('hasil tes psb') === 0;
        if (cleanType === 'written_test' && !isTestRow) continue;
        if (cleanType === 'pendaftar' && isTestRow) continue;
      }
      combinedData.push(record);
    }
  }
  return combinedData;
}

var PSB_MAX_POST_BYTES = 22 * 1024 * 1024;
var PSB_MAX_FILE_BYTES = 5 * 1024 * 1024;
var PSB_ALLOWED_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

function normalizeAllowedMimeType(mime) {
  var m = String(mime || '').trim().toLowerCase().split(';')[0];
  if (m === 'image/jpg') m = 'image/jpeg';
  return m;
}

function verifyFileMagicBytes(bytes, expectedMime) {
  if (!bytes || bytes.length < 4) return false;
  var b0 = bytes[0] & 0xFF;
  var b1 = bytes[1] & 0xFF;
  var b2 = bytes[2] & 0xFF;
  var b3 = bytes[3] & 0xFF;
  if (expectedMime === 'application/pdf') {
    return b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46;
  }
  if (expectedMime === 'image/jpeg') {
    return b0 === 0xFF && b1 === 0xD8 && b2 === 0xFF;
  }
  if (expectedMime === 'image/png') {
    return b0 === 0x89 && b1 === 0x50 && b2 === 0x4E && b3 === 0x47;
  }
  if (expectedMime === 'image/webp') {
    if (bytes.length < 12) return false;
    var b8 = bytes[8] & 0xFF;
    var b9 = bytes[9] & 0xFF;
    var b10 = bytes[10] & 0xFF;
    var b11 = bytes[11] & 0xFF;
    return (
      b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46 &&
      b8 === 0x57 && b9 === 0x45 && b10 === 0x42 && b11 === 0x50
    );
  }
  return false;
}

function decodeAndValidateUploadedFile(fileObj) {
  var mime = normalizeAllowedMimeType(fileObj && fileObj.mime);
  if (PSB_ALLOWED_MIME_TYPES.indexOf(mime) === -1) {
    throw new Error('Tipe berkas tidak diizinkan (' + (mime || 'tidak diketahui') + '). Hanya PDF, JPEG, PNG, dan WebP yang diperbolehkan.');
  }
  var rawData = String((fileObj && fileObj.data) || '');
  if (!rawData) {
    throw new Error('Isi berkas unggahan kosong.');
  }
  var cleanB64 = rawData.indexOf(',') !== -1 ? rawData.split(',')[1] : rawData;
  cleanB64 = cleanB64.replace(/\\s+/g, '');
  if (cleanB64.length > 7400000) {
    throw new Error('Ukuran berkas unggahan melebihi batas maksimum 5 MB.');
  }
  var bytes = Utilities.base64Decode(cleanB64);
  if (!bytes || bytes.length === 0) {
    throw new Error('Data berkas unggahan tidak valid atau kosong.');
  }
  if (bytes.length > PSB_MAX_FILE_BYTES) {
    throw new Error('Ukuran berkas melebihi batas maksimum 5 MB.');
  }
  if (!verifyFileMagicBytes(bytes, mime)) {
    throw new Error('Konten berkas tidak sesuai dengan tipe MIME ' + mime + ' (magic-bytes gagal).');
  }
  return { bytes: bytes, mime: mime };
}

function extractAndValidateDriveFileId(rawInput) {
  var s = String(rawInput || '').trim();
  if (!s) {
    throw new Error('ID atau URL berkas Google Drive wajib diisi.');
  }
  var idMatch = s.match(/\\/d\\/([a-zA-Z0-9_-]{15,80})/i);
  if (idMatch && idMatch[1]) return idMatch[1];
  var qMatch = s.match(/[?&]id=([a-zA-Z0-9_-]{15,80})/i);
  if (qMatch && qMatch[1]) return qMatch[1];
  var clean = s.split('?')[0].split('#')[0].replace(/\\/+$/, '');
  if (/^[a-zA-Z0-9_-]{15,80}$/.test(clean)) return clean;
  throw new Error('Format ID atau URL berkas Google Drive tidak valid.');
}

function folderHasPsbPrefixOrTargetAncestor(folder, targetFolderId, depth, visited) {
  if (!folder || depth > 6) return false;
  if (folder.isTrashed && folder.isTrashed()) return false;
  var fid = folder.getId();
  if (visited[fid]) return false;
  visited[fid] = true;
  if (targetFolderId) {
    if (fid === targetFolderId) return true;
  } else {
    var fname = String(folder.getName() || '').toLowerCase();
    if (depth <= 3 && fname.indexOf('berkas-psb-') === 0) return true;
  }
  var ups = folder.getParents();
  while (ups.hasNext()) {
    if (folderHasPsbPrefixOrTargetAncestor(ups.next(), targetFolderId, depth + 1, visited)) {
      return true;
    }
  }
  return false;
}

function isFileInPsbDestinationFolder(file) {
  var targetFolderId = resolveConfiguredDriveFolderId();
  var parents = file.getParents();
  var visited = {};
  while (parents.hasNext()) {
    var parent = parents.next();
    if (folderHasPsbPrefixOrTargetAncestor(parent, targetFolderId, 1, visited)) {
      return true;
    }
  }
  return false;
}

function describeFileParentFolders(file) {
  var names = [];
  var parents = file.getParents();
  while (parents.hasNext()) {
    var p = parents.next();
    names.push(String(p.getName() || 'Drive'));
  }
  return names.length > 0 ? names.join(', ') : 'Root / Tanpa Folder';
}

function digestBytesToHex(digestBytes) {
  var hex = '';
  for (var i = 0; i < digestBytes.length; i++) {
    var b = digestBytes[i] & 0xFF;
    var h = b.toString(16);
    if (h.length === 1) h = '0' + h;
    hex += h;
  }
  return hex;
}

function handleGetFilePost(rawData) {
  var auth = diagnoseAdminKey(rawData.adminKey);
  if (!auth.ok) {
    return {
      result: 'error',
      success: false,
      errorCode: auth.errorCode,
      message: auth.message
    };
  }
  var fileId = extractAndValidateDriveFileId(rawData.fileId || rawData.fileUrl || rawData.url);
  var file;
  try {
    file = DriveApp.getFileById(fileId);
  } catch (err) {
    throw new Error('Berkas tidak ditemukan atau tidak dapat diakses di Google Drive.');
  }
  if (!file || file.isTrashed()) {
    throw new Error('Berkas tidak ditemukan atau sudah berada di tempat sampah Drive.');
  }
  if (!isFileInPsbDestinationFolder(file)) {
    var configuredFolderHint = resolveConfiguredDriveFolderId()
      ? 'Pindahkan berkas ke dalam folder tujuan PSB yang dikonfigurasi di Google Drive (atau kosongkan ID Folder jika ingin memakai folder otomatis "berkas-psb-...").'
      : 'Pindahkan berkas ke dalam folder "berkas-psb-..." di Google Drive.';
    throw new Error('Akses ditolak: berkas berada di luar folder tujuan PSB yang dikonfigurasi (folder berkas saat ini: ' + describeFileParentFolders(file) + '). ' + configuredFolderHint);
  }
  var fileSize = Number(file.getSize() || 0);
  if (fileSize > PSB_MAX_FILE_BYTES) {
    throw new Error('Ukuran berkas melebihi batas maksimum 5 MB.');
  }
  var mime = normalizeAllowedMimeType(file.getMimeType());
  if (PSB_ALLOWED_MIME_TYPES.indexOf(mime) === -1) {
    throw new Error('Tipe berkas tidak diizinkan (' + (mime || 'tidak diketahui') + '). Hanya PDF, JPEG, PNG, dan WebP yang diperbolehkan.');
  }
  var blob = file.getBlob();
  var bytes = blob.getBytes();
  if (bytes.length > PSB_MAX_FILE_BYTES) {
    throw new Error('Ukuran berkas hasil baca melebihi batas maksimum 5 MB.');
  }
  var sha256 = digestBytesToHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
  return {
    result: 'success',
    success: true,
    name: file.getName(),
    mime: mime,
    size: bytes.length,
    sha256: sha256,
    data: Utilities.base64Encode(bytes)
  };
}

function handleDeleteFilePost(rawData) {
  var auth = diagnoseAdminKey(rawData.adminKey);
  if (!auth.ok) {
    return {
      result: 'error',
      success: false,
      errorCode: auth.errorCode,
      message: auth.message
    };
  }
  var fileId = extractAndValidateDriveFileId(rawData.fileId || rawData.fileUrl || rawData.url);
  var file;
  try {
    file = DriveApp.getFileById(fileId);
  } catch (err) {
    throw new Error('Berkas tidak ditemukan atau tidak dapat diakses di Google Drive.');
  }
  if (!file) {
    throw new Error('Berkas tidak ditemukan di Google Drive.');
  }
  if (!isFileInPsbDestinationFolder(file)) {
    var delFolderHint = resolveConfiguredDriveFolderId()
      ? 'Pindahkan berkas ke dalam folder tujuan PSB yang dikonfigurasi di Google Drive (atau kosongkan ID Folder jika ingin memakai folder otomatis "berkas-psb-...").'
      : 'Pindahkan berkas ke dalam folder "berkas-psb-..." di Google Drive.';
    throw new Error('Akses ditolak: berkas berada di luar folder tujuan PSB yang dikonfigurasi (folder berkas saat ini: ' + describeFileParentFolders(file) + '). ' + delFolderHint);
  }
  if (!file.isTrashed()) {
    file.setTrashed(true);
  }
  return {
    result: 'success',
    success: true,
    trashed: true,
    fileId: fileId
  };
}

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action).trim() : '';
  if (action === 'version') {
    return gasJsonOut({
      result: 'success',
      success: true,
      scriptVersion: SCRIPT_VERSION,
      service: 'esantri-psb-gas'
    });
  }
  return gasJsonOut({
    result: 'error',
    success: false,
    message: 'Akses GET dinonaktifkan demi keamanan. Gunakan POST action "list" dengan ADMIN_KEY.'
  });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.tryLock(30000);
  try {
    var rawData;

    if (e.postData && (e.postData.type === "application/json" || e.postData.type === "text/plain" || e.postData.contents)) {
      var rawContents = String(e.postData.contents || '');
      if (rawContents.length > PSB_MAX_POST_BYTES) {
        return gasJsonOut({
          result: 'error',
          success: false,
          message: 'Ukuran payload melebihi batas maksimum yang diizinkan (22 MB).'
        });
      }
      rawData = JSON.parse(rawContents);
    } else {
      rawData = e.parameter || {};
    }

    var action = String(rawData.action || '').trim();
    if (action === 'diagnose') {
      var diagAuth = diagnoseAdminKey(rawData.adminKey);
      if (!diagAuth.ok) {
        return gasJsonOut({
          result: 'error',
          success: false,
          errorCode: diagAuth.errorCode,
          message: diagAuth.message
        });
      }
      return gasJsonOut({
        result: 'success',
        success: true,
        scriptVersion: SCRIPT_VERSION,
        service: 'esantri-psb-gas',
        diagnostics: buildAuthenticatedAdminDiagnostics()
      });
    }
    if (action === 'list' || action === 'getPsbSubmissions') {
      var listAuth = diagnoseAdminKey(rawData.adminKey);
      if (!listAuth.ok) {
        return gasJsonOut({
          result: 'error',
          success: false,
          errorCode: listAuth.errorCode,
          message: listAuth.message
        });
      }
      var listSs = SpreadsheetApp.getActiveSpreadsheet();
      if (!listSs) {
        return gasJsonOut({
          result: 'error',
          success: false,
          message: 'Spreadsheet aktif tidak ditemukan. Pastikan project Apps Script dibuat dari Google Sheets (Ekstensi > Apps Script), bukan script standalone.'
        });
      }
      var records = collectAllPsbSubmissions(listSs, rawData.tahunAjaran, rawData.recordType);
      var listRes = {
        result: 'success',
        success: true,
        scriptVersion: SCRIPT_VERSION,
        records: records
      };
      if (rawData.includeDiagnostics) {
        listRes.diagnostics = buildAuthenticatedAdminDiagnostics();
      }
      return gasJsonOut(listRes);
    }
    if (action === 'getFile') {
      return gasJsonOut(handleGetFilePost(rawData));
    }
    if (action === 'deleteFile') {
      return gasJsonOut(handleDeleteFilePost(rawData));
    }

    var pubCheck = verifyPublicSubmitKey(rawData.publicKey);
    if (!pubCheck.ok) {
      return gasJsonOut({
        result: 'error',
        success: false,
        message: pubCheck.message
      });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      return gasJsonOut({
        result: 'error',
        success: false,
        message: 'Spreadsheet aktif tidak ditemukan. Pastikan project Apps Script dibuat dari Google Sheets (Ekstensi > Apps Script), bukan script standalone.'
      });
    }

    var data = {};
    if (rawData.fields && typeof rawData.fields === 'object') {
      for (var fk in rawData.fields) data[fk] = rawData.fields[fk];
    }
    var skipTransportKeys = ['action', 'portalId', 'apiKey', 'publicKey', 'adminKey', 'fields', 'submittedAt', 'submissionSource', 'sheetName', 'driveFolderId', 'folderId', 'targetJenjangNama', 'namaJenjang'];
    for (var bk in rawData) {
      if (skipTransportKeys.indexOf(bk) === -1) data[bk] = rawData[bk];
    }
    if (!data.nomorRegistrasi || !String(data.nomorRegistrasi).trim()) {
      data.nomorRegistrasi = 'PSB-' + new Date().getFullYear() + '-REG-' + makeGasRandomCode(6);
    }

    var rawSheetBase = String(rawData.sheetName || data.sheetName || "Pendaftar Baru")
      .replace(/[:\\\\/?*\\[\\]]+/g, "-")
      .replace(/\\s+/g, " ")
      .trim() || "Pendaftar Baru";
    var taForSheet = String(data.tahunAjaranAktif || rawData.tahunAjaranAktif || "").trim();
    var sheetName = rawSheetBase;
    if (taForSheet) {
      var taDash = taForSheet.replace(/[:\\\\/?*\\[\\]]+/g, "-").replace(/\\s+/g, "");
      if (
        taDash &&
        rawSheetBase.toLowerCase().indexOf(taDash.toLowerCase()) === -1 &&
        rawSheetBase.toLowerCase().indexOf(taForSheet.toLowerCase()) === -1
      ) {
        var taSuffix = " (" + taDash + ")";
        sheetName = rawSheetBase.slice(0, Math.max(10, 95 - taSuffix.length)).trim() + taSuffix;
      }
    }
    sheetName = sheetName.slice(0, 95);
    var sheet = ss.getSheetByName(sheetName);

    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      var initialHeaders = [
        "Timestamp", "tahunAjaranAktif", "jenjangId", "nomorRegistrasi", "namaLengkap", "nisn", "nik", "jenisKelamin",
        "tempatLahir", "tanggalLahir", "alamat",
        "namaAyah", "nikAyah", "statusAyah", "pekerjaanAyah", "pendidikanAyah", "penghasilanAyah", "teleponAyah",
        "namaIbu", "nikIbu", "statusIbu", "pekerjaanIbu", "pendidikanIbu", "penghasilanIbu", "teleponIbu",
        "namaWali", "nikWali", "statusWali", "hubunganWali", "pekerjaanWali", "pendidikanWali", "penghasilanWali", "nomorHpWali",
        "asalSekolah", "jalurPendaftaran", "catatan", "status"
      ];
      for (var key in data) {
        if (initialHeaders.indexOf(key) === -1) initialHeaders.push(key);
      }
      sheet.appendRow(initialHeaders);
      sheet.setFrozenRows(1);
    }

    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var newRow = new Array(headers.length).fill("");
    var nextRow = sheet.getLastRow() + 1;

    function sanitizePhone(rawPhone) {
      if (!rawPhone) return "";
      var digits = String(rawPhone).replace(/[^0-9]/g, "");
      if (!digits) return "";
      if (digits.indexOf("62") === 0) return "0" + digits.substring(2);
      if (digits.indexOf("8") === 0) return "0" + digits;
      return digits;
    }

    function makeGasRandomCode(len) {
      var chars = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
      var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + ':' + Date.now() + ':' + Math.random());
      var out = '';
      for (var i = 0; i < len; i++) {
        var idx = (digest[i % digest.length] & 0xFF) & 31;
        out += chars.charAt(idx);
      }
      return out;
    }

    function makeInitialsForFile(rawNama) {
      var s = String(rawNama || '').trim();
      if (!s || s.toUpperCase() === '[TERENKRIPSI E2EE]') return 'X';
      var cleaned = s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/[^a-zA-Z0-9\\s]/g, ' ').trim();
      if (!cleaned) return 'X';
      var tokens = cleaned.split(/\\s+/).filter(Boolean);
      var out = '';
      for (var i = 0; i < tokens.length && i < 3; i++) {
        out += tokens[i].charAt(0).toUpperCase();
      }
      return out || 'X';
    }

    function detectDocPrefix(fieldKey, originalName, fieldLabel) {
      var source = (String(fieldKey || '') + ' ' + String(originalName || '') + ' ' + String(fieldLabel || '')).toLowerCase();
      if (source.indexOf('kartu keluarga') !== -1 || source.indexOf(' kk') !== -1 || source.indexOf('kk ') !== -1 || source === 'kk') return 'kk';
      if (source.indexOf('akta') !== -1) return 'akta';
      if (source.indexOf('ijazah') !== -1) return 'ijazah';
      if (source.indexOf('rapor') !== -1 || source.indexOf('raport') !== -1) return 'rapor';
      if (source.indexOf('pasfoto') !== -1 || source.indexOf('foto') !== -1) return 'foto';
      if (source.indexOf('kip') !== -1) return 'kip';
      if (source.indexOf('ktp') !== -1) return 'ktp';
      return 'dokumen';
    }

    function extractExtension(fileName, mimeType) {
      var original = String(fileName || '');
      var dotIndex = original.lastIndexOf('.');
      if (dotIndex > -1 && dotIndex < original.length - 1) {
        var ext = original.substring(dotIndex + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (ext) return ext === 'jpeg' ? 'jpg' : ext;
      }
      if (mimeType === 'application/pdf') return 'pdf';
      if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') return 'jpg';
      if (mimeType === 'image/png') return 'png';
      if (mimeType === 'image/webp') return 'webp';
      return '';
    }

    function buildStandardFileName(fieldKey, fileData, payload, verifiedMime) {
      var santriName = payload.namaLengkap || payload.namaSantri || payload.nama || '';
      var regNo = String(payload.nomorRegistrasi || ('PSB-' + new Date().getFullYear() + '-REG-' + makeGasRandomCode(6))).trim();
      var inisial = makeInitialsForFile(santriName);
      var prefix = detectDocPrefix(fieldKey, fileData.name, fileData.fieldLabel);
      var ext = extractExtension(fileData.name, verifiedMime || fileData.mime);
      var base = regNo + '_' + inisial + '_' + prefix + '-' + makeGasRandomCode(4);
      return ext ? (base + '.' + ext) : base;
    }

    function buildYearFolderName(taValue) {
      var raw = String(taValue || '').trim();
      var slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      if (!slug) slug = String(new Date().getFullYear());
      return 'berkas-psb-' + slug;
    }

    function getOrCreateFolderIn(parentContainer, folderName) {
      var it = parentContainer.getFoldersByName(folderName);
      while (it.hasNext()) {
        var existing = it.next();
        if (!existing.isTrashed()) return existing;
      }
      return parentContainer.createFolder(folderName);
    }

    var yearFolderName = buildYearFolderName(data.tahunAjaranAktif || rawData.tahunAjaranAktif);
    var targetFolderId = resolveConfiguredDriveFolderId();
    var destinationFolder = null;
    var folderWarning = "";

    function resolveDestinationFolder() {
      if (destinationFolder) return destinationFolder;
      if (targetFolderId) {
        try {
          var baseFolder = DriveApp.getFolderById(targetFolderId);
          // Cegah folder bersarang ganda jika user sudah menempelkan ID folder berkas-psb-<tahun>
          if (baseFolder.getName().toLowerCase() === yearFolderName.toLowerCase()) {
            destinationFolder = baseFolder;
          } else {
            destinationFolder = getOrCreateFolderIn(baseFolder, yearFolderName);
          }
          return destinationFolder;
        } catch (folderErr) {
          folderWarning = "Folder induk (" + targetFolderId + ") tidak dapat diakses; dibuat otomatis di My Drive/" + yearFolderName + ".";
        }
      }
      destinationFolder = getOrCreateFolderIn(DriveApp, yearFolderName);
      return destinationFolder;
    }

    var phoneKeys = ['telepon', 'noHp', 'teleponAyah', 'teleponIbu', 'nomorHpWali', 'teleponWali'];
    var textNumberKeys = ['nik', 'nisn', 'nikAyah', 'nikIbu', 'nikWali', 'kodePos', 'nomorIjazahSebelumnya'];
    for (var pk = 0; pk < phoneKeys.length; pk++) {
      var pKey = phoneKeys[pk];
      if (data[pKey]) data[pKey] = sanitizePhone(data[pKey]);
    }

    // Upload lampiran ke Google Drive (otomatis ke folder berkas-psb-<tahunAjaran>); berkas mewarisi izin folder tujuan (privat)
    var uploadedFilesCount = 0;
    for (var key in data) {
      if (typeof data[key] === 'object' && data[key] !== null && data[key].isFile) {
        var fileData = data[key];
        var validated = decodeAndValidateUploadedFile(fileData);
        var smartName = buildStandardFileName(key, fileData, data, validated.mime);
        var blob = Utilities.newBlob(validated.bytes, validated.mime, smartName);
        var destFolder = resolveDestinationFolder();
        var file = destFolder.createFile(blob);
        data[key] = file.getUrl();
        uploadedFilesCount++;
      }
    }

    data.Timestamp = new Date();
    if (!data.status) data.status = "Baru";

    function formatCellForSheet(colKey, rawVal) {
      if (rawVal === undefined || rawVal === null) return "";
      if (Array.isArray(rawVal)) return rawVal.join(", ");
      if (rawVal instanceof Date) return rawVal;
      if (typeof rawVal === 'object') {
        try { return JSON.stringify(rawVal); } catch (jsonErr) { return ""; }
      }
      var strVal = String(rawVal);
      // Cegah angka 0 di depan terpotong atau NIK 16 digit berubah menjadi notasi ilmiah (3.51E+15)
      if (
        /^0[0-9]+$/.test(strVal) ||
        /^[0-9]{10,}$/.test(strVal) ||
        phoneKeys.indexOf(colKey) !== -1 ||
        textNumberKeys.indexOf(colKey) !== -1
      ) {
        return "'" + strVal;
      }
      return rawVal;
    }

    for (var i = 0; i < headers.length; i++) {
      newRow[i] = formatCellForSheet(headers[i], data[headers[i]]);
    }

    for (var key in data) {
      if (headers.indexOf(key) === -1) {
        var newCol = headers.length + 1;
        sheet.getRange(1, newCol).setValue(key);
        newRow[newCol - 1] = formatCellForSheet(key, data[key]);
        headers.push(key);
      }
    }

    sheet.getRange(nextRow, 1, 1, newRow.length).setValues([newRow]);
    return ContentService.createTextOutput(JSON.stringify({
      result: "success",
      success: true,
      row: nextRow,
      nomorRegistrasi: data.nomorRegistrasi,
      sheetName: sheetName,
      uploadedFilesCount: uploadedFilesCount,
      folderUsed: destinationFolder ? destinationFolder.getId() : "none",
      folderName: destinationFolder ? destinationFolder.getName() : yearFolderName,
      folderWarning: folderWarning || undefined
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      result: "error",
      success: false,
      message: err.toString(),
      error: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function makeExistingFilesPrivateInFolder(folder, counters) {
  var files = folder.getFiles();
  while (files.hasNext()) {
    var file = files.next();
    if (file.isTrashed && file.isTrashed()) continue;
    try {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      counters.updated++;
    } catch (err) {
      counters.failed++;
    }
  }
  var children = folder.getFolders();
  while (children.hasNext()) {
    var child = children.next();
    if (child.isTrashed && child.isTrashed()) continue;
    makeExistingFilesPrivateInFolder(child, counters);
  }
}

/**
 * Jalankan secara MANUAL dari editor Google Apps Script (Run > makeExistingFilesPrivate)
 * untuk mengubah izin berkas PSB lama yang sempat dibagikan publik menjadi PRIVATE.
 */
function makeExistingFilesPrivate() {
  var counters = { updated: 0, failed: 0 };
  var targetFolderId = resolveConfiguredDriveFolderId();
  if (targetFolderId) {
    var rootFolder = DriveApp.getFolderById(targetFolderId);
    makeExistingFilesPrivateInFolder(rootFolder, counters);
  } else {
    var folders = DriveApp.getFolders();
    while (folders.hasNext()) {
      var f = folders.next();
      if (f.isTrashed && f.isTrashed()) continue;
      var name = String(f.getName() || '').toLowerCase();
      if (name.indexOf('berkas-psb-') === 0) {
        makeExistingFilesPrivateInFolder(f, counters);
      }
    }
  }
  Logger.log('makeExistingFilesPrivate selesai. Diubah ke privat: ' + counters.updated + ', gagal/dilewati: ' + counters.failed);
  return counters;
}`;
};

/* ============================================================================
 * 2. CLOUDFLARE WORKER: D1 SQLITE + R2 ATTACHMENT STORAGE
 * ============================================================================ */
export const PSB_CLOUDFLARE_D1_WORKER_SCRIPT = `/* ============================================================================
 * CLOUDFLARE WORKER + D1 SQLITE + R2 STORAGE UNTUK PSB eSANTRI (TERHARDEN v2)
 * Langkah Setup:
 * 1) Buat D1 Database (misal: db_psb) & jalankan SQL berikut di D1 Console:
 *
 * CREATE TABLE IF NOT EXISTS psb_submissions (
 *   id TEXT PRIMARY KEY,
 *   tahun_ajaran TEXT DEFAULT '',
 *   jenjang_id TEXT DEFAULT '',
 *   sheet_name TEXT DEFAULT 'PSB D1',
 *   nama_lengkap TEXT DEFAULT '',
 *   data_json TEXT NOT NULL DEFAULT '{}',
 *   created_at TEXT NOT NULL
 * );
 * CREATE INDEX IF NOT EXISTS idx_psb_ta ON psb_submissions(tahun_ajaran, created_at);
 *
 * 2) Buat R2 Bucket (misal: psb-berkas) untuk menampung file upload KK/Akta/Foto (tetap PRIVAT).
 * 3) Buat Worker baru, tempel kode ini, lalu di Settings > Bindings & Variables/Secrets:
 *    - D1 database binding : DB -> pilih db_psb
 *    - R2 bucket binding   : R2_BUCKET -> pilih psb-berkas
 *    - Secret (WAJIB)      : PUBLIC_WRITE_KEY -> kunci kirim formulir publik
 *    - Secret (WAJIB)      : ADMIN_KEY        -> kunci admin RAHASIA (HARUS BERBEDA dari PUBLIC_WRITE_KEY)
 *    - (Opsional) Binding  : RATE_LIMITER     -> Cloudflare Rate Limiting binding per IP
 * ============================================================================ */

const SCRIPT_VERSION = 2;
const MAX_MULTIPART_BODY_BYTES = 22 * 1024 * 1024;
const MAX_JSON_BODY_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FIELDS = 120;
const MAX_FILES = 12;
const CROCKFORD_SAFE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LONG_E2EE_FIELDS = new Set(["customData", "__e2ee_bio", "e2eeEnvelope", "e2eeBio", "rawCustomData", "answersJson"]);
const ALLOWED_MIME_TO_EXT = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Public-Key, X-Admin-Key, X-API-Key, Authorization"
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS }
  });
}

function unauthorizedResponse() {
  return jsonResponse({
    result: "error",
    success: false,
    errorCode: "UNAUTHORIZED",
    error: "Unauthorized"
  }, 401);
}

function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a || ""));
  const bb = enc.encode(String(b || ""));
  const len = Math.max(ba.length, bb.length, 1);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    const ca = i < ba.length ? ba[i] : 0;
    const cb = i < bb.length ? bb[i] : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function extractBearer(request) {
  const auth = String(request.headers.get("Authorization") || "").trim();
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

function checkAdminAuth(request, env) {
  const adminKey = String(env.ADMIN_KEY || "").trim();
  const publicKey = String(env.PUBLIC_WRITE_KEY || "").trim();
  if (!adminKey) return false;
  if (publicKey && constantTimeEqual(adminKey, publicKey)) return false;

  const headerAdmin = String(request.headers.get("X-Admin-Key") || "").trim();
  const bearer = extractBearer(request);
  const candidate = headerAdmin || bearer;
  if (!candidate) return false;
  return constantTimeEqual(candidate, adminKey);
}

function checkPublicWriteAuth(request, env) {
  const publicKey = String(env.PUBLIC_WRITE_KEY || "").trim();
  const adminKey = String(env.ADMIN_KEY || "").trim();
  if (!publicKey) return false;
  if (adminKey && constantTimeEqual(adminKey, publicKey)) return false;

  const hPublic = String(request.headers.get("X-Public-Key") || "").trim();
  const hLegacy = String(request.headers.get("X-API-Key") || "").trim();
  const bearer = extractBearer(request);
  const candidate = hPublic || hLegacy || bearer;
  if (!candidate) return false;
  return constantTimeEqual(candidate, publicKey);
}

function slugifyYear(val) {
  return String(val || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || String(new Date().getFullYear());
}

function sanitizePsbString(val, maxLen = 4000) {
  const cleaned = String(val === undefined || val === null ? "" : val)
    .replace(/[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]/g, "");
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeNestedValue(val, fieldKey, depth = 0) {
  if (val === null || val === undefined) return "";
  if (typeof val === "number" || typeof val === "boolean") return val;
  if (typeof val === "string") {
    const maxLen = LONG_E2EE_FIELDS.has(fieldKey) ? 32000 : 4000;
    return sanitizePsbString(val, maxLen);
  }
  if (depth >= 4) return "";
  if (Array.isArray(val)) {
    return val.slice(0, MAX_FIELDS).map((item) => sanitizeNestedValue(item, fieldKey, depth + 1));
  }
  if (typeof val === "object") {
    const out = {};
    const entries = Object.entries(val).slice(0, MAX_FIELDS);
    for (const [k, v] of entries) {
      out[sanitizePsbString(k, 120)] = sanitizeNestedValue(v, k, depth + 1);
    }
    return out;
  }
  return sanitizePsbString(String(val), 4000);
}

function generateSafeBase32Code(length) {
  const len = Math.max(1, Math.floor(length));
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let result = "";
  for (let i = 0; i < len; i++) {
    result += CROCKFORD_SAFE_ALPHABET[bytes[i] & 31];
  }
  return result;
}

function makeInitials(nama) {
  const raw = String(nama || "")
    .normalize("NFD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .replace(/[^a-zA-Z0-9\\s]/g, " ")
    .trim();
  if (!raw || raw.toUpperCase() === "TERENKRIPSI E2EE") return "X";
  const tokens = raw.split(/\\s+/).filter(Boolean);
  if (tokens.length === 0) return "X";
  const initials = tokens.slice(0, 3).map((t) => t.charAt(0).toUpperCase()).join("").replace(/[^A-Z0-9]/g, "");
  return initials || "X";
}

function makeRegNumber(year) {
  const y = Number.isFinite(year) && Number(year) > 1900 ? Math.floor(Number(year)) : new Date().getFullYear();
  return "PSB-" + y + "-REG-" + generateSafeBase32Code(6);
}

function detectPsbDocKind(fieldKey, fileName, fieldLabel) {
  const s = (String(fieldKey || "") + " " + String(fileName || "") + " " + String(fieldLabel || "")).toLowerCase();
  if (s.includes("kartu keluarga") || s.includes(" kk") || s.includes("kk ") || s.trim() === "kk" || s.includes("uploadkk") || s.includes("filekk")) return "kk";
  if (s.includes("akta")) return "akta";
  if (s.includes("ijazah")) return "ijazah";
  if (s.includes("rapor") || s.includes("raport")) return "rapor";
  if (s.includes("pasfoto") || s.includes("foto")) return "foto";
  if (s.includes("kip")) return "kip";
  if (s.includes("ktp")) return "ktp";
  return "dokumen";
}

function makeSafeFileName(regNo, nama, jenisBerkas, ext) {
  const cleanReg = String(regNo || "").trim().toUpperCase().replace(/[^A-Z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || makeRegNumber();
  const inisial = makeInitials(nama);
  const slugJenis = String(jenisBerkas || "dokumen").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "dokumen";
  const cleanExt = String(ext || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const base = cleanReg + "_" + inisial + "_" + slugJenis + "-" + generateSafeBase32Code(4);
  return cleanExt ? (base + "." + cleanExt) : base;
}

function normalizeMime(rawMime) {
  const m = String(rawMime || "").split(";")[0].trim().toLowerCase();
  return m === "image/jpg" ? "image/jpeg" : m;
}

function verifyMagicBytes(mime, bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4) return false;
  const head = bytes.slice(0, 12);
  if (mime === "application/pdf") {
    return head.length >= 5 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d;
  }
  if (mime === "image/jpeg") {
    return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }
  if (mime === "image/png") {
    return head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47 && head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a;
  }
  if (mime === "image/webp") {
    return head.length >= 12 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50;
  }
  return false;
}

function base64ToBytes(dataUrlOrB64) {
  const raw = String(dataUrlOrB64 || "");
  const clean = (raw.includes(",") ? raw.split(",")[1] : raw).replace(/\\s+/g, "");
  if (!clean) throw new Error("Data base64 berkas kosong.");
  if (clean.length > Math.ceil(MAX_FILE_BYTES * 1.4)) {
    const err = new Error("Ukuran berkas melebihi batas 5 MB.");
    err.statusCode = 413;
    throw err;
  }
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function isValidBerkasKey(key) {
  if (!key || typeof key !== "string") return false;
  if (!key.startsWith("berkas/")) return false;
  if (key.includes("..") || key.includes("//") || key.includes("\\\\")) return false;
  if (/[\\x00-\\x1F\\x7F]/.test(key)) return false;
  if (key.length > 512) return false;
  return /^berkas\\/[a-zA-Z0-9._\\-\\/]+$/.test(key);
}

function extractBerkasKeyFromInput(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (s.startsWith("berkas/")) return s;
  try {
    const parsed = new URL(s);
    return String(parsed.searchParams.get("key") || "").trim();
  } catch {
    return "";
  }
}

async function checkRateLimit(request, env) {
  if (env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === "function") {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const res = await env.RATE_LIMITER.limit({ key: "psb:" + ip });
    if (res && res.success === false) {
      return jsonResponse({
        result: "error",
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Terlalu banyak permintaan. Coba lagi sebentar."
      }, 429);
    }
  }
  return null;
}

function makeHttpError(message, statusCode = 400, errorCode = "BAD_REQUEST") {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.errorCode = errorCode;
  return err;
}

async function parseSubmissionRequest(request) {
  const contentType = String(request.headers.get("Content-Type") || "").toLowerCase();
  const rawContentLen = Number(request.headers.get("Content-Length") || 0);

  if (contentType.includes("multipart/form-data")) {
    if (rawContentLen > MAX_MULTIPART_BODY_BYTES) {
      throw makeHttpError("Ukuran permintaan multipart melebihi batas 22 MB.", 413, "PAYLOAD_TOO_LARGE");
    }
    const formData = await request.formData();
    const data = {};
    const fieldLabels = {};
    const pendingFiles = [];
    let fieldCount = 0;

    for (const [rawKey, val] of formData.entries()) {
      fieldCount++;
      if (fieldCount > MAX_FIELDS) {
        throw makeHttpError("Jumlah field melebihi batas maksimum.", 400, "TOO_MANY_FIELDS");
      }
      const key = sanitizePsbString(rawKey, 120);
      if (val && typeof val !== "string" && typeof val.arrayBuffer === "function") {
        if (val.size === 0 && !val.name) continue;
        if (pendingFiles.length >= MAX_FILES) {
          throw makeHttpError("Jumlah berkas melebihi batas maksimum.", 400, "TOO_MANY_FILES");
        }
        if (val.size > MAX_FILE_BYTES) {
          throw makeHttpError("Ukuran berkas melebihi batas 5 MB.", 413, "FILE_TOO_LARGE");
        }
        const bytes = new Uint8Array(await val.arrayBuffer());
        if (bytes.byteLength > MAX_FILE_BYTES) {
          throw makeHttpError("Ukuran berkas melebihi batas 5 MB.", 413, "FILE_TOO_LARGE");
        }
        pendingFiles.push({
          fieldKey: key,
          name: sanitizePsbString(val.name || "lampiran", 180),
          mime: normalizeMime(val.type),
          bytes
        });
      } else {
        const strVal = String(val || "");
        if (key === "__payload" || key === "payload") {
          let parsedPayload;
          try {
            parsedPayload = JSON.parse(strVal);
          } catch {
            throw makeHttpError("Payload JSON pada multipart tidak valid.", 400, "INVALID_JSON");
          }
          if (!parsedPayload || typeof parsedPayload !== "object" || Array.isArray(parsedPayload)) {
            throw makeHttpError("Payload JSON harus berupa objek.", 400, "INVALID_PAYLOAD");
          }
          const payloadKeys = Object.keys(parsedPayload);
          if (fieldCount + payloadKeys.length > MAX_FIELDS) {
            throw makeHttpError("Jumlah field melebihi batas maksimum.", 400, "TOO_MANY_FIELDS");
          }
          for (const pk of payloadKeys) {
            const cleanPk = sanitizePsbString(pk, 120);
            data[cleanPk] = sanitizeNestedValue(parsedPayload[pk], cleanPk);
          }
        } else if (key === "__fieldLabels" || key === "fieldLabels") {
          try {
            const parsedLabels = JSON.parse(strVal);
            if (parsedLabels && typeof parsedLabels === "object" && !Array.isArray(parsedLabels)) {
              for (const [lk, lv] of Object.entries(parsedLabels)) {
                fieldLabels[sanitizePsbString(lk, 120)] = sanitizePsbString(lv, 160);
              }
            }
          } catch {
            throw makeHttpError("Field labels JSON tidak valid.", 400, "INVALID_JSON");
          }
        } else {
          const cleanVal = sanitizePsbString(strVal, LONG_E2EE_FIELDS.has(key) ? 32000 : 4000);
          data[key] = data[key] ? (data[key] + ", " + cleanVal) : cleanVal;
        }
      }
    }
    return { data, pendingFiles, fieldLabels };
  }

  if (contentType.includes("application/json") || contentType.includes("text/plain") || !contentType) {
    if (rawContentLen > MAX_JSON_BODY_BYTES) {
      throw makeHttpError("Ukuran body JSON melebihi batas 10 MB.", 413, "PAYLOAD_TOO_LARGE");
    }
    const rawText = await request.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_JSON_BODY_BYTES) {
      throw makeHttpError("Ukuran body JSON melebihi batas 10 MB.", 413, "PAYLOAD_TOO_LARGE");
    }
    let body;
    try {
      body = JSON.parse(rawText || "{}");
    } catch {
      throw makeHttpError("Body JSON tidak valid.", 400, "INVALID_JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw makeHttpError("Body harus berupa objek JSON.", 400, "INVALID_PAYLOAD");
    }
    const entries = Object.entries(body);
    if (entries.length > MAX_FIELDS) {
      throw makeHttpError("Jumlah field melebihi batas maksimum.", 400, "TOO_MANY_FIELDS");
    }
    const data = {};
    const fieldLabels = {};
    const pendingFiles = [];

    for (const [rawKey, val] of entries) {
      const key = sanitizePsbString(rawKey, 120);
      if (val && typeof val === "object" && !Array.isArray(val) && val.isFile) {
        if (pendingFiles.length >= MAX_FILES) {
          throw makeHttpError("Jumlah berkas melebihi batas maksimum.", 400, "TOO_MANY_FILES");
        }
        const bytes = base64ToBytes(val.data);
        if (bytes.byteLength > MAX_FILE_BYTES) {
          throw makeHttpError("Ukuran berkas melebihi batas 5 MB.", 413, "FILE_TOO_LARGE");
        }
        if (val.fieldLabel) {
          fieldLabels[key] = sanitizePsbString(val.fieldLabel, 160);
        }
        pendingFiles.push({
          fieldKey: key,
          name: sanitizePsbString(val.name || "lampiran", 180),
          mime: normalizeMime(val.mime),
          bytes
        });
      } else {
        data[key] = sanitizeNestedValue(val, key);
      }
    }
    return { data, pendingFiles, fieldLabels };
  }

  throw makeHttpError("Tipe konten tidak didukung.", 415, "UNSUPPORTED_MEDIA_TYPE");
}

function buildDiagnostics(env) {
  const publicKey = String(env.PUBLIC_WRITE_KEY || "").trim();
  const adminKey = String(env.ADMIN_KEY || "").trim();
  return {
    result: "success",
    success: true,
    scriptVersion: SCRIPT_VERSION,
    service: "esantri-psb-cf-d1",
    diagnostics: {
      hasPublicWriteKey: Boolean(publicKey),
      hasAdminKey: Boolean(adminKey),
      keysEqual: Boolean(publicKey && adminKey && constantTimeEqual(publicKey, adminKey)),
      hasDbBinding: Boolean(env.DB),
      hasR2Binding: Boolean(env.R2_BUCKET),
      hasRateLimiter: Boolean(env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === "function")
    }
  };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const urlAction = (url.searchParams.get("action") || "").trim();

    if (request.method === "GET" && urlAction === "version") {
      return jsonResponse({
        result: "success",
        success: true,
        scriptVersion: SCRIPT_VERSION,
        service: "esantri-psb-cf-d1"
      });
    }

    if (request.method === "GET" && urlAction === "file") {
      if (!checkAdminAuth(request, env)) {
        return unauthorizedResponse();
      }
      const key = String(url.searchParams.get("key") || "").trim();
      if (!isValidBerkasKey(key)) {
        return jsonResponse({ result: "error", success: false, errorCode: "INVALID_KEY", error: "Kunci berkas tidak valid." }, 400);
      }
      if (!env.R2_BUCKET) {
        return jsonResponse({ result: "error", success: false, error: "Binding R2_BUCKET belum dikonfigurasi." }, 500);
      }
      const obj = await env.R2_BUCKET.get(key);
      if (!obj) {
        return jsonResponse({ result: "error", success: false, error: "Berkas tidak ditemukan." }, 404);
      }
      const headers = new Headers(CORS_HEADERS);
      obj.writeHttpMetadata(headers);
      headers.set("Content-Disposition", "inline");
      headers.set("Cache-Control", "private, no-store");
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(obj.body, { status: 200, headers });
    }

    if (request.method === "GET") {
      if (!checkAdminAuth(request, env)) {
        return unauthorizedResponse();
      }
      if (!env.DB) {
        return jsonResponse({ result: "error", success: false, error: "Binding DB (D1) belum dikonfigurasi." }, 500);
      }
      const ta = String(url.searchParams.get("tahunAjaran") || "").trim();
      const limitParam = url.searchParams.get("limit");
      const cursorParam = url.searchParams.get("cursor");
      const usePagination = limitParam !== null || cursorParam !== null;

      let results;
      let nextCursor = null;
      let truncated = false;

      if (usePagination) {
        const parsedLimit = parseInt(limitParam || "100", 10);
        const limit = Math.min(Math.max(Number.isFinite(parsedLimit) ? parsedLimit : 100, 1), 500);
        const parsedOffset = parseInt(cursorParam || "0", 10);
        const offset = Math.max(Number.isFinite(parsedOffset) ? parsedOffset : 0, 0);
        const sql = ta
          ? "SELECT * FROM psb_submissions WHERE tahun_ajaran = ? ORDER BY created_at ASC LIMIT ? OFFSET ?"
          : "SELECT * FROM psb_submissions ORDER BY created_at ASC LIMIT ? OFFSET ?";
        const stmt = ta
          ? env.DB.prepare(sql).bind(ta, limit + 1, offset)
          : env.DB.prepare(sql).bind(limit + 1, offset);
        const res = await stmt.all();
        const raw = res.results || [];
        truncated = raw.length > limit;
        results = truncated ? raw.slice(0, limit) : raw;
        nextCursor = truncated ? String(offset + results.length) : null;
      } else {
        const sql = ta
          ? "SELECT * FROM psb_submissions WHERE tahun_ajaran = ? ORDER BY created_at ASC"
          : "SELECT * FROM psb_submissions ORDER BY created_at ASC";
        const stmt = ta ? env.DB.prepare(sql).bind(ta) : env.DB.prepare(sql);
        const res = await stmt.all();
        results = res.results || [];
      }

      const filterType = String(url.searchParams.get("recordType") || "").trim().toLowerCase();
      const records = results.map((r) => {
        let parsed = {};
        try { parsed = JSON.parse(r.data_json || "{}"); } catch {}
        return {
          ...parsed,
          id: parsed.id || r.id,
          Timestamp: parsed.tanggalDaftar || r.created_at,
          tahunAjaranAktif: parsed.tahunAjaranAktif || r.tahun_ajaran || "",
          jenjangId: parsed.jenjangId || r.jenjang_id || "",
          sheetName: parsed.sheetName || r.sheet_name || "Cloudflare D1",
          namaLengkap: parsed.namaLengkap || r.nama_lengkap || ""
        };
      }).filter((rec) => {
        if (!filterType) return true;
        const rt = String(rec.recordType || "").trim().toLowerCase();
        const isTest = rt === "written_test" || String(rec.sheetName || "").toLowerCase().startsWith("hasil tes psb");
        if (filterType === "written_test") return isTest;
        if (filterType === "pendaftar") return !isTest;
        return true;
      });
      return jsonResponse({
        result: "success",
        success: true,
        scriptVersion: SCRIPT_VERSION,
        records,
        nextCursor,
        truncated
      });
    }

    if (request.method === "POST") {
      try {
        if (urlAction === "diagnose" || urlAction === "deleteFile") {
          if (!checkAdminAuth(request, env)) {
            return unauthorizedResponse();
          }
          if (urlAction === "diagnose") {
            return jsonResponse(buildDiagnostics(env));
          }
          const rawBody = await request.json().catch(() => ({}));
          const rawTarget = rawBody.key || rawBody.fileKey || rawBody.url || rawBody.fileUrl || url.searchParams.get("key") || "";
          const key = extractBerkasKeyFromInput(rawTarget);
          if (!isValidBerkasKey(key)) {
            return jsonResponse({ result: "error", success: false, errorCode: "INVALID_KEY", error: "Kunci berkas tidak valid." }, 400);
          }
          if (!env.R2_BUCKET) {
            return jsonResponse({ result: "error", success: false, error: "Binding R2_BUCKET belum dikonfigurasi." }, 500);
          }
          await env.R2_BUCKET.delete(key);
          return jsonResponse({ result: "success", success: true, deletedKey: key });
        }

        const isAdmin = checkAdminAuth(request, env);
        const isPublic = checkPublicWriteAuth(request, env);
        if (!isAdmin && !isPublic) {
          return unauthorizedResponse();
        }

        const contentType = String(request.headers.get("Content-Type") || "").toLowerCase();
        if (contentType.includes("multipart/form-data") && !isPublic) {
          return unauthorizedResponse();
        }

        if (!isAdmin) {
          const limited = await checkRateLimit(request, env);
          if (limited) return limited;
        }

        const { data, pendingFiles, fieldLabels } = await parseSubmissionRequest(request);
        const bodyAction = String(data.action || "").trim();

        if (bodyAction === "diagnose") {
          if (!isAdmin) return unauthorizedResponse();
          return jsonResponse(buildDiagnostics(env));
        }

        if (bodyAction === "deleteFile") {
          if (!isAdmin) return unauthorizedResponse();
          const rawTarget = data.key || data.fileKey || data.url || data.fileUrl || "";
          const key = extractBerkasKeyFromInput(rawTarget);
          if (!isValidBerkasKey(key)) {
            return jsonResponse({ result: "error", success: false, errorCode: "INVALID_KEY", error: "Kunci berkas tidak valid." }, 400);
          }
          if (!env.R2_BUCKET) {
            return jsonResponse({ result: "error", success: false, error: "Binding R2_BUCKET belum dikonfigurasi." }, 500);
          }
          await env.R2_BUCKET.delete(key);
          return jsonResponse({ result: "success", success: true, deletedKey: key });
        }

        if (!isPublic) {
          return unauthorizedResponse();
        }

        const hp1 = String(data._hp || "").trim();
        const hp2 = String(data.website_hp || "").trim();
        if (hp1 || hp2) {
          return jsonResponse({ result: "success", success: true }, 200);
        }
        delete data._hp;
        delete data.website_hp;
        delete data.adminKey;
        delete data.publicKey;
        delete data.apiKey;
        delete data.action;

        if (!env.DB) {
          return jsonResponse({ result: "error", success: false, error: "Binding DB (D1) belum dikonfigurasi." }, 500);
        }

        for (const pf of pendingFiles) {
          const safeExt = ALLOWED_MIME_TO_EXT[pf.mime];
          if (!safeExt) {
            return jsonResponse({
              result: "error",
              success: false,
              errorCode: "UNSUPPORTED_FILE_TYPE",
              error: "Tipe berkas tidak diizinkan. Hanya PDF, JPG, PNG, dan WebP yang diperbolehkan."
            }, 400);
          }
          if (!verifyMagicBytes(pf.mime, pf.bytes)) {
            return jsonResponse({
              result: "error",
              success: false,
              errorCode: "INVALID_FILE_CONTENT",
              error: "Isi berkas tidak cocok dengan tipe MIME yang dideklarasikan."
            }, 400);
          }
        }

        const nowIso = sanitizePsbString(data.tanggalDaftar || new Date().toISOString(), 64);
        const ta = sanitizePsbString(data.tahunAjaranAktif || "", 64);
        const jenjangId = sanitizePsbString(data.jenjangId || "", 64);
        const sheetName = sanitizePsbString(data.sheetName || "Cloudflare D1", 120);
        const namaLengkap = sanitizePsbString(data.namaLengkap || data.namaSantri || "santri", 200);
        const yearNum = parseInt(ta.slice(0, 4), 10) || new Date().getFullYear();
        const yearSlug = slugifyYear(ta || String(yearNum));
        const regNumber = sanitizePsbString(data.nomorRegistrasi || "", 64) || makeRegNumber(yearNum);
        data.nomorRegistrasi = regNumber;

        if (pendingFiles.length > 0 && !env.R2_BUCKET) {
          return jsonResponse({
            result: "error",
            success: false,
            error: "Binding R2_BUCKET belum dipasang pada Worker D1 ini sehingga file lampiran tidak dapat disimpan."
          }, 400);
        }

        for (const pf of pendingFiles) {
          const safeExt = ALLOWED_MIME_TO_EXT[pf.mime];
          const docKind = detectPsbDocKind(pf.fieldKey, pf.name, fieldLabels[pf.fieldKey] || "");
          const fileName = makeSafeFileName(regNumber, namaLengkap, docKind, safeExt);
          const fileKey = "berkas/" + yearSlug + "/" + fileName;
          await env.R2_BUCKET.put(fileKey, pf.bytes, {
            httpMetadata: { contentType: pf.mime }
          });
          data[pf.fieldKey] = url.origin + "?action=file&key=" + encodeURIComponent(fileKey);
        }

        const id = crypto.randomUUID();
        data.id = id;
        await env.DB.prepare(
          "INSERT INTO psb_submissions (id, tahun_ajaran, jenjang_id, sheet_name, nama_lengkap, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        ).bind(id, ta, jenjangId, sheetName, namaLengkap, JSON.stringify(data), nowIso).run();

        return jsonResponse({ result: "success", success: true, id, scriptVersion: SCRIPT_VERSION });
      } catch (err) {
        const status = err && err.statusCode ? err.statusCode : 500;
        const payload = { result: "error", success: false, error: err && err.message ? err.message : "Terjadi kesalahan server." };
        if (err && err.errorCode) payload.errorCode = err.errorCode;
        return jsonResponse(payload, status);
      }
    }

    return jsonResponse({ result: "error", success: false, error: "Method not allowed" }, 405);
  }
};`;

/* ============================================================================
 * 3. CLOUDFLARE WORKER: R2 ONLY (DATA JSON + LAMPIRAN DI 1 BUCKET R2)
 * ============================================================================ */
export const PSB_CLOUDFLARE_R2_WORKER_SCRIPT = `/* ============================================================================
 * CLOUDFLARE WORKER + R2 OBJECT STORAGE UNTUK PSB eSANTRI (TERHARDEN v2, TANPA SQL)
 * Langkah Setup:
 * 1) Buat R2 Bucket (misal: psb-bucket) di Cloudflare Dashboard (tetap PRIVAT).
 * 2) Buat Worker baru, tempel kode ini, lalu di Settings > Bindings & Variables/Secrets:
 *    - R2 bucket binding   : R2_BUCKET        -> pilih psb-bucket
 *    - Secret (WAJIB)      : PUBLIC_WRITE_KEY -> kunci kirim formulir publik
 *    - Secret (WAJIB)      : ADMIN_KEY        -> kunci admin RAHASIA (HARUS BERBEDA dari PUBLIC_WRITE_KEY)
 *    - (Opsional) Binding  : RATE_LIMITER     -> Cloudflare Rate Limiting binding per IP
 * ============================================================================ */

const SCRIPT_VERSION = 2;
const LEGACY_INDEX_KEY = "psb_submissions_index.json";
const MAX_MULTIPART_BODY_BYTES = 22 * 1024 * 1024;
const MAX_JSON_BODY_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FIELDS = 120;
const MAX_FILES = 12;
const CROCKFORD_SAFE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LONG_E2EE_FIELDS = new Set(["customData", "__e2ee_bio", "e2eeEnvelope", "e2eeBio", "rawCustomData", "answersJson"]);
const ALLOWED_MIME_TO_EXT = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Public-Key, X-Admin-Key, X-API-Key, Authorization"
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS }
  });
}

function unauthorizedResponse() {
  return jsonResponse({
    result: "error",
    success: false,
    errorCode: "UNAUTHORIZED",
    error: "Unauthorized"
  }, 401);
}

function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a || ""));
  const bb = enc.encode(String(b || ""));
  const len = Math.max(ba.length, bb.length, 1);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    const ca = i < ba.length ? ba[i] : 0;
    const cb = i < bb.length ? bb[i] : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function extractBearer(request) {
  const auth = String(request.headers.get("Authorization") || "").trim();
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

function checkAdminAuth(request, env) {
  const adminKey = String(env.ADMIN_KEY || "").trim();
  const publicKey = String(env.PUBLIC_WRITE_KEY || "").trim();
  if (!adminKey) return false;
  if (publicKey && constantTimeEqual(adminKey, publicKey)) return false;

  const headerAdmin = String(request.headers.get("X-Admin-Key") || "").trim();
  const bearer = extractBearer(request);
  const candidate = headerAdmin || bearer;
  if (!candidate) return false;
  return constantTimeEqual(candidate, adminKey);
}

function checkPublicWriteAuth(request, env) {
  const publicKey = String(env.PUBLIC_WRITE_KEY || "").trim();
  const adminKey = String(env.ADMIN_KEY || "").trim();
  if (!publicKey) return false;
  if (adminKey && constantTimeEqual(adminKey, publicKey)) return false;

  const hPublic = String(request.headers.get("X-Public-Key") || "").trim();
  const hLegacy = String(request.headers.get("X-API-Key") || "").trim();
  const bearer = extractBearer(request);
  const candidate = hPublic || hLegacy || bearer;
  if (!candidate) return false;
  return constantTimeEqual(candidate, publicKey);
}

function slugifyYear(val) {
  return String(val || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || String(new Date().getFullYear());
}

function sanitizePsbString(val, maxLen = 4000) {
  const cleaned = String(val === undefined || val === null ? "" : val)
    .replace(/[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]/g, "");
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeNestedValue(val, fieldKey, depth = 0) {
  if (val === null || val === undefined) return "";
  if (typeof val === "number" || typeof val === "boolean") return val;
  if (typeof val === "string") {
    const maxLen = LONG_E2EE_FIELDS.has(fieldKey) ? 32000 : 4000;
    return sanitizePsbString(val, maxLen);
  }
  if (depth >= 4) return "";
  if (Array.isArray(val)) {
    return val.slice(0, MAX_FIELDS).map((item) => sanitizeNestedValue(item, fieldKey, depth + 1));
  }
  if (typeof val === "object") {
    const out = {};
    const entries = Object.entries(val).slice(0, MAX_FIELDS);
    for (const [k, v] of entries) {
      out[sanitizePsbString(k, 120)] = sanitizeNestedValue(v, k, depth + 1);
    }
    return out;
  }
  return sanitizePsbString(String(val), 4000);
}

function generateSafeBase32Code(length) {
  const len = Math.max(1, Math.floor(length));
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let result = "";
  for (let i = 0; i < len; i++) {
    result += CROCKFORD_SAFE_ALPHABET[bytes[i] & 31];
  }
  return result;
}

function makeInitials(nama) {
  const raw = String(nama || "")
    .normalize("NFD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .replace(/[^a-zA-Z0-9\\s]/g, " ")
    .trim();
  if (!raw || raw.toUpperCase() === "TERENKRIPSI E2EE") return "X";
  const tokens = raw.split(/\\s+/).filter(Boolean);
  if (tokens.length === 0) return "X";
  const initials = tokens.slice(0, 3).map((t) => t.charAt(0).toUpperCase()).join("").replace(/[^A-Z0-9]/g, "");
  return initials || "X";
}

function makeRegNumber(year) {
  const y = Number.isFinite(year) && Number(year) > 1900 ? Math.floor(Number(year)) : new Date().getFullYear();
  return "PSB-" + y + "-REG-" + generateSafeBase32Code(6);
}

function detectPsbDocKind(fieldKey, fileName, fieldLabel) {
  const s = (String(fieldKey || "") + " " + String(fileName || "") + " " + String(fieldLabel || "")).toLowerCase();
  if (s.includes("kartu keluarga") || s.includes(" kk") || s.includes("kk ") || s.trim() === "kk" || s.includes("uploadkk") || s.includes("filekk")) return "kk";
  if (s.includes("akta")) return "akta";
  if (s.includes("ijazah")) return "ijazah";
  if (s.includes("rapor") || s.includes("raport")) return "rapor";
  if (s.includes("pasfoto") || s.includes("foto")) return "foto";
  if (s.includes("kip")) return "kip";
  if (s.includes("ktp")) return "ktp";
  return "dokumen";
}

function makeSafeFileName(regNo, nama, jenisBerkas, ext) {
  const cleanReg = String(regNo || "").trim().toUpperCase().replace(/[^A-Z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || makeRegNumber();
  const inisial = makeInitials(nama);
  const slugJenis = String(jenisBerkas || "dokumen").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "dokumen";
  const cleanExt = String(ext || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const base = cleanReg + "_" + inisial + "_" + slugJenis + "-" + generateSafeBase32Code(4);
  return cleanExt ? (base + "." + cleanExt) : base;
}

function normalizeMime(rawMime) {
  const m = String(rawMime || "").split(";")[0].trim().toLowerCase();
  return m === "image/jpg" ? "image/jpeg" : m;
}

function verifyMagicBytes(mime, bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4) return false;
  const head = bytes.slice(0, 12);
  if (mime === "application/pdf") {
    return head.length >= 5 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d;
  }
  if (mime === "image/jpeg") {
    return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }
  if (mime === "image/png") {
    return head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47 && head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a;
  }
  if (mime === "image/webp") {
    return head.length >= 12 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50;
  }
  return false;
}

function base64ToBytes(dataUrlOrB64) {
  const raw = String(dataUrlOrB64 || "");
  const clean = (raw.includes(",") ? raw.split(",")[1] : raw).replace(/\\s+/g, "");
  if (!clean) throw new Error("Data base64 berkas kosong.");
  if (clean.length > Math.ceil(MAX_FILE_BYTES * 1.4)) {
    const err = new Error("Ukuran berkas melebihi batas 5 MB.");
    err.statusCode = 413;
    throw err;
  }
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function isValidBerkasKey(key) {
  if (!key || typeof key !== "string") return false;
  if (!key.startsWith("berkas/")) return false;
  if (key.includes("..") || key.includes("//") || key.includes("\\\\")) return false;
  if (/[\\x00-\\x1F\\x7F]/.test(key)) return false;
  if (key.length > 512) return false;
  return /^berkas\\/[a-zA-Z0-9._\\-\\/]+$/.test(key);
}

function extractBerkasKeyFromInput(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (s.startsWith("berkas/")) return s;
  try {
    const parsed = new URL(s);
    return String(parsed.searchParams.get("key") || "").trim();
  } catch {
    return "";
  }
}

async function checkRateLimit(request, env) {
  if (env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === "function") {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const res = await env.RATE_LIMITER.limit({ key: "psb:" + ip });
    if (res && res.success === false) {
      return jsonResponse({
        result: "error",
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Terlalu banyak permintaan. Coba lagi sebentar."
      }, 429);
    }
  }
  return null;
}

function makeHttpError(message, statusCode = 400, errorCode = "BAD_REQUEST") {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.errorCode = errorCode;
  return err;
}

async function parseSubmissionRequest(request) {
  const contentType = String(request.headers.get("Content-Type") || "").toLowerCase();
  const rawContentLen = Number(request.headers.get("Content-Length") || 0);

  if (contentType.includes("multipart/form-data")) {
    if (rawContentLen > MAX_MULTIPART_BODY_BYTES) {
      throw makeHttpError("Ukuran permintaan multipart melebihi batas 22 MB.", 413, "PAYLOAD_TOO_LARGE");
    }
    const formData = await request.formData();
    const data = {};
    const fieldLabels = {};
    const pendingFiles = [];
    let fieldCount = 0;

    for (const [rawKey, val] of formData.entries()) {
      fieldCount++;
      if (fieldCount > MAX_FIELDS) {
        throw makeHttpError("Jumlah field melebihi batas maksimum.", 400, "TOO_MANY_FIELDS");
      }
      const key = sanitizePsbString(rawKey, 120);
      if (val && typeof val !== "string" && typeof val.arrayBuffer === "function") {
        if (val.size === 0 && !val.name) continue;
        if (pendingFiles.length >= MAX_FILES) {
          throw makeHttpError("Jumlah berkas melebihi batas maksimum.", 400, "TOO_MANY_FILES");
        }
        if (val.size > MAX_FILE_BYTES) {
          throw makeHttpError("Ukuran berkas melebihi batas 5 MB.", 413, "FILE_TOO_LARGE");
        }
        const bytes = new Uint8Array(await val.arrayBuffer());
        if (bytes.byteLength > MAX_FILE_BYTES) {
          throw makeHttpError("Ukuran berkas melebihi batas 5 MB.", 413, "FILE_TOO_LARGE");
        }
        pendingFiles.push({
          fieldKey: key,
          name: sanitizePsbString(val.name || "lampiran", 180),
          mime: normalizeMime(val.type),
          bytes
        });
      } else {
        const strVal = String(val || "");
        if (key === "__payload" || key === "payload") {
          let parsedPayload;
          try {
            parsedPayload = JSON.parse(strVal);
          } catch {
            throw makeHttpError("Payload JSON pada multipart tidak valid.", 400, "INVALID_JSON");
          }
          if (!parsedPayload || typeof parsedPayload !== "object" || Array.isArray(parsedPayload)) {
            throw makeHttpError("Payload JSON harus berupa objek.", 400, "INVALID_PAYLOAD");
          }
          const payloadKeys = Object.keys(parsedPayload);
          if (fieldCount + payloadKeys.length > MAX_FIELDS) {
            throw makeHttpError("Jumlah field melebihi batas maksimum.", 400, "TOO_MANY_FIELDS");
          }
          for (const pk of payloadKeys) {
            const cleanPk = sanitizePsbString(pk, 120);
            data[cleanPk] = sanitizeNestedValue(parsedPayload[pk], cleanPk);
          }
        } else if (key === "__fieldLabels" || key === "fieldLabels") {
          try {
            const parsedLabels = JSON.parse(strVal);
            if (parsedLabels && typeof parsedLabels === "object" && !Array.isArray(parsedLabels)) {
              for (const [lk, lv] of Object.entries(parsedLabels)) {
                fieldLabels[sanitizePsbString(lk, 120)] = sanitizePsbString(lv, 160);
              }
            }
          } catch {
            throw makeHttpError("Field labels JSON tidak valid.", 400, "INVALID_JSON");
          }
        } else {
          const cleanVal = sanitizePsbString(strVal, LONG_E2EE_FIELDS.has(key) ? 32000 : 4000);
          data[key] = data[key] ? (data[key] + ", " + cleanVal) : cleanVal;
        }
      }
    }
    return { data, pendingFiles, fieldLabels };
  }

  if (contentType.includes("application/json") || contentType.includes("text/plain") || !contentType) {
    if (rawContentLen > MAX_JSON_BODY_BYTES) {
      throw makeHttpError("Ukuran body JSON melebihi batas 10 MB.", 413, "PAYLOAD_TOO_LARGE");
    }
    const rawText = await request.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_JSON_BODY_BYTES) {
      throw makeHttpError("Ukuran body JSON melebihi batas 10 MB.", 413, "PAYLOAD_TOO_LARGE");
    }
    let body;
    try {
      body = JSON.parse(rawText || "{}");
    } catch {
      throw makeHttpError("Body JSON tidak valid.", 400, "INVALID_JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw makeHttpError("Body harus berupa objek JSON.", 400, "INVALID_PAYLOAD");
    }
    const entries = Object.entries(body);
    if (entries.length > MAX_FIELDS) {
      throw makeHttpError("Jumlah field melebihi batas maksimum.", 400, "TOO_MANY_FIELDS");
    }
    const data = {};
    const fieldLabels = {};
    const pendingFiles = [];

    for (const [rawKey, val] of entries) {
      const key = sanitizePsbString(rawKey, 120);
      if (val && typeof val === "object" && !Array.isArray(val) && val.isFile) {
        if (pendingFiles.length >= MAX_FILES) {
          throw makeHttpError("Jumlah berkas melebihi batas maksimum.", 400, "TOO_MANY_FILES");
        }
        const bytes = base64ToBytes(val.data);
        if (bytes.byteLength > MAX_FILE_BYTES) {
          throw makeHttpError("Ukuran berkas melebihi batas 5 MB.", 413, "FILE_TOO_LARGE");
        }
        if (val.fieldLabel) {
          fieldLabels[key] = sanitizePsbString(val.fieldLabel, 160);
        }
        pendingFiles.push({
          fieldKey: key,
          name: sanitizePsbString(val.name || "lampiran", 180),
          mime: normalizeMime(val.mime),
          bytes
        });
      } else {
        data[key] = sanitizeNestedValue(val, key);
      }
    }
    return { data, pendingFiles, fieldLabels };
  }

  throw makeHttpError("Tipe konten tidak didukung.", 415, "UNSUPPORTED_MEDIA_TYPE");
}

function buildDiagnostics(env) {
  const publicKey = String(env.PUBLIC_WRITE_KEY || "").trim();
  const adminKey = String(env.ADMIN_KEY || "").trim();
  return {
    result: "success",
    success: true,
    scriptVersion: SCRIPT_VERSION,
    service: "esantri-psb-cf-r2",
    diagnostics: {
      hasPublicWriteKey: Boolean(publicKey),
      hasAdminKey: Boolean(adminKey),
      keysEqual: Boolean(publicKey && adminKey && constantTimeEqual(publicKey, adminKey)),
      hasR2Binding: Boolean(env.R2_BUCKET),
      hasRateLimiter: Boolean(env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === "function")
    }
  };
}

async function readLegacyIndexReadOnly(env) {
  const obj = await env.R2_BUCKET.get(LEGACY_INDEX_KEY);
  if (!obj) return [];
  try {
    const arr = await obj.json();
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const urlAction = (url.searchParams.get("action") || "").trim();

    if (request.method === "GET" && urlAction === "version") {
      return jsonResponse({
        result: "success",
        success: true,
        scriptVersion: SCRIPT_VERSION,
        service: "esantri-psb-cf-r2"
      });
    }

    if (request.method === "GET" && urlAction === "file") {
      if (!checkAdminAuth(request, env)) {
        return unauthorizedResponse();
      }
      const key = String(url.searchParams.get("key") || "").trim();
      if (!isValidBerkasKey(key)) {
        return jsonResponse({ result: "error", success: false, errorCode: "INVALID_KEY", error: "Kunci berkas tidak valid." }, 400);
      }
      if (!env.R2_BUCKET) {
        return jsonResponse({ result: "error", success: false, error: "Binding R2_BUCKET belum dikonfigurasi." }, 500);
      }
      const obj = await env.R2_BUCKET.get(key);
      if (!obj) {
        return jsonResponse({ result: "error", success: false, error: "Berkas tidak ditemukan." }, 404);
      }
      const headers = new Headers(CORS_HEADERS);
      obj.writeHttpMetadata(headers);
      headers.set("Content-Disposition", "inline");
      headers.set("Cache-Control", "private, no-store");
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(obj.body, { status: 200, headers });
    }

    if (request.method === "GET") {
      if (!checkAdminAuth(request, env)) {
        return unauthorizedResponse();
      }
      if (!env.R2_BUCKET) {
        return jsonResponse({ result: "error", success: false, error: "Binding R2_BUCKET belum dikonfigurasi." }, 500);
      }

      const ta = String(url.searchParams.get("tahunAjaran") || "").trim();
      const cursor = url.searchParams.get("cursor") || undefined;
      const parsedLimit = parseInt(url.searchParams.get("limit") || "100", 10);
      const limit = Math.min(Math.max(Number.isFinite(parsedLimit) ? parsedLimit : 100, 1), 200);
      const prefix = "submissions/" + (ta ? (slugifyYear(ta) + "/") : "");

      const records = [];
      if (!cursor) {
        const legacy = await readLegacyIndexReadOnly(env);
        for (const item of legacy) {
          if (!item || typeof item !== "object") continue;
          if (ta && String(item.tahunAjaranAktif || "") !== ta) continue;
          records.push(item);
        }
      }

      const listed = await env.R2_BUCKET.list({ prefix, cursor, limit });
      const objects = (listed && Array.isArray(listed.objects) ? listed.objects : []).filter((o) => o && o.key && o.key.endsWith(".json"));
      const chunkSize = 10;
      for (let i = 0; i < objects.length; i += chunkSize) {
        const chunk = objects.slice(i, i + chunkSize);
        const fetched = await Promise.all(
          chunk.map(async (entry) => {
            const obj = await env.R2_BUCKET.get(entry.key);
            if (!obj) return null;
            try {
              return await obj.json();
            } catch {
              return null;
            }
          })
        );
        for (const rec of fetched) {
          if (rec && typeof rec === "object") records.push(rec);
        }
      }

      const filterType = String(url.searchParams.get("recordType") || "").trim().toLowerCase();
      const filteredRecords = filterType ? records.filter((rec) => {
        const rt = String(rec.recordType || "").trim().toLowerCase();
        const isTest = rt === "written_test" || String(rec.sheetName || "").toLowerCase().startsWith("hasil tes psb");
        if (filterType === "written_test") return isTest;
        if (filterType === "pendaftar") return !isTest;
        return true;
      }) : records;

      return jsonResponse({
        result: "success",
        success: true,
        scriptVersion: SCRIPT_VERSION,
        records: filteredRecords,
        nextCursor: listed && listed.truncated ? listed.cursor : null,
        truncated: Boolean(listed && listed.truncated)
      });
    }

    if (request.method === "POST") {
      try {
        if (urlAction === "diagnose" || urlAction === "deleteFile") {
          if (!checkAdminAuth(request, env)) {
            return unauthorizedResponse();
          }
          if (urlAction === "diagnose") {
            return jsonResponse(buildDiagnostics(env));
          }
          const rawBody = await request.json().catch(() => ({}));
          const rawTarget = rawBody.key || rawBody.fileKey || rawBody.url || rawBody.fileUrl || url.searchParams.get("key") || "";
          const key = extractBerkasKeyFromInput(rawTarget);
          if (!isValidBerkasKey(key)) {
            return jsonResponse({ result: "error", success: false, errorCode: "INVALID_KEY", error: "Kunci berkas tidak valid." }, 400);
          }
          if (!env.R2_BUCKET) {
            return jsonResponse({ result: "error", success: false, error: "Binding R2_BUCKET belum dikonfigurasi." }, 500);
          }
          await env.R2_BUCKET.delete(key);
          return jsonResponse({ result: "success", success: true, deletedKey: key });
        }

        const isAdmin = checkAdminAuth(request, env);
        const isPublic = checkPublicWriteAuth(request, env);
        if (!isAdmin && !isPublic) {
          return unauthorizedResponse();
        }

        const contentType = String(request.headers.get("Content-Type") || "").toLowerCase();
        if (contentType.includes("multipart/form-data") && !isPublic) {
          return unauthorizedResponse();
        }

        if (!isAdmin) {
          const limited = await checkRateLimit(request, env);
          if (limited) return limited;
        }

        const { data, pendingFiles, fieldLabels } = await parseSubmissionRequest(request);
        const bodyAction = String(data.action || "").trim();

        if (bodyAction === "diagnose") {
          if (!isAdmin) return unauthorizedResponse();
          return jsonResponse(buildDiagnostics(env));
        }

        if (bodyAction === "deleteFile") {
          if (!isAdmin) return unauthorizedResponse();
          const rawTarget = data.key || data.fileKey || data.url || data.fileUrl || "";
          const key = extractBerkasKeyFromInput(rawTarget);
          if (!isValidBerkasKey(key)) {
            return jsonResponse({ result: "error", success: false, errorCode: "INVALID_KEY", error: "Kunci berkas tidak valid." }, 400);
          }
          if (!env.R2_BUCKET) {
            return jsonResponse({ result: "error", success: false, error: "Binding R2_BUCKET belum dikonfigurasi." }, 500);
          }
          await env.R2_BUCKET.delete(key);
          return jsonResponse({ result: "success", success: true, deletedKey: key });
        }

        if (!isPublic) {
          return unauthorizedResponse();
        }

        const hp1 = String(data._hp || "").trim();
        const hp2 = String(data.website_hp || "").trim();
        if (hp1 || hp2) {
          return jsonResponse({ result: "success", success: true }, 200);
        }
        delete data._hp;
        delete data.website_hp;
        delete data.adminKey;
        delete data.publicKey;
        delete data.apiKey;
        delete data.action;

        if (!env.R2_BUCKET) {
          return jsonResponse({ result: "error", success: false, error: "Binding R2_BUCKET belum dikonfigurasi." }, 500);
        }

        for (const pf of pendingFiles) {
          const safeExt = ALLOWED_MIME_TO_EXT[pf.mime];
          if (!safeExt) {
            return jsonResponse({
              result: "error",
              success: false,
              errorCode: "UNSUPPORTED_FILE_TYPE",
              error: "Tipe berkas tidak diizinkan. Hanya PDF, JPG, PNG, dan WebP yang diperbolehkan."
            }, 400);
          }
          if (!verifyMagicBytes(pf.mime, pf.bytes)) {
            return jsonResponse({
              result: "error",
              success: false,
              errorCode: "INVALID_FILE_CONTENT",
              error: "Isi berkas tidak cocok dengan tipe MIME yang dideklarasikan."
            }, 400);
          }
        }

        const nowIso = sanitizePsbString(data.tanggalDaftar || new Date().toISOString(), 64);
        const ta = sanitizePsbString(data.tahunAjaranAktif || "", 64);
        const namaLengkap = sanitizePsbString(data.namaLengkap || data.namaSantri || "santri", 200);
        const yearNum = parseInt(ta.slice(0, 4), 10) || new Date().getFullYear();
        const yearSlug = slugifyYear(ta || String(yearNum));
        const regNumber = sanitizePsbString(data.nomorRegistrasi || "", 64) || makeRegNumber(yearNum);
        data.nomorRegistrasi = regNumber;

        for (const pf of pendingFiles) {
          const safeExt = ALLOWED_MIME_TO_EXT[pf.mime];
          const docKind = detectPsbDocKind(pf.fieldKey, pf.name, fieldLabels[pf.fieldKey] || "");
          const fileName = makeSafeFileName(regNumber, namaLengkap, docKind, safeExt);
          const fileKey = "berkas/" + yearSlug + "/" + fileName;
          await env.R2_BUCKET.put(fileKey, pf.bytes, {
            httpMetadata: { contentType: pf.mime }
          });
          data[pf.fieldKey] = url.origin + "?action=file&key=" + encodeURIComponent(fileKey);
        }

        const id = crypto.randomUUID();
        const submissionKey = "submissions/" + yearSlug + "/" + id + ".json";
        const record = {
          ...data,
          id,
          Timestamp: nowIso,
          status: data.status || "Baru"
        };

        await env.R2_BUCKET.put(submissionKey, JSON.stringify(record), {
          httpMetadata: { contentType: "application/json; charset=utf-8" }
        });

        return jsonResponse({ result: "success", success: true, id, scriptVersion: SCRIPT_VERSION });
      } catch (err) {
        const status = err && err.statusCode ? err.statusCode : 500;
        const payload = { result: "error", success: false, error: err && err.message ? err.message : "Terjadi kesalahan server." };
        if (err && err.errorCode) payload.errorCode = err.errorCode;
        return jsonResponse(payload, status);
      }
    }

    return jsonResponse({ result: "error", success: false, error: "Method not allowed" }, 405);
  }
};`;

/* ============================================================================
 * 4. SUPABASE POSTGRESQL + SUPABASE STORAGE BUCKET SQL SETUP
 * ============================================================================ */
export const PSB_SUPABASE_SQL_SETUP = `-- ============================================================================
-- PERINGATAN MIGRASI (v3):
-- Setelah menjalankan SQL ini, akun admin yang sudah ada TIDAK bisa membaca
-- data PSB sampai didaftarkan di tabel public.psb_admins (RLS akan
-- mengembalikan daftar kosong, bukan galat). Pastikan langsung menjalankan
-- perintah INSERT di langkah 3 di bawah!
-- ============================================================================
-- SETUP SUPABASE POSTGRESQL + STORAGE BUCKET PRIVAT UNTUK PSB eSANTRI (v3)
-- Jalankan di Supabase Dashboard > SQL Editor > New Query > Run
--
-- LANGKAH KEAMANAN ADMIN & PENDAFTARAN:
-- 1) Buat akun admin panitia di Supabase Dashboard > Authentication > Users > Add User.
-- 2) Jalankan seluruh skrip SQL ini di SQL Editor.
-- 3) WAJIB daftarkan akun admin ke public.psb_admins (ganti email sesuai akun Anda):
--    insert into public.psb_admins (user_id, email)
--    select id, email from auth.users where email = 'admin@contoh.com'
--    on conflict do nothing;
-- 4) (Lapisan tambahan / defense in depth) Matikan pendaftaran akun publik di
--    Authentication > Settings > UNCHECK "Allow new users to sign up".
--    Catatan: Policy admin kini memverifikasi daftar public.psb_admins, sehingga
--    keamanan baca/ubah/hapus TIDAK lagi bergantung semata pada pengaturan sign-up.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.psb_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.psb_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.psb_admins FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_psb_admin()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.psb_admins WHERE user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_psb_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_psb_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.psb_is_admin_session()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT public.is_psb_admin();
$$;

REVOKE ALL ON FUNCTION public.psb_is_admin_session() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.psb_is_admin_session() TO authenticated;

CREATE TABLE IF NOT EXISTS public.psb_submissions (
  id TEXT PRIMARY KEY,
  tahun_ajaran TEXT DEFAULT '',
  jenjang_id TEXT DEFAULT '',
  sheet_name TEXT DEFAULT 'PSB Supabase',
  nama_lengkap TEXT DEFAULT '',
  data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_psb_submissions_ta
  ON public.psb_submissions (tahun_ajaran, created_at);

-- Mendukung 1 tabel terpadu untuk Formulir Pendaftaran & Hasil Tes Tertulis PSB
-- (dibedakan lewat kolom sheet_name = 'Hasil Tes PSB' dan data_json->>'recordType' = 'written_test')
CREATE INDEX IF NOT EXISTS idx_psb_submissions_sheet
  ON public.psb_submissions (sheet_name);

ALTER TABLE public.psb_submissions ENABLE ROW LEVEL SECURITY;

-- Hapus policy lama yang terlalu terbuka maupun nama policy sebelumnya (idempoten)
DROP POLICY IF EXISTS "psb_submissions_public_all" ON public.psb_submissions;
DROP POLICY IF EXISTS "psb_submissions_anon_insert" ON public.psb_submissions;
DROP POLICY IF EXISTS "psb_submissions_admin_select" ON public.psb_submissions;
DROP POLICY IF EXISTS "psb_submissions_admin_update" ON public.psb_submissions;
DROP POLICY IF EXISTS "psb_submissions_admin_delete" ON public.psb_submissions;

-- 1. Publik (anon) & authenticated HANYA boleh INSERT dengan validasi bentuk & batas ukuran
CREATE POLICY "psb_submissions_anon_insert"
  ON public.psb_submissions
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    id ~ '^[a-zA-Z0-9_.-]{6,120}$'
    AND length(btrim(coalesce(nama_lengkap, ''))) BETWEEN 1 AND 200
    AND length(coalesce(tahun_ajaran, '')) <= 32
    AND length(coalesce(jenjang_id, '')) <= 32
    AND length(coalesce(sheet_name, '')) <= 100
    AND jsonb_typeof(data_json) = 'object'
    AND pg_column_size(data_json) <= 262144
    AND coalesce(data_json->>'_hp', '') = ''
    AND coalesce(data_json->>'website_hp', '') = ''
  );

-- 2. HANYA Admin terdaftar di public.psb_admins yang boleh membaca, mengubah, atau menghapus data
CREATE POLICY "psb_submissions_admin_select"
  ON public.psb_submissions
  FOR SELECT
  TO authenticated
  USING (public.is_psb_admin());

CREATE POLICY "psb_submissions_admin_update"
  ON public.psb_submissions
  FOR UPDATE
  TO authenticated
  USING (public.is_psb_admin())
  WITH CHECK (public.is_psb_admin());

CREATE POLICY "psb_submissions_admin_delete"
  ON public.psb_submissions
  FOR DELETE
  TO authenticated
  USING (public.is_psb_admin());

-- ============================================================================
-- RATE LIMITER PENDAFTARAN PUBLIK (maks. 20 kiriman/menit per IP hash)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.psb_submission_rate_limits (
  bucket_key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (bucket_key, window_start)
);

REVOKE ALL ON TABLE public.psb_submission_rate_limits FROM PUBLIC, anon, authenticated;
ALTER TABLE public.psb_submission_rate_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.enforce_psb_insert_rate_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_headers JSONB := '{}'::jsonb;
  v_ip TEXT := '';
  v_bucket TEXT;
  v_window TIMESTAMPTZ := date_trunc('minute', NOW());
  v_count INTEGER;
BEGIN
  BEGIN
    v_headers := COALESCE(NULLIF(current_setting('request.headers', true), ''), '{}')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_headers := '{}'::jsonb;
  END;

  v_ip := COALESCE(
    NULLIF(btrim(split_part(COALESCE(v_headers->>'cf-connecting-ip', ''), ',', 1)), ''),
    NULLIF(btrim(split_part(COALESCE(v_headers->>'x-forwarded-for', ''), ',', 1)), ''),
    NULLIF(btrim(COALESCE(v_headers->>'x-real-ip', '')), ''),
    'anon'
  );
  v_bucket := 'psb:' || md5(v_ip);

  DELETE FROM public.psb_submission_rate_limits
  WHERE window_start < NOW() - INTERVAL '15 minutes';

  INSERT INTO public.psb_submission_rate_limits (bucket_key, window_start, request_count)
  VALUES (v_bucket, v_window, 1)
  ON CONFLICT (bucket_key, window_start)
  DO UPDATE SET request_count = public.psb_submission_rate_limits.request_count + 1
  RETURNING request_count INTO v_count;

  IF v_count > 20 THEN
    RAISE EXCEPTION 'Rate limit exceeded: terlalu banyak pendaftaran dari jaringan ini dalam 1 menit.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_psb_insert_rate_limit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_psb_submissions_rate_limit ON public.psb_submissions;
CREATE TRIGGER trg_psb_submissions_rate_limit
  BEFORE INSERT ON public.psb_submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_psb_insert_rate_limit();

-- ============================================================================
-- PENANDA VERSI SKEMA (tanpa membocorkan rahasia)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.psb_schema_version()
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'service', 'esantri-psb-supabase',
    'schemaVersion', 3
  );
$$;

REVOKE ALL ON FUNCTION public.psb_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.psb_schema_version() TO anon, authenticated;

-- ============================================================================
-- STORAGE BUCKET PRIVAT 'psb-berkas' (maks 5MB, khusus PDF/JPG/PNG/WebP)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'psb-berkas',
  'psb-berkas',
  false,
  5242880,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "psb_berkas_public_select" ON storage.objects;
DROP POLICY IF EXISTS "psb_berkas_public_insert" ON storage.objects;
DROP POLICY IF EXISTS "psb_berkas_public_update" ON storage.objects;
DROP POLICY IF EXISTS "psb_berkas_anon_insert" ON storage.objects;
DROP POLICY IF EXISTS "psb_berkas_admin_select" ON storage.objects;
DROP POLICY IF EXISTS "psb_berkas_admin_delete" ON storage.objects;

-- Pembatas laju unggahan berkas Storage (maks. 60 berkas/menit per IP hash)
CREATE OR REPLACE FUNCTION public.psb_storage_insert_allowed()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_headers JSONB := '{}'::jsonb;
  v_ip TEXT := '';
  v_bucket TEXT;
  v_window TIMESTAMPTZ := date_trunc('minute', NOW());
  v_count INTEGER;
BEGIN
  BEGIN
    v_headers := COALESCE(NULLIF(current_setting('request.headers', true), ''), '{}')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_headers := '{}'::jsonb;
  END;

  v_ip := COALESCE(
    NULLIF(btrim(split_part(COALESCE(v_headers->>'cf-connecting-ip', ''), ',', 1)), ''),
    NULLIF(btrim(split_part(COALESCE(v_headers->>'x-forwarded-for', ''), ',', 1)), ''),
    NULLIF(btrim(COALESCE(v_headers->>'x-real-ip', '')), ''),
    'anon'
  );
  v_bucket := 'file:' || md5(v_ip);

  DELETE FROM public.psb_submission_rate_limits
  WHERE window_start < NOW() - INTERVAL '15 minutes';

  INSERT INTO public.psb_submission_rate_limits (bucket_key, window_start, request_count)
  VALUES (v_bucket, v_window, 1)
  ON CONFLICT (bucket_key, window_start)
  DO UPDATE SET request_count = public.psb_submission_rate_limits.request_count + 1
  RETURNING request_count INTO v_count;

  RETURN v_count <= 60;
END;
$$;

REVOKE ALL ON FUNCTION public.psb_storage_insert_allowed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.psb_storage_insert_allowed() TO anon, authenticated;

-- Publik hanya boleh INSERT ke jalur tahun/nama-berkas yang aman (tanpa overwrite / traversal) dan dibatasi laju unggah
CREATE POLICY "psb_berkas_anon_insert"
  ON storage.objects
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    bucket_id = 'psb-berkas'
    AND name NOT LIKE '%..%'
    AND name ~ '^[a-z0-9-]{1,48}/[A-Za-z0-9_-]+\\.(pdf|jpg|jpeg|png|webp)$'
    AND public.psb_storage_insert_allowed()
  );

-- HANYA Admin terdaftar di public.psb_admins yang boleh membaca/unduh atau menghapus berkas
CREATE POLICY "psb_berkas_admin_select"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (bucket_id = 'psb-berkas' AND public.is_psb_admin());

CREATE POLICY "psb_berkas_admin_delete"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'psb-berkas' AND public.is_psb_admin());
`;
