import type { CloudSyncConfig } from '../../types';
import { recordServerTimeSample } from '../../utils/clockSkewMonitor';
import type { FirebaseEffectiveRole } from '../firebaseRolePolicy';
import {
    assertValidSupabasePublicKey,
    createSupabaseSyncSdkClient,
    ensureValidSupabaseSyncToken,
    extractSupabaseBaseUrl,
    getSupabaseSyncSession,
} from '../supabaseClient';
import { CURRENT_SYNC_SUPABASE_SCHEMA_VERSION } from '../syncSupabaseScripts';
import type {
    RecordPullResult,
    RecordPushItemResult,
    RecordStoreAdapter,
    SyncRecordEnvelope,
} from './types';

export const SUPABASE_DEFAULT_MAX_PULL_LIMIT = 150; // Aman di bawah PostgREST db-max-rows default (1000)
export const SUPABASE_DEFAULT_MAX_BATCH_RECORDS = 25;
export const SUPABASE_DEFAULT_MAX_RECORD_BYTES = 900_000; // Aman di bawah batas Realtime Postgres Changes (1024 KB)

export class SupabaseHttpError extends Error {
    readonly status: number;
    readonly code: string;

    constructor(message: string, status: number, code: string = 'SUPABASE_HTTP_ERROR') {
        super(message);
        this.name = 'SupabaseHttpError';
        this.status = status;
        this.code = code;
    }
}

export interface SupabaseSchemaCheckResult {
    service: string;
    schemaVersion: number | null;
    expectedVersion: number;
    isOutdated: boolean;
    protocolVersion: number;
}

export interface SupabaseWhoAmIResult {
    isOwner: boolean;
    userId: string;
    email: string;
    role: FirebaseEffectiveRole;
    label: string;
    tenantId: string;
    serverTime: number;
}

export interface SupabaseMemberSummary {
    userId: string;
    tenantId: string;
    email: string;
    role: FirebaseEffectiveRole;
    label: string;
    createdAt: number;
}

export interface SupabaseInviteCreateResult {
    inviteId: string;
    inviteToken: string;
    tenantId: string;
    role: 'admin' | 'staff' | 'viewer';
    label: string;
    expiresAt: number;
    serverTime: number;
}

export interface SupabaseAcceptInviteResult {
    tenantId: string;
    role: 'admin' | 'staff' | 'viewer';
    label: string;
    serverTime: number;
}

export interface SupabaseWebSocketLike {
    readyState: number;
    onopen: ((ev: any) => void) | null;
    onmessage: ((ev: { data: string }) => void) | null;
    onerror: ((ev: any) => void) | null;
    onclose: ((ev: any) => void) | null;
    send(data: string): void;
    close(code?: number, reason?: string): void;
}

export interface SupabaseRecordStoreAdapterOptions {
    supabaseUrl: string;
    anonKey: string;
    tenantId?: string;
    accessToken?: string;
    getAccessToken?: () => Promise<string | null> | string | null;
    maxBatchRecords?: number;
    maxRecordBytes?: number;
    fetchFn?: typeof fetch;
    webSocketFactory?: (url: string) => SupabaseWebSocketLike;
    heartbeatMs?: number;
    reconnectDelayMs?: number;
}

const isUnauthorizedRpcPayload = (status: number, parsed: any, rawText: string): boolean => {
    if (status === 401) return true;
    const msg = String(parsed?.message || parsed?.error || rawText || '');
    const code = String(parsed?.code || '');
    if (/UNAUTHORIZED|bukan anggota tenant|dicabut|JWT expired|invalid JWT/i.test(msg)) {
        return true;
    }
    if (status === 403 && (code === '42501' || /permission denied|insufficient_privilege/i.test(msg))) {
        return true;
    }
    return false;
};

export class SupabaseRecordStoreAdapter implements RecordStoreAdapter {
    readonly providerId = 'supabase' as const;
    private readonly baseUrl: string;
    private readonly anonKey: string;
    private readonly tenantId: string;
    private readonly staticAccessToken: string;
    private readonly customGetAccessToken?: () => Promise<string | null> | string | null;
    private readonly maxBatchRecords: number;
    private readonly maxRecordBytes: number;
    private readonly fetchFn: typeof fetch;
    private readonly webSocketFactory?: (url: string) => SupabaseWebSocketLike;
    private readonly heartbeatMs: number;
    private readonly reconnectDelayMs: number;

    constructor(options: SupabaseRecordStoreAdapterOptions) {
        const base = extractSupabaseBaseUrl(options.supabaseUrl);
        if (!base) {
            throw new Error('URL Project Supabase belum dikonfigurasi atau tidak valid.');
        }
        this.baseUrl = base;
        this.anonKey = assertValidSupabasePublicKey(options.anonKey);
        this.tenantId = String(options.tenantId || 'default').trim() || 'default';
        this.staticAccessToken = String(options.accessToken || '').trim();
        this.customGetAccessToken = options.getAccessToken;
        this.maxBatchRecords = Math.max(1, Math.min(options.maxBatchRecords ?? SUPABASE_DEFAULT_MAX_BATCH_RECORDS, 50));
        this.maxRecordBytes = Math.max(1024, Math.min(options.maxRecordBytes ?? SUPABASE_DEFAULT_MAX_RECORD_BYTES, 950_000));
        this.fetchFn = options.fetchFn ?? fetch.bind(globalThis);
        this.webSocketFactory = options.webSocketFactory;
        this.heartbeatMs = Math.max(5_000, options.heartbeatMs ?? 25_000);
        this.reconnectDelayMs = Math.max(500, options.reconnectDelayMs ?? 3_000);
    }

    static fromCloudConfig(
        config?: CloudSyncConfig | null,
        overrides?: Partial<SupabaseRecordStoreAdapterOptions>
    ): SupabaseRecordStoreAdapter {
        const url = String(config?.supabaseUrl || '').trim();
        const anonKey = String(config?.supabaseAnonKey || '').trim();
        const tenantId = String(config?.supabasePairedTenantId || 'default').trim() || 'default';
        return new SupabaseRecordStoreAdapter({
            supabaseUrl: url,
            anonKey,
            tenantId,
            ...overrides,
        });
    }

    private async resolveAccessToken(requireAuth: boolean = true): Promise<string | undefined> {
        if (this.customGetAccessToken) {
            const token = await this.customGetAccessToken();
            if (token && token.trim()) return token.trim();
        }
        if (this.staticAccessToken) {
            return this.staticAccessToken;
        }
        const refreshed = await ensureValidSupabaseSyncToken(this.baseUrl, this.anonKey, this.fetchFn);
        if (refreshed) return refreshed;
        const stored = getSupabaseSyncSession(this.baseUrl)?.accessToken;
        if (stored) return stored;
        if (requireAuth) {
            throw new SupabaseHttpError(
                'Sesi login Supabase tidak ditemukan atau sudah habis. Silakan login Supabase terlebih dahulu.',
                401,
                'UNAUTHORIZED'
            );
        }
        return undefined;
    }

    private async callRpc<T = any>(
        rpcName: string,
        params: Record<string, any> = {},
        options?: { allowAnon?: boolean }
    ): Promise<T> {
        const bearer = await this.resolveAccessToken(!options?.allowAnon);
        const sdk = createSupabaseSyncSdkClient({
            supabaseUrl: this.baseUrl,
            anonKey: this.anonKey,
            accessToken: bearer,
            fetchFn: this.fetchFn,
        });

        const { data, error, status } = await sdk.rpc(rpcName, params);
        const parsed: any = data ?? error ?? null;

        if (parsed && typeof parsed.serverTime === 'number' && parsed.serverTime > 0) {
            recordServerTimeSample(parsed.serverTime, 'Supabase');
        }

        if (error) {
            const errCode = String(error.code || '');
            const rawMsg = String(error.message || (error as any)?.details || `HTTP ${status}`);
            if (status === 404 || errCode === 'PGRST202' || /could not find the function/i.test(rawMsg)) {
                throw new SupabaseHttpError(
                    `Fungsi SQL "${rpcName}" belum terpasang di Supabase (PGRST202). Salin dan jalankan Skema SQL Supabase terbaru.`,
                    status || 404,
                    'SCHEMA_MISSING'
                );
            }
            if (isUnauthorizedRpcPayload(status || 400, error, rawMsg)) {
                throw new SupabaseHttpError(rawMsg, 401, 'UNAUTHORIZED');
            }
            throw new SupabaseHttpError(rawMsg, status || 400, errCode || 'SUPABASE_RPC_ERROR');
        }

        return data as T;
    }

    async checkSchemaVersion(): Promise<SupabaseSchemaCheckResult> {
        try {
            const data = await this.callRpc<any>('sync_schema_version', {}, { allowAnon: true });
            if (!data || data.service !== 'esantri-sync-supabase') {
                return {
                    service: String(data?.service || ''),
                    schemaVersion: null,
                    expectedVersion: CURRENT_SYNC_SUPABASE_SCHEMA_VERSION,
                    isOutdated: true,
                    protocolVersion: 1,
                };
            }
            const ver = typeof data.schemaVersion === 'number' ? data.schemaVersion : null;
            return {
                service: 'esantri-sync-supabase',
                schemaVersion: ver,
                expectedVersion: CURRENT_SYNC_SUPABASE_SCHEMA_VERSION,
                isOutdated: ver === null || ver < CURRENT_SYNC_SUPABASE_SCHEMA_VERSION,
                protocolVersion: Number(data.protocolVersion || 1),
            };
        } catch (err) {
            if (err instanceof SupabaseHttpError && err.code === 'SCHEMA_MISSING') {
                return {
                    service: '',
                    schemaVersion: null,
                    expectedVersion: CURRENT_SYNC_SUPABASE_SCHEMA_VERSION,
                    isOutdated: true,
                    protocolVersion: 1,
                };
            }
            throw err;
        }
    }

    async bootstrapTenant(label: string = ''): Promise<{
        tenantId: string;
        role: FirebaseEffectiveRole;
        label: string;
        alreadyMember: boolean;
    }> {
        const data = await this.callRpc<any>('sync_bootstrap_tenant', {
            p_tenant_id: this.tenantId,
            p_label: label,
        });
        return {
            tenantId: String(data?.tenantId || this.tenantId),
            role: (data?.role || 'owner') as FirebaseEffectiveRole,
            label: String(data?.label || label || ''),
            alreadyMember: Boolean(data?.alreadyMember),
        };
    }

    async whoami(tenantOverride?: string): Promise<SupabaseWhoAmIResult> {
        const data = await this.callRpc<any>('sync_whoami', {
            p_tenant_id: tenantOverride !== undefined ? tenantOverride : this.tenantId,
        });
        return {
            isOwner: Boolean(data?.isOwner || data?.role === 'owner'),
            userId: String(data?.userId || ''),
            email: String(data?.email || ''),
            role: (data?.role || 'viewer') as FirebaseEffectiveRole,
            label: String(data?.label || ''),
            tenantId: String(data?.tenantId || this.tenantId),
            serverTime: Number(data?.serverTime || Date.now()),
        };
    }

    async listMembers(): Promise<SupabaseMemberSummary[]> {
        const data = await this.callRpc<any>('sync_list_members', {
            p_tenant_id: this.tenantId,
        });
        return Array.isArray(data?.members) ? data.members : [];
    }

    async updateMemberRole(targetUserId: string, role: 'admin' | 'staff' | 'viewer'): Promise<void> {
        await this.callRpc('sync_update_member_role', {
            p_tenant_id: this.tenantId,
            p_target_user_id: targetUserId,
            p_role: role,
        });
    }

    async revokeMember(targetUserId: string): Promise<void> {
        await this.callRpc('sync_revoke_member', {
            p_tenant_id: this.tenantId,
            p_target_user_id: targetUserId,
        });
    }

    async createInvite(
        role: 'admin' | 'staff' | 'viewer',
        label: string = '',
        ttlHours: number = 24
    ): Promise<SupabaseInviteCreateResult> {
        const clampedTtl = Math.max(1, Math.min(Math.floor(ttlHours || 24), 24));
        const data = await this.callRpc<any>('sync_create_invite', {
            p_tenant_id: this.tenantId,
            p_role: role,
            p_label: label,
            p_ttl_hours: clampedTtl,
        });
        return {
            inviteId: String(data?.inviteId || ''),
            inviteToken: String(data?.inviteToken || ''),
            tenantId: String(data?.tenantId || this.tenantId),
            role: (data?.role || role) as 'admin' | 'staff' | 'viewer',
            label: String(data?.label || label || ''),
            expiresAt: Number(data?.expiresAt || Date.now() + clampedTtl * 3600_000),
            serverTime: Number(data?.serverTime || Date.now()),
        };
    }

    async acceptInvite(inviteToken: string): Promise<SupabaseAcceptInviteResult> {
        const data = await this.callRpc<any>('sync_accept_invite', {
            p_token: String(inviteToken || '').trim(),
        });
        return {
            tenantId: String(data?.tenantId || 'default'),
            role: (data?.role || 'staff') as 'admin' | 'staff' | 'viewer',
            label: String(data?.label || ''),
            serverTime: Number(data?.serverTime || Date.now()),
        };
    }

    async cleanupInvites(): Promise<{ deletedCount: number }> {
        const data = await this.callRpc<any>('sync_cleanup_invites', {
            p_tenant_id: this.tenantId,
        });
        return {
            deletedCount: Number(data?.deletedCount || 0),
        };
    }

    async pullChanges(sinceCursor: string | number | null, limit: number): Promise<RecordPullResult> {
        const sinceNum =
            sinceCursor !== null && sinceCursor !== undefined
                ? Math.max(0, Math.floor(Number(sinceCursor) || 0))
                : 0;
        const safeLimit = Math.max(1, Math.min(Math.floor(Number(limit) || SUPABASE_DEFAULT_MAX_PULL_LIMIT), 200));

        const data = await this.callRpc<any>('sync_pull_changes', {
            p_tenant_id: this.tenantId,
            p_since_seq: sinceNum,
            p_limit: safeLimit,
        });

        return {
            records: Array.isArray(data?.records) ? data.records : [],
            nextCursor: data?.nextCursor ?? sinceNum,
            hasMore: Boolean(data?.hasMore),
            serverTime: Number(data?.serverTime || Date.now()),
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
            const data = await this.callRpc<any>('sync_upsert_batch', {
                p_tenant_id: this.tenantId,
                p_records: chunk,
            });
            if (Array.isArray(data?.results)) {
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

    private buildRealtimeWebSocketUrl(): string {
        const wsBase = this.baseUrl.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
        const qs = new URLSearchParams({
            apikey: this.anonKey,
            vsn: '1.0.0',
        });
        return `${wsBase}/realtime/v1/websocket?${qs.toString()}`;
    }

    /**
     * Berlangganan event Realtime WebSocket Supabase (`postgres_changes` pada `public.esantri_records`).
     * Saat ada mutasi baru pada tenant, callback memicu pull inkremental agar payload terjamin utuh
     * (menghindari batas pemotongan 64-byte milik Realtime jika sebuah record mendekati 1 MB).
     */
    subscribe(
        onChanges: (event: {
            records: SyncRecordEnvelope[];
            cursor: string | number | null;
            serverTime: number;
        }) => void,
        onError?: (error: Error) => void
    ): () => void {
        // Jalur runtime browser produksi memakai client Realtime resmi @supabase/supabase-js
        if (!this.webSocketFactory) {
            let disposed = false;
            let sdkClient: ReturnType<typeof createSupabaseSyncSdkClient> | null = null;
            let channel: ReturnType<ReturnType<typeof createSupabaseSyncSdkClient>['channel']> | null = null;
            let refreshTimer: ReturnType<typeof setInterval> | null = null;

            const cleanup = () => {
                if (refreshTimer) {
                    clearInterval(refreshTimer);
                    refreshTimer = null;
                }
                if (sdkClient && channel) {
                    try {
                        void sdkClient.removeChannel(channel);
                    } catch {}
                    channel = null;
                }
                if (sdkClient) {
                    try {
                        void sdkClient.realtime.disconnect();
                    } catch {}
                    sdkClient = null;
                }
            };

            const startRealtime = async () => {
                if (disposed) return;
                let accessToken: string | undefined;
                try {
                    accessToken = await this.resolveAccessToken(true);
                } catch (err) {
                    onError?.(err as Error);
                    return;
                }
                if (disposed || !accessToken) return;

                sdkClient = createSupabaseSyncSdkClient({
                    supabaseUrl: this.baseUrl,
                    anonKey: this.anonKey,
                    accessToken,
                    fetchFn: this.fetchFn,
                });
                void sdkClient.realtime.setAuth(accessToken);

                channel = sdkClient
                    .channel(`esantri:public:esantri_records:${this.tenantId}`)
                    .on(
                        'postgres_changes',
                        {
                            event: '*',
                            schema: 'public',
                            table: 'esantri_records',
                            filter: `tenant_id=eq.${this.tenantId}`,
                        },
                        (payload: any) => {
                            if (disposed) return;
                            const row = payload?.new || payload?.record;
                            const seq = row?.server_seq ? Number(row.server_seq) : null;
                            onChanges({
                                records: [],
                                cursor: seq,
                                serverTime: Date.now(),
                            });
                        }
                    )
                    .subscribe((status, err) => {
                        if (disposed) return;
                        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                            onError?.(err || new Error(`Supabase Realtime status: ${status}`));
                        }
                    });

                refreshTimer = setInterval(async () => {
                    if (disposed || !sdkClient) return;
                    try {
                        const latestToken = await this.resolveAccessToken(false);
                        if (!disposed && sdkClient && latestToken && latestToken !== accessToken) {
                            accessToken = latestToken;
                            void sdkClient.realtime.setAuth(latestToken);
                        }
                    } catch {
                        // abaikan gagal refresh periodik di interval heartbeat
                    }
                }, this.heartbeatMs);
            };

            void startRealtime();
            return () => {
                disposed = true;
                cleanup();
            };
        }

        const wsFactory = this.webSocketFactory;

        let disposed = false;
        let ws: SupabaseWebSocketLike | null = null;
        let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
        let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
        let refCounter = 1;
        const topic = `realtime:public:esantri_records:${this.tenantId}`;

        const clearTimers = () => {
            if (heartbeatTimer) {
                clearInterval(heartbeatTimer);
                heartbeatTimer = null;
            }
            if (reconnectTimer) {
                clearTimeout(reconnectTimer);
                reconnectTimer = null;
            }
        };

        const closeSocket = () => {
            if (heartbeatTimer) {
                clearInterval(heartbeatTimer);
                heartbeatTimer = null;
            }
            if (ws) {
                ws.onopen = null;
                ws.onmessage = null;
                ws.onerror = null;
                ws.onclose = null;
                try {
                    ws.close(1000, 'unsubscribe');
                } catch {}
                ws = null;
            }
        };

        const connect = async () => {
            if (disposed) return;
            let accessToken: string | undefined;
            try {
                accessToken = await this.resolveAccessToken(true);
            } catch (err) {
                onError?.(err as Error);
                return;
            }
            if (disposed || !accessToken) return;

            try {
                ws = wsFactory(this.buildRealtimeWebSocketUrl());
            } catch (err) {
                onError?.(err as Error);
                return;
            }

            const joinRef = String(refCounter++);
            ws.onopen = () => {
                if (disposed || !ws) return;
                ws.send(
                    JSON.stringify({
                        topic,
                        event: 'phx_join',
                        payload: {
                            config: {
                                broadcast: { ack: false, self: false },
                                presence: { key: '' },
                                postgres_changes: [
                                    {
                                        event: '*',
                                        schema: 'public',
                                        table: 'esantri_records',
                                        filter: `tenant_id=eq.${this.tenantId}`,
                                    },
                                ],
                            },
                            access_token: accessToken,
                        },
                        ref: joinRef,
                        join_ref: joinRef,
                    })
                );

                heartbeatTimer = setInterval(async () => {
                    if (disposed || !ws || ws.readyState !== 1) return;
                    ws.send(
                        JSON.stringify({
                            topic: 'phoenix',
                            event: 'heartbeat',
                            payload: {},
                            ref: String(refCounter++),
                        })
                    );
                    // Perbarui token ke socket jika baru direfresh
                    try {
                        const latestToken = await this.resolveAccessToken(false);
                        if (!disposed && ws && ws.readyState === 1 && latestToken && latestToken !== accessToken) {
                            accessToken = latestToken;
                            ws.send(
                                JSON.stringify({
                                    topic,
                                    event: 'access_token',
                                    payload: { access_token: latestToken },
                                    ref: String(refCounter++),
                                })
                            );
                        }
                    } catch {
                        // ignore token refresh check errors inside heartbeat
                    }
                }, this.heartbeatMs);
            };

            ws.onmessage = (ev) => {
                if (disposed || !ev?.data) return;
                let msg: any;
                try {
                    msg = JSON.parse(ev.data);
                } catch {
                    return;
                }
                if (msg?.event === 'postgres_changes') {
                    const rawData = msg?.payload?.data || msg?.payload;
                    const row = rawData?.record || rawData?.new;
                    const seq = row?.server_seq ? Number(row.server_seq) : null;
                    onChanges({
                        records: [],
                        cursor: seq,
                        serverTime: Date.now(),
                    });
                } else if (msg?.event === 'phx_reply' && msg?.payload?.status === 'error') {
                    const reason =
                        msg?.payload?.response?.reason ||
                        JSON.stringify(msg?.payload?.response || 'Realtime join error');
                    onError?.(new Error(`Supabase Realtime channel error: ${reason}`));
                }
            };

            ws.onerror = () => {
                if (disposed) return;
                onError?.(new Error('Koneksi WebSocket Supabase Realtime mengalami gangguan.'));
            };

            ws.onclose = () => {
                closeSocket();
                if (!disposed) {
                    reconnectTimer = setTimeout(() => {
                        void connect();
                    }, this.reconnectDelayMs);
                }
            };
        };

        void connect();

        return () => {
            disposed = true;
            clearTimers();
            closeSocket();
        };
    }
}
