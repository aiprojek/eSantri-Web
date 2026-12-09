import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initialSettings } from '../data/mock';
import { D1RecordStoreAdapter } from '../services/syncProviders/d1Adapter';
import { pullRecordStoreChanges } from '../services/recordStoreSync';
import { SYNC_D1_WORKER_SCRIPT } from '../services/syncD1WorkerScripts';
import {
    downloadAndMergeMaster,
    listInboxFiles,
    processInboxFile,
    publishMasterData,
    uploadStaffChanges,
} from '../services/syncService';
import type { Pendaftar, PendaftarStatus } from '../types';
import {
    buildConsolidatedPendaftarUpdates,
    deriveDeterministicPsbId,
    findMatchingPendaftarInPool,
    isSamePendaftarIdentity,
    mergePendaftarRecordsPreservingProgress,
    reconcileDuplicatePendaftarInDb,
    withPsbCloudSubmissionId,
} from '../utils/psbIdentity';
import { sanitizePendaftar } from '../utils/sanitizePendaftar';
import {
    createD1WorkerFetch,
    createSqliteD1Database,
    hasNodeSqlite,
    instantiateD1Worker,
} from './helpers/d1WorkerHarness';
import {
    createVirtualSyncDevice,
    destroyVirtualSyncDevice,
    InMemoryFileStoreAdapter,
    VirtualSyncDevice,
} from './helpers/syncConvergenceHarness';

const OWNER_KEY = 'owner-psb-dedup-secret-key-at-least-24-chars-01';
const NON_ACCEPTED_PROGRESSED_STATUSES: PendaftarStatus[] = [
    'Verifikasi Berkas',
    'Ujian Masuk',
    'Cadangan',
    'Ditolak',
];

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

const makeBasePendaftar = (overrides: Partial<Pendaftar> = {}): Pendaftar =>
    sanitizePendaftar({
        id: 1700001000001,
        nis: '',
        namaLengkap: 'Ahmad Fauzi',
        jenisKelamin: 'Laki-laki',
        tempatLahir: 'Solo',
        tanggalLahir: '2012-05-15',
        kewarganegaraan: 'WNI',
        alamat: { detail: 'Jl. Melati No. 12' },
        namaAyah: 'Budi Santoso',
        namaIbu: 'Siti Aminah',
        namaWali: 'Budi Santoso',
        nomorHpWali: '081234567890',
        jenjangId: 1,
        kelasId: 0,
        rombelId: 0,
        tanggalMasuk: '2026-01-10T08:00:00.000Z',
        jenisSantri: 'Mondok - Baru',
        tanggalDaftar: '2026-01-10T08:00:00.000Z',
        tahunAjaran: '2026/2027',
        status: 'Baru',
        customData: '{}',
        deleted: false,
        lastModified: 1700001000000,
        ...overrides,
    });

describe('Pencegahan Duplikasi Status "Baru" Saat Status Pendaftar PSB Diubah', () => {
    const devices: VirtualSyncDevice[] = [];

    beforeAll(() => {
        installBrowserEnv();
    });

    beforeEach(() => {
        installBrowserEnv();
    });

    afterEach(async () => {
        while (devices.length > 0) {
            const d = devices.pop()!;
            await destroyVirtualSyncDevice(d);
        }
    });

    it('isSamePendaftarIdentity mengenali pendaftar yang sama walau nomorRegistrasi, format tanggal/TA, jenjangId, atau nama wali berubah', () => {
        const localUpdated = makeBasePendaftar({
            nomorRegistrasi: 'PSB-2026-MTS-0001',
            tanggalLahir: '2012-05-15',
            tahunAjaran: '2026/2027',
            jenjangId: 2, // jenjang diubah admin
            status: 'Verifikasi Berkas',
        });

        const cloudRowBaru = makeBasePendaftar({
            id: 9999999,
            nomorRegistrasi: 'PSB-2026-REG-8888', // format reg berbeda dengan lokal
            tanggalLahir: '15/05/2012', // format DD/MM/YYYY dari Sheets/Form
            tahunAjaran: 'TA 2026-2027', // format TA berbeda
            jenjangId: 1,
            nomorHpWali: '+6281234567890',
            status: 'Baru',
        });

        expect(isSamePendaftarIdentity(localUpdated, cloudRowBaru, '2026/2027')).toBe(true);

        // Juga mengenali lewat __cloudSubmissionId meskipun nama/tanggal diedit
        const withCloudSubLocal = makeBasePendaftar({
            namaLengkap: 'Ahmad Fauzi Al-Mubarok',
            tanggalLahir: '2012-05-16',
            customData: withPsbCloudSubmissionId('{}', 'sub-cf-uuid-991'),
            status: 'Ujian Masuk',
        });
        const withCloudSubRemote = makeBasePendaftar({
            id: 8888888,
            namaLengkap: 'Ahmad Fauzi',
            tanggalLahir: '2012-05-15',
            customData: withPsbCloudSubmissionId('{}', 'sub-cf-uuid-991'),
            status: 'Baru',
        });
        expect(isSamePendaftarIdentity(withCloudSubLocal, withCloudSubRemote, '2026/2027')).toBe(true);
    });

    it('isSamePendaftarIdentity tetap membedakan pendaftar homonim dengan DOB/NIK/NISN atau tahun ajaran berbeda', () => {
        const a = makeBasePendaftar({ namaLengkap: 'Ahmad Fauzi', tanggalLahir: '2012-05-15', nik: '3372011505120001' });
        const bDifferentPerson = makeBasePendaftar({
            id: 1700001000002,
            namaLengkap: 'Ahmad Fauzi',
            tanggalLahir: '2011-08-20',
            nik: '3372012008110002',
            nomorHpWali: '085600001111',
        });
        const cDifferentYear = makeBasePendaftar({
            id: 1700001000003,
            tahunAjaran: '2027/2028',
        });

        expect(isSamePendaftarIdentity(a, bDifferentPerson, '2026/2027')).toBe(false);
        expect(isSamePendaftarIdentity(a, cDifferentYear, '2026/2027')).toBe(false);
    });

    it('deriveDeterministicPsbId menghasilkan ID numerik identik di dua perangkat berbeda untuk pengajuan yang sama', () => {
        const submissionA = makeBasePendaftar({
            id: 0,
            customData: withPsbCloudSubmissionId('{}', 'r2-uuid-abc-123'),
        });
        const submissionB = makeBasePendaftar({
            id: 0,
            customData: withPsbCloudSubmissionId('{}', 'r2-uuid-abc-123'),
        });

        const idDeviceA = deriveDeterministicPsbId(submissionA, '2026/2027');
        const idDeviceB = deriveDeterministicPsbId(submissionB, '2026/2027');
        expect(idDeviceA).toBe(idDeviceB);
        expect(Number.isSafeInteger(idDeviceA)).toBe(true);
        expect(idDeviceA).toBeGreaterThanOrEqual(1_000_000_000_000);
    });

    it.each(NON_ACCEPTED_PROGRESSED_STATUSES)(
        'mergePendaftarRecordsPreservingProgress mempertahankan status "%s" terhadap tarikan Cloud/WA maupun kembaran sync berstatus "Baru"',
        (progressedStatus) => {
            const localProgressed = makeBasePendaftar({
                id: 1001,
                status: progressedStatus,
                nomorRegistrasi: 'PSB-2026-MTS-0001',
                berkasFisik: { kk: true, akta: true, ijazahSkl: false, suratSehat: false, pasFoto: true },
                nilaiUjian: { bacaQuran: 88, wawancara: 90, rekomendasi: 'Direkomendasikan' },
                lastModified: 2000,
            });

            const incomingCloudBaru = makeBasePendaftar({
                id: 2002,
                status: 'Baru',
                nomorRegistrasi: '',
                pekerjaanAyah: 'Wiraswasta',
                customData: JSON.stringify({
                    __cloudSubmissionId: 'gas-row-55',
                    berkasDrive: 'https://drive.google.com/file/d/123',
                }),
                lastModified: 1000,
            });

            const afterCloudForm = mergePendaftarRecordsPreservingProgress(localProgressed, incomingCloudBaru, {
                sourceType: 'cloud_form',
            });
            expect(afterCloudForm.id).toBe(1001);
            expect(afterCloudForm.status).toBe(progressedStatus);
            expect(afterCloudForm.pekerjaanAyah).toBe('Wiraswasta');
            expect(afterCloudForm.berkasFisik?.kk).toBe(true);
            expect(afterCloudForm.nilaiUjian?.bacaQuran).toBe(88);

            // Simulasi perangkat lain memiliki salinan kembar (ID berbeda) berstatus 'Baru' yang tersentuh auto-heal
            const staleAutoHealedTwin = makeBasePendaftar({
                id: 3003,
                status: 'Baru',
                lastModified: 999999,
            });
            const afterPeerTwin = mergePendaftarRecordsPreservingProgress(localProgressed, staleAutoHealedTwin, {
                sourceType: 'peer_sync',
                existingTime: localProgressed.lastModified,
                incomingTime: staleAutoHealedTwin.lastModified,
                preserveTargetId: localProgressed.id,
            });
            expect(afterPeerTwin.id).toBe(1001);
            expect(afterPeerTwin.status).toBe(progressedStatus);
        }
    );

    it.each(NON_ACCEPTED_PROGRESSED_STATUSES)(
        'reconcileDuplicatePendaftarInDb menggabungkan kembaran "Baru" ke peserta "%s" dan menandai kembaran terhapus',
        async (progressedStatus) => {
            const dev = await createVirtualSyncDevice({
                name: 'reconcile-status-' + progressedStatus.replace(/\s+/g, '-'),
                username: 'Admin',
            });
            devices.push(dev);

            const progressedRow = makeBasePendaftar({
                id: 5001,
                status: progressedStatus,
                nomorRegistrasi: 'PSB-2026-MTS-5001',
                tanggalLahir: '2012-05-15',
                berkasFisik: { kk: true, akta: false, ijazahSkl: false, suratSehat: false, pasFoto: false },
                lastModified: 5000,
            });
            const orphanBaruTwin = makeBasePendaftar({
                id: 5002,
                status: 'Baru',
                nomorRegistrasi: '',
                tanggalLahir: '15/05/2012',
                pekerjaanIbu: 'Ibu Rumah Tangga',
                lastModified: 6000,
            });

            await dev.database.pendaftar.bulkPut([progressedRow, orphanBaruTwin]);

            const previewUpdates = buildConsolidatedPendaftarUpdates(
                await dev.database.pendaftar.toArray(),
                '2026/2027'
            );
            expect(previewUpdates.length).toBe(2);

            const removedCount = await reconcileDuplicatePendaftarInDb(dev.database, '2026/2027');
            expect(removedCount).toBe(1);

            const activeAfter = await dev.database.pendaftar.filter((p) => !p.deleted).toArray();
            expect(activeAfter).toHaveLength(1);
            expect(activeAfter[0].id).toBe(5001);
            expect(activeAfter[0].status).toBe(progressedStatus);
            expect(activeAfter[0].pekerjaanIbu).toBe('Ibu Rumah Tangga');

            const twinInDb = await dev.database.pendaftar.get(5002);
            expect(twinInDb?.deleted).toBe(true);
        }
    );

    it.skipIf(!hasNodeSqlite)('RecordStoreSync (Cloudflare D1/R2/Supabase) tidak membuat duplikat "Baru" ketika remote mengirim entri "Baru" ber-ID berbeda atau non-numerik', async () => {
        const sqlite = createSqliteD1Database(true);
        const worker = instantiateD1Worker(SYNC_D1_WORKER_SCRIPT);
        const fetchFn = createD1WorkerFetch(worker, { DB: sqlite, OWNER_KEY });
        const adapter = new D1RecordStoreAdapter({
            workerUrl: 'https://d1-psb-dedup.test.workers.dev',
            ownerKey: OWNER_KEY,
            tenantId: 'tenant-psb',
            fetchFn,
        });

        const dev = await createVirtualSyncDevice({ name: 'rs-psb-dedup', username: 'Admin' });
        devices.push(dev);

        await dev.database.settings.add({
            ...initialSettings,
            id: 1,
            cloudSyncConfig: {
                provider: 'cloudflare_d1',
                d1WorkerUrl: 'https://d1-psb-dedup.test.workers.dev',
                d1OwnerKey: OWNER_KEY,
                firebasePairedTenantId: 'tenant-psb',
            },
        } as any);

        const seededStatuses: Array<{ id: number; name: string; dob: string; status: PendaftarStatus; subId: string }> = [
            { id: 101, name: 'Santri Verifikasi', dob: '2012-01-01', status: 'Verifikasi Berkas', subId: 'uuid-v1' },
            { id: 102, name: 'Santri Ujian', dob: '2012-02-02', status: 'Ujian Masuk', subId: 'uuid-u2' },
            { id: 103, name: 'Santri Cadangan', dob: '2012-03-03', status: 'Cadangan', subId: 'uuid-c3' },
            { id: 104, name: 'Santri Ditolak', dob: '2012-04-04', status: 'Ditolak', subId: 'uuid-d4' },
        ];

        await dev.database.pendaftar.bulkPut(
            seededStatuses.map((s, idx) =>
                makeBasePendaftar({
                    id: s.id,
                    namaLengkap: s.name,
                    tanggalLahir: s.dob,
                    nomorRegistrasi: `PSB-2026-MTS-000${idx + 1}`,
                    status: s.status,
                    customData: withPsbCloudSubmissionId('{}', s.subId),
                    lastModified: 1700002000000,
                })
            )
        );

        // Remote D1 menyimpan salinan kembar berstatus 'Baru' dengan ID berbeda & ID string non-numerik
        await adapter.pushBatch([
            {
                table: 'pendaftar',
                id: '900101',
                deleted: false,
                lastModified: 1700003000000,
                data: makeBasePendaftar({
                    id: 900101,
                    namaLengkap: 'Santri Verifikasi',
                    tanggalLahir: '01/01/2012',
                    nomorRegistrasi: '',
                    status: 'Baru',
                    customData: withPsbCloudSubmissionId('{}', 'uuid-v1'),
                    lastModified: 1700003000000,
                }),
            },
            {
                table: 'pendaftar',
                id: 'portal-uuid-ujian',
                deleted: false,
                lastModified: 1700003000000,
                data: {
                    ...makeBasePendaftar({
                        namaLengkap: 'Santri Ujian',
                        tanggalLahir: '02/02/2012',
                        nomorRegistrasi: '',
                        status: 'Baru',
                        lastModified: 1700003000000,
                    }),
                    id: 'portal-uuid-ujian',
                },
            },
            {
                table: 'pendaftar',
                id: '900103',
                deleted: false,
                lastModified: 1700003000000,
                data: makeBasePendaftar({
                    id: 900103,
                    namaLengkap: 'Santri Cadangan',
                    tanggalLahir: '2012-03-03',
                    nomorRegistrasi: 'PSB-2026-REG-9999',
                    status: 'Baru',
                    customData: withPsbCloudSubmissionId('{}', 'uuid-c3'),
                    lastModified: 1700003000000,
                }),
            },
            {
                table: 'pendaftar',
                id: '900104',
                deleted: false,
                lastModified: 1700003000000,
                data: makeBasePendaftar({
                    id: 900104,
                    namaLengkap: 'Santri Ditolak',
                    tanggalLahir: '04/04/2012',
                    status: 'Baru',
                    customData: withPsbCloudSubmissionId('{}', 'uuid-d4'),
                    lastModified: 1700003000000,
                }),
            },
        ]);

        await pullRecordStoreChanges(adapter, {
            database: dev.database,
            tenantId: 'tenant-psb',
            role: 'owner',
            storage: createMemoryStorage(),
        });

        const active = await dev.database.pendaftar.filter((p) => !p.deleted).toArray();
        expect(active).toHaveLength(4);
        const statusById = new Map(active.map((p) => [p.id, p.status]));
        expect(statusById.get(101)).toBe('Verifikasi Berkas');
        expect(statusById.get(102)).toBe('Ujian Masuk');
        expect(statusById.get(103)).toBe('Cadangan');
        expect(statusById.get(104)).toBe('Ditolak');
        expect(active.some((p) => p.status === 'Baru')).toBe(false);
        sqlite.close();
    });

    it('syncService (downloadAndMergeMaster & processInboxFile) menggabungkan kembaran "Baru" ke status lokal tanpa duplikasi', async () => {
        const masterDev = await createVirtualSyncDevice({ name: 'master-dev', username: 'MasterAdmin' });
        const peerMasterDev = await createVirtualSyncDevice({ name: 'peer-master', username: 'PeerAdmin' });
        const staffDev = await createVirtualSyncDevice({ name: 'staff-dev', username: 'StaffPosko' });
        devices.push(masterDev, peerMasterDev, staffDev);

        const fileStore = new InMemoryFileStoreAdapter();

        await masterDev.database.settings.add({ ...initialSettings, id: 1, cloudSyncConfig: masterDev.config } as any);
        await peerMasterDev.database.settings.add({ ...initialSettings, id: 1, cloudSyncConfig: peerMasterDev.config } as any);
        await staffDev.database.settings.add({ ...initialSettings, id: 1, cloudSyncConfig: staffDev.config } as any);

        await masterDev.database.pendaftar.bulkPut([
            makeBasePendaftar({
                id: 701,
                namaLengkap: 'Rafi Verifikasi',
                tanggalLahir: '2012-06-10',
                nomorRegistrasi: 'PSB-2026-MTS-0701',
                status: 'Verifikasi Berkas',
                lastModified: 2000,
            }),
            makeBasePendaftar({
                id: 702,
                namaLengkap: 'Rani Cadangan',
                tanggalLahir: '2012-07-11',
                nomorRegistrasi: 'PSB-2026-MTS-0702',
                status: 'Cadangan',
                lastModified: 2000,
            }),
        ]);

        // Peer menerbitkan master berisi kembaran berstatus 'Baru' dengan ID berbeda
        await peerMasterDev.database.pendaftar.put(
            makeBasePendaftar({
                id: 8701,
                namaLengkap: 'Rafi Verifikasi',
                tanggalLahir: '10/06/2012',
                nomorRegistrasi: '',
                pekerjaanAyah: 'Guru',
                status: 'Baru',
                lastModified: 5000,
            })
        );
        await publishMasterData(
            peerMasterDev.config,
            peerMasterDev.getDeps(fileStore)
        );

        await downloadAndMergeMaster(
            masterDev.config,
            { skipAutoReconcile: true },
            masterDev.getDeps(fileStore)
        );

        // Staff mengirim inbox berisi kembaran berstatus 'Baru' untuk peserta Cadangan
        await staffDev.database.pendaftar.put(
            makeBasePendaftar({
                id: 8702,
                namaLengkap: 'Rani Cadangan',
                tanggalLahir: '11/07/2012',
                nomorRegistrasi: '',
                status: 'Baru',
                lastModified: 6000,
            })
        );
        await uploadStaffChanges(staffDev.config, staffDev.username, false, staffDev.getDeps(fileStore));

        const inboxFiles = await listInboxFiles(masterDev.config, masterDev.getDeps(fileStore));
        expect(inboxFiles.length).toBeGreaterThan(0);

        await processInboxFile(
            masterDev.config,
            inboxFiles[0],
            undefined,
            { skipAutoReconcile: true },
            masterDev.getDeps(fileStore)
        );

        const active = await masterDev.database.pendaftar.filter((p) => !p.deleted).toArray();
        expect(active).toHaveLength(2);
        const byId = new Map(active.map((p) => [p.id, p]));
        expect(byId.get(701)?.status).toBe('Verifikasi Berkas');
        expect(byId.get(701)?.pekerjaanAyah).toBe('Guru');
        expect(byId.get(702)?.status).toBe('Cadangan');
        expect(
            findMatchingPendaftarInPool(active, { namaLengkap: 'Rafi Verifikasi', tanggalLahir: '2012-06-10' })?.id
        ).toBe(701);
    });

    it.each(NON_ACCEPTED_PROGRESSED_STATUSES)(
        'reconcileDuplicatePendaftarInDb menghapus kunci string IndexedDB berstatus "Baru" dan mempertahankan penyintas "%s" tanpa tertimpa tombstone',
        async (progressedStatus) => {
            const dev = await createVirtualSyncDevice({
                name: 'string-pk-' + progressedStatus.replace(/\s+/g, '-'),
                username: 'Admin',
            });
            devices.push(dev);

            const progressedRow = makeBasePendaftar({
                id: 5001,
                status: progressedStatus,
                nomorRegistrasi: 'PSB-2026-MTS-5001',
                tanggalLahir: '2012-05-15',
                lastModified: 8000,
            });

            // Simulasi entri lama/portal di IndexedDB memakai primary key string yang sama & key string portal-uuid
            const stringSameIdBaruTwin = {
                ...makeBasePendaftar({
                    namaLengkap: 'Ahmad Fauzi',
                    tanggalLahir: '15/05/2012',
                    status: 'Baru',
                    nomorRegistrasi: '',
                    pekerjaanAyah: 'Pedagang',
                    lastModified: 9000,
                }),
                id: '5001' as unknown as number,
            };

            const stringPortalBaruTwin = {
                ...makeBasePendaftar({
                    namaLengkap: 'Ahmad Fauzi',
                    tanggalLahir: '2012-05-15',
                    status: 'Baru',
                    nomorRegistrasi: '',
                    asalSekolah: 'SDIT Harapan',
                    lastModified: 9500,
                }),
                id: 'portal-uuid-baru-5001' as unknown as number,
            };

            await dev.database.pendaftar.bulkPut([
                progressedRow,
                stringSameIdBaruTwin as any,
                stringPortalBaruTwin as any,
            ]);

            const rawKeysBefore: unknown[] = [];
            await dev.database.pendaftar.toCollection().each((_, cursor) => {
                rawKeysBefore.push(cursor.primaryKey);
            });
            expect(rawKeysBefore).toEqual(expect.arrayContaining([5001, '5001', 'portal-uuid-baru-5001']));

            const consolidatedCount = await reconcileDuplicatePendaftarInDb(dev.database, '2026/2027');
            expect(consolidatedCount).toBeGreaterThanOrEqual(2);

            const activeAfter = await dev.database.pendaftar.filter((p) => !p.deleted).toArray();
            expect(activeAfter).toHaveLength(1);
            expect(activeAfter[0].id).toBe(5001);
            expect(typeof activeAfter[0].id).toBe('number');
            expect(activeAfter[0].status).toBe(progressedStatus);
            expect(activeAfter[0].pekerjaanAyah).toBe('Pedagang');
            expect(activeAfter[0].asalSekolah).toBe('SDIT Harapan');

            // Pastikan kunci string asli benar-benar terhapus dari IndexedDB
            const staleSameStringKey = await dev.database.pendaftar.get('5001' as any);
            const stalePortalKey = await dev.database.pendaftar.get('portal-uuid-baru-5001' as any);
            expect(staleSameStringKey).toBeUndefined();
            expect(stalePortalKey).toBeUndefined();
        }
    );

    it('sanitizePendaftar mempertahankan seluruh nilaiUjian (tahfizh, akademik, totalSkor, rekomendasi kanonis) dan checkedAt/checkedBy berkasFisik', () => {
        const clean = sanitizePendaftar({
            id: 7777,
            namaLengkap: 'Zaid Abdurrahman',
            namaAyah: 'Hasan',
            namaIbu: 'Fatimah',
            tanggalDaftar: '2026-02-01T08:00:00.000Z',
            status: 'Ujian Masuk',
            berkasFisik: {
                kk: true,
                akta: true,
                ijazahSkl: true,
                suratSehat: false,
                pasFoto: true,
                checkedAt: '2026-02-02T09:00:00.000Z',
                checkedBy: 'Panitia 1',
            },
            nilaiUjian: {
                bacaQuran: 92,
                tahfizh: 88,
                akademik: 85,
                wawancara: 90,
                totalSkor: 89,
                rekomendasi: 'Sangat Direkomendasikan',
            },
        });

        expect(clean.berkasFisik?.checkedAt).toBe('2026-02-02T09:00:00.000Z');
        expect(clean.berkasFisik?.checkedBy).toBe('Panitia 1');
        expect(clean.nilaiUjian?.tahfizh).toBe(88);
        expect(clean.nilaiUjian?.akademik).toBe(85);
        expect(clean.nilaiUjian?.totalSkor).toBe(89);
        expect(clean.nilaiUjian?.rekomendasi).toBe('Sangat Direkomendasikan');
    });
});
