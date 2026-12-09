import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { initialSettings } from '../data/mock';
import {
    DEFAULT_AUDIT_LOG_SYNC_INTERVAL_MINUTES,
    extractAuditLogEntries,
    isAuditLogBundle,
    packAuditLogBundles,
    resolveAuditLogSyncIntervalMinutes,
    resolveAuditLogSyncIntervalMs,
} from '../services/auditLogBatchUtils';
import { lockDeviceVault, setupE2eeConfig, unlockWithPassword } from '../services/e2eeService';
import { clearFirebaseSyncNotices, resetFirebaseSyncRoleState } from '../services/firebaseRolePolicy';
import {
    clearRecordStorePlaintextQuarantine,
    getPendingRecordOpsCount,
    pullRecordStoreChanges,
    startRecordStoreSync,
} from '../services/recordStoreSync';
import { SYNC_D1_WORKER_SCRIPT } from '../services/syncD1WorkerScripts';
import { D1RecordStoreAdapter } from '../services/syncProviders/d1Adapter';
import { resetClockSkewStatus } from '../utils/clockSkewMonitor';
import {
    createD1WorkerFetch,
    createSqliteD1Database,
    D1DatabaseEmulator,
    hasNodeSqlite,
    instantiateD1Worker,
} from './helpers/d1WorkerHarness';
import {
    createVirtualSyncDevice,
    destroyVirtualSyncDevice,
    VirtualSyncDevice,
} from './helpers/syncConvergenceHarness';
import type { AuditLog } from '../types';

const mockState = vi.hoisted(() => ({
    currentUser: { uid: 'owner-uid-audit' } as { uid: string } | null,
    docs: new Map<string, any>(),
    setDocCalls: [] as Array<{ path: string; data: any }>,
    snapshotListeners: new Map<string, (snap: any) => void>(),
}));

const makeDocRef = (p: string) => ({
    path: p,
    id: p.split('/').pop() || '',
});

vi.mock('../firebaseApp', () => ({
    isFirebaseClientConfigReady: true,
    activeFirebaseConfig: {
        apiKey: 'AIzaSyTest',
        authDomain: 'test.firebaseapp.com',
        projectId: 'test-proj',
        appId: '1:123:web:abc',
    },
    firebaseConfig: { projectId: 'test-proj' },
    app: { name: '[DEFAULT]' },
}));

vi.mock('../firebaseAuth', () => ({
    get auth() {
        return {
            get currentUser() {
                return mockState.currentUser;
            },
        };
    },
}));

vi.mock('../firebaseLite', () => ({
    liteDb: { __mock: 'liteDb' },
    OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' },
    handleFirestoreError: vi.fn((err: unknown) => {
        throw err instanceof Error ? err : new Error(String(err));
    }),
    doc: vi.fn((_db: any, ...segments: string[]) => makeDocRef(segments.join('/'))),
    collection: vi.fn((_db: any, ...segments: string[]) => ({ path: segments.join('/') })),
    query: vi.fn((ref: { path: string }) => ref),
    where: vi.fn((field: string, op: string, value: any) => ({ field, op, value })),
    getDoc: vi.fn(async (ref: { path: string }) => {
        const data = mockState.docs.get(ref.path);
        return {
            exists: () => data !== undefined,
            data: () => data,
            id: ref.path.split('/').pop() || '',
            ref,
        };
    }),
    getDocs: vi.fn(async () => ({ docs: [] })),
    setDoc: vi.fn(async (ref: { path: string }, data: any) => {
        mockState.setDocCalls.push({ path: ref.path, data });
        mockState.docs.set(ref.path, data);
    }),
    updateDoc: vi.fn(async (ref: { path: string }, data: any) => {
        mockState.docs.set(ref.path, { ...(mockState.docs.get(ref.path) || {}), ...data });
    }),
    deleteDoc: vi.fn(async (ref: { path: string }) => {
        mockState.docs.delete(ref.path);
    }),
    writeBatch: vi.fn(() => {
        const ops: Array<{ ref: { path: string }; data: any }> = [];
        return {
            set: vi.fn((ref: { path: string }, data: any) => ops.push({ ref, data })),
            delete: vi.fn(),
            commit: vi.fn(async () => {
                for (const op of ops) {
                    mockState.setDocCalls.push({ path: op.ref.path, data: op.data });
                    mockState.docs.set(op.ref.path, op.data);
                }
            }),
        };
    }),
    serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
    isFirebaseClientConfigReady: true,
}));

vi.mock('../firebase', () => ({
    get auth() {
        return {
            get currentUser() {
                return mockState.currentUser;
            },
        };
    },
    db: { __mock: 'fullDb' },
    OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' },
    handleFirestoreError: vi.fn((err: unknown) => {
        throw err instanceof Error ? err : new Error(String(err));
    }),
    collection: vi.fn((_db: any, ...segments: string[]) => ({ path: segments.join('/') })),
    doc: vi.fn((_db: any, ...segments: string[]) => makeDocRef(segments.join('/'))),
    query: vi.fn((ref: { path: string }) => ref),
    orderBy: vi.fn(),
    limit: vi.fn(),
    onSnapshot: vi.fn((target: { path: string }, onNext: (snap: any) => void) => {
        mockState.snapshotListeners.set(target.path, onNext);
        return () => {
            mockState.snapshotListeners.delete(target.path);
        };
    }),
    getDocs: vi.fn(async (ref: { path: string }) => {
        const prefix = `${ref.path}/`;
        const docs: any[] = [];
        for (const [docPath, val] of mockState.docs.entries()) {
            if (docPath.startsWith(prefix)) {
                const rest = docPath.slice(prefix.length);
                if (!rest.includes('/')) {
                    docs.push({ id: rest, data: () => val });
                }
            }
        }
        return { docs };
    }),
    setDoc: vi.fn(async (ref: { path: string }, data: any) => {
        mockState.setDocCalls.push({ path: ref.path, data });
        mockState.docs.set(ref.path, data);
    }),
    deleteDoc: vi.fn(async (ref: { path: string }) => {
        mockState.docs.delete(ref.path);
    }),
    writeBatch: vi.fn(() => {
        const ops: Array<{ ref: { path: string }; data: any }> = [];
        return {
            set: vi.fn((ref: { path: string }, data: any) => ops.push({ ref, data })),
            delete: vi.fn(),
            commit: vi.fn(async () => {
                for (const op of ops) {
                    mockState.setDocCalls.push({ path: op.ref.path, data: op.data });
                    mockState.docs.set(op.ref.path, op.data);
                }
            }),
        };
    }),
}));

const createMemoryStorage = (): Storage => {
    const map = new Map<string, string>();
    return {
        get length() {
            return map.size;
        },
        clear() {
            map.clear();
        },
        getItem(key: string) {
            return map.has(key) ? map.get(key)! : null;
        },
        key(index: number) {
            return Array.from(map.keys())[index] ?? null;
        },
        removeItem(key: string) {
            map.delete(key);
        },
        setItem(key: string, value: string) {
            map.set(key, String(value));
        },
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

const makeSampleLog = (idx: number, note = 'Pembayaran SPP'): AuditLog => ({
    id: `audit-${idx}-${Date.now()}`,
    table_name: 'pembayaran',
    record_id: `rec-${idx}`,
    operation: 'INSERT',
    new_data: { catatan: `${note} #${idx}` },
    changed_by: `staff${(idx % 3) + 1}`,
    username: `staff${(idx % 3) + 1}`,
    created_at: new Date(1_760_000_000_000 + idx * 1000).toISOString(),
    lastModified: 1_760_000_000_000 + idx * 1000,
});

const OWNER_KEY = 'owner-audit-secret-key-at-least-24-chars-01';
const WORKER_URL = 'https://d1-audit.test.workers.dev';

describe.skipIf(!hasNodeSqlite)('Audit Log Terjadwal (Hemat Kuota) — Packing, Record-Store D1 & Firebase', () => {
    let dbEmu: D1DatabaseEmulator;
    let workerFetch: typeof fetch;
    let devices: VirtualSyncDevice[] = [];
    let stopHandles: Array<() => void> = [];

    beforeAll(() => {
        installBrowserEnv();
    });

    beforeEach(() => {
        installBrowserEnv();
        lockDeviceVault();
        resetClockSkewStatus();
        resetFirebaseSyncRoleState();
        clearFirebaseSyncNotices();
        clearRecordStorePlaintextQuarantine();
        mockState.currentUser = { uid: 'owner-uid-audit' };
        mockState.docs.clear();
        mockState.setDocCalls = [];
        mockState.snapshotListeners.clear();

        dbEmu = createSqliteD1Database(true);
        const worker = instantiateD1Worker(SYNC_D1_WORKER_SCRIPT);
        workerFetch = createD1WorkerFetch(worker, { DB: dbEmu, OWNER_KEY });
        devices = [];
        stopHandles = [];
    });

    afterEach(async () => {
        vi.useRealTimers();
        for (const stop of stopHandles) stop();
        stopHandles = [];
        for (const d of devices) await destroyVirtualSyncDevice(d);
        devices = [];
        dbEmu.close();
        const { stopFirebaseSync } = await import('../services/firebaseRealtimeRuntime');
        stopFirebaseSync();
    });

    const newDev = async (name: string, username: string) => {
        const d = await createVirtualSyncDevice({ name, username });
        devices.push(d);
        await d.database.settings.put({
            ...initialSettings,
            id: 1,
            namaPonpes: 'Ponpes Audit Test',
            lastModified: d.clockMs,
            cloudSyncConfig: d.config,
        });
        return d;
    };

    it('Helper auditLogBatchUtils: default interval 15m, validasi opsi, packing batas jumlah & byte, serta unpack bundel', () => {
        expect(DEFAULT_AUDIT_LOG_SYNC_INTERVAL_MINUTES).toBe(15);
        expect(resolveAuditLogSyncIntervalMinutes(undefined)).toBe(15);
        expect(resolveAuditLogSyncIntervalMinutes({ auditLogSyncIntervalMinutes: 0 })).toBe(0);
        expect(resolveAuditLogSyncIntervalMinutes({ auditLogSyncIntervalMinutes: 10 })).toBe(10);
        expect(resolveAuditLogSyncIntervalMinutes({ auditLogSyncIntervalMinutes: 30 })).toBe(30);
        expect(resolveAuditLogSyncIntervalMinutes({ auditLogSyncIntervalMinutes: 99 as any })).toBe(15);
        expect(resolveAuditLogSyncIntervalMs({ auditLogSyncIntervalMinutes: 15 })).toBe(15 * 60_000);
        expect(resolveAuditLogSyncIntervalMs({ auditLogSyncIntervalMinutes: 0 })).toBe(0);

        const logs55 = Array.from({ length: 55 }, (_, i) => makeSampleLog(i + 1));
        const packed = packAuditLogBundles(logs55);
        expect(packed.length).toBe(2);
        expect(packed[0].bundle.__auditBundle).toBe(true);
        expect(packed[0].bundle.entries.length).toBe(40);
        expect(packed[1].bundle.entries.length).toBe(15);
        expect(packed[0].bundle.id).toMatch(/^[a-zA-Z0-9_\-]+$/);
        expect(typeof packed[0].bundle.created_at).toBe('string');
        expect(typeof packed[0].bundle.lastModified).toBe('number');

        expect(isAuditLogBundle(packed[0].bundle)).toBe(true);
        const unpackedAll = [
            ...extractAuditLogEntries(packed[0].bundle),
            ...extractAuditLogEntries(packed[1].bundle),
        ];
        expect(unpackedAll.length).toBe(55);
        expect(unpackedAll[0].id).toBe(logs55[0].id);

        const largeDetail = 'X'.repeat(1800);
        const heavyLogs = Array.from({ length: 10 }, (_, i) => makeSampleLog(i + 100, largeDetail));
        const byteSplitBundles = packAuditLogBundles(heavyLogs, {
            maxEntriesPerBundle: 40,
            maxBytesPerBundle: 5000,
        });
        expect(byteSplitBundles.length).toBeGreaterThan(2);
        expect(byteSplitBundles.reduce((acc, p) => acc + p.bundle.entries.length, 0)).toBe(10);
    });

    it('Record-Store (D1): data operasional langsung sinkron, 12 auditLog ditahan hingga syncNow, dikemas menjadi 1 baris bundel, lalu di-unpack di Owner', async () => {
        const staffDev = await newDev('staff-audit', 'kasir_a');
        const ownerDev = await newDev('owner-audit', 'admin_pusat');
        const staffStorage = createMemoryStorage();
        const ownerStorage = createMemoryStorage();

        const ownerAdapter = new D1RecordStoreAdapter({
            workerUrl: WORKER_URL,
            ownerKey: OWNER_KEY,
            tenantId: 'default',
            fetchFn: workerFetch,
        });
        const createdInvite = await ownerAdapter.createMember('staff', 'Staff Kasir');

        const staffAdapter = new D1RecordStoreAdapter({
            workerUrl: WORKER_URL,
            memberKey: createdInvite.memberKey,
            tenantId: 'default',
            fetchFn: workerFetch,
        });

        let pendingCount = 0;
        const handle = startRecordStoreSync({
            adapter: staffAdapter,
            tenantId: 'default',
            role: 'staff',
            database: staffDev.database,
            storage: staffStorage,
            auditLogBatchIntervalMs: 15 * 60_000,
            activePollMs: 60_000,
            onPendingCountChange: (c) => {
                pendingCount = c;
            },
        });
        stopHandles.push(handle.stop);

        // 1. Tulis 1 santri (operasional) dan 12 auditLog (terjadwal)
        await staffDev.database.santri.put({
            id: 101,
            nis: '101',
            namaLengkap: 'Ahmad Audit Test',
            status: 'Aktif',
            lastModified: Date.now(),
        } as any);

        for (let i = 1; i <= 12; i++) {
            await staffDev.database.auditLogs.put(makeSampleLog(i));
        }

        // Tunggu debounce operasional 400ms (+ sedikit margin untuk IndexedDB hook)
        await new Promise((r) => setTimeout(r, 750));

        // Data operasional (santri) sudah masuk ke D1, sementara auditLogs belum dikirim (masih antre 12)
        const preRes = await dbEmu
            .prepare(`SELECT rec_id AS id, tbl AS table_name FROM records WHERE tenant_id = 'default'`)
            .all();
        expect(preRes.results.some((r: any) => r.table_name === 'santri')).toBe(true);
        expect(preRes.results.some((r: any) => r.table_name === 'auditLogs')).toBe(false);
        expect(pendingCount).toBe(12);
        expect(getPendingRecordOpsCount('cloudflare_d1', 'default', staffStorage)).toBe(12);

        // 2. Panggil handle.syncNow -> ke-12 audit log dikemas menjadi 1 baris bundel
        await handle.syncNow();
        expect(getPendingRecordOpsCount('cloudflare_d1', 'default', staffStorage)).toBe(0);

        const postRes = await dbEmu
            .prepare(`SELECT rec_id AS id, data AS data_json FROM records WHERE tenant_id = 'default' AND tbl = 'auditLogs'`)
            .all();
        expect(postRes.results.length).toBe(1);
        const parsedRow = JSON.parse(String(postRes.results[0].data_json));
        expect(isAuditLogBundle(parsedRow)).toBe(true);
        expect(parsedRow.entries.length).toBe(12);

        // 3. Owner menarik perubahan -> ke-12 log audit ter-unpack sebagai baris terpisah di db.auditLogs Owner
        await pullRecordStoreChanges(ownerAdapter, {
            tenantId: 'default',
            role: 'owner',
            database: ownerDev.database,
            storage: ownerStorage,
        });
        const ownerLogs = await ownerDev.database.auditLogs.toArray();
        expect(ownerLogs.length).toBe(12);
    });

    it('Record-Store (D1 + E2EE Sync): bundel audit dienkripsi amplop buram di server dan berhasil didekripsi serta di-unpack Owner', async () => {
        const staffDev = await newDev('staff-e2ee-audit', 'kasir_e2ee');
        const ownerDev = await newDev('owner-e2ee-audit', 'admin_e2ee');
        const staffStorage = createMemoryStorage();
        const ownerStorage = createMemoryStorage();

        const { config: e2eeCfg } = await setupE2eeConfig('PassAuditRahasia123', {
            sync: true,
            psb: false,
            rapor: false,
            portal: false,
        });
        await unlockWithPassword(e2eeCfg, 'PassAuditRahasia123');
        await staffDev.database.settings.update(1, { e2eeConfig: e2eeCfg });
        await ownerDev.database.settings.update(1, { e2eeConfig: e2eeCfg });

        const ownerAdapter = new D1RecordStoreAdapter({
            workerUrl: WORKER_URL,
            ownerKey: OWNER_KEY,
            tenantId: 'default',
            fetchFn: workerFetch,
        });
        const createdInvite = await ownerAdapter.createMember('staff', 'Staff E2EE');
        const staffAdapter = new D1RecordStoreAdapter({
            workerUrl: WORKER_URL,
            memberKey: createdInvite.memberKey,
            tenantId: 'default',
            fetchFn: workerFetch,
        });

        const handle = startRecordStoreSync({
            adapter: staffAdapter,
            tenantId: 'default',
            role: 'staff',
            database: staffDev.database,
            storage: staffStorage,
            auditLogBatchIntervalMs: 15 * 60_000,
            activePollMs: 60_000,
        });
        stopHandles.push(handle.stop);

        for (let i = 1; i <= 5; i++) {
            await staffDev.database.auditLogs.put(makeSampleLog(i, 'Rahasia Gaji'));
        }
        await handle.syncNow();

        const serverRes = await dbEmu
            .prepare(`SELECT rec_id AS id, data AS data_json FROM records WHERE tenant_id = 'default' AND tbl = 'auditLogs'`)
            .all();
        expect(serverRes.results.length).toBe(1);
        const rawText = String(serverRes.results[0].data_json);
        expect(rawText).toContain('__e2ee');
        expect(rawText).not.toContain('Rahasia Gaji');

        await pullRecordStoreChanges(ownerAdapter, {
            tenantId: 'default',
            role: 'owner',
            database: ownerDev.database,
            storage: ownerStorage,
        });
        const ownerLogs = await ownerDev.database.auditLogs.toArray();
        expect(ownerLogs.length).toBe(5);
        expect(ownerLogs[0].new_data?.catatan).toContain('Rahasia Gaji');
    });

    it('Firebase Runtime: antre log audit saat interval 15m, kirim bundel saat flush, dan unpack bundel di downloadAllFromFirebase', async () => {
        await db.auditLogs.clear();
        await db.settings.clear();
        await db.settings.add({
            ...initialSettings,
            cloudSyncConfig: {
                ...initialSettings.cloudSyncConfig,
                provider: 'firebase',
                syncModel: 'realtime',
                auditLogSyncIntervalMinutes: 15,
            },
        });

        const {
            startFirebaseSync,
            stopFirebaseSync,
            getFirebasePendingAuditCount,
            flushPendingFirebaseAuditBatch,
            downloadAllFromFirebase,
        } = await import('../services/firebaseRealtimeRuntime');

        startFirebaseSync('owner-uid-audit');
        await new Promise((r) => setTimeout(r, 250));

        const sampleLogs = Array.from({ length: 6 }, (_, i) => makeSampleLog(i + 1, 'Mutasi Kas'));
        for (const entry of sampleLogs) {
            await db.auditLogs.add(entry);
        }
        await new Promise((r) => setTimeout(r, 60));

        // Belum dikirim langsung ke Firestore setDoc, melainkan masuk antrean persisten 6 item
        const immediateAuditWrites = mockState.setDocCalls.filter((c) => c.path.includes('/auditLogs/'));
        expect(immediateAuditWrites.length).toBe(0);
        expect(getFirebasePendingAuditCount('owner-uid-audit')).toBe(6);

        // Flush manual / sebelum logout -> terkirim sebagai 1 dokumen bundel
        const flushRes = await flushPendingFirebaseAuditBatch('owner-uid-audit');
        expect(flushRes).toEqual({ flushedCount: 6, bundleCount: 1 });
        expect(getFirebasePendingAuditCount('owner-uid-audit')).toBe(0);

        const flushedAuditWrites = mockState.setDocCalls.filter((c) => c.path.includes('/auditLogs/'));
        expect(flushedAuditWrites.length).toBe(1);
        expect(isAuditLogBundle(flushedAuditWrites[0].data)).toBe(true);
        expect(flushedAuditWrites[0].data.entries.length).toBe(6);

        // Simulasikan perangkat Admin baru mengosongkan auditLogs lokal lalu downloadAllFromFirebase -> ke-6 log ter-unpack
        await db.auditLogs.clear();
        await downloadAllFromFirebase('owner-uid-audit');
        const restored = await db.auditLogs.toArray();
        expect(restored.length).toBe(6);
        expect(restored.some((r) => r.new_data?.catatan === 'Mutasi Kas #1')).toBe(true);

        stopFirebaseSync();
    });
});
