import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { createHash, webcrypto } from 'node:crypto';
import { initialSettings } from '../data/mock';
import {
    lockDeviceVault,
    setupE2eeConfig,
    unlockWithPassword,
} from '../services/e2eeService';
import {
    canRoleReadTable,
    canRoleWriteTable,
    clearFirebaseSyncNotices,
    ESANTRI_FB_WRITE_BLOCKED_EVENT,
    getFirebaseSyncNotices,
    resetFirebaseSyncRoleState,
    type FirebaseEffectiveRole,
} from '../services/firebaseRolePolicy';
import {
    clearRecordStorePlaintextQuarantine,
    getPendingRecordOpsCount,
    getRecordStoreCursor,
    getRecordStorePlaintextQuarantine,
    pullRecordStoreChanges,
    pushAllToRecordStore,
    pushRecordStorePending,
    reencryptQuarantinedRecordStoreDocs,
    startRecordStoreSync,
} from '../services/recordStoreSync';
import {
    SupabaseRecordStoreAdapter,
    type SupabaseWebSocketLike,
} from '../services/syncProviders/supabaseAdapter';
import { CURRENT_SYNC_SUPABASE_SCHEMA_VERSION } from '../services/syncSupabaseScripts';
import { resetClockSkewStatus } from '../utils/clockSkewMonitor';
import {
    createVirtualSyncDevice,
    destroyVirtualSyncDevice,
    normalizeRecordForConvergenceCompare,
    type VirtualSyncDevice,
} from './helpers/syncConvergenceHarness';
import type { Inventaris, SaldoSantri, Santri, TransaksiSaldo } from '../types';

const SB_URL = 'https://convpondok.supabase.co';
const ANON_KEY = 'sb_publishable_convergence_key_12345';

const makeJwt = (sub: string, email: string): string => {
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify({ sub, email, role: 'authenticated' })).toString('base64url');
    return `${h}.${p}.sig`;
};

const createMemoryStorage = (): Storage => {
    const map = new Map<string, string>();
    return {
        get length() { return map.size; },
        clear() { map.clear(); },
        getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
        key(i: number) { return Array.from(map.keys())[i] ?? null; },
        removeItem(k: string) { map.delete(k); },
        setItem(k: string, v: string) { map.set(k, String(v)); },
    };
};

const installBrowserEnv = () => {
    if (!globalThis.crypto?.subtle) {
        Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    }
    const ls = createMemoryStorage();
    const ss = createMemoryStorage();
    const emitter = new EventTarget();
    (globalThis as any).localStorage = ls;
    (globalThis as any).sessionStorage = ss;
    if (typeof (globalThis as any).CustomEvent === 'undefined') {
        (globalThis as any).CustomEvent = class CustomEventShim extends Event {
            detail: any;
            constructor(type: string, init?: { detail?: any }) {
                super(type);
                this.detail = init?.detail;
            }
        };
    }
    (globalThis as any).window = {
        crypto: webcrypto,
        localStorage: ls,
        sessionStorage: ss,
        indexedDB: globalThis.indexedDB,
        addEventListener: emitter.addEventListener.bind(emitter),
        removeEventListener: emitter.removeEventListener.bind(emitter),
        dispatchEvent: emitter.dispatchEvent.bind(emitter),
    };
};

interface FakeRecordRow {
    tenantId: string;
    tableName: string;
    recordId: string;
    serverSeq: number;
    deleted: boolean;
    lastModified: number;
    updatedBy: string;
    payload: any;
}

class InMemorySupabaseServer {
    seqByTenant = new Map<string, number>();
    records = new Map<string, FakeRecordRow>();
    members = new Map<string, { tenantId: string; userId: string; email: string; role: FirebaseEffectiveRole; label: string; createdAt: number }>();
    invites = new Map<string, { inviteId: string; tokenHash: string; tenantId: string; role: 'admin' | 'staff' | 'viewer'; label: string; expiresAt: number; usedAt: number | null }>();
    sockets = new Set<{ tenantId: string; socket: SupabaseWebSocketLike }>();

    private parseCaller(headers: Headers): { userId: string; email: string } | null {
        const auth = headers.get('Authorization') || headers.get('authorization') || '';
        const token = auth.replace(/^Bearer\s+/i, '').trim();
        if (!token.startsWith('eyJ')) return null;
        try {
            const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
            return { userId: String(payload.sub || ''), email: String(payload.email || '') };
        } catch {
            return null;
        }
    }

    createWebSocketFactory = (tenantId: string) => (_url: string): SupabaseWebSocketLike => {
        const sock: SupabaseWebSocketLike = {
            readyState: 1,
            onopen: null,
            onmessage: null,
            onerror: null,
            onclose: null,
            send: () => {},
            close: () => {
                sock.readyState = 3;
                this.sockets.delete(entry);
            },
        };
        const entry = { tenantId, socket: sock };
        this.sockets.add(entry);
        setTimeout(() => sock.onopen?.({}), 0);
        return sock;
    };

    private broadcastChange(tenantId: string, serverSeq: number) {
        for (const entry of this.sockets) {
            if (entry.tenantId === tenantId && entry.socket.readyState === 1) {
                entry.socket.onmessage?.({
                    data: JSON.stringify({
                        topic: `realtime:esantri:${tenantId}`,
                        event: 'postgres_changes',
                        payload: {
                            data: {
                                type: 'UPDATE',
                                table: 'esantri_records',
                                record: { tenant_id: tenantId, server_seq: serverSeq },
                            },
                        },
                        ref: null,
                    }),
                });
            }
        }
    }

    fetch: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers || {});
        const rpcName = url.split('/rest/v1/rpc/')[1]?.split('?')[0] || '';
        const body = init?.body ? JSON.parse(String(init.body)) : {};

        if (rpcName === 'sync_schema_version') {
            return new Response(
                JSON.stringify({
                    service: 'esantri-sync-supabase',
                    schemaVersion: CURRENT_SYNC_SUPABASE_SCHEMA_VERSION,
                    protocolVersion: 1,
                    serverTime: Date.now(),
                }),
                { status: 200 }
            );
        }

        const caller = this.parseCaller(headers);
        if (!caller || !caller.userId) {
            return new Response(JSON.stringify({ message: 'UNAUTHORIZED' }), { status: 401 });
        }

        const tenantId = String(body.p_tenant_id || 'default').trim() || 'default';
        const memberKey = `${tenantId}|${caller.userId}`;
        const member = this.members.get(memberKey);

        if (rpcName === 'sync_bootstrap_tenant') {
            const existingOwner = Array.from(this.members.values()).find(
                (m) => m.tenantId === tenantId && m.role === 'owner'
            );
            if (existingOwner && existingOwner.userId !== caller.userId) {
                return new Response(JSON.stringify({ message: 'Tenant sudah memiliki Owner' }), { status: 400 });
            }
            const next = {
                tenantId,
                userId: caller.userId,
                email: caller.email,
                role: 'owner' as const,
                label: String(body.p_label || 'Pemilik Utama'),
                createdAt: Date.now(),
            };
            this.members.set(memberKey, next);
            return new Response(JSON.stringify({ ...next, isOwner: true, serverTime: Date.now() }), { status: 200 });
        }

        if (rpcName === 'sync_accept_invite') {
            const tokenHash = createHash('sha256').update(String(body.p_token || body.p_invite_token || '')).digest('hex');
            const invite = Array.from(this.invites.values()).find((i) => i.tokenHash === tokenHash);
            if (!invite || invite.usedAt !== null || invite.expiresAt <= Date.now()) {
                return new Response(
                    JSON.stringify({ message: 'Undangan tidak ditemukan, kedaluwarsa, atau sudah terpakai' }),
                    { status: 400 }
                );
            }
            invite.usedAt = Date.now();
            this.members.set(`${invite.tenantId}|${caller.userId}`, {
                tenantId: invite.tenantId,
                userId: caller.userId,
                email: caller.email,
                role: invite.role,
                label: invite.label,
                createdAt: Date.now(),
            });
            return new Response(
                JSON.stringify({ tenantId: invite.tenantId, role: invite.role, label: invite.label, serverTime: Date.now() }),
                { status: 200 }
            );
        }

        if (!member) {
            return new Response(JSON.stringify({ message: 'UNAUTHORIZED: bukan anggota tenant' }), { status: 401 });
        }

        if (rpcName === 'sync_whoami') {
            return new Response(
                JSON.stringify({
                    isOwner: member.role === 'owner',
                    userId: member.userId,
                    email: member.email,
                    role: member.role,
                    label: member.label,
                    tenantId,
                    serverTime: Date.now(),
                }),
                { status: 200 }
            );
        }

        if (rpcName === 'sync_create_invite') {
            if (member.role !== 'owner' && member.role !== 'admin') {
                return new Response(JSON.stringify({ message: 'UNAUTHORIZED' }), { status: 401 });
            }
            const rawToken = `sb_inv_${Math.random().toString(36).slice(2)}_${Date.now()}`;
            const tokenHash = createHash('sha256').update(rawToken).digest('hex');
            const inviteId = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const role = (body.p_role || 'staff') as 'admin' | 'staff' | 'viewer';
            const label = String(body.p_label || '');
            const expiresAt = Date.now() + Math.min(Number(body.p_ttl_hours || 24), 24) * 3600_000;
            this.invites.set(inviteId, { inviteId, tokenHash, tenantId, role, label, expiresAt, usedAt: null });
            return new Response(
                JSON.stringify({ inviteId, inviteToken: rawToken, tenantId, role, label, expiresAt, serverTime: Date.now() }),
                { status: 200 }
            );
        }

        if (rpcName === 'sync_revoke_member') {
            if (member.role !== 'owner') {
                return new Response(JSON.stringify({ message: 'UNAUTHORIZED' }), { status: 401 });
            }
            this.members.delete(`${tenantId}|${body.p_target_user_id}`);
            return new Response(JSON.stringify({ revoked: true, serverTime: Date.now() }), { status: 200 });
        }

        const formatEnvelopeId = (tbl: string, recId: string): string | number => {
            if (
                /^[0-9]+$/.test(recId) &&
                !['settings', 'auditLogs', 'digitalAssets'].includes(tbl) &&
                recId.length <= 15
            ) {
                return Number(recId);
            }
            return recId;
        };

        if (rpcName === 'sync_pull_changes') {
            const afterSeq = Number(body.p_since_seq ?? body.p_after_seq ?? 0);
            const limit = Math.min(Number(body.p_limit || 150), 200);
            const sorted = Array.from(this.records.values())
                .filter((r) => r.tenantId === tenantId && r.serverSeq > afterSeq)
                .sort((a, b) => a.serverSeq - b.serverSeq);
            const windowRows = sorted.slice(0, limit);
            const lastWindowSeq = windowRows.length > 0 ? windowRows[windowRows.length - 1].serverSeq : afterSeq;
            const visible = windowRows
                .filter((r) => canRoleReadTable(member.role, r.tableName))
                .map((r) => ({
                    table: r.tableName,
                    id: formatEnvelopeId(r.tableName, r.recordId),
                    data: r.payload,
                    deleted: r.deleted,
                    lastModified: r.lastModified,
                    serverSeq: r.serverSeq,
                }));
            return new Response(
                JSON.stringify({
                    records: visible,
                    nextCursor: lastWindowSeq,
                    hasMore: sorted.length > limit,
                    serverTime: Date.now(),
                }),
                { status: 200 }
            );
        }

        if (rpcName === 'sync_upsert_batch') {
            const items: any[] = Array.isArray(body.p_records) ? body.p_records : [];
            const results: any[] = [];
            let highestSeq = this.seqByTenant.get(tenantId) || 0;
            let didMutate = false;

            for (const item of items) {
                const tableName = String(item.table ?? item.tableName ?? '');
                const rawId = item.id ?? item.recordId ?? '';
                const recordId = String(rawId);
                const deleted = Boolean(item.deleted);
                const lastModified = Number(item.lastModified || 0);
                const op = deleted ? 'delete' : 'update';
                if (!canRoleWriteTable(member.role, tableName, op)) {
                    results.push({ table: tableName, id: rawId, status: 'rejected', reason: 'permission_denied' });
                    continue;
                }
                const key = `${tenantId}|${tableName}|${recordId}`;
                const existing = this.records.get(key);
                if (existing && existing.lastModified > lastModified) {
                    results.push({
                        table: tableName,
                        id: rawId,
                        status: 'rejected',
                        reason: 'version_conflict',
                        currentRecord: {
                            table: tableName,
                            id: formatEnvelopeId(tableName, existing.recordId),
                            data: existing.payload,
                            deleted: existing.deleted,
                            lastModified: existing.lastModified,
                            serverSeq: existing.serverSeq,
                        },
                    });
                    continue;
                }

                highestSeq += 1;
                this.seqByTenant.set(tenantId, highestSeq);
                const stored: FakeRecordRow = {
                    tenantId,
                    tableName,
                    recordId,
                    serverSeq: highestSeq,
                    deleted,
                    lastModified,
                    updatedBy: member.userId,
                    payload: item.data,
                };
                this.records.set(key, stored);
                didMutate = true;
                results.push({ table: tableName, id: rawId, status: 'accepted', serverSeq: highestSeq });
            }

            if (didMutate) {
                this.broadcastChange(tenantId, highestSeq);
            }
            return new Response(JSON.stringify({ results, serverTime: Date.now() }), { status: 200 });
        }

        return new Response(JSON.stringify({ message: `Unknown RPC ${rpcName}` }), { status: 404 });
    };
}

describe('Fase S: Konvergensi Multi-Perangkat Supabase (Record-Store + WebSocket Realtime)', () => {
    let server: InMemorySupabaseServer;
    let devices: VirtualSyncDevice[] = [];
    let stops: Array<() => void> = [];

    const ownerToken = makeJwt('owner-uid-1', 'owner@pondok.id');
    const staffToken = makeJwt('staff-uid-2', 'staff@pondok.id');
    const viewerToken = makeJwt('viewer-uid-3', 'viewer@pondok.id');
    const intruderToken = makeJwt('intruder-uid-4', 'intruder@pondok.id');

    beforeAll(() => installBrowserEnv());

    beforeEach(() => {
        installBrowserEnv();
        lockDeviceVault();
        resetClockSkewStatus();
        resetFirebaseSyncRoleState();
        clearFirebaseSyncNotices();
        clearRecordStorePlaintextQuarantine();
        server = new InMemorySupabaseServer();
        devices = [];
        stops = [];
    });

    afterEach(async () => {
        for (const s of stops) {
            try { s(); } catch {}
        }
        vi.restoreAllMocks();
        for (const d of devices) {
            await destroyVirtualSyncDevice(d);
        }
    });

    const newDev = async (name: string, username: string) => {
        const d = await createVirtualSyncDevice({ name, username });
        devices.push(d);
        await d.database.settings.put({
            ...initialSettings,
            id: 1,
            namaPonpes: 'Ponpes Supabase Test',
            lastModified: d.clockMs,
            cloudSyncConfig: d.config,
        });
        return d;
    };

    const makeAdapter = (accessToken: string, tenantId: string = 'default') =>
        new SupabaseRecordStoreAdapter({
            supabaseUrl: SB_URL,
            anonKey: ANON_KEY,
            tenantId,
            accessToken,
            fetchFn: server.fetch,
            webSocketFactory: server.createWebSocketFactory(tenantId),
            reconnectDelayMs: 500,
        });

    const makeSantri = (id: number, nama: string, ts: number): Santri => ({
        id,
        nis: String(id),
        namaLengkap: nama,
        jenisKelamin: 'Laki-laki',
        jenisSantri: 'Mukim',
        tempatLahir: 'Bandung',
        tanggalLahir: '2010-01-01',
        kewarganegaraan: 'WNI',
        alamat: { detail: 'Jl. Pondok No. 1' },
        namaAyah: 'Ayah',
        namaIbu: 'Ibu',
        jenjangId: 1,
        kelasId: 1,
        rombelId: 1,
        status: 'Aktif',
        tanggalMasuk: '2024-07-01',
        lastModified: ts,
    });

    it('1. Bootstrap Owner, undangan pairing sekali pakai 24j, isolasi peran Staff/Viewer & LWW konvergensi', async () => {
        const ownerDev = await newDev('owner', 'owner');
        const staffDev = await newDev('staff', 'staff');
        const viewerDev = await newDev('viewer', 'viewer');

        const sOwner = createMemoryStorage();
        const sStaff = createMemoryStorage();
        const sViewer = createMemoryStorage();

        const ownerAdapter = makeAdapter(ownerToken, 'pondok-s');
        const staffAdapter = makeAdapter(staffToken, 'pondok-s');
        const viewerAdapter = makeAdapter(viewerToken, 'pondok-s');

        const whoOwner = await ownerAdapter.bootstrapTenant('Laptop Pengasuh');
        expect(whoOwner.role).toBe('owner');

        const invStaff = await ownerAdapter.createInvite('staff', 'Laptop Bendahara', 24);
        const invViewer = await ownerAdapter.createInvite('viewer', 'Monitor Tamu', 24);
        await staffAdapter.acceptInvite(invStaff.inviteToken);
        await viewerAdapter.acceptInvite(invViewer.inviteToken);

        // Undangan sekali pakai tidak bisa ditukar ulang oleh pihak lain
        await expect(makeAdapter(intruderToken, 'pondok-s').acceptInvite(invStaff.inviteToken)).rejects.toThrow(/terpakai|kedaluwarsa|tidak ditemukan/i);

        // Owner menulis santri + akun users; Staff menulis saldo + transaksi
        await ownerDev.database.santri.put(makeSantri(101, 'Ahmad Fauzi', 10_000));
        await staffDev.database.saldoSantri.put({ santriId: 101, saldo: 500_000, lastModified: 11_000 } as SaldoSantri);
        await staffDev.database.transaksiSaldo.put({
            id: 201, santriId: 101, jenis: 'Deposit', jumlah: 500_000, saldoSetelah: 500_000,
            tanggal: '2026-05-01', keterangan: 'Setor Awal', lastModified: 11_000,
        } as TransaksiSaldo);

        await pushAllToRecordStore(ownerAdapter, { tenantId: 'pondok-s', role: 'owner', database: ownerDev.database, storage: sOwner });
        await pushAllToRecordStore(staffAdapter, { tenantId: 'pondok-s', role: 'staff', database: staffDev.database, storage: sStaff });

        // Staff menarik data dari Owner (users TIDAK ditarik karena dilarang role staff)
        await pullRecordStoreChanges(staffAdapter, { tenantId: 'pondok-s', role: 'staff', database: staffDev.database, storage: sStaff });
        await pullRecordStoreChanges(ownerAdapter, { tenantId: 'pondok-s', role: 'owner', database: ownerDev.database, storage: sOwner });
        await pullRecordStoreChanges(viewerAdapter, { tenantId: 'pondok-s', role: 'viewer', database: viewerDev.database, storage: sViewer });

        expect((await staffDev.database.santri.get(101))?.namaLengkap).toBe('Ahmad Fauzi');
        expect((await ownerDev.database.saldoSantri.get(101))?.saldo).toBe(500_000);
        expect((await viewerDev.database.santri.get(101))?.namaLengkap).toBe('Ahmad Fauzi');

        // Viewer write diblokir oleh mesin klien maupun server
        await viewerDev.database.santri.put(makeSantri(999, 'Tulis Ilegal Viewer', 20_000));
        const viewerPush = await pushRecordStorePending(viewerAdapter, {
            tenantId: 'pondok-s',
            role: 'viewer',
            database: viewerDev.database,
            storage: sViewer,
        });
        expect(viewerPush.acceptedCount).toBe(0);
        expect(await viewerDev.database.users.count()).toBe(0); // viewer tidak mengunduh users milik owner

        // LWW conflict check: Owner edit lebih baru (ts=30_000) mengalahkan edit lama Staff (ts=25_000)
        await ownerDev.database.santri.put(makeSantri(101, 'Ahmad Fauzi (Revisi Owner)', 30_000));
        await pushAllToRecordStore(ownerAdapter, { tenantId: 'pondok-s', role: 'owner', database: ownerDev.database, storage: sOwner });
        await staffDev.database.santri.put(makeSantri(101, 'Ahmad Fauzi (Lama Staff)', 25_000));
        const conflictPush = await pushAllToRecordStore(staffAdapter, { tenantId: 'pondok-s', role: 'staff', database: staffDev.database, storage: sStaff });
        expect(conflictPush.conflictCount).toBeGreaterThanOrEqual(1);
        expect((await staffDev.database.santri.get(101))?.namaLengkap).toBe('Ahmad Fauzi (Revisi Owner)');
    });

    it('2. Realtime WebSocket postgres_changes memicu pull langsung di perangkat Staff + sub-log Inventaris konvergen', async () => {
        const ownerDev = await newDev('owner', 'owner');
        const staffDev = await newDev('staff', 'staff');
        const sOwner = createMemoryStorage();
        const sStaff = createMemoryStorage();
        const ownerAdapter = makeAdapter(ownerToken, 'pondok-ws');
        const staffAdapter = makeAdapter(staffToken, 'pondok-ws');

        await ownerAdapter.bootstrapTenant('Owner WS');
        const inv = await ownerAdapter.createInvite('staff', 'Staff WS', 24);
        await staffAdapter.acceptInvite(inv.inviteToken);

        const pulledStatuses: string[] = [];
        const staffHandle = startRecordStoreSync({
            adapter: staffAdapter,
            tenantId: 'pondok-ws',
            role: 'staff',
            database: staffDev.database,
            storage: sStaff,
            activePollMs: 60_000,
            hiddenPollMs: 60_000,
            registerAsSingleton: false,
            onSyncStatusChange: (s) => pulledStatuses.push(s),
        });
        stops.push(staffHandle.stop);

        await new Promise((r) => setTimeout(r, 40));

        // Owner push Inventaris baru -> WS event harus memicu staff pull sebelum interval polling 60s
        await ownerDev.database.inventaris.put({
            id: 501,
            nama: 'Proyektor Aula',
            kode: 'INV-01',
            jenis: 'Bergerak',
            kategori: 'Elektronik',
            jumlah: 2,
            kondisi: 'Baik',
            lokasi: 'Aula',
            tanggalPerolehan: '2026-01-01',
            sumber: 'Beli Sendiri',
            hargaPerolehan: 5_000_000,
            statusPinjam: 'Tersedia',
            riwayatServis: [{ id: 's-a', tanggal: '2026-01-01', jenisTindakan: 'Perawatan Rutin', deskripsi: 'Baru', biaya: 0, kondisiSetelah: 'Baik' }],
            riwayatPeminjaman: [],
            deleted: false,
            lastModified: 15_000,
        } as Inventaris);
        await pushAllToRecordStore(ownerAdapter, { tenantId: 'pondok-ws', role: 'owner', database: ownerDev.database, storage: sOwner });

        await new Promise((r) => setTimeout(r, 150));
        const staffInv = await staffDev.database.inventaris.get(501);
        expect(staffInv?.nama).toBe('Proyektor Aula');
        expect(staffInv?.riwayatServis).toHaveLength(1);
        expect(pulledStatuses.length).toBeGreaterThan(0);

        // Staff menambah log servis offline & sinkronkan kembali -> Owner menerima gabungan utuh
        await staffDev.database.inventaris.put({
            ...staffInv!,
            riwayatServis: [
                ...(staffInv!.riwayatServis || []),
                { id: 's-b', tanggal: '2026-02-01', jenisTindakan: 'Perbaikan', deskripsi: 'Bersih lensa', biaya: 50_000, kondisiSetelah: 'Baik' },
            ],
            lastModified: 20_000,
        });
        await pushAllToRecordStore(staffAdapter, { tenantId: 'pondok-ws', role: 'staff', database: staffDev.database, storage: sStaff });
        await pullRecordStoreChanges(ownerAdapter, { tenantId: 'pondok-ws', role: 'owner', database: ownerDev.database, storage: sOwner });

        const ownerNorm = normalizeRecordForConvergenceCompare('inventaris', await ownerDev.database.inventaris.get(501));
        const staffNorm = normalizeRecordForConvergenceCompare('inventaris', await staffDev.database.inventaris.get(501));
        expect(ownerNorm).toEqual(staffNorm);
        expect(ownerNorm.riwayatServis).toHaveLength(2);
    });

    it('3. E2EE amplop buram di server Supabase, karantina plaintext, & revoke menghentikan sync (401)', async () => {
        const ownerDev = await newDev('owner', 'owner');
        const staffDev = await newDev('staff', 'staff');
        const sOwner = createMemoryStorage();
        const sStaff = createMemoryStorage();
        const ownerAdapter = makeAdapter(ownerToken, 'pondok-sec');
        const staffAdapter = makeAdapter(staffToken, 'pondok-sec');

        await ownerAdapter.bootstrapTenant('Owner E2EE');
        const inv = await ownerAdapter.createInvite('staff', 'Staff E2EE', 24);
        await staffAdapter.acceptInvite(inv.inviteToken);

        // Aktivasi E2EE
        const { config: e2eeCfg } = await setupE2eeConfig('sandi-master-kuat-123', {
            sync: true,
            rapor: false,
            psb: false,
            portal: false,
        });
        await unlockWithPassword(e2eeCfg, 'sandi-master-kuat-123');
        await ownerDev.database.settings.update(1, { e2eeConfig: e2eeCfg });
        await staffDev.database.settings.update(1, { e2eeConfig: e2eeCfg });

        await ownerDev.database.santri.put(makeSantri(701, 'Zaid Al-Khair Rahasia', 40_000));
        await pushAllToRecordStore(ownerAdapter, { tenantId: 'pondok-sec', role: 'owner', database: ownerDev.database, storage: sOwner });

        // Verifikasi server hanya menyimpan ciphertext buram
        const storedRow = server.records.get('pondok-sec|santri|701');
        expect(storedRow?.payload?.__e2ee).toBe(1);
        expect(storedRow?.payload?.ct).toBeTruthy();
        expect(storedRow?.payload?.iv).toBeTruthy();
        expect(JSON.stringify(storedRow?.payload)).not.toContain('Zaid Al-Khair Rahasia');

        // Staf bisa mendekripsi & konvergen
        await pullRecordStoreChanges(staffAdapter, { tenantId: 'pondok-sec', role: 'staff', database: staffDev.database, storage: sStaff });
        expect((await staffDev.database.santri.get(701))?.namaLengkap).toBe('Zaid Al-Khair Rahasia');

        // Simulasikan record plaintext disisipkan saat E2EE aktif -> harus masuk karantina
        server.seqByTenant.set('pondok-sec', (server.seqByTenant.get('pondok-sec') || 0) + 1);
        const seqPlain = server.seqByTenant.get('pondok-sec')!;
        server.records.set('pondok-sec|santri|702', {
            tenantId: 'pondok-sec',
            tableName: 'santri',
            recordId: '702',
            serverSeq: seqPlain,
            deleted: false,
            lastModified: 45_000,
            updatedBy: 'staff-uid-2',
            payload: makeSantri(702, 'Santri Plaintext Tertinggal', 45_000),
        });

        const qPull = await pullRecordStoreChanges(ownerAdapter, {
            tenantId: 'pondok-sec',
            role: 'owner',
            database: ownerDev.database,
            storage: sOwner,
        });
        expect(qPull.quarantinedCount).toBe(1);
        expect(getRecordStorePlaintextQuarantine('supabase', 'pondok-sec')).toHaveLength(1);
        expect(await ownerDev.database.santri.get(702)).toBeUndefined();

        // Owner menekan "Terima & enkripsi ulang"
        const reenc = await reencryptQuarantinedRecordStoreDocs(ownerAdapter, {
            tenantId: 'pondok-sec',
            database: ownerDev.database,
            storage: sOwner,
        });
        expect(reenc.processedCount).toBe(1);
        expect(getRecordStorePlaintextQuarantine('supabase', 'pondok-sec')).toHaveLength(0);
        expect((await ownerDev.database.santri.get(702))?.namaLengkap).toBe('Santri Plaintext Tertinggal');
        expect(server.records.get('pondok-sec|santri|702')?.payload?.ct).toBeTruthy();

        // Owner mencabut akses Staff -> pull/push Staff berikutnya gagal 401
        await ownerAdapter.revokeMember('staff-uid-2');
        await expect(
            pullRecordStoreChanges(staffAdapter, { tenantId: 'pondok-sec', role: 'staff', database: staffDev.database, storage: sStaff })
        ).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });

        // Pastikan blocked write tracker & cursor helper berfungsi wajar
        expect(getRecordStoreCursor('supabase', 'pondok-sec', sOwner)).toBeGreaterThan(0);
        expect(getPendingRecordOpsCount('supabase', 'pondok-sec', sOwner)).toBe(0);
        void ESANTRI_FB_WRITE_BLOCKED_EVENT;
        expect(Array.isArray(getFirebaseSyncNotices())).toBe(true);
    });
});
