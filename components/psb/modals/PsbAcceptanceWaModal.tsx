import React, { useEffect, useState } from 'react';
import { Pendaftar } from '../../../types';
import { getPendaftarWaliName, openWhatsappChat } from '../utils/psbUtils';

export interface PsbAcceptanceWaQueueItem {
    pendaftar: Pendaftar;
    phone: string;
    message: string;
    statusLabel: string;
    sent: boolean;
}

export type PsbWaModalTone = 'emerald' | 'amber' | 'rose';

interface PsbAcceptanceWaModalProps {
    queue: PsbAcceptanceWaQueueItem[] | null;
    onClose: () => void;
    onToast: (message: string, type?: 'success' | 'error' | 'info') => void;
    title?: string;
    subtitle?: string;
    tone?: PsbWaModalTone;
}

const TONE_STYLES: Record<
    PsbWaModalTone,
    {
        header: string;
        subtitleText: string;
        closeBtn: string;
        activeChip: string;
        sentChip: string;
        badge: string;
        textareaFocus: string;
        actionBtn: string;
    }
> = {
    emerald: {
        header: 'bg-emerald-700',
        subtitleText: 'text-emerald-100',
        closeBtn: 'text-emerald-100 hover:text-white hover:bg-emerald-600',
        activeChip: 'bg-emerald-600 text-white border-emerald-600',
        sentChip: 'bg-emerald-50 text-emerald-800 border-emerald-300',
        badge: 'bg-emerald-100 text-emerald-800',
        textareaFocus: 'focus:ring-emerald-500',
        actionBtn: 'bg-emerald-600 hover:bg-emerald-700',
    },
    amber: {
        header: 'bg-amber-600',
        subtitleText: 'text-amber-100',
        closeBtn: 'text-amber-100 hover:text-white hover:bg-amber-500',
        activeChip: 'bg-amber-600 text-white border-amber-600',
        sentChip: 'bg-amber-50 text-amber-800 border-amber-300',
        badge: 'bg-amber-100 text-amber-800',
        textareaFocus: 'focus:ring-amber-500',
        actionBtn: 'bg-emerald-600 hover:bg-emerald-700',
    },
    rose: {
        header: 'bg-rose-700',
        subtitleText: 'text-rose-100',
        closeBtn: 'text-rose-100 hover:text-white hover:bg-rose-600',
        activeChip: 'bg-rose-600 text-white border-rose-600',
        sentChip: 'bg-rose-50 text-rose-800 border-rose-300',
        badge: 'bg-rose-100 text-rose-800',
        textareaFocus: 'focus:ring-rose-500',
        actionBtn: 'bg-emerald-600 hover:bg-emerald-700',
    },
};

export const PsbAcceptanceWaModal: React.FC<PsbAcceptanceWaModalProps> = ({
    queue,
    onClose,
    onToast,
    title = 'Santri Berhasil Diterima — Siap Kirim WhatsApp',
    subtitle = 'Aplikasi tidak membuka WhatsApp otomatis. Periksa/edit pesan lalu klik kirim secara manual.',
    tone = 'emerald',
}) => {
    const toneStyle = TONE_STYLES[tone] || TONE_STYLES.emerald;
    const [items, setItems] = useState<PsbAcceptanceWaQueueItem[]>([]);
    const [activeIdx, setActiveIdx] = useState<number>(0);

    useEffect(() => {
        if (!queue || queue.length === 0) {
            setItems([]);
            setActiveIdx(0);
            return;
        }
        setItems(queue);
        setActiveIdx(0);
    }, [queue]);

    if (!queue || items.length === 0) return null;

    const currentItem = items[activeIdx] || items[0];

    const handleCopyWaText = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            onToast('Pesan WhatsApp berhasil disalin.', 'success');
        } catch {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                ta.remove();
                onToast(
                    ok
                        ? 'Pesan WhatsApp berhasil disalin.'
                        : 'Gagal menyalin otomatis. Silakan blok teks lalu tekan Ctrl+C.',
                    ok ? 'success' : 'error'
                );
            } catch {
                onToast('Gagal menyalin otomatis. Silakan blok teks lalu tekan Ctrl+C.', 'error');
            }
        }
    };

    const handleOpenManualWa = (idx: number) => {
        const entry = items[idx];
        if (!entry || !entry.phone) {
            onToast('Nomor WhatsApp wali belum diisi atau tidak valid.', 'error');
            return;
        }
        const ok = openWhatsappChat(entry.phone, entry.message);
        if (!ok) {
            onToast('Nomor telepon/WhatsApp wali tidak valid.', 'error');
            return;
        }
        setItems((prev) => prev.map((item, i) => (i === idx ? { ...item, sent: true } : item)));
    };

    return (
        <div className="fixed inset-0 bg-black/60 z-[90] flex justify-center items-center p-3 sm:p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col overflow-hidden my-auto border border-gray-100">
                <div className={`p-4 sm:p-5 border-b ${toneStyle.header} text-white flex justify-between items-center`}>
                    <div className="flex items-center gap-2.5">
                        <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center text-xl shrink-0">
                            <i className="bi bi-whatsapp"></i>
                        </div>
                        <div>
                            <h3 className="text-base font-bold">
                                {title}
                            </h3>
                            <p className={`text-xs ${toneStyle.subtitleText}`}>
                                {subtitle}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className={`p-1.5 rounded-lg transition-colors ${toneStyle.closeBtn}`}
                    >
                        <i className="bi bi-x-lg text-lg"></i>
                    </button>
                </div>

                <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
                    {items.length > 1 && (
                        <div className="space-y-1.5">
                            <label className="block font-bold text-slate-700">
                                Pilih Penerima ({items.length} Santri)
                            </label>
                            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                                {items.map((entry, idx) => (
                                    <button
                                        key={entry.pendaftar.id}
                                        type="button"
                                        onClick={() => setActiveIdx(idx)}
                                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 transition ${
                                            idx === activeIdx
                                                ? toneStyle.activeChip
                                                : entry.sent
                                                  ? toneStyle.sentChip
                                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                        }`}
                                    >
                                        {entry.sent && <i className="bi bi-check2-all"></i>}
                                        <span>{entry.pendaftar.namaLengkap}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <div className="font-bold text-slate-900">{currentItem.pendaftar.namaLengkap}</div>
                            <div className="text-[11px] text-slate-600">
                                Tujuan: {getPendaftarWaliName(currentItem.pendaftar)} •{' '}
                                <span className="font-mono font-semibold">
                                    {currentItem.phone || 'Nomor WA belum diisi'}
                                </span>
                            </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${toneStyle.badge}`}>
                            {currentItem.statusLabel}
                        </span>
                    </div>

                    <div>
                        <label className="block font-bold text-slate-700 mb-1">
                            Edit Pesan Final Sebelum Dikirim
                        </label>
                        <textarea
                            rows={12}
                            value={currentItem.message}
                            onChange={(e) => {
                                const nextMsg = e.target.value;
                                setItems((prev) =>
                                    prev.map((item, i) =>
                                        i === activeIdx ? { ...item, message: nextMsg } : item
                                    )
                                );
                            }}
                            className={`w-full border border-slate-300 rounded-xl p-3 text-xs font-mono text-slate-900 focus:ring-2 outline-none ${toneStyle.textareaFocus}`}
                        />
                    </div>
                </div>

                <div className="p-4 border-t bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                    <button
                        type="button"
                        onClick={() => void handleCopyWaText(currentItem.message)}
                        className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold border border-slate-300 flex items-center gap-1.5"
                    >
                        <i className="bi bi-clipboard"></i> Salin Pesan
                    </button>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold border border-slate-300"
                        >
                            Selesai / Tutup
                        </button>
                        <button
                            type="button"
                            disabled={!currentItem.phone}
                            onClick={() => handleOpenManualWa(activeIdx)}
                            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                        >
                            <i className="bi bi-whatsapp"></i>
                            {currentItem.sent ? 'Buka WhatsApp Lagi' : 'Buka WhatsApp'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};
