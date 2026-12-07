import type { Table } from 'dexie';
import type { TransaksiKas } from '../types';

export const sortTransaksiKasAsc = (rows: TransaksiKas[]): TransaksiKas[] => {
  return [...rows].sort((a, b) => {
    const timeA = new Date(a.tanggal).getTime();
    const timeB = new Date(b.tanggal).getTime();
    const safeA = Number.isNaN(timeA) ? 0 : timeA;
    const safeB = Number.isNaN(timeB) ? 0 : timeB;
    if (safeA !== safeB) return safeA - safeB;
    return Number(a.id || 0) - Number(b.id || 0);
  });
};

/**
 * Computes active Buku Kas balance up to `upToDateIso` (or full balance when omitted).
 */
export const calculateKasSaldoUpTo = async (
  table: Table<TransaksiKas, number>,
  upToDateIso?: string,
  excludeId?: number
): Promise<number> => {
  const allActive = await table
    .filter((t: TransaksiKas) => !t.deleted && t.id !== excludeId)
    .toArray();
  const cutoffMs = upToDateIso ? new Date(upToDateIso).getTime() : null;
  return allActive.reduce((acc, t) => {
    if (cutoffMs !== null && !Number.isNaN(cutoffMs)) {
      const txMs = new Date(t.tanggal).getTime();
      if (!Number.isNaN(txMs) && txMs > cutoffMs) {
        return acc;
      }
    }
    return acc + (t.jenis === 'Pemasukan' ? t.jumlah : -t.jumlah);
  }, 0);
};

/**
 * Recalculates stored `saldoSetelah` chronologically across all active `transaksiKas` rows
 * after backdated inserts, edits, or deletes. Only rows whose `saldoSetelah` actually changed
 * are written back via `bulkPut`, preserving multi-admin sync tombstones and timestamps.
 */
export const recalculateKasSaldoChronological = async (
  table: Table<TransaksiKas, number>,
  nowTs: number = Date.now()
): Promise<number> => {
  const allActive = await table.filter((t: TransaksiKas) => !t.deleted).toArray();
  if (allActive.length === 0) return 0;

  const sorted = sortTransaksiKasAsc(allActive);
  let running = 0;
  const changedRows: TransaksiKas[] = [];

  for (const tx of sorted) {
    const delta = tx.jenis === 'Pemasukan' ? Number(tx.jumlah || 0) : -Number(tx.jumlah || 0);
    running += delta;
    if (tx.saldoSetelah !== running) {
      changedRows.push({
        ...tx,
        saldoSetelah: running,
        lastModified: nowTs,
      });
    }
  }

  if (changedRows.length > 0) {
    await table.bulkPut(changedRows);
  }
  return changedRows.length;
};
