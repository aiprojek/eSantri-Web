import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { ESantriDatabase } from '../db';
import { pullRecordStoreChanges } from '../services/recordStoreSync';
import type { RecordPullResult, RecordStoreAdapter, SyncRecordEnvelope } from '../services/syncProviders/types';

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

describe('Fase T4 — Benchmark Skala Sintetis (5.000 Santri + 200.000 Transaksi)', () => {
    let testDb: ESantriDatabase;
    let storage: Storage;

    beforeEach(async () => {
        testDb = new ESantriDatabase(`esantri_scale_${Date.now()}_${Math.random()}`);
        await testDb.open();
        storage = createMemoryStorage();
        (globalThis as any).localStorage = storage;
        (globalThis as any).sessionStorage = createMemoryStorage();
    });

    afterEach(async () => {
        await testDb.delete();
    });

    it(
        'mengukur waktu tarik awal, jumlah request terpaginasi, dan jejak memori untuk 5.000 santri + 200.000 transaksiSaldo (mock adapter)',
        async () => {
            const SANTRI_COUNT = 5_000;
            const TRANSAKSI_COUNT = 200_000;
            const TOTAL_RECORDS = SANTRI_COUNT + TRANSAKSI_COUNT;
            const PULL_LIMIT = 150; // Default RECORD_STORE_DEFAULT_PULL_LIMIT (D1/Supabase)
            const BASE_TS = 1_750_000_000_000;

            let requestCount = 0;

            // Streaming synthetic generator per halaman agar tidak membebani heap dengan 205k objek sebelum tarik awal
            const buildSyntheticRecord = (seqOneBased: number): SyncRecordEnvelope => {
                if (seqOneBased <= SANTRI_COUNT) {
                    const id = seqOneBased;
                    const ts = BASE_TS + seqOneBased;
                    return {
                        id,
                        table: 'santri',
                        serverSeq: seqOneBased,
                        lastModified: ts,
                        deleted: false,
                        data: {
                            id,
                            nis: `26${String(id).padStart(5, '0')}`,
                            namaLengkap: `Santri Benchmark ${id}`,
                            jenisKelamin: id % 2 === 0 ? 'Laki-laki' : 'Perempuan',
                            tempatLahir: 'Kudus',
                            tanggalLahir: '2011-01-15',
                            kewarganegaraan: 'WNI',
                            alamat: { detail: 'Asrama Utama' },
                            namaAyah: `Ayah ${id}`,
                            namaIbu: `Ibu ${id}`,
                            namaWali: `Wali ${id}`,
                            teleponWali: '081200000000',
                            jenjangId: 1,
                            kelasId: 1,
                            rombelId: 1,
                            tanggalMasuk: '2025-07-01',
                            status: 'Aktif',
                            jenisSantri: 'Mondok - Baru',
                            deleted: false,
                            lastModified: ts,
                        },
                    };
                }
                const txId = seqOneBased - SANTRI_COUNT;
                const santriId = ((txId - 1) % SANTRI_COUNT) + 1;
                const ts = BASE_TS + seqOneBased;
                return {
                    id: txId,
                    table: 'transaksiSaldo',
                    serverSeq: seqOneBased,
                    lastModified: ts,
                    deleted: false,
                    data: {
                        id: txId,
                        santriId,
                        tanggal: '2026-01-10T08:00:00.000Z',
                        jenis: txId % 2 === 0 ? 'Penarikan' : 'Deposit',
                        jumlah: 15000,
                        saldoSetelah: 100000,
                        keterangan: `Jajan kantin #${txId}`,
                        operator: 'Admin Bench',
                        deleted: false,
                        lastModified: ts,
                    },
                };
            };

            const mockAdapter: RecordStoreAdapter = {
                providerId: 'cloudflare_d1',
                pullChanges: async (sinceCursor, limit): Promise<RecordPullResult> => {
                    requestCount += 1;
                    const startSeq = Math.max(0, Number(sinceCursor || 0)) + 1;
                    if (startSeq > TOTAL_RECORDS) {
                        return {
                            records: [],
                            nextCursor: TOTAL_RECORDS,
                            hasMore: false,
                            serverTime: BASE_TS + TOTAL_RECORDS,
                        };
                    }
                    const endSeq = Math.min(TOTAL_RECORDS, startSeq + limit - 1);
                    const records: SyncRecordEnvelope[] = [];
                    for (let seq = startSeq; seq <= endSeq; seq += 1) {
                        records.push(buildSyntheticRecord(seq));
                    }
                    return {
                        records,
                        nextCursor: endSeq,
                        hasMore: endSeq < TOTAL_RECORDS,
                        serverTime: BASE_TS + TOTAL_RECORDS,
                    };
                },
                pushBatch: async () => [],
            };

            if (typeof globalThis.gc === 'function') {
                globalThis.gc();
            }
            const memBefore = process.memoryUsage().heapUsed;
            let peakHeapUsed = memBefore;
            const startedAt = performance.now();

            const summary = await pullRecordStoreChanges(mockAdapter, {
                tenantId: 'bench-tenant',
                role: 'owner',
                database: testDb,
                storage,
                pullLimit: PULL_LIMIT,
            });

            const durationMs = performance.now() - startedAt;
            const memAfter = process.memoryUsage().heapUsed;
            if (memAfter > peakHeapUsed) {
                peakHeapUsed = memAfter;
            }
            const heapDeltaMb = (memAfter - memBefore) / (1024 * 1024);

            const expectedRequests = Math.ceil(TOTAL_RECORDS / PULL_LIMIT);
            expect(requestCount).toBe(expectedRequests); // 1.367 request untuk 205.000 baris @ 150/halaman
            expect(summary.pulledCount).toBe(TOTAL_RECORDS);
            expect(summary.appliedCount).toBe(TOTAL_RECORDS);
            expect(summary.cursor).toBe(TOTAL_RECORDS);

            const [storedSantri, storedTx] = await Promise.all([
                testDb.santri.count(),
                testDb.transaksiSaldo.count(),
            ]);
            expect(storedSantri).toBe(SANTRI_COUNT);
            expect(storedTx).toBe(TRANSAKSI_COUNT);

            // Cetak metrik terukur apa adanya untuk dokumentasi Fase T
            console.info(
                `[SCALE_BENCHMARK_RS] records=${TOTAL_RECORDS} requests=${requestCount} durationMs=${durationMs.toFixed(
                    1
                )} heapDeltaMB=${heapDeltaMb.toFixed(1)}`
            );
        },
        120_000
    );

    it(
        'mengukur ukuran snapshot terkompresi GZIP, waktu tarik awal, dan memori Hub & Spoke untuk 5.000 santri + 200.000 transaksiSaldo (mock FileStoreAdapter)',
        async () => {
            const { downloadAndMergeMaster, publishMasterData } = await import('../services/syncService');
            const { initialSettings } = await import('../data/mock');
            const SANTRI_COUNT = 5_000;
            const TRANSAKSI_COUNT = 200_000;
            const TOTAL_RECORDS = SANTRI_COUNT + TRANSAKSI_COUNT;
            const BASE_TS = 1_750_000_000_000;

            const adminDb = new ESantriDatabase(`esantri_scale_hs_admin_${Date.now()}_${Math.random()}`);
            const staffDb = new ESantriDatabase(`esantri_scale_hs_staff_${Date.now()}_${Math.random()}`);
            await Promise.all([adminDb.open(), staffDb.open()]);

            try {
                const santriRows = Array.from({ length: SANTRI_COUNT }, (_, idx) => {
                    const id = idx + 1;
                    return {
                        id,
                        nis: `26${String(id).padStart(5, '0')}`,
                        namaLengkap: `Santri Hub ${id}`,
                        jenisKelamin: id % 2 === 0 ? ('Laki-laki' as const) : ('Perempuan' as const),
                        tempatLahir: 'Kudus',
                        tanggalLahir: '2011-01-15',
                        kewarganegaraan: 'WNI' as const,
                        alamat: { detail: 'Asrama Utama' },
                        namaAyah: `Ayah ${id}`,
                        namaIbu: `Ibu ${id}`,
                        namaWali: `Wali ${id}`,
                        teleponWali: '081200000000',
                        jenjangId: 1,
                        kelasId: 1,
                        rombelId: 1,
                        tanggalMasuk: '2025-07-01',
                        status: 'Aktif' as const,
                        jenisSantri: 'Mondok - Baru',
                        deleted: false,
                        lastModified: BASE_TS + id,
                    };
                });
                await adminDb.santri.bulkPut(santriRows);

                const CHUNK = 50_000;
                for (let offset = 0; offset < TRANSAKSI_COUNT; offset += CHUNK) {
                    const txChunk = Array.from({ length: Math.min(CHUNK, TRANSAKSI_COUNT - offset) }, (_, idx) => {
                        const id = offset + idx + 1;
                        return {
                            id,
                            santriId: ((id - 1) % SANTRI_COUNT) + 1,
                            tanggal: '2026-01-10T08:00:00.000Z',
                            jenis: id % 2 === 0 ? ('Penarikan' as const) : ('Deposit' as const),
                            jumlah: 15000,
                            saldoSetelah: 100000,
                            keterangan: `Jajan kantin #${id}`,
                            operator: 'Admin Hub',
                            deleted: false,
                            lastModified: BASE_TS + SANTRI_COUNT + id,
                        };
                    });
                    await adminDb.transaksiSaldo.bulkPut(txChunk);
                }

                const files = new Map<string, { bytes: Uint8Array; etag: string }>();
                let putRequests = 0;
                let getRequests = 0;
                const mockFsAdapter = {
                    providerId: 'cloudflare_r2',
                    putFile: async (path: string, bytes: Uint8Array) => {
                        putRequests += 1;
                        const etag = `"etag-${putRequests}"`;
                        files.set(path, { bytes, etag });
                        return { path, etag };
                    },
                    getFile: async (path: string) => {
                        getRequests += 1;
                        const hit = files.get(path);
                        return hit ? { bytes: hit.bytes, etag: hit.etag } : null;
                    },
                    listFiles: async () => [],
                    deleteFile: async () => undefined,
                    exists: async (path: string) => files.has(path),
                };

                const hsConfig = {
                    ...initialSettings.cloudSyncConfig,
                    provider: 'cloudflare_r2' as const,
                    syncModel: 'hub_spoke' as const,
                    r2WorkerUrl: 'https://r2-bench.example.workers.dev',
                    r2AdminKey: 'admin-key',
                    r2StaffKey: 'staff-key',
                };

                const publishStartedAt = performance.now();
                await publishMasterData(hsConfig, { adapter: mockFsAdapter, database: adminDb, now: () => BASE_TS + 500_000 });
                const publishDurationMs = performance.now() - publishStartedAt;

                const masterBytes = files.get('/eSantri_Cloud/master_data.json')?.bytes.byteLength || 0;
                const masterSizeMb = masterBytes / (1024 * 1024);

                const memBeforePull = process.memoryUsage().heapUsed;
                const pullStartedAt = performance.now();
                const res = await downloadAndMergeMaster(
                    hsConfig,
                    { skipAutoReconcile: true },
                    { adapter: mockFsAdapter, database: staffDb, now: () => BASE_TS + 600_000 }
                );
                const pullDurationMs = performance.now() - pullStartedAt;
                const heapDeltaMb = (process.memoryUsage().heapUsed - memBeforePull) / (1024 * 1024);

                expect(res.status).toBe('merged');
                expect(getRequests).toBe(1);
                expect(await staffDb.santri.count()).toBe(SANTRI_COUNT);
                expect(await staffDb.transaksiSaldo.count()).toBe(TRANSAKSI_COUNT);

                console.info(
                    `[SCALE_BENCHMARK_HS] records=${TOTAL_RECORDS} gzipMB=${masterSizeMb.toFixed(
                        2
                    )} publishMs=${publishDurationMs.toFixed(1)} pullMs=${pullDurationMs.toFixed(
                        1
                    )} pullRequests=${getRequests} pullHeapDeltaMB=${heapDeltaMb.toFixed(1)}`
                );
            } finally {
                await Promise.all([adminDb.delete(), staffDb.delete()]);
            }
        },
        120_000
    );
});
