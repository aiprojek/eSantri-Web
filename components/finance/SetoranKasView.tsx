
import React, { useState, useMemo } from 'react';
import { useAppContext } from '../../AppContext';
import { useSantriContext } from '../../contexts/SantriContext';
import { useFinanceContext } from '../../contexts/FinanceContext';
import { formatRupiah } from '../../utils/formatters';
import { SectionCard } from '../common/SectionCard';
import { EmptyState } from '../common/EmptyState';
import { DateInput } from '../common/DateInput';

interface SetoranKasViewProps {
    canWrite: boolean;
}

const REKENING_LIST = [
    'Kas Tunai Bendahara',
    'Bank Syariah Indonesia (BSI)',
    'Bank Muamalat',
    'Bank BRI / Mandiri',
    'Kas Kecil Operasional',
];

export const SetoranKasView: React.FC<SetoranKasViewProps> = ({ canWrite }) => {
    const { showToast, showConfirmation, currentUser } = useAppContext();
    const { santriList } = useSantriContext();
    const { pembayaranList, onSetorKeKas, onMarkPembayaranSettled } = useFinanceContext();
    
    const [selectedIds, setSelectedIds] = useState<number[]>([]);
    const btnPrimary = "rounded-md bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 active:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60";
    const [filterMetode, setFilterMetode] = useState<'Kas & Bank' | 'Tunai' | 'Transfer' | 'Potong Saldo'>('Kas & Bank');
    const [filterTanggal, setFilterTanggal] = useState(new Date().toISOString().split('T')[0]);
    const [semuaTanggal, setSemuaTanggal] = useState(true);
    const [rekeningTujuan, setRekeningTujuan] = useState('Kas Tunai Bendahara');

    // Data Derived
    const pendingPayments = useMemo(() => {
        return pembayaranList.filter(p => {
            if (p.disetorKeKas) return false;
            const matchMetode = filterMetode === 'Kas & Bank'
                ? (p.metode === 'Tunai' || p.metode === 'Transfer')
                : p.metode === filterMetode;
            const matchTanggal = semuaTanggal || p.tanggal.startsWith(filterTanggal);
            return matchMetode && matchTanggal;
        }).sort((a,b) => new Date(b.tanggal).getTime() - new Date(a.tanggal).getTime());
    }, [pembayaranList, filterMetode, filterTanggal, semuaTanggal]);

    const totalUnsettledCashBank = useMemo(() => {
        return pembayaranList.filter(p => !p.disetorKeKas && p.metode !== 'Potong Saldo').reduce((s, p) => s + p.jumlah, 0);
    }, [pembayaranList]);

    const unsettledPotongSaldoCount = useMemo(() => {
        return pembayaranList.filter(p => !p.disetorKeKas && p.metode === 'Potong Saldo').length;
    }, [pembayaranList]);

    const totalNominal = useMemo(() => {
        return pendingPayments.reduce((sum, p) => sum + p.jumlah, 0);
    }, [pendingPayments]);

    const totalSelected = useMemo(() => {
        return pendingPayments
            .filter(p => selectedIds.includes(p.id))
            .reduce((sum, p) => sum + p.jumlah, 0);
    }, [pendingPayments, selectedIds]);

    // Handlers
    const handleSelectAll = () => {
        if (selectedIds.length === pendingPayments.length) {
            setSelectedIds([]);
        } else {
            setSelectedIds(pendingPayments.map(p => p.id));
        }
    };

    const handleSelectOne = (id: number) => {
        setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
    };

    const handleProcessSetoran = () => {
        if (selectedIds.length === 0) {
            showToast('Pilih minimal satu transaksi.', 'error');
            return;
        }

        const methodLabel = filterMetode === 'Kas & Bank' ? 'Tunai & Transfer' : filterMetode;
        const dateLabel = semuaTanggal ? 'Semua Periode' : new Date(filterTanggal).toLocaleDateString('id-ID');
        const note = `Setoran Penerimaan ${methodLabel} (${dateLabel} - ${selectedIds.length} Transaksi)`;
        const pj = currentUser?.fullName || currentUser?.username || 'Bendahara';

        showConfirmation(
            'Konfirmasi Setoran Kas',
            `Anda akan menyetorkan total ${formatRupiah(totalSelected)} ke Pos "${rekeningTujuan}" di Buku Kas Umum.\n\nKeterangan: "${note}"`,
            async () => {
                try {
                    await onSetorKeKas(selectedIds, totalSelected, new Date().toISOString(), pj, note, rekeningTujuan);
                    showToast(`Setoran berhasil dicatat ke ${rekeningTujuan}.`, 'success');
                    setSelectedIds([]);
                } catch (error) {
                    showToast('Gagal memproses setoran.', 'error');
                }
            },
            { confirmText: 'Ya, Setor Sekarang', confirmColor: 'green' }
        );
    };

    const handleMarkNonCashSettled = () => {
        if (selectedIds.length === 0) {
            showToast('Pilih minimal satu transaksi Potong Saldo.', 'error');
            return;
        }
        showConfirmation(
            'Tandai Selesai Tanpa Tambah Kas?',
            `${selectedIds.length} transaksi Potong Saldo (${formatRupiah(totalSelected)}) akan ditandai selesai rekonsiliasi tanpa menambah saldo kas fisik di Buku Kas Umum (mencegah pencatatan ganda apabila dana titipan uang saku sudah dibukukan saat deposit).`,
            async () => {
                try {
                    await onMarkPembayaranSettled(selectedIds, 'Rekonsiliasi Internal Potong Saldo');
                    showToast('Transaksi Potong Saldo ditandai selesai rekonsiliasi.', 'success');
                    setSelectedIds([]);
                } catch {
                    showToast('Gagal memperbarui status rekonsiliasi.', 'error');
                }
            },
            { confirmText: 'Ya, Tandai Selesai', confirmColor: 'teal' }
        );
    };

    const getSantriName = (id: number) => santriList.find(s => s.id === id)?.namaLengkap || 'Hamba Allah';

    return (
        <SectionCard
            title="Setoran Kas (Closing Harian & Rekonsiliasi)"
            description="Pindahkan penerimaan pembayaran Tunai & Transfer dari kasir ke Pos Rekening / Buku Kas Umum tanpa mencampur transaksi non-kas."
            contentClassName="space-y-4 p-5 sm:p-6"
        >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-amber-50 px-4 py-3 rounded-xl border border-amber-200">
                    <p className="text-xs text-amber-700 font-bold uppercase">Kas &amp; Transfer Belum Disetor</p>
                    <p className="text-xl font-bold text-amber-900 mt-0.5 tabular-nums">{formatRupiah(totalUnsettledCashBank)}</p>
                    {unsettledPotongSaldoCount > 0 && (
                        <p className="text-[11px] text-purple-700 mt-1 font-medium">
                            + {unsettledPotongSaldoCount} transaksi Potong Saldo di tab khusus
                        </p>
                    )}
                </div>
                <div className="bg-slate-50 px-4 py-3 rounded-xl border border-slate-200">
                    <p className="text-xs text-slate-600 font-bold uppercase">Potensi Sesuai Filter ({pendingPayments.length} Tx)</p>
                    <p className="text-xl font-bold text-slate-800 mt-0.5 tabular-nums">{formatRupiah(totalNominal)}</p>
                </div>
                <div className="bg-green-50 px-4 py-3 rounded-xl border border-green-200">
                    <p className="text-xs text-green-700 font-bold uppercase">Total Dipilih Akan Diproses</p>
                    <p className="text-xl font-bold text-green-800 mt-0.5 tabular-nums">{formatRupiah(totalSelected)}</p>
                </div>
            </div>

            {filterMetode === 'Potong Saldo' && (
                <div className="rounded-xl border border-purple-200 bg-purple-50/80 p-3.5 text-xs text-purple-900 flex items-start gap-2.5">
                    <i className="bi bi-info-circle-fill text-purple-600 text-base mt-0.5 shrink-0"></i>
                    <div>
                        <p className="font-bold">Perhatian Akuntansi: Transaksi Non-Kas (Potong Saldo Uang Saku)</p>
                        <p className="mt-0.5 text-purple-800">
                            Pembayaran via <strong>Potong Saldo</strong> memotong dana titipan uang saku santri (tidak menambah uang fisik baru di laci kasir).
                            Gunakan <strong>"Tandai Selesai"</strong> jika dana uang saku sudah pernah dicatat ke Buku Kas saat deposit, atau <strong>"Setor ke Buku Kas"</strong> hanya jika kas uang saku dikelola terpisah di luar Buku Kas Umum.
                        </p>
                    </div>
                </div>
            )}

            {/* Filter Bar */}
            <div className="app-toolbar flex-wrap gap-3">
                <div>
                    <label className="app-label mb-1.5 block pl-1">Periode Tanggal</label>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => { setSemuaTanggal(!semuaTanggal); setSelectedIds([]); }}
                            className={`h-10 px-3 rounded-md text-xs font-semibold border transition-colors ${semuaTanggal ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}
                        >
                            Semua Tanggal
                        </button>
                        {!semuaTanggal && (
                            <DateInput 
                                value={filterTanggal} 
                                onChange={e => { setFilterTanggal(e.target.value); setSelectedIds([]); }} 
                                className="app-input h-10 rounded-md px-3 text-sm"
                            />
                        )}
                    </div>
                </div>
                <div>
                    <label className="app-label mb-1.5 block pl-1">Metode Pembayaran</label>
                    <div className="overflow-hidden rounded-md border border-app-border bg-white flex flex-wrap">
                        {(['Kas & Bank', 'Tunai', 'Transfer', 'Potong Saldo'] as const).map(m => (
                            <button
                                key={m}
                                onClick={() => { setFilterMetode(m); setSelectedIds([]); }}
                                className={`h-10 px-3.5 text-xs font-semibold transition-colors ${filterMetode === m ? 'bg-teal-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
                            >
                                {m}
                                {m === 'Potong Saldo' && unsettledPotongSaldoCount > 0 && (
                                    <span className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${filterMetode === m ? 'bg-white/20 text-white' : 'bg-purple-100 text-purple-700'}`}>
                                        {unsettledPotongSaldoCount}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>
                </div>
                {canWrite && (
                    <div className="ml-auto flex flex-wrap items-end gap-2">
                        {filterMetode === 'Potong Saldo' && (
                            <button
                                type="button"
                                onClick={handleMarkNonCashSettled}
                                disabled={selectedIds.length === 0}
                                className="h-10 rounded-md border border-purple-300 bg-purple-50 px-3.5 text-xs font-semibold text-purple-800 hover:bg-purple-100 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <i className="bi bi-check2-all mr-1.5"></i>
                                Tandai Selesai (Tanpa Masuk Kas)
                            </button>
                        )}
                        <div>
                            <label className="app-label mb-1.5 block pl-1">Pos Kas / Rekening Tujuan</label>
                            <select
                                value={rekeningTujuan}
                                onChange={e => setRekeningTujuan(e.target.value)}
                                className="app-select h-10 px-3 text-xs font-semibold min-w-[210px]"
                            >
                                {REKENING_LIST.map(r => <option key={r} value={r}>{r}</option>)}
                            </select>
                        </div>
                        <button 
                            onClick={handleProcessSetoran} 
                            disabled={selectedIds.length === 0}
                            className={`${btnPrimary} h-10`}
                        >
                            <i className="bi bi-box-arrow-in-down mr-1.5"></i>
                            Setor ke Buku Kas
                        </button>
                    </div>
                )}
            </div>

            {/* Table */}
            <div className="app-table-shell">
            <div className="space-y-3 p-3 md:hidden">
                {pendingPayments.map(p => (
                    <div key={p.id} className={`rounded-2xl border p-3 ${selectedIds.includes(p.id) ? 'border-teal-300 bg-teal-50/60' : 'border-slate-200 bg-white'}`}>
                        <div className="mb-2 flex items-start justify-between gap-2">
                            <div>
                                <p className="text-sm font-semibold text-slate-800">{getSantriName(p.santriId)}</p>
                                <p className="text-xs text-slate-500">{new Date(p.tanggal).toLocaleDateString('id-ID', {day: '2-digit', month: 'short', year: 'numeric'})}</p>
                            </div>
                            <input
                                type="checkbox"
                                checked={selectedIds.includes(p.id)}
                                onChange={() => handleSelectOne(p.id)}
                                disabled={!canWrite}
                                className="h-4 w-4 text-teal-600"
                            />
                        </div>
                        {p.catatan && <p className="mb-2 text-xs italic text-slate-500">{p.catatan}</p>}
                        <div className="flex items-center justify-between text-xs">
                            <span className={`rounded-full border px-2 py-1 ${p.metode === 'Tunai' ? 'bg-green-50 text-green-700 border-green-200' : p.metode === 'Transfer' ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-purple-50 text-purple-700 border-purple-200'}`}>{p.metode}</span>
                            <span className="font-mono font-semibold text-slate-800">{formatRupiah(p.jumlah)}</span>
                        </div>
                    </div>
                ))}
                {pendingPayments.length === 0 && (
                    <EmptyState
                        icon="bi-check-circle"
                        title="Semua setoran sudah bersih"
                        description="Tidak ada pembayaran pada filter ini yang belum dipindahkan ke Buku Kas."
                        compact
                    />
                )}
            </div>
            <div className="app-scrollbar hidden overflow-hidden md:block">
                <table className="app-table min-w-full divide-y divide-slate-200 text-sm">
                    <thead>
                        <tr>
                            <th className="px-4 py-3 w-10 text-center">
                                <input 
                                    type="checkbox" 
                                    checked={pendingPayments.length > 0 && selectedIds.length === pendingPayments.length} 
                                    onChange={handleSelectAll}
                                    disabled={!canWrite || pendingPayments.length === 0}
                                    className="w-4 h-4 text-teal-600 rounded focus:ring-teal-500"
                                />
                            </th>
                            <th className="px-4 py-3 text-left font-medium text-slate-600">Tanggal</th>
                            <th className="px-4 py-3 text-left font-medium text-slate-600">Nama Santri</th>
                            <th className="px-4 py-3 text-left font-medium text-slate-600">Metode</th>
                            <th className="px-4 py-3 text-right font-medium text-slate-600">Jumlah</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                        {pendingPayments.map(p => (
                            <tr key={p.id} className={selectedIds.includes(p.id) ? 'bg-blue-50' : 'hover:bg-teal-50/40'}>
                                <td className="px-4 py-3 text-center">
                                    <input 
                                        type="checkbox" 
                                        checked={selectedIds.includes(p.id)} 
                                        onChange={() => handleSelectOne(p.id)}
                                        disabled={!canWrite}
                                        className="w-4 h-4 text-teal-600 rounded focus:ring-teal-500"
                                    />
                                </td>
                                <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                                    {new Date(p.tanggal).toLocaleDateString('id-ID', {day: '2-digit', month: 'short', year: 'numeric'})}
                                </td>
                                <td className="px-4 py-3 font-medium text-slate-800">
                                    {getSantriName(p.santriId)}
                                    {p.catatan && <div className="text-xs font-normal italic text-slate-500">{p.catatan}</div>}
                                </td>
                                <td className="px-4 py-3">
                                    <span className={`px-2.5 py-1 text-xs font-medium rounded-full border ${p.metode === 'Tunai' ? 'bg-green-50 text-green-700 border-green-200' : p.metode === 'Transfer' ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-purple-50 text-purple-700 border-purple-200'}`}>
                                        {p.metode}
                                    </span>
                                </td>
                                <td className="px-4 py-3 text-right font-mono font-medium text-slate-800">
                                    {formatRupiah(p.jumlah)}
                                </td>
                            </tr>
                        ))}
                        {pendingPayments.length === 0 && (
                            <tr>
                                <td colSpan={5} className="p-0">
                                    <EmptyState
                                        icon="bi-check-circle"
                                        title="Semua setoran sudah bersih"
                                        description="Tidak ada pembayaran pada filter ini yang belum dipindahkan ke Buku Kas."
                                        compact
                                    />
                                </td>
                            </tr>
                        )}
                    </tbody>
                    {pendingPayments.length > 0 && (
                        <tfoot className="bg-slate-50">
                            <tr>
                                <td colSpan={4} className="px-4 py-3 text-right font-bold text-slate-700">Total Potensi Setoran:</td>
                                <td className="px-4 py-3 text-right font-bold text-slate-900">{formatRupiah(totalNominal)}</td>
                            </tr>
                        </tfoot>
                    )}
                </table>
            </div>
            </div>
        </SectionCard>
    );
};

