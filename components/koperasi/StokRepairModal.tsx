import React, { useEffect, useState } from 'react';
import { db } from '../../db';
import { useAppContext } from '../../AppContext';
import {
    detectKoperasiStokDiscrepancies,
    runPostSyncLedgerAudit,
    type StokLedgerDiscrepancy,
} from '../../services/ledgerReconciliationService';
import { repairStokFromLedger } from '../../services/stokRepairService';
import { flushActiveRecordStoreAuditLogs } from '../../services/recordStoreSync';

export interface StokRepairModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess?: (repairedCount: number) => void;
    actorName?: string;
}

interface EnrichedStokItem extends StokLedgerDiscrepancy {
    hasMultiVariant: boolean;
    isRepairable: boolean;
    rejectReason?: string;
}

export const StokRepairModal: React.FC<StokRepairModalProps> = ({
    isOpen,
    onClose,
    onSuccess,
    actorName,
}) => {
    const { showToast, showConfirmation, currentUser } = useAppContext();
    const [isLoading, setIsLoading] = useState(true);
    const [items, setItems] = useState<EnrichedStokItem[]>([]);
    const [selectedIds, setSelectedIds] = useState<number[]>([]);
    const [isRepairing, setIsRepairing] = useState(false);

    useEffect(() => {
        if (!isOpen) return;
        let active = true;
        setIsLoading(true);

        const loadData = async () => {
            try {
                const audit = await detectKoperasiStokDiscrepancies(db);
                const productIds = audit.discrepancies.map((d) => d.produkId);
                const products = await db.produkKoperasi.bulkGet(productIds);
                const productMap = new Map(products.filter(Boolean).map((p) => [p!.id, p!]));

                const enriched: EnrichedStokItem[] = audit.discrepancies.map((d) => {
                    const prod = productMap.get(d.produkId);
                    const hasMultiVariant = Boolean(
                        prod?.hasVarian && Array.isArray(prod?.varian) && prod.varian.length > 1
                    );
                    const isMismatch = d.status === 'mismatch';
                    const hasValidExpected = typeof d.expectedStok === 'number' && d.expectedStok >= 0;

                    let isRepairable = isMismatch && hasValidExpected && !hasMultiVariant;
                    let rejectReason = '';

                    if (hasMultiVariant) {
                        isRepairable = false;
                        rejectReason = 'Produk memiliki banyak varian (>1). Rekonsiliasi otomatis ditolak demi mencegah salah tebak alokasi per varian.';
                    } else if (d.status === 'cannot_reconcile') {
                        isRepairable = false;
                        rejectReason = d.reason || 'Rantai mutasi stok terputus atau tidak dapat dijelaskan riwayat.';
                    } else if (typeof d.expectedStok === 'number' && d.expectedStok < 0) {
                        isRepairable = false;
                        rejectReason = 'Perhitungan riwayat menghasilkan stok negatif.';
                    }

                    return {
                        ...d,
                        hasMultiVariant,
                        isRepairable,
                        rejectReason,
                    };
                });

                if (active) {
                    setItems(enriched);
                    setSelectedIds(enriched.filter((i) => i.isRepairable).map((i) => i.produkId));
                }
            } catch (e) {
                showToast(`Gagal memuat audit stok: ${(e as Error).message}`, 'error');
            } finally {
                if (active) setIsLoading(false);
            }
        };

        void loadData();
        return () => {
            active = false;
        };
    }, [isOpen, showToast]);

    if (!isOpen) return null;

    const repairableItems = items.filter((i) => i.isRepairable);
    const unrepairableItems = items.filter((i) => !i.isRepairable);

    const handleToggleSelectAll = () => {
        if (selectedIds.length === repairableItems.length) {
            setSelectedIds([]);
        } else {
            setSelectedIds(repairableItems.map((i) => i.produkId));
        }
    };

    const handleConfirmRepair = () => {
        if (selectedIds.length === 0) return;

        showConfirmation(
            'Konfirmasi Perbaikan Stok Koperasi',
            `Yakin ingin memperbaiki stok ${selectedIds.length} produk dari riwayat mutasi aktif? Aksi ini akan menulis entri AuditLog per produk dan memperbarui lastModified untuk sinkronisasi.`,
            async () => {
                setIsRepairing(true);
                try {
                    const effectiveActor = actorName || currentUser?.fullName || currentUser?.username || 'Admin';
                    const res = await repairStokFromLedger(selectedIds, effectiveActor, db);
                    // Flush audit log immediately for critical repairs (Butir 4b)
                    await flushActiveRecordStoreAuditLogs().catch(() => undefined);
                    await runPostSyncLedgerAudit(db).catch(() => undefined);

                    showToast(
                        `Berhasil memperbaiki stok ${res.repairedIds.length} produk dari riwayat mutasi.`,
                        'success'
                    );
                    onSuccess?.(res.repairedIds.length);
                    onClose();
                } catch (err) {
                    showToast(`Gagal memperbaiki stok: ${(err as Error).message}`, 'error');
                } finally {
                    setIsRepairing(false);
                }
            }
        );
    };

    return (
        <div
            className="fixed inset-0 bg-black/60 z-[98] flex items-center justify-center p-4 backdrop-blur-xs"
            onClick={onClose}
        >
            <div
                className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden border border-slate-200"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="px-6 py-4 border-b border-slate-200 bg-amber-50 flex items-center justify-between">
                    <div>
                        <h3 className="font-bold text-amber-950 text-base flex items-center gap-2">
                            <i className="bi bi-box-seam text-amber-700"></i>
                            Perbaiki Stok Koperasi dari Riwayat
                        </h3>
                        <p className="text-xs text-amber-800">
                            Pratinjau selisih stok fisik tercatat vs penjumlahan riwayat mutasi aktif.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="w-8 h-8 rounded-full hover:bg-amber-100 flex items-center justify-center text-amber-800"
                    >
                        <i className="bi bi-x-lg"></i>
                    </button>
                </div>

                <div className="p-6 max-h-[65vh] overflow-y-auto space-y-4">
                    {isLoading ? (
                        <div className="py-8 text-center text-slate-500 text-xs">
                            <i className="bi bi-arrow-repeat animate-spin text-lg inline-block mb-2"></i>
                            <div>Memeriksa riwayat mutasi stok produk...</div>
                        </div>
                    ) : items.length === 0 ? (
                        <div className="py-8 text-center text-slate-500 text-xs">
                            <i className="bi bi-check2-circle text-emerald-600 text-2xl inline-block mb-2"></i>
                            <div className="font-semibold text-slate-700">Semua Stok Sesuai Riwayat</div>
                            <p className="text-slate-400 mt-1">Tidak ditemukan selisih stok pada produk koperasi.</p>
                        </div>
                    ) : (
                        <>
                            {repairableItems.length > 0 && (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-bold uppercase text-slate-500 tracking-wider">
                                            Dapat Direkonsiliasi ({repairableItems.length})
                                        </span>
                                        <button
                                            type="button"
                                            onClick={handleToggleSelectAll}
                                            className="text-xs text-amber-800 font-semibold hover:underline"
                                        >
                                            {selectedIds.length === repairableItems.length ? 'Batal Pilih Semua' : 'Pilih Semua'}
                                        </button>
                                    </div>

                                    {repairableItems.map((item) => {
                                        const delta = (item.expectedStok ?? 0) - item.recordedStok;
                                        return (
                                            <label
                                                key={item.produkId}
                                                className={`flex items-start gap-3 p-3 rounded-xl border transition-colors cursor-pointer ${
                                                    selectedIds.includes(item.produkId)
                                                        ? 'bg-amber-50/50 border-amber-300'
                                                        : 'border-slate-200 hover:bg-slate-50'
                                                }`}
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={selectedIds.includes(item.produkId)}
                                                    onChange={(e) => {
                                                        setSelectedIds((prev) =>
                                                            e.target.checked
                                                                ? [...prev, item.produkId]
                                                                : prev.filter((id) => id !== item.produkId)
                                                        );
                                                    }}
                                                    className="mt-1 rounded text-amber-700 focus:ring-amber-500"
                                                />
                                                <div className="text-xs flex-1 min-w-0">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="font-bold text-slate-800 truncate">
                                                            {item.produkNama}
                                                        </span>
                                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 shrink-0">
                                                            Valid
                                                        </span>
                                                    </div>
                                                    <div className="text-slate-600 mt-1 flex flex-wrap gap-x-4 gap-y-1">
                                                        <span>
                                                            Tercatat: <strong>{item.recordedStok}</strong>
                                                        </span>
                                                        <span>
                                                            Riwayat: <strong className="text-emerald-700">{item.expectedStok}</strong>
                                                        </span>
                                                        <span className={delta > 0 ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                                                            Selisih: {delta > 0 ? `+${delta}` : delta}
                                                        </span>
                                                    </div>
                                                    <div className="text-[11px] text-slate-500 mt-0.5">
                                                        {item.reason}
                                                    </div>
                                                </div>
                                            </label>
                                        );
                                    })}
                                </div>
                            )}

                            {unrepairableItems.length > 0 && (
                                <div className="space-y-2 pt-2 border-t border-slate-100">
                                    <div className="text-xs font-bold uppercase text-rose-700 tracking-wider">
                                        Tidak Dapat Direkonsiliasi ({unrepairableItems.length})
                                    </div>
                                    {unrepairableItems.map((item) => (
                                        <div
                                            key={item.produkId}
                                            className="p-3 rounded-xl border border-rose-200 bg-rose-50/50 text-xs opacity-80"
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-bold text-rose-950 truncate">
                                                    {item.produkNama}
                                                </span>
                                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 shrink-0">
                                                    Ditolak
                                                </span>
                                            </div>
                                            <div className="text-slate-600 mt-1">
                                                Tercatat: <strong>{item.recordedStok}</strong>
                                                {item.expectedStok !== null && (
                                                    <span> · Riwayat: <strong>{item.expectedStok}</strong></span>
                                                )}
                                            </div>
                                            <div className="text-[11px] text-rose-900 mt-1">
                                                {item.rejectReason || item.reason}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </div>

                <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
                    <button
                        type="button"
                        onClick={onClose}
                        className="app-button-secondary px-4 py-2 text-xs"
                    >
                        Batal
                    </button>
                    <button
                        type="button"
                        disabled={isRepairing || selectedIds.length === 0}
                        onClick={handleConfirmRepair}
                        className="px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:bg-slate-300 text-white text-xs font-bold transition-colors"
                    >
                        {isRepairing ? 'Menyimpan...' : `Terapkan Perbaikan (${selectedIds.length})`}
                    </button>
                </div>
            </div>
        </div>
    );
};
