import { db, ESantriDatabase } from '../db';
import {
    AuditLog,
    ProdukKoperasi,
    RiwayatStok,
    SaldoSantri,
    TransaksiSaldo,
} from '../types';

export type LedgerEvaluationStatus = 'clean' | 'mismatch' | 'cannot_reconcile';

export interface SaldoLedgerEvaluation {
    santriId: number;
    santriNama?: string;
    santriNis?: string;
    status: LedgerEvaluationStatus;
    recordedSaldo: number;
    expectedSaldo: number | null;
    baselineSaldo: number | null;
    delta: number;
    txCount: number;
    hasRecord: boolean;
    reason: string;
    repairable: boolean;
}

export interface PostSyncSaldoAuditResult {
    checkedCount: number;
    mismatches: SaldoLedgerEvaluation[];
    unreconcilable: SaldoLedgerEvaluation[];
    generatedAt: string;
}

export interface StokLedgerDiscrepancy {
    produkId: number;
    produkNama: string;
    kodeBarang: string;
    status: 'mismatch' | 'cannot_reconcile';
    recordedStok: number;
    expectedStok: number | null;
    baselineStok: number | null;
    txCount: number;
    variantIssues: Array<{
        varianNama: string;
        recordedStok: number;
        expectedStok: number | null;
        reason: string;
    }>;
    reason: string;
}

export interface PostSyncStokAuditResult {
    checkedCount: number;
    discrepancies: StokLedgerDiscrepancy[];
    generatedAt: string;
}

export interface CombinedLedgerAuditReport {
    saldo: PostSyncSaldoAuditResult;
    stok: PostSyncStokAuditResult;
    generatedAt: string;
}

export interface SaldoRepairResult {
    repairedIds: number[];
    skippedIds: number[];
    details: Array<{
        santriId: number;
        beforeSaldo: number;
        afterSaldo: number;
        baselineSaldo: number;
        txCount: number;
    }>;
}

export const LEDGER_AUDIT_UPDATED_EVENT = 'esantri:ledger-audit-updated';

let latestAuditReport: CombinedLedgerAuditReport | null = null;

export const getLatestLedgerAuditReport = (): CombinedLedgerAuditReport | null => latestAuditReport;

const EPSILON = 0.01;

const nearEqual = (a: number, b: number): boolean => Math.abs(a - b) <= EPSILON;

const getTxSortTime = (tx: { tanggal?: string; lastModified?: number; id?: number }): number => {
    const tDate = tx.tanggal ? Date.parse(tx.tanggal) : NaN;
    if (Number.isFinite(tDate)) return tDate;
    if (typeof tx.lastModified === 'number' && Number.isFinite(tx.lastModified)) return tx.lastModified;
    return typeof tx.id === 'number' ? tx.id : 0;
};

const computeTxDelta = (tx: TransaksiSaldo): number | null => {
    const amount = Number(tx.jumlah);
    if (!Number.isFinite(amount) || amount < 0) return null;
    if (tx.jenis === 'Deposit') return amount;
    if (tx.jenis === 'Penarikan') return -amount;
    return null;
};

/**
 * Evaluasi murni rekonsiliasi saldo santri dari riwayat `transaksiSaldo`.
 * - Menangani saldo awal impor (baseline B0 >= 0) yang konsisten di transaksi tertua.
 * - Mendukung deteksi cabang konkuren offline (dua perangkat mulai dari state valid sebelumnya lalu menulis bersamaan).
 * - Jika rantai terputus / tidak dapat dijelaskan oleh riwayat, menandai `cannot_reconcile` (TIDAK pernah auto-repair).
 */
export const evaluateSaldoHistory = (
    santriId: number,
    saldoRecord: SaldoSantri | undefined | null,
    transactions: TransaksiSaldo[],
    meta?: { santriNama?: string; santriNis?: string }
): SaldoLedgerEvaluation => {
    const activeRecord = saldoRecord && !saldoRecord.deleted ? saldoRecord : undefined;
    const hasRecord = Boolean(activeRecord);
    const recordedSaldo = Number(activeRecord?.saldo ?? 0);

    if (!Number.isFinite(recordedSaldo)) {
        return {
            santriId,
            santriNama: meta?.santriNama,
            santriNis: meta?.santriNis,
            status: 'cannot_reconcile',
            recordedSaldo: 0,
            expectedSaldo: null,
            baselineSaldo: null,
            delta: 0,
            txCount: 0,
            hasRecord,
            reason: 'Nilai saldo tersimpan tidak valid (NaN/tak terhingga).',
            repairable: false,
        };
    }

    const activeTx = (transactions || [])
        .filter((t) => t && !t.deleted && Number(t.santriId) === Number(santriId))
        .slice()
        .sort((a, b) => {
            const diff = getTxSortTime(a) - getTxSortTime(b);
            if (diff !== 0) return diff;
            return (Number(a.id) || 0) - (Number(b.id) || 0);
        });

    if (activeTx.length === 0) {
        if (nearEqual(recordedSaldo, 0)) {
            return {
                santriId,
                santriNama: meta?.santriNama,
                santriNis: meta?.santriNis,
                status: 'clean',
                recordedSaldo,
                expectedSaldo: 0,
                baselineSaldo: 0,
                delta: 0,
                txCount: 0,
                hasRecord,
                reason: 'Saldo nol tanpa riwayat transaksi.',
                repairable: false,
            };
        }
        return {
            santriId,
            santriNama: meta?.santriNama,
            santriNis: meta?.santriNis,
            status: 'cannot_reconcile',
            recordedSaldo,
            expectedSaldo: null,
            baselineSaldo: null,
            delta: 0,
            txCount: 0,
            hasRecord,
            reason: `Saldo tersimpan Rp ${recordedSaldo.toLocaleString('id-ID')} tidak memiliki riwayat transaksi (kemungkinan saldo awal impor/migrasi).`,
            repairable: false,
        };
    }

    // Validasi jumlah & saldoSetelah pada seluruh transaksi
    const parsedSteps: Array<{ tx: TransaksiSaldo; delta: number; after: number; pre: number }> = [];
    for (const tx of activeTx) {
        const delta = computeTxDelta(tx);
        const after = Number(tx.saldoSetelah);
        if (delta === null || !Number.isFinite(after)) {
            return {
                santriId,
                santriNama: meta?.santriNama,
                santriNis: meta?.santriNis,
                status: 'cannot_reconcile',
                recordedSaldo,
                expectedSaldo: null,
                baselineSaldo: null,
                delta: 0,
                txCount: activeTx.length,
                hasRecord,
                reason: `Transaksi #${tx.id} memiliki nominal atau saldoSetelah tidak valid.`,
                repairable: false,
            };
        }
        parsedSteps.push({ tx, delta, after, pre: after - delta });
    }

    const first = parsedSteps[0];
    const baseline = first.pre;
    if (baseline < -EPSILON) {
        return {
            santriId,
            santriNama: meta?.santriNama,
            santriNis: meta?.santriNis,
            status: 'cannot_reconcile',
            recordedSaldo,
            expectedSaldo: null,
            baselineSaldo: baseline,
            delta: 0,
            txCount: activeTx.length,
            hasRecord,
            reason: 'Baseline saldo sebelum transaksi tertua bernilai negatif (riwayat tidak lengkap/impor parsial).',
            repairable: false,
        };
    }

    const normalizedBaseline = Math.abs(baseline) <= EPSILON ? 0 : baseline;
    const totalDelta = parsedSteps.reduce((acc, s) => acc + s.delta, 0);
    const expectedSaldoRaw = normalizedBaseline + totalDelta;
    const expectedSaldo = Math.abs(expectedSaldoRaw) <= EPSILON ? 0 : expectedSaldoRaw;

    // Lacak kontinuitas rantai & cabang konkuren offline yang sah:
    // Setiap langkah i harus beranjak dari `sequentialRunning` ATAU state valid yang pernah eksis sebelum cabang terjadi.
    let sequentialRunning = normalizedBaseline;
    const knownAnchorStates: number[] = [normalizedBaseline];
    let chainValid = true;
    let chainBreakReason = '';

    for (let i = 0; i < parsedSteps.length; i++) {
        const step = parsedSteps[i];
        const matchesSequential = nearEqual(step.pre, sequentialRunning);
        const matchesForkAnchor =
            !matchesSequential && knownAnchorStates.some((state) => nearEqual(step.pre, state));

        if (!matchesSequential && !matchesForkAnchor) {
            chainValid = false;
            chainBreakReason = `Rantai riwayat terputus pada transaksi #${step.tx.id} (saldo pra-transaksi tercatat Rp ${step.pre.toLocaleString('id-ID')}, tidak cocok dengan histori sebelumnya Rp ${sequentialRunning.toLocaleString('id-ID')}).`;
            break;
        }

        sequentialRunning += step.delta;
        knownAnchorStates.push(step.after);
        knownAnchorStates.push(sequentialRunning);
    }

    if (!chainValid) {
        return {
            santriId,
            santriNama: meta?.santriNama,
            santriNis: meta?.santriNis,
            status: 'cannot_reconcile',
            recordedSaldo,
            expectedSaldo: null,
            baselineSaldo: normalizedBaseline,
            delta: 0,
            txCount: activeTx.length,
            hasRecord,
            reason: chainBreakReason,
            repairable: false,
        };
    }

    if (expectedSaldo < -EPSILON) {
        return {
            santriId,
            santriNama: meta?.santriNama,
            santriNis: meta?.santriNis,
            status: 'cannot_reconcile',
            recordedSaldo,
            expectedSaldo: null,
            baselineSaldo: normalizedBaseline,
            delta: 0,
            txCount: activeTx.length,
            hasRecord,
            reason: `Total penarikan melebihi total saldo & deposit (hasil hitung Rp ${expectedSaldo.toLocaleString('id-ID')}).`,
            repairable: false,
        };
    }

    const diff = expectedSaldo - recordedSaldo;
    if (nearEqual(diff, 0)) {
        return {
            santriId,
            santriNama: meta?.santriNama,
            santriNis: meta?.santriNis,
            status: 'clean',
            recordedSaldo,
            expectedSaldo,
            baselineSaldo: normalizedBaseline,
            delta: 0,
            txCount: activeTx.length,
            hasRecord,
            reason: normalizedBaseline > 0
                ? `Saldo konsisten dengan baseline impor Rp ${normalizedBaseline.toLocaleString('id-ID')} + ${activeTx.length} mutasi.`
                : `Saldo konsisten dengan ${activeTx.length} mutasi.`,
            repairable: false,
        };
    }

    return {
        santriId,
        santriNama: meta?.santriNama,
        santriNis: meta?.santriNis,
        status: 'mismatch',
        recordedSaldo,
        expectedSaldo,
        baselineSaldo: normalizedBaseline,
        delta: diff,
        txCount: activeTx.length,
        hasRecord,
        reason: `Saldo tersimpan (Rp ${recordedSaldo.toLocaleString('id-ID')}) berbeda dengan hasil penjumlahan riwayat (Rp ${expectedSaldo.toLocaleString('id-ID')}, selisih ${diff > 0 ? '+' : ''}Rp ${diff.toLocaleString('id-ID')}).`,
        repairable: true,
    };
};

export const computeSaldoFromLedger = async (
    santriId: number,
    database: ESantriDatabase = db
): Promise<SaldoLedgerEvaluation> => {
    const [santri, saldoRecord, transactions] = await Promise.all([
        database.santri.get(santriId),
        database.saldoSantri.get(santriId),
        database.transaksiSaldo.where('santriId').equals(santriId).toArray(),
    ]);
    return evaluateSaldoHistory(santriId, saldoRecord, transactions, {
        santriNama: santri?.namaLengkap,
        santriNis: santri?.nis,
    });
};

export const detectPostSyncSaldoDiscrepancies = async (
    database: ESantriDatabase = db
): Promise<PostSyncSaldoAuditResult> => {
    const [santriRows, saldoRows, txRows] = await Promise.all([
        database.santri.toArray(),
        database.saldoSantri.toArray(),
        database.transaksiSaldo.toArray(),
    ]);

    const santriMap = new Map(santriRows.filter((s) => !s.deleted).map((s) => [s.id, s]));
    const saldoMap = new Map(saldoRows.map((s) => [s.santriId, s]));
    const txBySantri = new Map<number, TransaksiSaldo[]>();

    for (const tx of txRows) {
        if (tx.deleted) continue;
        const arr = txBySantri.get(tx.santriId);
        if (arr) {
            arr.push(tx);
        } else {
            txBySantri.set(tx.santriId, [tx]);
        }
    }

    const candidateIds = new Set<number>([
        ...Array.from(saldoMap.keys()),
        ...Array.from(txBySantri.keys()),
    ]);

    const mismatches: SaldoLedgerEvaluation[] = [];
    const unreconcilable: SaldoLedgerEvaluation[] = [];

    for (const santriId of candidateIds) {
        const sMeta = santriMap.get(santriId);
        const evalResult = evaluateSaldoHistory(
            santriId,
            saldoMap.get(santriId),
            txBySantri.get(santriId) || [],
            { santriNama: sMeta?.namaLengkap, santriNis: sMeta?.nis }
        );
        if (evalResult.status === 'mismatch') {
            mismatches.push(evalResult);
        } else if (evalResult.status === 'cannot_reconcile') {
            unreconcilable.push(evalResult);
        }
    }

    mismatches.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    unreconcilable.sort((a, b) => a.santriId - b.santriId);

    return {
        checkedCount: candidateIds.size,
        mismatches,
        unreconcilable,
        generatedAt: new Date().toISOString(),
    };
};

/**
 * Memperbaiki `saldoSantri` HANYA untuk santri yang dipilih admin dan berstatus `mismatch` valid (`repairable === true`).
 * Mencatat audit log eksplisit sebelum-sesudah. Record `cannot_reconcile` selalu dilewati (fail-closed).
 */
export const repairSaldoFromLedger = async (
    santriIds: number[],
    actor: string = 'Admin',
    database: ESantriDatabase = db
): Promise<SaldoRepairResult> => {
    const uniqueIds = Array.from(new Set(santriIds.map((id) => Number(id)).filter((id) => Number.isFinite(id))));
    const repairedIds: number[] = [];
    const skippedIds: number[] = [];
    const details: SaldoRepairResult['details'] = [];

    if (uniqueIds.length === 0) {
        return { repairedIds, skippedIds, details };
    }

    await (database as any).transaction('rw', [database.saldoSantri, database.transaksiSaldo, database.auditLogs, database.santri], async () => {
        const now = Date.now();
        const nowIso = new Date(now).toISOString();

        for (const santriId of uniqueIds) {
            const [santri, existingSaldo, txs] = await Promise.all([
                database.santri.get(santriId),
                database.saldoSantri.get(santriId),
                database.transaksiSaldo.where('santriId').equals(santriId).toArray(),
            ]);
            const evaluation = evaluateSaldoHistory(santriId, existingSaldo, txs, {
                santriNama: santri?.namaLengkap,
                santriNis: santri?.nis,
            });

            if (evaluation.status !== 'mismatch' || !evaluation.repairable || evaluation.expectedSaldo === null) {
                skippedIds.push(santriId);
                continue;
            }

            const nextSaldo: SaldoSantri = {
                santriId,
                saldo: evaluation.expectedSaldo,
                limitHarian: existingSaldo?.limitHarian,
                deleted: false,
                lastModified: now,
            };
            await database.saldoSantri.put(nextSaldo);

            const auditEntry: AuditLog = {
                id: `audit-saldo-repair-${santriId}-${now}-${Math.random().toString(36).slice(2, 8)}`,
                table_name: 'saldoSantri',
                record_id: String(santriId),
                operation: 'UPDATE',
                changed_by: actor || 'Admin',
                username: actor || 'Admin',
                created_at: nowIso,
                old_data: existingSaldo
                    ? { saldo: existingSaldo.saldo, limitHarian: existingSaldo.limitHarian }
                    : { saldo: 0, missingRecord: true },
                new_data: {
                    saldo: evaluation.expectedSaldo,
                    repairedFromLedger: true,
                    baselineSaldo: evaluation.baselineSaldo,
                    txCount: evaluation.txCount,
                },
                lastModified: now,
            };
            await database.auditLogs.put(auditEntry);

            repairedIds.push(santriId);
            details.push({
                santriId,
                beforeSaldo: evaluation.recordedSaldo,
                afterSaldo: evaluation.expectedSaldo,
                baselineSaldo: evaluation.baselineSaldo ?? 0,
                txCount: evaluation.txCount,
            });
        }
    });

    await runPostSyncLedgerAudit(database);
    return { repairedIds, skippedIds, details };
};

const computeTotalStokRowDelta = (row: RiwayatStok): number | null => {
    // Transfer antar gudang hanya memindahkan lokasi, tidak mengubah total stok produk
    if (row.tipe === 'Transfer') return 0;

    if (typeof row.stokAwal === 'number' && Number.isFinite(row.stokAwal) && typeof row.stokAkhir === 'number' && Number.isFinite(row.stokAkhir)) {
        return row.stokAkhir - row.stokAwal;
    }

    const qty = Number(row.jumlah);
    if (!Number.isFinite(qty)) return null;
    if (row.tipe === 'Penjualan') return -Math.abs(qty);
    if (row.tipe === 'Masuk') return Math.abs(qty);
    return qty;
};

export const evaluateProdukStokHistory = (
    product: ProdukKoperasi,
    historyRows: RiwayatStok[]
): StokLedgerDiscrepancy | null => {
    if (product.deleted) return null;

    const variantIssues: StokLedgerDiscrepancy['variantIssues'] = [];
    const activeRows = (historyRows || [])
        .filter((r) => r && !r.deleted && Number(r.produkId) === Number(product.id))
        .slice()
        .sort((a, b) => {
            const diff = getTxSortTime(a) - getTxSortTime(b);
            if (diff !== 0) return diff;
            return (Number(a.id) || 0) - (Number(b.id) || 0);
        });

    const nonTransferRows = activeRows.filter((r) => r.tipe !== 'Transfer');

    // 1. Cek konsistensi jumlah stok per varian terhadap total stok produk
    if (product.hasVarian && Array.isArray(product.varian) && product.varian.length > 0) {
        const variantSum = product.varian.reduce((sum, v) => sum + (Number(v.stok) || 0), 0);
        if (!nearEqual(variantSum, Number(product.stok) || 0)) {
            variantIssues.push({
                varianNama: 'Semua Varian',
                recordedStok: Number(product.stok) || 0,
                expectedStok: variantSum,
                reason: `Total stok produk (${product.stok}) tidak sama dengan jumlah stok seluruh varian (${variantSum}).`,
            });
        }

        for (const v of product.varian) {
            if ((Number(v.stok) || 0) < 0) {
                variantIssues.push({
                    varianNama: v.nama,
                    recordedStok: v.stok,
                    expectedStok: null,
                    reason: `Stok varian "${v.nama}" bernilai negatif (${v.stok}).`,
                });
            }
            const vRows = nonTransferRows.filter((r) => (r.varian || '').trim() === (v.nama || '').trim());
            if (vRows.length > 0) {
                // Catat: pada multi-varian, ProductManager menyimpan stokAwal/stokAkhir produk global atau varian;
                // gunakan signed delta tipe jika mutasi mencantumkan varian
                const signedSum = vRows.reduce((sum, r) => {
                    const qty = Number(r.jumlah);
                    if (!Number.isFinite(qty)) return sum;
                    if (r.tipe === 'Penjualan') return sum - Math.abs(qty);
                    if (r.tipe === 'Masuk') return sum + Math.abs(qty);
                    if (typeof r.stokAwal === 'number' && typeof r.stokAkhir === 'number' && Number.isFinite(r.stokAwal) && Number.isFinite(r.stokAkhir)) {
                        return sum + (r.stokAkhir - r.stokAwal);
                    }
                    return sum + qty;
                }, 0);
                // Deteksi jika seluruh riwayat bertipe penjualan/masuk sejak nol atau bila baseline varian negatif
                if (v.stok < 0 || (vRows.length >= 2 && signedSum < 0 && v.stok === 0)) {
                    // Ditangani oleh cek stok negatif / agregat produk di bawah
                }
            }
        }
    }

    if ((Number(product.stok) || 0) < 0) {
        return {
            produkId: product.id,
            produkNama: product.nama,
            kodeBarang: product.barcode || String(product.id),
            status: 'cannot_reconcile',
            recordedStok: product.stok,
            expectedStok: null,
            baselineStok: null,
            txCount: nonTransferRows.length,
            variantIssues,
            reason: `Stok produk bernilai negatif (${product.stok}).`,
        };
    }

    if (nonTransferRows.length === 0) {
        if (variantIssues.length > 0) {
            return {
                produkId: product.id,
                produkNama: product.nama,
                kodeBarang: product.barcode || String(product.id),
                status: 'mismatch',
                recordedStok: product.stok,
                expectedStok: variantIssues[0].expectedStok,
                baselineStok: null,
                txCount: 0,
                variantIssues,
                reason: variantIssues[0].reason,
            };
        }
        return null;
    }

    const firstRow = nonTransferRows[0];
    const hasExactAnchor =
        typeof firstRow.stokAwal === 'number' &&
        Number.isFinite(firstRow.stokAwal) &&
        firstRow.stokAwal >= 0;

    if (!hasExactAnchor) {
        if (variantIssues.length > 0) {
            return {
                produkId: product.id,
                produkNama: product.nama,
                kodeBarang: product.barcode || String(product.id),
                status: 'cannot_reconcile',
                recordedStok: product.stok,
                expectedStok: null,
                baselineStok: null,
                txCount: nonTransferRows.length,
                variantIssues,
                reason: variantIssues.map((vi) => vi.reason).join(' '),
            };
        }
        return null;
    }

    const baselineStok = Number(firstRow.stokAwal);
    let running = baselineStok;
    const reachableStates: number[] = [baselineStok];
    let chainBroken = false;
    let totalDelta = 0;

    for (const row of nonTransferRows) {
        const delta = computeTotalStokRowDelta(row);
        if (delta === null) {
            chainBroken = true;
            break;
        }
        const pre =
            typeof row.stokAwal === 'number' && Number.isFinite(row.stokAwal)
                ? row.stokAwal
                : running;
        const matchesSeq = nearEqual(pre, running);
        const matchesFork = !matchesSeq && reachableStates.some((s) => nearEqual(pre, s));
        if (!matchesSeq && !matchesFork) {
            chainBroken = true;
            break;
        }
        totalDelta += delta;
        running += delta;
        if (typeof row.stokAkhir === 'number' && Number.isFinite(row.stokAkhir)) {
            reachableStates.push(row.stokAkhir);
        }
        reachableStates.push(running);
    }

    if (chainBroken) {
        return {
            produkId: product.id,
            produkNama: product.nama,
            kodeBarang: product.barcode || String(product.id),
            status: 'cannot_reconcile',
            recordedStok: product.stok,
            expectedStok: null,
            baselineStok,
            txCount: nonTransferRows.length,
            variantIssues,
            reason: 'Rantai riwayat stok terputus atau terdapat penyesuaian manual di luar catatan mutasi.',
        };
    }

    const expectedStok = baselineStok + totalDelta;
    if (!nearEqual(expectedStok, product.stok) || variantIssues.length > 0) {
        const isMismatch = expectedStok >= 0 && !nearEqual(expectedStok, product.stok);
        return {
            produkId: product.id,
            produkNama: product.nama,
            kodeBarang: product.barcode || String(product.id),
            status: expectedStok < 0 ? 'cannot_reconcile' : 'mismatch',
            recordedStok: product.stok,
            expectedStok: expectedStok >= 0 ? expectedStok : null,
            baselineStok,
            txCount: nonTransferRows.length,
            variantIssues,
            reason: isMismatch
                ? `Stok tercatat (${product.stok}) berbeda dengan riwayat mutasi (${expectedStok}).`
                : variantIssues.map((v) => v.reason).join(' '),
        };
    }

    return null;
};

export const detectKoperasiStokDiscrepancies = async (
    database: ESantriDatabase = db
): Promise<PostSyncStokAuditResult> => {
    const [products, riwayatRows] = await Promise.all([
        database.produkKoperasi.toArray(),
        database.riwayatStok.toArray(),
    ]);

    const activeProducts = products.filter((p) => !p.deleted);
    const rowsByProduk = new Map<number, RiwayatStok[]>();
    for (const row of riwayatRows) {
        if (row.deleted) continue;
        const list = rowsByProduk.get(row.produkId);
        if (list) list.push(row);
        else rowsByProduk.set(row.produkId, [row]);
    }

    const discrepancies: StokLedgerDiscrepancy[] = [];
    for (const product of activeProducts) {
        const issue = evaluateProdukStokHistory(product, rowsByProduk.get(product.id) || []);
        if (issue) {
            discrepancies.push(issue);
        }
    }

    return {
        checkedCount: activeProducts.length,
        discrepancies,
        generatedAt: new Date().toISOString(),
    };
};

export const runPostSyncLedgerAudit = async (
    database: ESantriDatabase = db
): Promise<CombinedLedgerAuditReport> => {
    const [saldo, stok] = await Promise.all([
        detectPostSyncSaldoDiscrepancies(database),
        detectKoperasiStokDiscrepancies(database),
    ]);
    const report: CombinedLedgerAuditReport = {
        saldo,
        stok,
        generatedAt: new Date().toISOString(),
    };
    latestAuditReport = report;
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent(LEDGER_AUDIT_UPDATED_EVENT, { detail: report }));
    }
    return report;
};

/**
 * Bagian 3.4 (Event-Sourced Projection / Auto-Reconcile):
 * Secara otomatis merekonsiliasi seluruh saldo santri & stok produk yang memiliki
 * riwayat mutasi sah segera setelah proses penggabungan data (merge master / process inbox / realtime pull) selesai.
 * Record dengan status 'cannot_reconcile' (mis. saldo awal impor tanpa riwayat pembuka atau rantai terputus)
 * TETAP dilewati demi keamanan (fail-closed) dan hanya disajikan di dashboard agar ditinjau manual.
 */
export const autoReconcilePostSyncLedger = async (
    database: ESantriDatabase = db,
    actor: string = 'System (Auto-Reconcile 3.4)'
): Promise<CombinedLedgerAuditReport> => {
    const report = await runPostSyncLedgerAudit(database);

    // 1. Rekonsiliasi Saldo Santri yang mismatch dan repairable
    if (report.saldo.mismatches.length > 0) {
        const repairableIds = report.saldo.mismatches
            .filter((m) => m.repairable && m.status === 'mismatch' && m.expectedSaldo !== null)
            .map((m) => m.santriId);

        if (repairableIds.length > 0) {
            await repairSaldoFromLedger(repairableIds, actor, database);
        }
    }

    // 2. Rekonsiliasi Stok Koperasi yang mismatch
    if (report.stok.discrepancies.length > 0) {
        const autoFixableStok = report.stok.discrepancies.filter(
            (d) => d.status === 'mismatch' && typeof d.expectedStok === 'number' && d.expectedStok >= 0
        );

        if (autoFixableStok.length > 0) {
            await (database as any).transaction('rw', [database.produkKoperasi, database.auditLogs], async () => {
                const now = Date.now();
                for (const item of autoFixableStok) {
                    const existing = await database.produkKoperasi.get(item.produkId);
                    if (!existing || existing.deleted) continue;

                    let nextVarian = existing.varian;
                    if (existing.hasVarian && Array.isArray(existing.varian) && existing.varian.length > 0) {
                        const varSum = existing.varian.reduce((sum, v) => sum + (Number(v.stok) || 0), 0);
                        if (varSum !== item.expectedStok && existing.varian.length === 1) {
                            nextVarian = [{ ...existing.varian[0], stok: item.expectedStok! }];
                        }
                    }

                    await database.produkKoperasi.update(item.produkId, {
                        stok: item.expectedStok!,
                        varian: nextVarian,
                        lastModified: now,
                    });
                }
            });
        }
    }

    return await runPostSyncLedgerAudit(database);
};

