import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { initialSettings } from '../data/mock';
import {
    computeNextSettingsLastModified,
    isCloudSyncConfigOnlySettingsChange,
    prepareJsonBackupOutput,
} from '../contexts/SettingsContext';
import {
    ADMIN_PERMISSIONS,
    hashSecret,
    hashString,
    isStrongSyncableSecretHash,
    sanitizeUserForExternalSync,
    verifySecret,
} from '../services/authService';
import { logActivity, pruneOldAuditLogs, setAuditSyncMute } from '../services/logService';
import {
    downloadAndMergeMaster,
    publishMasterData,
    syncFullCloudDataForDevice,
    uploadStaffChanges,
} from '../services/syncService';
import type { CloudSyncConfig, User } from '../types';
import {
    compactAuditLogsList,
    DEFAULT_AUDIT_BACKUP_MAX_NON_WA,
    DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS,
} from '../utils/auditLogCompact';
import { parseLargeJsonBackupStream, readBackupOrSyncBlob } from '../utils/streamingJsonBackup';
import { mergeSettingsPreservingLocalSecrets } from '../utils/secretSanitizer';
import { isSettingsCloudConfigOnlyUpdate } from '../services/syncRecordDomainUtils';
import {
    createVirtualSyncDevice,
    destroyVirtualSyncDevice,
    InMemoryFileStoreAdapter,
    type VirtualSyncDevice,
} from './helpers/syncConvergenceHarness';

const d1MockState = vi.hoisted(() => ({
    whoami: vi.fn(),
    clearRecordStoreCursor: vi.fn(),
    pullRecordStoreChanges: vi.fn(),
}));

vi.mock('../services/syncProviders/d1Adapter', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../services/syncProviders/d1Adapter')>();
    return {
        ...actual,
        D1RecordStoreAdapter: Object.assign(actual.D1RecordStoreAdapter, {
            fromCloudConfig: vi.fn(() => ({
                providerId: 'cloudflare_d1',
                whoami: d1MockState.whoami,
            })),
        }),
    };
});

vi.mock('../services/recordStoreSync', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../services/recordStoreSync')>();
    return {
        ...actual,
        clearRecordStoreCursor: (...args: any[]) => d1MockState.clearRecordStoreCursor(...args),
        pullRecordStoreChanges: (...args: any[]) => d1MockState.pullRecordStoreChanges(...args),
    };
});

const createMemoryStorage = (): Storage => {
    const store = new Map<string, string>();
    return {
        get length() {
            return store.size;
        },
        clear() {
            store.clear();
        },
        getItem(key: string) {
            return store.has(key) ? store.get(key)! : null;
        },
        key(index: number) {
            return Array.from(store.keys())[index] ?? null;
        },
        removeItem(key: string) {
            store.delete(key);
        },
        setItem(key: string, value: string) {
            store.set(String(key), String(value));
        },
    };
};

const installEnv = () => {
    if (!globalThis.crypto?.subtle) {
        Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    }
    const ls = createMemoryStorage();
    const ss = createMemoryStorage();
    (globalThis as any).localStorage = ls;
    (globalThis as any).sessionStorage = ss;
    if (typeof (globalThis as any).CustomEvent === 'undefined') {
        (globalThis as any).CustomEvent = class CustomEventShim {
            type: string;
            detail: unknown;
            constructor(type: string, init?: { detail?: unknown }) {
                this.type = type;
                this.detail = init?.detail;
            }
        };
    }
    if (typeof (globalThis as any).window === 'undefined') {
        const listeners = new Map<string, Set<(...args: any[]) => void>>();
        (globalThis as any).window = {
            localStorage: ls,
            sessionStorage: ss,
            location: { origin: 'https://esantri.test', href: 'https://esantri.test/', search: '', hash: '' },
            addEventListener: (type: string, fn: (...args: any[]) => void) => {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type)!.add(fn);
            },
            removeEventListener: (type: string, fn: (...args: any[]) => void) => {
                listeners.get(type)?.delete(fn);
            },
            dispatchEvent: (ev: { type: string }) => {
                listeners.get(ev.type)?.forEach((fn) => fn(ev));
                return true;
            },
        };
    } else {
        (globalThis as any).window.localStorage = ls;
        (globalThis as any).window.sessionStorage = ss;
    }
};

const makeChunkedByteStream = (bytes: Uint8Array, chunkSizes: number[]): ReadableStream<Uint8Array> => {
    let offset = 0;
    let idx = 0;
    return new ReadableStream<Uint8Array>({
        pull(controller) {
            if (offset >= bytes.length) {
                controller.close();
                return;
            }
            const size = chunkSizes[idx % chunkSizes.length] || 1;
            idx += 1;
            const end = Math.min(bytes.length, offset + size);
            controller.enqueue(bytes.subarray(offset, end));
            offset = end;
        },
    });
};

const makeLargeObject = (prefix: string, count: number): Record<string, string> => {
    const out: Record<string, string> = {};
    for (let i = 0; i < count; i += 1) {
        out[`${prefix}_${i}`] = `value_${i}_${'x'.repeat(80)}`;
    }
    return out;
};

describe('Streaming JSON/GZIP backup parser, audit log compaction & cross-provider auth parity', () => {
    const devicesToCleanup: VirtualSyncDevice[] = [];

    beforeAll(() => {
        installEnv();
    });

    beforeEach(async () => {
        localStorage.clear();
        sessionStorage.clear();
        setAuditSyncMute(false);
        d1MockState.whoami.mockReset();
        d1MockState.clearRecordStoreCursor.mockReset();
        d1MockState.pullRecordStoreChanges.mockReset();
        await db.open();
        await db.auditLogs.clear();
    });

    afterEach(async () => {
        while (devicesToCleanup.length > 0) {
            const dev = devicesToCleanup.pop()!;
            await destroyVirtualSyncDevice(dev);
        }
    });

    it('parses BOM, multi-byte emoji, odd chunk splits, 1-char primitives, empty containers, and nested data', async () => {
        const payload = {
            version: 1,
            flag: true,
            emptyFlag: false,
            none: null,
            zero: 0,
            emptyObj: {},
            emptyArr: [],
            note: 'Assalamu\u0027alaikum \u{1F54C} "quoted" \\ slash',
            santri: [{ id: 1, nama: 'Ahmad Fauzi \u{1F4DA}' }],
            data: {
                users: [{ id: 'u1', username: 'admin' }],
                emptyNested: [],
            },
        };
        const rawText = '\uFEFF' + JSON.stringify(payload);
        const bytes = new TextEncoder().encode(rawText);
        const stream = makeChunkedByteStream(bytes, [1, 2, 1, 3, 1, 5, 1, 2, 1]);
        const parsed = await parseLargeJsonBackupStream(stream);

        expect(parsed.version).toBe(1);
        expect(parsed.flag).toBe(true);
        expect(parsed.emptyFlag).toBe(false);
        expect(parsed.none).toBeNull();
        expect(parsed.zero).toBe(0);
        expect(parsed.emptyObj).toEqual({});
        expect(parsed.emptyArr).toEqual([]);
        expect(parsed.note).toBe(payload.note);
        expect(parsed.santri).toEqual(payload.santri);
        expect(parsed.data).toEqual(payload.data);
    });

    it('strips prototype pollution keys (__proto__, constructor, prototype) at all depths', async () => {
        const maliciousJson =
            '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},' +
            '"santri":[{"id":1,"__proto__":{"x":1},"nested":{"constructor":{"y":2},"ok":"yes"}}],' +
            '"data":{"__proto__":{"z":3},"users":[{"id":"u1","prototype":{"w":4}}]}}';
        const bytes = new TextEncoder().encode(maliciousJson);
        const parsed = await parseLargeJsonBackupStream(makeChunkedByteStream(bytes, [7, 3, 11]));

        expect(({} as any).polluted).toBeUndefined();
        expect(Object.prototype.hasOwnProperty.call(parsed, '__proto__')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(parsed, 'constructor')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(parsed, 'prototype')).toBe(false);
        const santriRow = (parsed.santri as any[])[0];
        expect(Object.prototype.hasOwnProperty.call(santriRow, '__proto__')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(santriRow.nested, 'constructor')).toBe(false);
        expect(santriRow.nested.ok).toBe('yes');
        const nestedData = parsed.data as Record<string, any>;
        expect(Object.prototype.hasOwnProperty.call(nestedData, '__proto__')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(nestedData.users[0], 'prototype')).toBe(false);
    });

    it('decodes GZIP backup blob via streaming when forceStreaming is enabled', async () => {
        const payload = {
            meta: { exportedAt: '2026-06-01T00:00:00.000Z' },
            santri: Array.from({ length: 25 }, (_, i) => ({ id: i + 1, nama: `Santri ${i + 1}` })),
        };
        const gz = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
        const blob = new Blob([gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength)]);

        const res = await readBackupOrSyncBlob(blob, { forceStreaming: true });
        expect(res.wasGzip).toBe(true);
        expect(res.usedStreaming).toBe(true);
        expect((res.data.santri as any[]).length).toBe(25);
        expect((res.data.santri as any[])[24].nama).toBe('Santri 25');
    });

    it('compacts oversized auditLogs on the fly, keeps whatsapp_logs intact, and skips extreme single audit rows', async () => {
        const hugeWaPayload = 'WA '.repeat(4000);
        const oversizedSettings = makeLargeObject('settings_blob', 200);
        const extremeRow = 'Z'.repeat(120_000);

        const backup = {
            auditLogs: [
                {
                    id: 'wa-1',
                    table_name: 'whatsapp_logs',
                    operation: 'INSERT',
                    record_id: 'wa-rec-1',
                    old_data: null,
                    new_data: { message: hugeWaPayload },
                    created_at: '2026-06-01T01:00:00.000Z',
                },
                {
                    id: 'audit-big',
                    table_name: 'settings',
                    operation: 'UPDATE',
                    record_id: '1',
                    old_data: oversizedSettings,
                    new_data: { ...oversizedSettings, namaPondok: 'Baru' },
                    created_at: '2026-06-01T02:00:00.000Z',
                },
                {
                    id: 'audit-extreme',
                    table_name: 'settings',
                    operation: 'UPDATE',
                    record_id: '1',
                    old_data: null,
                    new_data: { dump: extremeRow },
                    created_at: '2026-06-01T03:00:00.000Z',
                },
            ],
        };
        const blob = new Blob([JSON.stringify(backup)]);
        const res = await readBackupOrSyncBlob(blob, {
            forceStreaming: true,
            compactAuditLogs: true,
            maxAuditItemChars: 80_000,
        });

        expect(res.auditLogsSkipped).toBe(1);
        expect(res.auditLogsCompacted).toBe(1);
        const logs = res.data.auditLogs as any[];
        expect(logs).toHaveLength(2);
        const wa = logs.find((r) => r.id === 'wa-1');
        expect(wa.new_data.message).toBe(hugeWaPayload);
        const compacted = logs.find((r) => r.id === 'audit-big');
        expect(compacted).toBeTruthy();
        expect(JSON.stringify(compacted.new_data).length).toBeLessThanOrEqual(DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS + 500);
    });

    it('bounds non-WA auditLogs via compactAuditLogsList while preserving all whatsapp_logs', () => {
        const rows: any[] = [];
        for (let i = 0; i < 40; i += 1) {
            rows.push({
                id: `log-${i}`,
                table_name: 'santri',
                operation: 'UPDATE',
                record_id: String(i),
                old_data: makeLargeObject('old', 150),
                new_data: makeLargeObject('new', 150),
                created_at: new Date(Date.parse('2026-06-01T00:00:00.000Z') + i * 60_000).toISOString(),
            });
        }
        rows.push({
            id: 'wa-keep',
            table_name: 'whatsapp_logs',
            operation: 'INSERT',
            record_id: 'w1',
            old_data: null,
            new_data: { body: 'W'.repeat(20_000) },
            created_at: '2025-01-01T00:00:00.000Z',
        });

        const result = compactAuditLogsList(rows, { maxNonWa: 10 });
        expect(result.filter((r) => r.table_name === 'whatsapp_logs')).toHaveLength(1);
        expect(result.find((r) => r.id === 'wa-keep')!.new_data.body.length).toBe(20_000);
        const nonWa = result.filter((r) => r.table_name !== 'whatsapp_logs');
        expect(nonWa).toHaveLength(10);
        expect(nonWa.some((r) => r.id === 'log-39')).toBe(true);
        expect(nonWa.some((r) => r.id === 'log-0')).toBe(false);
        expect(JSON.stringify(nonWa[0].new_data).length).toBeLessThanOrEqual(DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS + 500);
    });

    it('stores narrowed diff on logActivity settings UPDATE, stripping unchanged keys', async () => {
        const unchanged = { namaPondok: 'Al-Falah', alamat: 'Jl. Merdeka', logo: 'same-logo' };
        await logActivity(
            'UPDATE',
            'settings',
            'settings-diff-1',
            { ...unchanged, telepon: '08111' },
            { ...unchanged, telepon: '08222' },
            'admin'
        );

        const rows = await db.auditLogs.filter((r) => r.record_id === 'settings-diff-1').toArray();
        expect(rows).toHaveLength(1);
        expect(rows[0].old_data).toEqual({ telepon: '08111' });
        expect(rows[0].new_data).toEqual({ telepon: '08222' });
    });

    it('pruneOldAuditLogs returns exact deleted count, preserves whatsapp_logs, and compacts remaining oversized rows', async () => {
        const now = Date.now();
        const oldIso = new Date(now - 120 * 86_400_000).toISOString();
        const recentIso = new Date(now - 1 * 86_400_000).toISOString();
        await db.auditLogs.bulkPut([
            {
                id: 'old-1',
                table_name: 'santri',
                operation: 'UPDATE',
                record_id: '1',
                old_data: { a: 1 },
                new_data: { a: 2 },
                changed_by: 'admin',
                created_at: oldIso,
                lastModified: now - 120 * 86_400_000,
            },
            {
                id: 'old-2',
                table_name: 'santri',
                operation: 'UPDATE',
                record_id: '2',
                old_data: { a: 1 },
                new_data: { a: 2 },
                changed_by: 'admin',
                created_at: oldIso,
                lastModified: now - 120 * 86_400_000,
            },
            {
                id: 'old-wa',
                table_name: 'whatsapp_logs',
                operation: 'INSERT',
                record_id: 'w1',
                old_data: null,
                new_data: { text: 'P'.repeat(15_000) },
                changed_by: 'system',
                created_at: oldIso,
                lastModified: now - 120 * 86_400_000,
            },
            {
                id: 'recent-big',
                table_name: 'settings',
                operation: 'UPDATE',
                record_id: '1',
                old_data: makeLargeObject('legacy_old', 200),
                new_data: makeLargeObject('legacy_new', 200),
                changed_by: 'admin',
                created_at: recentIso,
                lastModified: now - 1 * 86_400_000,
            },
        ]);

        const deleted = await pruneOldAuditLogs({ maxAgeDays: 90, maxRecords: 50 });
        expect(deleted).toBe(2);
        const remaining = await db.auditLogs.toArray();
        expect(remaining.map((r) => r.id).sort()).toEqual(['old-wa', 'recent-big']);
        const wa = remaining.find((r) => r.id === 'old-wa')!;
        expect(wa.new_data.text.length).toBe(15_000);
        const recent = remaining.find((r) => r.id === 'recent-big')!;
        expect(JSON.stringify(recent.new_data).length).toBeLessThanOrEqual(DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS + 500);
    });

    it('prepareJsonBackupOutput compacts oversized auditLogs and strips plain backup secrets', async () => {
        const auditLogs = Array.from({ length: DEFAULT_AUDIT_BACKUP_MAX_NON_WA + 5 }, (_, i) => ({
            id: `a-${i}`,
            table_name: 'settings',
            operation: 'UPDATE',
            record_id: '1',
            old_data: null,
            new_data: i === DEFAULT_AUDIT_BACKUP_MAX_NON_WA + 4 ? makeLargeObject('big', 200) : { i },
            created_at: new Date(Date.parse('2026-01-01T00:00:00.000Z') + i * 1000).toISOString(),
        }));
        const out = await prepareJsonBackupOutput({
            settings: [
                {
                    ...initialSettings,
                    id: 1,
                    cloudSyncConfig: {
                        ...initialSettings.cloudSyncConfig,
                        r2AdminKey: 'secret-r2-admin',
                        d1OwnerKey: 'secret-d1-owner',
                        supabaseAnonKey: 'secret-sb-anon',
                    },
                },
            ],
            auditLogs,
        });

        expect(out.auditLogs).toHaveLength(DEFAULT_AUDIT_BACKUP_MAX_NON_WA);
        const latest = out.auditLogs.find((r: any) => r.id === `a-${DEFAULT_AUDIT_BACKUP_MAX_NON_WA + 4}`);
        expect(JSON.stringify(latest.new_data).length).toBeLessThanOrEqual(DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS + 500);
        expect(out.settings[0].cloudSyncConfig.r2AdminKey).toBeUndefined();
        expect(out.settings[0].cloudSyncConfig.d1OwnerKey).toBeUndefined();
        expect(out.settings[0].cloudSyncConfig.supabaseAnonKey).toBeUndefined();
    });

    it('sanitizeUserForExternalSync preserves strong PBKDF2 password/recovery hashes when E2EE is off, stripping weak/legacy/securityAnswer hashes', async () => {
        const strongPw = await hashSecret('StrongPass123!');
        const strongKey = await hashSecret('ESANTRI-ABCD-1234');
        const strongAns = await hashSecret('kucing');
        const legacySha = await hashString('legacy-password');
        const weakPbkdf2 = 'pbkdf2_sha256$1000$0123456789abcdef$0123456789abcdef0123456789abcdef';

        expect(isStrongSyncableSecretHash(strongPw)).toBe(true);
        expect(isStrongSyncableSecretHash(legacySha)).toBe(false);
        expect(isStrongSyncableSecretHash(weakPbkdf2)).toBe(false);

        const modernUser = {
            id: 'u-modern',
            username: 'admin',
            passwordHash: strongPw,
            recoveryKeyHash: strongKey,
            securityAnswerHash: strongAns,
        };
        const noE2eeModern = sanitizeUserForExternalSync(modernUser, false);
        expect(noE2eeModern.passwordHash).toBe(strongPw);
        expect(noE2eeModern.recoveryKeyHash).toBe(strongKey);
        expect(noE2eeModern.securityAnswerHash).toBeUndefined();

        const withE2eeModern = sanitizeUserForExternalSync(modernUser, true);
        expect(withE2eeModern.passwordHash).toBe(strongPw);
        expect(withE2eeModern.recoveryKeyHash).toBe(strongKey);
        expect(withE2eeModern.securityAnswerHash).toBe(strongAns);

        const legacyUser = {
            id: 'u-legacy',
            username: 'oldadmin',
            passwordHash: legacySha,
            recoveryKeyHash: weakPbkdf2,
            securityAnswerHash: strongAns,
        };
        const noE2eeLegacy = sanitizeUserForExternalSync(legacyUser, false);
        expect(noE2eeLegacy.passwordHash).toBeUndefined();
        expect(noE2eeLegacy.recoveryKeyHash).toBeUndefined();
        expect(noE2eeLegacy.securityAnswerHash).toBeUndefined();
    });

    it('publishMasterData compacts auditLogs and syncFullCloudDataForDevice pulls strong hashes without triggering spurious staff uploads', async () => {
        const admin = await createVirtualSyncDevice({
            name: 'admin-main',
            username: 'admin',
            initialClockMs: Date.parse('2026-06-01T08:00:00.000Z'),
        });
        const staff = await createVirtualSyncDevice({
            name: 'staff-pc2',
            username: 'staff',
            initialClockMs: Date.parse('2026-06-01T08:05:00.000Z'),
        });
        devicesToCleanup.push(admin, staff);

        const store = new InMemoryFileStoreAdapter({ serverNowFn: () => admin.clockMs });
        const adminPwHash = await hashSecret('AdminRahasia99!');
        const adminRecHash = await hashSecret('ESANTRI-9999-8888');
        const adminUser: User = {
            id: 1,
            username: 'admin',
            fullName: 'Admin Utama',
            role: 'admin',
            isDefaultAdmin: true,
            passwordHash: adminPwHash,
            recoveryKeyHash: adminRecHash,
            securityQuestion: 'Kota lahir?',
            securityAnswerHash: await hashSecret('solo'),
            permissions: { ...ADMIN_PERMISSIONS } as User['permissions'],
            lastModified: admin.clockMs - 10_000,
        };

        await admin.database.settings.put({
            ...initialSettings,
            id: 1,
            namaPondok: 'Pondok Uji',
            multiUserMode: true,
            cloudSyncConfig: { ...admin.config, e2eeSyncEnabled: false },
            lastModified: admin.clockMs - 5_000,
        } as any);
        await admin.database.users.put(adminUser);
        await admin.database.santri.put({
            id: 101,
            nis: 'S-101',
            namaLengkap: 'Zaid',
            lastModified: admin.clockMs - 5_000,
        } as any);
        await admin.database.auditLogs.put({
            id: 'huge-audit-1',
            table_name: 'settings',
            operation: 'UPDATE',
            record_id: '1',
            old_data: makeLargeObject('old_s', 220),
            new_data: makeLargeObject('new_s', 220),
            changed_by: 'admin',
            created_at: new Date(admin.clockMs - 2_000).toISOString(),
            lastModified: admin.clockMs - 2_000,
        });

        await publishMasterData(admin.config, admin.getDeps(store));

        const masterKey = Array.from(store.files.keys()).find((k) => k.endsWith('/master_data.json'));
        expect(masterKey).toBeTruthy();
        const rawMaster = store.files.get(masterKey!);
        const decodedMaster = await readBackupOrSyncBlob(new Blob([rawMaster!.bytes.slice().buffer]), {
            compactAuditLogs: false,
        });
        const publishedAudit = (decodedMaster.data.auditLogs as any[]).find((r) => r.id === 'huge-audit-1');
        expect(publishedAudit).toBeTruthy();
        expect(JSON.stringify(publishedAudit.new_data).length).toBeLessThanOrEqual(
            DEFAULT_AUDIT_SNAPSHOT_MAX_CHARS + 500
        );

        await staff.database.settings.put({
            ...initialSettings,
            id: 1,
            cloudSyncConfig: { ...staff.config, e2eeSyncEnabled: false },
            lastModified: staff.clockMs - 60_000,
        } as any);

        const steps: string[] = [];
        const syncRes = await syncFullCloudDataForDevice(
            staff.config,
            { onStep: (s) => steps.push(s) },
            staff.getDeps(store)
        );
        expect(syncRes.status).toBe('synced');
        expect(syncRes.includesUsers).toBe(true);
        expect(syncRes.missingPasswordUserCount).toBe(0);
        expect(steps).toEqual(['downloading_account', 'downloading_data']);

        const pulledAdmin = await staff.database.users.get(1);
        expect(pulledAdmin?.passwordHash).toBe(adminPwHash);
        expect(pulledAdmin?.recoveryKeyHash).toBe(adminRecHash);
        expect(pulledAdmin?.securityAnswerHash).toBeUndefined();
        expect((await verifySecret('AdminRahasia99!', pulledAdmin!.passwordHash)).valid).toBe(true);
        expect((await verifySecret('ESANTRI-9999-8888', pulledAdmin!.recoveryKeyHash)).valid).toBe(true);
        expect((await staff.database.santri.get(101))?.namaLengkap).toBe('Zaid');

        const staffSettings = (await staff.database.settings.toArray())[0];
        const staffUpload = await uploadStaffChanges(
            staffSettings.cloudSyncConfig,
            staff.username,
            false,
            staff.getDeps(store)
        );
        expect(staffUpload).toMatchObject({ skipped: true });
    });

    it('reports no_master on empty hub-spoke cloud and rejects unsupported providers', async () => {
        const dev = await createVirtualSyncDevice({ name: 'empty-dev', username: 'admin' });
        devicesToCleanup.push(dev);
        await dev.database.settings.put({ ...initialSettings, id: 1, cloudSyncConfig: dev.config } as any);
        const emptyStore = new InMemoryFileStoreAdapter();

        const res = await syncFullCloudDataForDevice(dev.config, {}, dev.getDeps(emptyStore));
        expect(res).toEqual({
            provider: 'dropbox',
            status: 'no_master',
            includesUsers: false,
            missingPasswordUserCount: 0,
        });

        await expect(
            syncFullCloudDataForDevice({ provider: 'google_drive' as any } as CloudSyncConfig, {}, dev.getDeps(emptyStore))
        ).rejects.toThrow();
    });

    it('reports missingPasswordUserCount when legacy unsalted SHA-256 user is stripped without E2EE', async () => {
        const admin = await createVirtualSyncDevice({ name: 'legacy-admin', username: 'admin' });
        const pc2 = await createVirtualSyncDevice({ name: 'legacy-pc2', username: 'admin' });
        devicesToCleanup.push(admin, pc2);
        const store = new InMemoryFileStoreAdapter({ serverNowFn: () => admin.clockMs });

        await admin.database.settings.put({
            ...initialSettings,
            id: 1,
            cloudSyncConfig: { ...admin.config, e2eeSyncEnabled: false },
            lastModified: admin.clockMs - 1000,
        } as any);
        await admin.database.users.put({
            id: 2,
            username: 'legacyadmin',
            fullName: 'Legacy',
            role: 'admin',
            isDefaultAdmin: true,
            passwordHash: await hashString('oldpass'),
            permissions: { ...ADMIN_PERMISSIONS } as User['permissions'],
            lastModified: admin.clockMs - 1000,
        });
        await publishMasterData(admin.config, admin.getDeps(store));

        await pc2.database.settings.put({
            ...initialSettings,
            id: 1,
            cloudSyncConfig: { ...pc2.config, e2eeSyncEnabled: false },
            lastModified: pc2.clockMs - 5000,
        } as any);

        const res = await syncFullCloudDataForDevice(pc2.config, {}, pc2.getDeps(store));
        expect(res.status).toBe('synced');
        expect(res.missingPasswordUserCount).toBe(1);
    });

    it('syncFullCloudDataForDevice for cloudflare_d1 clears cursor when resetCursor is true and respects staff role', async () => {
        const dev = await createVirtualSyncDevice({ name: 'd1-staff', username: 'staff' });
        devicesToCleanup.push(dev);
        const d1Config: CloudSyncConfig = {
            provider: 'cloudflare_d1',
            syncModel: 'realtime',
            d1WorkerUrl: 'https://d1.example.workers.dev',
            d1MemberKey: 'member-key-123',
            d1TenantId: 'tenant-1',
        };
        await dev.database.settings.put({ ...initialSettings, id: 1, cloudSyncConfig: d1Config } as any);

        d1MockState.whoami.mockResolvedValue({
            tenantId: 'tenant-1',
            memberId: 'm-1',
            role: 'staff',
            isOwner: false,
            label: 'Laptop Staff',
        });
        d1MockState.pullRecordStoreChanges.mockResolvedValue({
            appliedCount: 42,
            quarantinedCount: 1,
        });

        const res = await syncFullCloudDataForDevice(
            d1Config,
            { resetCursor: true },
            { database: dev.database, now: () => dev.clockMs }
        );

        expect(d1MockState.clearRecordStoreCursor).toHaveBeenCalledWith('cloudflare_d1', 'tenant-1');
        expect(d1MockState.pullRecordStoreChanges).toHaveBeenCalledTimes(1);
        expect(d1MockState.pullRecordStoreChanges).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                tenantId: 'tenant-1',
                role: 'staff',
                preferCloudSettings: true,
            })
        );
        expect(res).toEqual({
            provider: 'cloudflare_d1',
            status: 'synced',
            includesUsers: false,
            role: 'staff',
            appliedCount: 42,
            quarantinedCount: 1,
            missingPasswordUserCount: 0,
        });
    });

    it('downloadAndMergeMaster keeps settings.lastModified at or below effectiveWatermark', async () => {
        const admin = await createVirtualSyncDevice({
            name: 'wm-admin',
            username: 'admin',
            initialClockMs: Date.parse('2026-06-01T10:00:00.000Z'),
        });
        const client = await createVirtualSyncDevice({
            name: 'wm-client',
            username: 'staff',
            initialClockMs: Date.parse('2026-06-01T10:00:00.000Z'),
        });
        devicesToCleanup.push(admin, client);
        const store = new InMemoryFileStoreAdapter({ serverNowFn: () => admin.clockMs });

        await admin.database.settings.put({
            ...initialSettings,
            id: 1,
            namaPondok: 'Pondok WM',
            cloudSyncConfig: admin.config,
            lastModified: admin.clockMs,
        } as any);
        await publishMasterData(admin.config, admin.getDeps(store));

        await client.database.settings.put({
            ...initialSettings,
            id: 1,
            cloudSyncConfig: client.config,
            lastModified: client.clockMs,
        } as any);

        const mergeRes = await downloadAndMergeMaster(client.config, {}, client.getDeps(store));
        expect(mergeRes.status).toBe('merged');
        const effectiveWmMs = Date.parse(mergeRes.effectiveWatermark || mergeRes.timestamp || '');
        const clientSettings = (await client.database.settings.toArray())[0];
        expect(clientSettings.lastModified || 0).toBeLessThanOrEqual(effectiveWmMs);
    });
});

describe('Settings timestamp preservation and PSB/Portal/Rapor cloud config sync', () => {
    const devicesToCleanup: VirtualSyncDevice[] = [];

    beforeAll(() => {
        installEnv();
    });

    afterEach(async () => {
        while (devicesToCleanup.length > 0) {
            const dev = devicesToCleanup.pop();
            if (dev) await destroyVirtualSyncDevice(dev);
        }
    });

    it('preserves lastModified on cloudSyncConfig-only and local-secret-only changes, and bumps on syncable edits', () => {
        const nowMs = Date.parse('2026-07-01T12:00:00.000Z');
        const prev = {
            ...initialSettings,
            id: 1,
            lastModified: 1000,
            cloudSyncConfig: { ...initialSettings.cloudSyncConfig, provider: 'none' as const },
        };

        const onlyCloudSync = {
            ...prev,
            cloudSyncConfig: {
                ...prev.cloudSyncConfig,
                provider: 'dropbox' as const,
                dropboxAppKey: 'app-key-123',
            },
        };
        expect(isCloudSyncConfigOnlySettingsChange(prev, onlyCloudSync)).toBe(true);
        expect(computeNextSettingsLastModified(prev, onlyCloudSync, nowMs)).toBe(1000);

        // Fresh device with no previous settings row and only cloudSyncConfig changed keeps lastModified undefined
        const freshCloudOnly = {
            ...initialSettings,
            cloudSyncConfig: { ...initialSettings.cloudSyncConfig, provider: 'cloudflare_d1' as const },
        };
        expect(computeNextSettingsLastModified(null, freshCloudOnly, nowMs)).toBeUndefined();

        // Local-only admin secrets do not bump lastModified, and are NOT treated as cloudSyncConfig-only
        const basePortal = prev.portalConfig!;
        const onlyAdminSecret = {
            ...prev,
            psbConfig: { ...prev.psbConfig, cloudAdminKey: 'adm_' + 'x'.repeat(36) },
            portalConfig: { ...basePortal, gasAdminKey: 'adm_' + 'y'.repeat(36) },
        };
        expect(isCloudSyncConfigOnlySettingsChange(prev, onlyAdminSecret)).toBe(false);
        expect(computeNextSettingsLastModified(prev, onlyAdminSecret, nowMs)).toBe(1000);

        // Syncable PSB / Portal / Rapor endpoint changes MUST bump lastModified
        expect(
            computeNextSettingsLastModified(
                prev,
                { ...prev, psbConfig: { ...prev.psbConfig, googleScriptUrl: 'https://script.google.com/macros/s/abc/exec' } },
                nowMs
            )
        ).toBe(nowMs);
        expect(
            computeNextSettingsLastModified(
                prev,
                {
                    ...prev,
                    portalConfig: { ...basePortal, gasEndpoint: 'https://script.google.com/macros/s/def/exec' },
                },
                nowMs
            )
        ).toBe(nowMs);
        expect(
            computeNextSettingsLastModified(
                prev,
                {
                    ...prev,
                    raporCloudConfig: {
                        backendProvider: 'gas',
                        googleScriptUrl: 'https://script.google.com/macros/s/ghi/exec',
                    },
                },
                nowMs
            )
        ).toBe(nowMs);
    });

    it('recognizes dotted cloudSyncConfig.* Dexie diff paths as cloudSyncConfig-only updates', () => {
        expect(isSettingsCloudConfigOnlyUpdate({ cloudSyncConfig: { provider: 'dropbox' } })).toBe(true);
        expect(
            isSettingsCloudConfigOnlyUpdate({
                'cloudSyncConfig.provider': 'dropbox',
                'cloudSyncConfig.lastPullAt': '2026-07-01T00:00:00.000Z',
            })
        ).toBe(true);
        expect(isSettingsCloudConfigOnlyUpdate({})).toBe(false);
        expect(isSettingsCloudConfigOnlyUpdate({ lastModified: 123 })).toBe(false);
        expect(
            isSettingsCloudConfigOnlyUpdate({
                'cloudSyncConfig.provider': 'dropbox',
                'psbConfig.googleScriptUrl': 'https://example.com',
            })
        ).toBe(false);
    });

    it('downloadAndMergeMaster syncs PSB/Portal/Rapor config when baseline > 0 after cloudSyncConfig-only save and with forceApplySettings', async () => {
        const pc1 = await createVirtualSyncDevice({
            name: 'cfg-pc1',
            username: 'admin',
            initialClockMs: Date.parse('2026-06-01T10:00:00.000Z'),
        });
        const pc2 = await createVirtualSyncDevice({
            name: 'cfg-pc2',
            username: 'admin',
            initialClockMs: Date.parse('2026-06-02T10:00:00.000Z'),
        });
        devicesToCleanup.push(pc1, pc2);
        const store = new InMemoryFileStoreAdapter({ serverNowFn: () => pc1.clockMs });

        await pc1.database.settings.put({
            ...initialSettings,
            id: 1,
            psbConfig: {
                ...initialSettings.psbConfig,
                googleScriptUrl: 'https://script.google.com/macros/s/psb-1/exec',
                cloudPublicKey: 'pub_psb_1',
                cloudAdminKey: 'adm_' + 'a'.repeat(36),
            },
            portalConfig: {
                ...initialSettings.portalConfig,
                gasEndpoint: 'https://script.google.com/macros/s/portal-1/exec',
                gasAdminKey: 'adm_' + 'b'.repeat(36),
            },
            raporCloudConfig: {
                backendProvider: 'gas',
                googleScriptUrl: 'https://script.google.com/macros/s/rapor-1/exec',
                tabMode: 'per_rombel',
            },
            cloudSyncConfig: pc1.config,
            lastModified: pc1.clockMs,
        } as any);
        await publishMasterData(pc1.config, pc1.getDeps(store));

        // PC 2 has a prior lastSync watermark (effectivePushBaseline > 0) and saved only cloudSyncConfig
        const pc2PriorLm = pc1.clockMs - 60_000;
        const pc2Prev = {
            ...initialSettings,
            id: 1,
            cloudSyncConfig: { ...pc2.config, lastSync: '2026-05-30T00:00:00.000Z' },
            lastModified: pc2PriorLm,
        };
        const pc2NextCloud = {
            ...pc2Prev,
            cloudSyncConfig: { ...pc2Prev.cloudSyncConfig, dropboxAppKey: 'reconnected-key' },
        };
        const pc2AfterCloudSave = {
            ...pc2NextCloud,
            lastModified: computeNextSettingsLastModified(pc2Prev, pc2NextCloud, pc2.clockMs),
        };
        await pc2.database.settings.put(pc2AfterCloudSave as any);

        await downloadAndMergeMaster(pc2AfterCloudSave.cloudSyncConfig, {}, pc2.getDeps(store));
        let merged = (await pc2.database.settings.toArray())[0];
        expect(merged.psbConfig?.googleScriptUrl).toBe('https://script.google.com/macros/s/psb-1/exec');
        expect(merged.psbConfig?.cloudAdminKey).toBeFalsy();
        expect(merged.portalConfig?.gasEndpoint).toBe('https://script.google.com/macros/s/portal-1/exec');
        expect(merged.portalConfig?.gasAdminKey).toBeFalsy();
        expect(merged.raporCloudConfig?.googleScriptUrl).toBe('https://script.google.com/macros/s/rapor-1/exec');

        // Also verify forceApplySettings overrides a stale future local lastModified while keeping local admin keys
        await pc2.database.settings.put({
            ...initialSettings,
            id: 1,
            psbConfig: { ...initialSettings.psbConfig, googleScriptUrl: '', cloudAdminKey: 'adm_local_keep_' + 'z'.repeat(24) },
            cloudSyncConfig: pc2AfterCloudSave.cloudSyncConfig,
            lastModified: pc2.clockMs + 999_999,
        } as any);
        await downloadAndMergeMaster(
            pc2AfterCloudSave.cloudSyncConfig,
            { forceApplySettings: true },
            pc2.getDeps(store)
        );
        merged = (await pc2.database.settings.toArray())[0];
        expect(merged.psbConfig?.googleScriptUrl).toBe('https://script.google.com/macros/s/psb-1/exec');
        expect(merged.psbConfig?.cloudAdminKey).toBe('adm_local_keep_' + 'z'.repeat(24));
    });

    it('pullRecordStoreChanges applies older cloud settings when preferCloudSettings is true while preserving local secrets', async () => {
        const actualRs = await vi.importActual<typeof import('../services/recordStoreSync')>('../services/recordStoreSync');
        const dev = await createVirtualSyncDevice({ name: 'rs-pref', username: 'admin' });
        devicesToCleanup.push(dev);
        const storage = createMemoryStorage();
        const cloudTs = Date.parse('2026-06-01T08:00:00.000Z');
        const localTs = Date.parse('2026-06-05T08:00:00.000Z');

        await dev.database.settings.put({
            ...initialSettings,
            id: 1,
            psbConfig: { ...initialSettings.psbConfig, googleScriptUrl: '', cloudAdminKey: 'adm_local_' + 'k'.repeat(30) },
            portalConfig: { ...initialSettings.portalConfig, gasEndpoint: '', gasAdminKey: 'adm_local_' + 'p'.repeat(30) },
            lastModified: localTs,
        } as any);

        const cloudSettingsRecord = {
            id: 'main',
            table: 'settings',
            lastModified: cloudTs,
            deleted: false,
            data: {
                ...initialSettings,
                psbConfig: {
                    ...initialSettings.psbConfig,
                    googleScriptUrl: 'https://script.google.com/macros/s/rs-psb/exec',
                },
                portalConfig: {
                    ...initialSettings.portalConfig,
                    gasEndpoint: 'https://script.google.com/macros/s/rs-portal/exec',
                },
                raporCloudConfig: {
                    backendProvider: 'gas',
                    googleScriptUrl: 'https://script.google.com/macros/s/rs-rapor/exec',
                },
                lastModified: cloudTs,
            },
        };

        const adapter = {
            providerId: 'cloudflare_d1',
            pullChanges: vi.fn(async () => ({
                records: [cloudSettingsRecord],
                nextCursor: 1,
                hasMore: false,
                serverTime: localTs,
            })),
        } as any;

        // Default pull skips older cloud settings
        await actualRs.pullRecordStoreChanges(adapter, {
            tenantId: 't-pref',
            role: 'owner',
            database: dev.database,
            storage,
        });
        let row = (await dev.database.settings.toArray())[0];
        expect(row.psbConfig?.googleScriptUrl || '').toBe('');

        // Full-reset pull with preferCloudSettings applies cloud settings while keeping local admin secrets
        actualRs.clearRecordStoreCursor('cloudflare_d1', 't-pref', storage);
        await actualRs.pullRecordStoreChanges(adapter, {
            tenantId: 't-pref',
            role: 'owner',
            database: dev.database,
            storage,
            preferCloudSettings: true,
        });
        row = (await dev.database.settings.toArray())[0];
        expect(row.psbConfig?.googleScriptUrl).toBe('https://script.google.com/macros/s/rs-psb/exec');
        expect(row.psbConfig?.cloudAdminKey).toBe('adm_local_' + 'k'.repeat(30));
        expect(row.portalConfig?.gasEndpoint).toBe('https://script.google.com/macros/s/rs-portal/exec');
        expect(row.portalConfig?.gasAdminKey).toBe('adm_local_' + 'p'.repeat(30));
        expect(row.raporCloudConfig?.googleScriptUrl).toBe('https://script.google.com/macros/s/rs-rapor/exec');
    });

    it('mergeSettingsPreservingLocalSecrets retains local raporCloudConfig when incoming omits it', () => {
        const local = {
            raporCloudConfig: {
                backendProvider: 'supabase' as const,
                googleScriptUrl: 'https://xyz.supabase.co',
                apiKey: 'sb_publishable_123',
            },
        };
        const mergedOmitted = mergeSettingsPreservingLocalSecrets<Record<string, any>>(
            { namaPondok: 'Ponpes X' },
            local
        );
        expect(mergedOmitted.raporCloudConfig).toEqual(local.raporCloudConfig);

        const mergedUpdated = mergeSettingsPreservingLocalSecrets(
            {
                namaPondok: 'Ponpes X',
                raporCloudConfig: { backendProvider: 'gas' as const, googleScriptUrl: 'https://new.example/exec' },
            },
            local
        );
        expect(mergedUpdated.raporCloudConfig?.googleScriptUrl).toBe('https://new.example/exec');
    });
});
