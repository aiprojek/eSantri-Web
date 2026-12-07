import type { CloudSyncConfig } from '../../types';
import { recordServerTimeSample } from '../../utils/clockSkewMonitor';
import type { FirebaseEffectiveRole } from '../firebaseRolePolicy';
import { CURRENT_SYNC_D1_WORKER_SCRIPT_VERSION } from '../syncD1WorkerScripts';
import type {
    RecordPullResult,
    RecordPushItemResult,
    RecordStoreAdapter,
    SyncRecordEnvelope,
} from './types';

export const D1_DEFAULT_MAX_BATCH_RECORDS = 25;
export const D1_DEFAULT_MAX_RECORD_BYTES = 1_500_000;

export class D1WorkerHttpError extends Error {
    readonly status: number;
    readonly code: string;

    constructor(message: string, status: number, code: string = 'D1_HTTP_ERROR') {
        super(message);
        this.name = 'D1WorkerHttpError';
        this.status = status;
        this.code = code;
    }
}

export interface D1VersionCheckResult {
    service: string;
    scriptVersion: number;
    protocolVersion: number;
    expectedVersion: number;
    isOutdated: boolean;
}

export interface D1WhoAmIResult {
    isOwner: boolean;
    memberId: string;
    role: FirebaseEffectiveRole;
    label: string;
    tenantId: string;
    serverTime: number;
}

export interface D1MemberSummary {
    memberId: string;
    tenantId: string;
    role: 'admin' | 'staff' | 'viewer';
    label: string;
    createdAt: number;
    revokedAt: number | null;
}

export interface D1CreateMemberResult {
    member: D1MemberSummary;
    memberKey: string;
    serverTime: number;
}

export interface D1RecordStoreAdapterOptions {
    workerUrl: string;
    ownerKey?: string;
    memberKey?: string;
    legacyApiToken?: string;
    tenantId?: string;
    maxBatchRecords?: number;
    maxRecordBytes?: number;
    fetchFn?: typeof fetch;
}

export class D1RecordStoreAdapter implements RecordStoreAdapter {
    readonly providerId = 'cloudflare_d1' as const;
    private readonly baseUrl: string;
    private readonly ownerKey: string;
    private readonly memberKey: string;
    private readonly legacyApiToken: string;
    private readonly tenantId: string;
    private readonly maxBatchRecords: number;
    private readonly maxRecordBytes: number;
    private readonly fetchFn: typeof fetch;

    constructor(options: D1RecordStoreAdapterOptions) {
        const cleanUrl = String(options.workerUrl || '').trim().replace(/\/+$/, '');
        if (!cleanUrl) {
            throw new Error('URL Cloudflare Worker D1 belum dikonfigurasi.');
        }
        this.baseUrl = cleanUrl;
        this.ownerKey = String(options.ownerKey || '').trim();
        this.memberKey = String(options.memberKey || '').trim();
        this.legacyApiToken = String(options.legacyApiToken || '').trim();
        this.tenantId = String(options.tenantId || 'default').trim() || 'default';
        this.maxBatchRecords = Math.max(1, Math.min(options.maxBatchRecords ?? D1_DEFAULT_MAX_BATCH_RECORDS, 50));
        this.maxRecordBytes = Math.max(1024, options.maxRecordBytes ?? D1_DEFAULT_MAX_RECORD_BYTES);
        this.fetchFn = options.fetchFn ?? fetch.bind(globalThis);
    }

    static fromCloudConfig(
        config?: CloudSyncConfig | null,
        fetchFn?: typeof fetch
    ): D1RecordStoreAdapter {
        const url = String(config?.d1WorkerUrl || '').trim();
        const ownerKey = String(config?.d1OwnerKey || '').trim();
        const memberKey = String(config?.d1MemberKey || '').trim();
        const legacyApiToken = String(config?.d1ApiToken || '').trim();
        const tenantId = String(config?.d1TenantId || 'default').trim() || 'default';

        if (!url) {
            throw new Error('URL Cloudflare Worker D1 belum dikonfigurasi.');
        }
        if (!ownerKey && !memberKey && !legacyApiToken) {
            throw new Error('Kunci akses D1 (Owner Key atau Member Key) belum diisi.');
        }

        return new D1RecordStoreAdapter({
            workerUrl: url,
            ownerKey,
            memberKey,
            legacyApiToken,
            tenantId,
            fetchFn,
        });
    }

    private buildAuthHeaders(preferOwner: boolean = false): Record<string, string> {
        if (preferOwner && this.ownerKey) {
            return { 'X-Owner-Key': this.ownerKey };
        }
        if (this.ownerKey) {
            return { 'X-Owner-Key': this.ownerKey };
        }
        if (this.memberKey) {
            return { 'X-Member-Key': this.memberKey };
        }
        if (this.legacyApiToken) {
            return { Authorization: `Bearer ${this.legacyApiToken}` };
        }
        throw new Error('Kunci akses Worker D1 tidak tersedia.');
    }

    private async requestJson<T = any>(
        path: string,
        init: RequestInit = {},
        options?: { skipAuth?: boolean; preferOwner?: boolean }
    ): Promise<T> {
        const headers: Record<string, string> = {
            ...(options?.skipAuth ? {} : this.buildAuthHeaders(options?.preferOwner)),
            ...(init.headers as Record<string, string> | undefined),
        };
        if (init.body && !headers['Content-Type']) {
            headers['Content-Type'] = 'application/json';
        }

        const res = await this.fetchFn(`${this.baseUrl}${path}`, {
            ...init,
            headers,
        });

        let parsed: any = null;
        const text = await res.text().catch(() => '');
        if (text) {
            try {
                parsed = JSON.parse(text);
            } catch {
                parsed = { error: text };
            }
        }

        if (parsed && typeof parsed.serverTime === 'number' && parsed.serverTime > 0) {
            recordServerTimeSample(parsed.serverTime, 'Cloudflare D1');
        }

        if (!res.ok) {
            const errCode = parsed?.errorCode || (res.status === 401 ? 'UNAUTHORIZED' : 'D1_HTTP_ERROR');
            const errMsg = parsed?.error || `HTTP ${res.status} dari Worker D1`;
            throw new D1WorkerHttpError(errMsg, res.status, errCode);
        }

        return parsed as T;
    }

    async checkVersion(): Promise<D1VersionCheckResult> {
        const data = await this.requestJson<any>('/version', { method: 'GET' }, { skipAuth: true });
        const scriptVersion = Number(data?.scriptVersion || 0);
        return {
            service: String(data?.service || ''),
            scriptVersion,
            protocolVersion: Number(data?.protocolVersion || 1),
            expectedVersion: CURRENT_SYNC_D1_WORKER_SCRIPT_VERSION,
            isOutdated: scriptVersion < CURRENT_SYNC_D1_WORKER_SCRIPT_VERSION,
        };
    }

    async whoami(): Promise<D1WhoAmIResult> {
        const qs = new URLSearchParams({ tenant: this.tenantId });
        const data = await this.requestJson<any>(`/whoami?${qs.toString()}`, { method: 'GET' });
        return {
            isOwner: Boolean(data.isOwner),
            memberId: String(data.memberId || 'owner'),
            role: (data.role || 'viewer') as FirebaseEffectiveRole,
            label: String(data.label || ''),
            tenantId: String(data.tenantId || this.tenantId),
            serverTime: Number(data.serverTime || Date.now()),
        };
    }

    async listMembers(): Promise<D1MemberSummary[]> {
        if (!this.ownerKey) {
            throw new Error('OWNER_KEY wajib diisi di perangkat ini untuk melihat daftar anggota.');
        }
        const qs = new URLSearchParams({ tenant: this.tenantId });
        const data = await this.requestJson<any>(`/members?${qs.toString()}`, { method: 'GET' }, { preferOwner: true });
        return Array.isArray(data.members) ? data.members : [];
    }

    async createMember(role: 'admin' | 'staff' | 'viewer', label: string): Promise<D1CreateMemberResult> {
        if (!this.ownerKey) {
            throw new Error('OWNER_KEY wajib diisi untuk membuat Kunci Anggota baru.');
        }
        return this.requestJson<D1CreateMemberResult>(
            '/members',
            {
                method: 'POST',
                body: JSON.stringify({ tenant: this.tenantId, role, label }),
            },
            { preferOwner: true }
        );
    }

    async updateMemberRole(memberId: string, role: 'admin' | 'staff' | 'viewer'): Promise<void> {
        if (!this.ownerKey) {
            throw new Error('OWNER_KEY wajib diisi untuk mengubah role anggota.');
        }
        await this.requestJson(
            '/members/role',
            {
                method: 'POST',
                body: JSON.stringify({ tenant: this.tenantId, memberId, role }),
            },
            { preferOwner: true }
        );
    }

    async revokeMember(memberId: string): Promise<void> {
        if (!this.ownerKey) {
            throw new Error('OWNER_KEY wajib diisi untuk mencabut akses anggota.');
        }
        await this.requestJson(
            '/members/revoke',
            {
                method: 'POST',
                body: JSON.stringify({ tenant: this.tenantId, memberId }),
            },
            { preferOwner: true }
        );
    }

    async pullChanges(sinceCursor: string | number | null, limit: number): Promise<RecordPullResult> {
        const sinceNum = sinceCursor !== null && sinceCursor !== undefined ? Math.max(0, Math.floor(Number(sinceCursor) || 0)) : 0;
        const safeLimit = Math.max(1, Math.min(Math.floor(Number(limit) || 100), 200));
        const qs = new URLSearchParams({
            tenant: this.tenantId,
            since: String(sinceNum),
            limit: String(safeLimit),
        });
        const data = await this.requestJson<any>(`/changes?${qs.toString()}`, { method: 'GET' });
        return {
            records: Array.isArray(data.records) ? data.records : [],
            nextCursor: data.nextCursor ?? sinceNum,
            hasMore: Boolean(data.hasMore),
            serverTime: Number(data.serverTime || Date.now()),
        };
    }

    async pushBatch(records: Omit<SyncRecordEnvelope, 'serverSeq'>[]): Promise<RecordPushItemResult[]> {
        if (records.length === 0) return [];

        const encoder = new TextEncoder();
        const validItems: Omit<SyncRecordEnvelope, 'serverSeq'>[] = [];
        const preRejected = new Map<number, RecordPushItemResult>();

        records.forEach((rec, idx) => {
            const serialized = typeof rec.data === 'string' ? rec.data : JSON.stringify(rec.data ?? {});
            if (encoder.encode(serialized).byteLength > this.maxRecordBytes) {
                preRejected.set(idx, {
                    status: 'rejected',
                    table: rec.table,
                    id: rec.id,
                    reason: 'validation_error',
                });
            } else {
                validItems.push(rec);
            }
        });

        const networkResults: RecordPushItemResult[] = [];
        for (let i = 0; i < validItems.length; i += this.maxBatchRecords) {
            const chunk = validItems.slice(i, i + this.maxBatchRecords);
            const data = await this.requestJson<any>('/batch', {
                method: 'POST',
                body: JSON.stringify({
                    tenant: this.tenantId,
                    records: chunk,
                }),
            });
            if (Array.isArray(data.results)) {
                networkResults.push(...data.results);
            }
        }

        if (preRejected.size === 0) {
            return networkResults;
        }

        const merged: RecordPushItemResult[] = [];
        let netIdx = 0;
        for (let i = 0; i < records.length; i++) {
            const localErr = preRejected.get(i);
            if (localErr) {
                merged.push(localErr);
            } else if (netIdx < networkResults.length) {
                merged.push(networkResults[netIdx]);
                netIdx += 1;
            }
        }
        return merged;
    }
}
