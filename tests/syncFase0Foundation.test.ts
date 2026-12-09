import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialSettings } from '../data/mock';
import {
    lockDeviceVault,
    setupE2eeConfig,
    unlockWithPassword,
} from '../services/e2eeService';
import {
    wrapSyncRecordWithE2ee,
    unwrapSyncRecordEnvelope,
} from '../services/syncRecordEnvelope';
import {
    getDefaultProviderForModel,
    getSyncModelForProvider,
    isDataSyncSupportedProvider,
    isHubSpokeProvider,
    isRealtimeProvider,
    SYNC_PROVIDER_REGISTRY,
} from '../services/syncProviderRegistry';
import {
    acceptAndReencryptMasterFromCloud,
    deleteInboxFile,
    deleteMultipleInboxFiles,
    downloadAndMergeMaster,
    getCloudStorageStats,
    getPendingChangesCount,
    inspectInboxFile,
    listInboxFiles,
    MasterVersionConflictError,
    processInboxFile,
    publishMasterData,
    updateAccountFromCloud,
    uploadStaffChanges,
} from '../services/syncService';
import {
    CLOUD_ROOT_CONST_CHECK,
} from './syncFase0HelpersShim';
import type { CloudSyncConfig, PondokSettings, SyncFileRecord, SyncProvider } from '../types';
import {
    CLOCK_SKEW_WARNING_THRESHOLD_MS,
    getClockSkewStatus,
    recordServerDateHeader,
    recordServerTimeSample,
    resetClockSkewStatus,
} from '../utils/clockSkewMonitor';
import {
    decodePairingCode,
    encodePairingCodeV2,
    PAIRING_CODE_V1_PREFIX,
    PAIRING_CODE_V2_PREFIX,
} from '../utils/pairingCodeCodec';
import {
    mergeSettingsPreservingLocalSecrets,
    redactSecretsForAudit,
    sanitizeSettingsForExternalSync,
    sanitizeSettingsForPlainBackup,
} from '../utils/secretSanitizer';
import {
    createVirtualSyncDevice,
    destroyVirtualSyncDevice,
    InMemoryFileStoreAdapter,
    VirtualSyncDevice,
} from './helpers/syncConvergenceHarness';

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

const installEnvForSyncTests = () => {
    if (!globalThis.crypto?.subtle) {
        Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    }
    const ls = createMemoryStorage();
    const ss = createMemoryStorage();
    (globalThis as any).localStorage = ls;
    (globalThis as any).sessionStorage = ss;
    (globalThis as any).CustomEvent = class CustomEventShim {
        type: string;
        detail: any;
        constructor(type: string, init?: { detail?: any }) {
            this.type = type;
            this.detail = init?.detail;
        }
    };
    (globalThis as any).window = {
        crypto: webcrypto,
        localStorage: ls,
        sessionStorage: ss,
        indexedDB: globalThis.indexedDB,
        dispatchEvent: () => true,
    };
};

const dummyFile: SyncFileRecord = {
    id: 'f-1',
    name: '1000_staff.json',
    path_lower: '/eSantri_Cloud/inbox_staff/1000_staff.json',
    client_modified: '2026-06-01T08:00:00.000Z',
    size: 128,
    status: 'pending',
};

describe('Fase 0: Fondasi Sinkronisasi (Registry, Adapter, Keamanan & Versi)', () => {
    let devices: VirtualSyncDevice[] = [];

    beforeAll(() => {
        installEnvForSyncTests();
    });

    beforeEach(() => {
        installEnvForSyncTests();
        lockDeviceVault();
        resetClockSkewStatus();
        devices = [];
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        for (const d of devices) {
            await destroyVirtualSyncDevice(d);
        }
    });

    const newDevice = async (name: string, username: string) => {
        const d = await createVirtualSyncDevice({ name, username });
        devices.push(d);
        await d.database.settings.put({
            ...initialSettings,
            id: 1,
            namaPonpes: 'Ponpes Darussalam Uji',
            lastModified: d.clockMs,
            cloudSyncConfig: d.config,
        });
        return d;
    };

    describe('Bagian 1: Hentikan sukses palsu & Registry single source of truth', () => {
        const unsupportedProviders: SyncProvider[] = ['none'];

        it('syncProviderRegistry mengaktifkan seluruh penyedia aktif (dropbox/webdav/firebase/r2/d1/supabase)', () => {
            expect(getDefaultProviderForModel('hub_spoke')).toBe('cloudflare_r2');
            expect(getDefaultProviderForModel('realtime')).toBe('firebase');
            expect(getDefaultProviderForModel('none')).toBe('none');

            expect(isDataSyncSupportedProvider('dropbox')).toBe(true);
            expect(isDataSyncSupportedProvider('webdav')).toBe(true);
            expect(isDataSyncSupportedProvider('firebase')).toBe(true);
            expect(isDataSyncSupportedProvider('cloudflare_r2')).toBe(true);
            expect(isDataSyncSupportedProvider('cloudflare_d1')).toBe(true);
            expect(isDataSyncSupportedProvider('supabase')).toBe(true);
            expect(isHubSpokeProvider('dropbox')).toBe(true);
            expect(isHubSpokeProvider('webdav')).toBe(true);
            expect(isHubSpokeProvider('cloudflare_r2')).toBe(true);
            expect(isRealtimeProvider('firebase')).toBe(true);
            expect(isRealtimeProvider('cloudflare_d1')).toBe(true);
            expect(isRealtimeProvider('supabase')).toBe(true);

            for (const p of unsupportedProviders) {
                expect(isDataSyncSupportedProvider(p)).toBe(false);
                expect(isHubSpokeProvider(p)).toBe(false);
                expect(isRealtimeProvider(p)).toBe(false);
            }

            expect(getSyncModelForProvider('cloudflare_r2')).toBe('hub_spoke');
            expect(getSyncModelForProvider('cloudflare_d1')).toBe('realtime');
            expect(getSyncModelForProvider('supabase')).toBe('realtime');

            const r2Cap = SYNC_PROVIDER_REGISTRY.find((c) => c.id === 'cloudflare_r2');
            expect(r2Cap?.dataSyncSupported).toBe(true);
            const d1Cap = SYNC_PROVIDER_REGISTRY.find((c) => c.id === 'cloudflare_d1');
            expect(d1Cap?.dataSyncSupported).toBe(true);
            const sbCap = SYNC_PROVIDER_REGISTRY.find((c) => c.id === 'supabase');
            expect(sbCap?.dataSyncSupported).toBe(true);
        });

        it.each(unsupportedProviders)(
            'seluruh 12 fungsi syncService melempar galat jelas untuk provider belum didukung %s (tanpa sukses palsu)',
            async (provider) => {
                const cfg: CloudSyncConfig = { provider };
                const calls: Array<Promise<any>> = [
                    getCloudStorageStats(cfg),
                    uploadStaffChanges(cfg, 'staf', true),
                    downloadAndMergeMaster(cfg),
                    listInboxFiles(cfg),
                    inspectInboxFile(cfg, dummyFile),
                    processInboxFile(cfg, dummyFile),
                    getPendingChangesCount(cfg),
                    publishMasterData(cfg),
                    acceptAndReencryptMasterFromCloud(cfg),
                    updateAccountFromCloud(cfg),
                    deleteInboxFile(cfg, dummyFile.path_lower),
                    deleteMultipleInboxFiles(cfg, [dummyFile.path_lower]),
                ];

                for (const p of calls) {
                    await expect(p).rejects.toThrow(/belum mendukung sinkronisasi data|belum dipilih/i);
                }
            }
        );

        it('publishMasterData pada R2 tanpa URL Worker melempar galat konfigurasi dan TIDAK menganggap sukses maupun memajukan lastPushAt/lastSync', async () => {
            const dev = await newDevice('admin_r2', 'admin');
            dev.config.provider = 'cloudflare_r2';
            dev.config.r2WorkerUrl = '';

            await expect(publishMasterData(dev.config, { database: dev.database })).rejects.toThrow(
                /URL Cloudflare Worker R2 belum dikonfigurasi/i
            );
            expect(dev.config.lastPushAt).toBeUndefined();
            expect(dev.config.lastSync).toBeUndefined();
        });
    });

    describe('Bagian 2: Antarmuka FileStoreAdapter & Tes Karakterisasi', () => {
        it('publishMasterData -> downloadAndMergeMaster -> uploadStaffChanges -> processInboxFile menjaga urutan panggilan adapter & tidak menyertakan santriBerkas/syncHistory', async () => {
            const admin = await newDevice('admin_char', 'admin');
            const staff = await newDevice('staff_char', 'staff_keu');
            const store = new InMemoryFileStoreAdapter({ serverNowFn: () => admin.clockMs });

            await admin.database.santri.put({
                id: 1,
                nis: '2026001',
                namaLengkap: 'Ahmad Karakterisasi',
                nama: 'Ahmad Karakterisasi',
                status: 'Aktif',
                jenjangId: 1,
                kelasId: 1,
                rombelId: 1,
                lastModified: admin.clockMs,
                deleted: false,
            } as any);

            // Seed santriBerkas & syncHistory lokal — HARUS tidak pernah ikut master_data.json
            await admin.database.santriBerkas.put({
                id: 1,
                santriId: 1,
                jenis: 'kk',
                namaFile: 'kk.pdf',
                mimeType: 'application/pdf',
                size: 10,
                dataBase64: 'QQ==',
                statusUnduh: 'tersedia',
                lastModified: admin.clockMs,
            } as any);
            await admin.database.syncHistory.put({
                id: 'hist-local-1',
                fileId: 'x',
                fileName: 'x.json',
                mergedBy: 'staf',
                mergedAt: new Date(admin.clockMs).toISOString(),
                recordCount: 1,
            });

            // 1. publishMasterData
            const pubRes = await publishMasterData(admin.config, admin.getDeps(store));
            expect(pubRes.masterVersionTag).toBeTruthy();
            expect(store.callLog.map((c) => `${c.method}:${c.path}`)).toEqual([
                `putFile:${CLOUD_ROOT_CONST_CHECK.MASTER}`,
                `putFile:${CLOUD_ROOT_CONST_CHECK.CONFIG}`,
            ]);

            // Verifikasi santriBerkas & syncHistory tidak ada pada blob cloud
            const rawMaster = await store.getFile(CLOUD_ROOT_CONST_CHECK.MASTER);
            const masterBuf = rawMaster!.bytes.slice().buffer;
            const jsonText = await new Response(
                new Blob([masterBuf]).stream().pipeThrough(new DecompressionStream('gzip'))
            ).text();
            const parsedMaster = JSON.parse(jsonText);
            expect(parsedMaster.santri).toHaveLength(1);
            expect(parsedMaster.santriBerkas).toBeUndefined();
            expect(parsedMaster.syncHistory).toBeUndefined();

            // 2. downloadAndMergeMaster di perangkat staff
            store.callLog.length = 0;
            const dlRes = await downloadAndMergeMaster(staff.config, undefined, staff.getDeps(store));
            expect(dlRes.status).toBe('merged');
            expect(dlRes.masterVersionTag).toBe(pubRes.masterVersionTag);
            expect(store.callLog.map((c) => `${c.method}:${c.path}`)).toEqual([
                `getFile:${CLOUD_ROOT_CONST_CHECK.MASTER}`,
            ]);
            const staffSantri = await staff.database.santri.get(1);
            expect(staffSantri?.namaLengkap).toBe('Ahmad Karakterisasi');

            // 3. uploadStaffChanges skips when 0 changes & !forceFull
            staff.config.lastPushAt = dlRes.effectiveWatermark;
            staff.advanceClock(1000);
            const skipRes = await uploadStaffChanges(staff.config, staff.username, false, staff.getDeps(store));
            expect((skipRes as any).skipped).toBe(true);

            // Staff menambah satu mutasi lalu upload inkremental
            staff.advanceClock(2000);
            await staff.database.santri.put({
                id: 2,
                nis: '2026002',
                namaLengkap: 'Zaid Baru',
                nama: 'Zaid Baru',
                status: 'Aktif',
                jenjangId: 1,
                kelasId: 1,
                rombelId: 1,
                lastModified: staff.clockMs,
                deleted: false,
            } as any);

            store.callLog.length = 0;
            const upRes = await uploadStaffChanges(staff.config, staff.username, false, staff.getDeps(store));
            expect(upRes.totalChanges).toBe(1);
            expect(store.callLog[0].method).toBe('putFile');
            expect(store.callLog[0].options?.overwrite).toBe(false);
            expect(store.callLog[0].options?.autorename).toBe(true);

            // 4. Admin listInboxFiles + processInboxFile
            const inbox = await listInboxFiles(admin.config, admin.getDeps(store));
            expect(inbox).toHaveLength(1);
            const procRes = await processInboxFile(admin.config, inbox[0], undefined, undefined, admin.getDeps(store));
            expect(procRes.success).toBe(true);
            expect(procRes.recordCount).toBe(1);
            expect((await admin.database.santri.get(2))?.namaLengkap).toBe('Zaid Baru');
        });
    });

    describe('Bagian 6: Pairing v2, Optimistic Concurrency Master, dan Clock Skew Monitor', () => {
        it('Pairing v2 (ESANTRI-CLOUD2-) mengenkripsi payload, menolak passphrase salah/kedaluwarsa, sementara v1 memberi legacyWarning', async () => {
            const payload = {
                provider: 'dropbox',
                dropboxToken: 'secret-tok',
                syncModel: 'hub_spoke',
            };
            const nowMs = Date.parse('2026-06-01T10:00:00.000Z');
            const codeV2 = await encodePairingCodeV2(payload, 'PassphraseRahasia99', {
                nowMs,
                ttlMs: 3600_000,
                iterations: 200000, // pakai 200000 pada unit test; batas min valid = 200000
            });

            expect(codeV2.startsWith(PAIRING_CODE_V2_PREFIX)).toBe(true);
            expect(codeV2).not.toContain('secret-tok');

            await expect(decodePairingCode(codeV2, '')).rejects.toThrow(/PAIRING_PASSPHRASE_REQUIRED/i);
            await expect(decodePairingCode(codeV2, 'SalahBanget', { nowMs: nowMs + 1000 })).rejects.toThrow(/salah/i);
            await expect(
                decodePairingCode(codeV2, 'PassphraseRahasia99', { nowMs: nowMs + 7200_000 })
            ).rejects.toThrow(/kedaluwarsa/i);

            const decoded = await decodePairingCode(codeV2, 'PassphraseRahasia99', { nowMs: nowMs + 1000 });
            expect(decoded.version).toBe(2);
            expect(decoded.payload.dropboxToken).toBe('secret-tok');
            expect(decoded.legacyWarning).toBeUndefined();

            // Legacy v1 still decoded but returns security warning
            const legacyV1 = `${PAIRING_CODE_V1_PREFIX}${btoa(JSON.stringify(payload))}`;
            const legacyDecoded = await decodePairingCode(legacyV1);
            expect(legacyDecoded.version).toBe(1);
            expect(legacyDecoded.payload.dropboxToken).toBe('secret-tok');
            expect(legacyDecoded.legacyWarning).toMatch(/format lama|ESANTRI-CLOUD-/i);
        });

        it('Butir D: menolak iterasi di luar rentang [200.000, 2.000.000] dan parameter kriptografi invalid', async () => {
            const makeMockV2Code = (iter: number, saltLen = 16, ivLen = 12) => {
                const env = {
                    v: 2,
                    alg: 'PBKDF2-SHA256-AES256GCM',
                    iter,
                    salt: btoa('X'.repeat(saltLen)),
                    iv: btoa('Y'.repeat(ivLen)),
                    ct: btoa('Z'.repeat(32)),
                    createdAt: new Date().toISOString(),
                    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
                };
                const jsonStr = JSON.stringify(env);
                const b64 = btoa(jsonStr).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
                return `${PAIRING_CODE_V2_PREFIX}${b64}`;
            };

            // Iterasi terlalu kecil (100.000 < 200.000)
            const lowIterCode = makeMockV2Code(100_000);
            await expect(decodePairingCode(lowIterCode, 'Passphrase123')).rejects.toThrow(
                /Iterasi PBKDF2 kode pairing v2 harus berada dalam rentang/i
            );

            // Iterasi terlalu besar (5.000.000 > 2.000.000) DoS protection
            const highIterCode = makeMockV2Code(5_000_000);
            await expect(decodePairingCode(highIterCode, 'Passphrase123')).rejects.toThrow(
                /Iterasi PBKDF2 kode pairing v2 harus berada dalam rentang/i
            );

            // Salt terlalu pendek (< 8)
            const badSaltCode = makeMockV2Code(250_000, 4, 12);
            await expect(decodePairingCode(badSaltCode, 'Passphrase123')).rejects.toThrow(
                /Panjang parameter kriptografi kode pairing v2 tidak valid/i
            );

            // Ukuran kode raksasa (> 50.000 char)
            const hugeCode = `${PAIRING_CODE_V2_PREFIX}${'A'.repeat(50005)}`;
            await expect(decodePairingCode(hugeCode, 'Passphrase123')).rejects.toThrow(
                /Ukuran kode pairing v2 terlalu besar/i
            );
        });

        it('publishMasterData menolak penimpaan jika masterVersionTag usang atau timestamp remote lebih baru (MasterVersionConflictError)', async () => {
            const adminA = await newDevice('adminA', 'admin_a');
            const adminB = await newDevice('adminB', 'admin_b');
            const store = new InMemoryFileStoreAdapter({ serverNowFn: () => adminA.clockMs });

            const pubA1 = await publishMasterData(adminA.config, adminA.getDeps(store));
            const dlB = await downloadAndMergeMaster(adminB.config, undefined, adminB.getDeps(store));

            // Admin A publish kedua -> ETag cloud berpindah ke rev berikutnya
            adminA.advanceClock(5000);
            const pubA2 = await publishMasterData(
                { ...adminA.config, masterVersionTag: pubA1.masterVersionTag, masterVersionTimestamp: pubA1.timestamp },
                adminA.getDeps(store)
            );
            expect(pubA2.masterVersionTag).not.toBe(pubA1.masterVersionTag);

            // Admin B mencoba publish memakai ETag lama -> harus melempar MasterVersionConflictError
            await expect(
                publishMasterData(
                    {
                        ...adminB.config,
                        masterVersionTag: dlB.masterVersionTag,
                        masterVersionTimestamp: dlB.timestamp,
                    },
                    adminB.getDeps(store)
                )
            ).rejects.toBeInstanceOf(MasterVersionConflictError);

            // Skenario tanpa ETag (WebDAV tanpa ETag header), hanya bermodal masterVersionTimestamp usang
            const fakeNoEtagAdapter: InMemoryFileStoreAdapter = Object.assign(
                Object.create(Object.getPrototypeOf(store)),
                store
            );
            const origGetFile = store.getFile.bind(store);
            fakeNoEtagAdapter.getFile = async (p: string) => {
                const res = await origGetFile(p);
                return res ? { ...res, etag: undefined } : null;
            };

            await expect(
                publishMasterData(
                    {
                        ...adminB.config,
                        masterVersionTag: undefined,
                        masterVersionTimestamp: dlB.timestamp,
                    },
                    adminB.getDeps(fakeNoEtagAdapter)
                )
            ).rejects.toBeInstanceOf(MasterVersionConflictError);
        });

        it('clockSkewMonitor menandai peringatan hanya ketika selisih jam > 2 menit', () => {
            const base = Date.parse('2026-06-01T12:00:00.000Z');
            const ok = recordServerTimeSample(base, 'Dropbox', base + 90_000);
            expect(ok.hasSample).toBe(true);
            expect(ok.isWarning).toBe(false);

            const warn = recordServerDateHeader(new Date(base).toUTCString(), 'WebDAV', base + CLOCK_SKEW_WARNING_THRESHOLD_MS + 35_000);
            expect(warn.isWarning).toBe(true);
            expect(warn.message).toMatch(/lebih cepat|lebih lambat/i);
            expect(getClockSkewStatus().isWarning).toBe(true);
        });
    });

    describe('Keamanan E2EE Amplop Bersama & Kebocoran Kunci', () => {
        it('wrapSyncRecordWithE2ee menyembunyikan isi domain & unwrap menolak plaintext / vault terkunci', async () => {
            const { config } = await setupE2eeConfig('PasswordUjiSuperKuat123!');
            config.modules.sync = true;
            await unlockWithPassword(config, 'PasswordUjiSuperKuat123!');

            const wrapped = await wrapSyncRecordWithE2ee(
                { id: 42, namaLengkap: 'Santri Rahasia', saldo: 999000, lastModified: 1700000000, deleted: false },
                config,
                { context: 'fs-santri', docId: '42', includeDeletedFlag: true }
            );

            // Backend hanya melihat metadata id, lastModified, deleted + bidang amplop E2EE
            expect(wrapped.id).toBe(42);
            expect(wrapped.lastModified).toBe(1700000000);
            expect(wrapped.deleted).toBe(false);
            expect(wrapped.__e2ee).toBe(1);
            expect(JSON.stringify(wrapped)).not.toContain('Santri Rahasia');
            expect(JSON.stringify(wrapped)).not.toContain('999000');

            // Unwrap saat terbuka berhasil
            const opened = await unwrapSyncRecordEnvelope(wrapped, {
                expectedContext: 'fs-santri',
                expectedDocId: '42',
                rejectPlaintext: true,
            });
            expect(opened.ok).toBe(true);
            if (opened.ok) {
                expect(opened.data.namaLengkap).toBe('Santri Rahasia');
            }

            // Plaintext ditolak saat rejectPlaintext = true
            const plainReject = await unwrapSyncRecordEnvelope(
                { id: 43, namaLengkap: 'Polos' },
                { expectedContext: 'fs-santri', rejectPlaintext: true }
            );
            expect(plainReject.ok).toBe(false);
            if (!plainReject.ok) {
                expect(plainReject.plaintextRejected).toBe(true);
            }

            // Saat vault dikunci -> locked: true
            lockDeviceVault();
            const lockedRes = await unwrapSyncRecordEnvelope(wrapped, {
                expectedContext: 'fs-santri',
                expectedDocId: '42',
            });
            expect(lockedRes.ok).toBe(false);
            if (!lockedRes.ok) {
                expect(lockedRes.locked).toBe(true);
            }
        });

        it('secretSanitizer menyaring seluruh token sync & menjaga kunci lokal saat merge', () => {
            const s: PondokSettings = {
                ...initialSettings,
                cloudSyncConfig: {
                    provider: 'cloudflare_d1',
                    d1WorkerUrl: 'https://sync.example.workers.dev',
                    d1ApiToken: 'SECRET_D1_TOKEN',
                    r2AccountId: 'acc',
                    r2AccessKeyId: 'SECRET_R2_KEY',
                    r2SecretAccessKey: 'SECRET_R2_SECRET',
                    dropboxToken: 'SECRET_DBX_TOK',
                    dropboxRefreshToken: 'SECRET_DBX_REF',
                    webdavPassword: 'SECRET_DAV_PASS',
                    masterVersionTag: 'rev-7',
                },
            };

            const ext = sanitizeSettingsForExternalSync(s);
            expect(ext.cloudSyncConfig).toBeUndefined();

            const plainBackup = sanitizeSettingsForPlainBackup(s);
            const backupStr = JSON.stringify(plainBackup);
            expect(backupStr).not.toContain('SECRET_D1_TOKEN');
            expect(backupStr).not.toContain('SECRET_R2_KEY');
            expect(backupStr).not.toContain('SECRET_R2_SECRET');

            const audited = redactSecretsForAudit(s);
            const auditStr = JSON.stringify(audited);
            expect(auditStr).not.toContain('SECRET_D1_TOKEN');
            expect(auditStr).not.toContain('SECRET_DBX_TOK');
            expect(auditStr).not.toContain('SECRET_DAV_PASS');

            const merged = mergeSettingsPreservingLocalSecrets(ext, s);
            expect(merged.cloudSyncConfig?.d1ApiToken).toBe('SECRET_D1_TOKEN');
            expect(merged.cloudSyncConfig?.r2SecretAccessKey).toBe('SECRET_R2_SECRET');
            expect(merged.cloudSyncConfig?.dropboxToken).toBe('SECRET_DBX_TOK');
        });
    });
});
