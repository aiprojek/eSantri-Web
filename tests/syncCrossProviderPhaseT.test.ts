import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { initialSettings } from '../data/mock';
import { ESantriDatabase } from '../db';
import {
    clearFirebaseSyncNotices,
    ESANTRI_FB_SYNC_NOTICE_EVENT,
    getFirebaseSyncNotices,
    recordFirebaseSyncNotice,
    resetFirebaseSyncRoleState,
} from '../services/firebaseRolePolicy';
import {
    enqueuePendingRecordOp,
    getPendingRecordOpsCount,
    getRecordStoreCursor,
    pullRecordStoreChanges,
    setRecordStoreCursor,
} from '../services/recordStoreSync';
import {
    getSyncModelForProvider,
    isDataSyncSupportedProvider,
    SYNC_PROVIDER_REGISTRY,
} from '../services/syncProviderRegistry';
import {
    evaluateEmptyDevicePublishGuard,
    evaluateProviderSwitchRisk,
    inspectLocalSyncDataset,
    inspectPendingChangesForProvider,
    prepareCloudSyncConfigForSwitch,
} from '../services/syncProviderSwitchGuard';
import {
    getClockSkewStatus,
    recordServerTimeSample,
    resetClockSkewStatus,
} from '../utils/clockSkewMonitor';
import type { CloudSyncConfig, Santri } from '../types';

const createMemoryStorage = (): Storage => {
    const map = new Map<string, string>();
    return {
        get length() {
            return map.size;
        },
        clear() {
            map.clear();
        },
        getItem(k: string) {
            return map.has(k) ? map.get(k)! : null;
        },
        key(i: number) {
            return Array.from(map.keys())[i] ?? null;
        },
        removeItem(k: string) {
            map.delete(k);
        },
        setItem(k: string, v: string) {
            map.set(k, String(v));
        },
    };
};

const makeSampleSantri = (id: number, lastModified: number, deleted = false): Santri => ({
    id,
    nis: `26${String(id).padStart(4, '0')}`,
    namaLengkap: `Santri Uji ${id}`,
    jenisKelamin: 'Laki-laki',
    tempatLahir: 'Kudus',
    tanggalLahir: '2010-05-01',
    kewarganegaraan: 'WNI',
    alamat: { detail: 'Jl. Pesantren No. 1' },
    namaAyah: 'Ayah Uji',
    namaIbu: 'Ibu Uji',
    namaWali: 'Wali Uji',
    teleponWali: '081234567890',
    jenjangId: 1,
    kelasId: 1,
    rombelId: 1,
    tanggalMasuk: '2025-07-01',
    status: 'Aktif',
    jenisSantri: 'Mondok - Baru',
    deleted,
    lastModified,
});

describe('Fase T — Lintas Penyedia (Registry, Status Seragam, Switch Guard & Empty Device)', () => {
    let testDb: ESantriDatabase;
    let storage: Storage;

    beforeEach(async () => {
        testDb = new ESantriDatabase(`esantri_phase_t_${Date.now()}_${Math.random()}`);
        await testDb.open();
        storage = createMemoryStorage();
        (globalThis as any).localStorage = storage;
        (globalThis as any).sessionStorage = createMemoryStorage();
        clearFirebaseSyncNotices();
        resetFirebaseSyncRoleState();
        resetClockSkewStatus();
    });

    afterEach(async () => {
        clearFirebaseSyncNotices();
        resetFirebaseSyncRoleState();
        resetClockSkewStatus();
        await testDb.delete();
    });

    it('T1: Semua 6 penyedia sinkronisasi terdaftar lengkap dengan model yang benar', () => {
        const ids = SYNC_PROVIDER_REGISTRY.map((p) => p.id);
        expect(ids).toEqual([
            'firebase',
            'supabase',
            'cloudflare_d1',
            'cloudflare_r2',
            'dropbox',
            'webdav',
        ]);
        for (const id of ids) {
            expect(isDataSyncSupportedProvider(id)).toBe(true);
        }
        expect(getSyncModelForProvider('firebase')).toBe('realtime');
        expect(getSyncModelForProvider('supabase')).toBe('realtime');
        expect(getSyncModelForProvider('cloudflare_d1')).toBe('realtime');
        expect(getSyncModelForProvider('cloudflare_r2')).toBe('hub_spoke');
        expect(getSyncModelForProvider('dropbox')).toBe('hub_spoke');
        expect(getSyncModelForProvider('webdav')).toBe('hub_spoke');
    });

    it('T2: Role notices, clock skew, dan pending queue tercatat seragam untuk dashboard', () => {
        const fired: string[] = [];
        const onNotice = () => fired.push('notice');
        if (typeof window !== 'undefined') {
            window.addEventListener(ESANTRI_FB_SYNC_NOTICE_EVENT, onNotice);
        }

        recordFirebaseSyncNotice(
            'write:settings:update',
            'settings',
            'Pembaruan "settings" dilewati untuk role staff.',
            'info'
        );
        recordFirebaseSyncNotice(
            'write:users:create',
            'users',
            'Penambahan "users" ditolak untuk role staff.',
            'warning'
        );

        const notices = getFirebaseSyncNotices();
        expect(notices.map((n) => n.tableName).sort()).toEqual(['settings', 'users']);

        const clientNow = 1_750_000_200_000;
        const serverTime = clientNow - 180_000; // 3 menit selisih (> 2 menit)
        const skew = recordServerTimeSample(serverTime, 'supabase', clientNow);
        expect(skew.hasSample).toBe(true);
        expect(skew.isWarning).toBe(true);
        expect(getClockSkewStatus().provider).toBe('supabase');

        if (typeof window !== 'undefined') {
            window.removeEventListener(ESANTRI_FB_SYNC_NOTICE_EVENT, onNotice);
        }
    });

    it('T3a: Mendeteksi perangkat kosong vs terisi serta memblokir risiko unggah paksa dari perangkat kosong', async () => {
        const emptySummary = await inspectLocalSyncDataset(testDb);
        expect(emptySummary.isEmpty).toBe(true);
        expect(emptySummary.activeCoreCount).toBe(0);

        const guardEmpty = await evaluateEmptyDevicePublishGuard('publish_master', 'Cloudflare R2', testDb);
        expect(guardEmpty.isEmptyDevice).toBe(true);
        expect(guardEmpty.warningMessage).toContain('KOSONG');

        // Catatan soft-deleted tetap dianggap kosong untuk tabel inti
        await testDb.santri.put(makeSampleSantri(1, 1000, true));
        const softDeletedOnly = await inspectLocalSyncDataset(testDb);
        expect(softDeletedOnly.isEmpty).toBe(true);

        // Tambah 1 santri aktif -> perangkat tidak lagi kosong
        await testDb.santri.put(makeSampleSantri(2, 2000, false));
        const populated = await inspectLocalSyncDataset(testDb);
        expect(populated.isEmpty).toBe(false);
        expect(populated.santri).toBe(1);

        const guardPopulated = await evaluateEmptyDevicePublishGuard('push_all_realtime', 'Supabase', testDb);
        expect(guardPopulated.isEmptyDevice).toBe(false);
    });

    it('T3b: Evaluasi risiko perpindahan penyedia menangkap antrean tertunda dan mereset ETag/watermark lama', async () => {
        await testDb.santri.put(makeSampleSantri(10, 5000, false));

        // Simulasikan D1 punya 2 perubahan offline tertunda
        enqueuePendingRecordOp(
            'cloudflare_d1',
            'tenant-a',
            { tableName: 'santri', docId: '10', op: 'update', lastModified: 5000 },
            storage
        );
        enqueuePendingRecordOp(
            'cloudflare_d1',
            'tenant-a',
            { tableName: 'tagihan', docId: '99', op: 'create', lastModified: 5100 },
            storage
        );

        const d1Config: CloudSyncConfig = {
            ...initialSettings.cloudSyncConfig,
            provider: 'cloudflare_d1',
            syncModel: 'realtime',
            d1WorkerUrl: 'https://d1.example.workers.dev',
            d1OwnerKey: 'owner-secret',
            d1TenantId: 'tenant-a',
            lastSync: '2026-12-01T10:00:00.000Z',
            masterVersionTag: 'dropbox-rev-123',
            masterVersionTimestamp: '2026-12-01T09:00:00.000Z',
        };

        const pendingD1 = await inspectPendingChangesForProvider(d1Config, testDb, storage);
        expect(pendingD1).toEqual({ count: 2, source: 'record_store' });

        // Berpindah dari D1 -> Supabase wajib meminta konfirmasi dan memperingatkan 2 antrean tertunda
        const assessment = await evaluateProviderSwitchRisk({
            savedConfig: d1Config,
            targetProvider: 'supabase',
            database: testDb,
            storage,
        });
        expect(assessment.requiresConfirmation).toBe(true);
        expect(assessment.pendingChangesCount).toBe(2);
        expect(assessment.warnings.some((w) => w.includes('2 perubahan lokal'))).toBe(true);
        expect(assessment.localDataset.isEmpty).toBe(false);

        // Siapkan config hasil switch: watermark/ETag lama direset tapi kredensial lama tidak hilang
        const switched = prepareCloudSyncConfigForSwitch(d1Config, 'cloudflare_r2');
        expect(switched.provider).toBe('cloudflare_r2');
        expect(switched.syncModel).toBe('hub_spoke');
        expect(switched.masterVersionTag).toBeUndefined();
        expect(switched.masterVersionTimestamp).toBeUndefined();
        expect(switched.lastSync).toBeUndefined();
        expect(switched.lastPullAt).toBeUndefined();
        expect(switched.lastPushAt).toBeUndefined();
        expect(switched.d1WorkerUrl).toBe('https://d1.example.workers.dev');

        // Kursor D1 lama dan antrean D1 tetap terisolasi dari Supabase
        setRecordStoreCursor('cloudflare_d1', 'tenant-a', 42, storage);
        expect(getRecordStoreCursor('supabase', 'tenant-a', storage)).toBe(0);
        expect(getPendingRecordOpsCount('supabase', 'tenant-a', storage)).toBe(0);
    });

    it('T3c: Perpindahan Firebase/D1 -> R2 dan D1 -> Supabase menjaga seluruh data lokal tetap utuh setelah pull', async () => {
        await testDb.santri.put(makeSampleSantri(101, 10_000, false));
        setRecordStoreCursor('cloudflare_d1', 'default', 55, storage);

        // Simulasikan pull dari penyedia baru (Supabase) membawa 1 santri baru dan versi lebih baru untuk ID 101?
        // Tidak, hanya santri ID 102 -> santri lokal ID 101 TIDAK hilang.
        await pullRecordStoreChanges(
            {
                providerId: 'supabase',
                pullChanges: async () => ({
                    records: [
                        {
                            id: 102,
                            table: 'santri',
                            data: makeSampleSantri(102, 12_000, false),
                            serverSeq: 1,
                            lastModified: 12_000,
                            deleted: false,
                        },
                    ],
                    nextCursor: 1,
                    hasMore: false,
                    serverTime: 12_000,
                }),
                pushBatch: async () => [],
            },
            {
                tenantId: 'default',
                role: 'owner',
                database: testDb,
                storage,
            }
        );

        const allSantri = await testDb.santri.toArray();
        expect(allSantri.map((s) => s.id).sort((a, b) => a - b)).toEqual([101, 102]);
        expect(getRecordStoreCursor('cloudflare_d1', 'default', storage)).toBe(55);
        expect(getRecordStoreCursor('supabase', 'default', storage)).toBe(1);
    });

    it('T3d: Deteksi perubahan belum disetor pada Hub & Spoke (Dropbox -> R2) sebelum switch', async () => {
        const dropboxCfg: CloudSyncConfig = {
            ...initialSettings.cloudSyncConfig,
            provider: 'dropbox',
            syncModel: 'hub_spoke',
            lastSync: '2026-12-01T00:00:00.000Z',
            lastPushAt: '2026-12-01T00:00:00.000Z',
        };
        const afterPushTs = new Date('2026-12-01T00:00:00.000Z').getTime() + 5000;
        await testDb.santri.put(makeSampleSantri(501, afterPushTs, false));

        const assessment = await evaluateProviderSwitchRisk({
            savedConfig: dropboxCfg,
            targetProvider: 'cloudflare_r2',
            database: testDb,
            storage,
        });
        expect(assessment.requiresConfirmation).toBe(true);
        expect(assessment.pendingSource).toBe('hub_spoke');
        expect(assessment.pendingChangesCount).toBe(1);
        expect(assessment.warnings.some((w) => w.includes('Dropbox Cloud'))).toBe(true);
    });

    it('T3e: Pindah model dari Hub & Spoke ke Mode Real-Time bersifat general tanpa berpusat pada 1 provider', async () => {
        const dropboxCfg: CloudSyncConfig = {
            ...initialSettings.cloudSyncConfig,
            provider: 'dropbox',
            syncModel: 'hub_spoke',
        };
        await testDb.santri.put(makeSampleSantri(601, 5000, false));

        const assessment = await evaluateProviderSwitchRisk({
            savedConfig: dropboxCfg,
            targetProvider: 'firebase',
            targetModel: 'realtime',
            isModelSwitch: true,
            database: testDb,
            storage,
        });

        expect(assessment.requiresConfirmation).toBe(true);
        expect(assessment.isModelLevelSwitch).toBe(true);
        expect(assessment.targetModel).toBe('realtime');
        expect(assessment.warnings.join(' ')).toContain('Mode Real-Time');
        expect(assessment.warnings.join(' ')).not.toContain('Firebase Firestore (Google)');
        expect(assessment.recommendedSteps.join(' ')).not.toContain('Firebase Firestore (Google)');
    });
});
