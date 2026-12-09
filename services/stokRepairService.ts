import { db, ESantriDatabase } from '../db';
import { AuditLog, ProdukKoperasi } from '../types';
import { runPostSyncLedgerAudit, CombinedLedgerAuditReport } from './ledgerReconciliationService';

export interface StokRepairResult {
    repairedIds: number[];
    skippedIds: number[];
    details: Array<{
        produkId: number;
        nama: string;
        beforeStok: number;
        afterStok: number;
    }>;
}

/**
 * A2 & A3: Memperbaiki stok produk koperasi HANYA atas konfirmasi eksplisit admin,
 * dengan pratinjau dan pencatatan audit log per produk.
 * Produk dengan rantai putus atau varian ganda tanpa riwayat per varian ditolak (fail-closed).
 */
export const repairStokFromLedger = async (
    produkIds: number[],
    actor: string = 'Admin',
    database: ESantriDatabase = db
): Promise<StokRepairResult> => {
    const uniqueIds = Array.from(new Set(produkIds.map((id) => Number(id)).filter((id) => Number.isFinite(id))));
    const repairedIds: number[] = [];
    const skippedIds: number[] = [];
    const details: StokRepairResult['details'] = [];

    if (uniqueIds.length === 0) {
        return { repairedIds, skippedIds, details };
    }

    const auditReport = await runPostSyncLedgerAudit(database);
    const discrepancyMap = new Map(auditReport.stok.discrepancies.map((d) => [d.produkId, d]));

    await (database as any).transaction('rw', [database.produkKoperasi, database.auditLogs], async () => {
        const now = Date.now();
        const nowIso = new Date(now).toISOString();

        for (const produkId of uniqueIds) {
            const disc = discrepancyMap.get(produkId);
            const product = await database.produkKoperasi.get(produkId);

            if (!product || product.deleted || !disc || disc.status !== 'mismatch' || disc.expectedStok === null || disc.expectedStok < 0) {
                skippedIds.push(produkId);
                continue;
            }

            // Tolak produk dengan banyak varian kecuali memiliki 1 varian tunggal atau kecocokan tegas
            if (product.hasVarian && Array.isArray(product.varian) && product.varian.length > 1) {
                skippedIds.push(produkId);
                continue;
            }

            const beforeStok = Number(product.stok) || 0;
            const afterStok = disc.expectedStok;

            let nextVarian = product.varian;
            if (product.hasVarian && Array.isArray(product.varian) && product.varian.length === 1) {
                nextVarian = [{ ...product.varian[0], stok: afterStok }];
            }

            await database.produkKoperasi.update(produkId, {
                stok: afterStok,
                varian: nextVarian,
                lastModified: now,
            });

            const auditEntry: AuditLog = {
                id: `audit-stok-repair-${produkId}-${now}-${Math.random().toString(36).slice(2, 8)}`,
                table_name: 'produkKoperasi',
                record_id: String(produkId),
                operation: 'UPDATE',
                changed_by: actor || 'Admin',
                username: actor || 'Admin',
                created_at: nowIso,
                old_data: { stok: beforeStok, varian: product.varian },
                new_data: { stok: afterStok, varian: nextVarian, repairedFromRiwayatStok: true },
                lastModified: now,
            };
            await database.auditLogs.put(auditEntry);

            repairedIds.push(produkId);
            details.push({
                produkId,
                nama: product.nama,
                beforeStok,
                afterStok,
            });
        }
    });

    await runPostSyncLedgerAudit(database);
    return { repairedIds, skippedIds, details };
};
