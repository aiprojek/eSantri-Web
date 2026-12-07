import React, { useState } from 'react';
import { ROLE_ENFORCEMENT_ACTIVE } from '../../../services/firebasePairingRuntime';
import { isPairingCodeV2 } from '../../../utils/pairingCodeCodec';

interface CloudPairingModalsProps {
    generatedCode: string;
    generatedCodeMode: 'session' | 'invite';
    generatedProvider?: string;
    generatedInviteRole?: string;
    generatedInviteLabel?: string;
    generatedPassphrase?: string;
    pairingStep: string;
    onClosePairingModal: () => void;
    onCopyCode: () => void;
    onFinishPairing: () => void;
}

export const CloudPairingModals: React.FC<CloudPairingModalsProps> = ({
    generatedCode,
    generatedCodeMode,
    generatedProvider,
    generatedInviteRole,
    generatedInviteLabel,
    generatedPassphrase,
    pairingStep,
    onClosePairingModal,
    onCopyCode,
    onFinishPairing,
}) => {
    const isV2 = isPairingCodeV2(generatedCode);
    const [copiedPass, setCopiedPass] = useState(false);

    const handleCopyPassphrase = () => {
        if (!generatedPassphrase) return;
        navigator.clipboard.writeText(generatedPassphrase);
        setCopiedPass(true);
        setTimeout(() => setCopiedPass(false), 2000);
    };

    return (
        <>
            {generatedCode && (
                <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4 backdrop-blur-xs">
                    <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-5 sm:p-6 border border-slate-200">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                                <i className="bi bi-qr-code text-teal-600"></i>
                                {generatedCodeMode === 'invite'
                                    ? generatedProvider === 'supabase'
                                        ? 'Kode Pairing Undangan Supabase'
                                        : 'Kode Pairing Firebase'
                                    : generatedProvider === 'cloudflare_d1'
                                        ? 'Kode Pairing Anggota D1'
                                        : 'Kode Pairing Sesi Cloud'}
                            </h3>
                            {isV2 ? (
                                <span className="text-[10px] uppercase tracking-wider font-extrabold px-2 py-0.5 rounded-full bg-teal-100 text-teal-800">
                                    Format v2 (Terenkripsi)
                                </span>
                            ) : (
                                <span className="text-[10px] uppercase tracking-wider font-extrabold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                    Format v1
                                </span>
                            )}
                        </div>

                        <p className="text-xs text-slate-600 mb-4 leading-relaxed">
                            {generatedCodeMode === 'invite'
                                ? generatedProvider === 'supabase'
                                    ? `Berikan kode dan passphrase ini kepada anggota${generatedInviteLabel ? ` (${generatedInviteLabel})` : ''} (role: ${generatedInviteRole || 'staff'}). Kode berisi undangan sekali pakai (maks. 24 jam) — penerima wajib login akun Supabase sendiri dan sesi admin tidak dibagikan.`
                                    : `Berikan kode ini kepada Staff. Kode ini adalah undangan sementara sekali pakai (role: ${generatedInviteRole || 'admin'}${!ROLE_ENFORCEMENT_ACTIVE && generatedInviteRole && generatedInviteRole !== 'admin' ? ' — belum membatasi akses' : ''}) agar staff bisa bergabung ke tenant Firebase Anda.`
                                : generatedProvider === 'cloudflare_d1'
                                    ? `Berikan kode dan passphrase ini kepada perangkat anggota${generatedInviteLabel ? ` (${generatedInviteLabel})` : ''}${generatedInviteRole ? ` dengan role ${generatedInviteRole}` : ''}. Owner Key tidak disertakan dalam kode ini.`
                                    : 'Berikan kode dan passphrase ini kepada Staff untuk menyinkronkan data antarperangkat secara aman.'}
                        </p>

                        <div className="space-y-3">
                            <div>
                                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                                    1. Kode Pairing:
                                </label>
                                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 relative group">
                                    <code className="text-xs font-mono break-all text-slate-800 block pr-8 max-h-24 overflow-y-auto">
                                        {generatedCode}
                                    </code>
                                    <button
                                        onClick={onCopyCode}
                                        className="absolute top-2.5 right-2.5 bg-white border border-slate-300 shadow-xs p-1.5 rounded-lg text-slate-600 hover:text-teal-600 hover:border-teal-400 transition-colors"
                                        title="Salin Kode"
                                    >
                                        <i className="bi bi-clipboard"></i>
                                    </button>
                                </div>
                            </div>

                            {generatedPassphrase && (
                                <div>
                                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                                        2. Passphrase Pelindung (Wajib dimasukkan oleh Staff):
                                    </label>
                                    <div className="bg-amber-50/80 p-3 rounded-xl border border-amber-200 flex items-center justify-between">
                                        <code className="text-sm font-mono font-bold tracking-wider text-amber-950">
                                            {generatedPassphrase}
                                        </code>
                                        <button
                                            type="button"
                                            onClick={handleCopyPassphrase}
                                            className="px-2.5 py-1 bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 shadow-xs"
                                        >
                                            <i className={`bi ${copiedPass ? 'bi-check-lg text-green-600' : 'bi-clipboard'}`}></i>
                                            {copiedPass ? 'Tersalin' : 'Salin'}
                                        </button>
                                    </div>
                                    <p className="text-[11px] text-slate-500 mt-1 italic">
                                        * Tips Keamanan: Kirimkan passphrase ini lewat saluran terpisah dari Kode Pairing (misal: SMS, telepon, atau langsung).
                                    </p>
                                </div>
                            )}
                        </div>

                        <div className="mt-4 p-3 bg-red-50 text-red-700 text-xs rounded-xl border border-red-200">
                            <strong>PERHATIAN:</strong> Kode pairing ini memberikan akses sinkronisasi cloud. Hapus riwayat chat setelah perangkat staff berhasil terhubung.
                        </div>

                        <div className="mt-5 flex justify-end">
                            <button
                                onClick={onClosePairingModal}
                                className="px-5 py-2 bg-slate-200 hover:bg-slate-300 rounded-xl text-xs font-bold text-slate-700 transition-colors"
                            >
                                Tutup
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {pairingStep === 'success' && (
                <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-[100] p-4 backdrop-blur-xs">
                    <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 sm:p-8 text-center animate-fade-in-down border-t-4 border-green-500">
                        <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4 text-green-600">
                            <i className="bi bi-cloud-check-fill text-4xl"></i>
                        </div>
                        <h3 className="text-xl font-bold text-slate-800 mb-2">Koneksi Berhasil!</h3>
                        <p className="text-xs text-slate-600 mb-6 leading-relaxed">
                            Koneksi cloud berhasil divalidasi dan sinkronisasi siap digunakan.
                        </p>
                        <button
                            onClick={onFinishPairing}
                            className="w-full py-3 bg-green-600 hover:bg-green-700 text-white rounded-xl text-xs font-bold shadow-md transition-colors"
                        >
                            Mulai Sekarang
                        </button>
                    </div>
                </div>
            )}
        </>
    );
};
