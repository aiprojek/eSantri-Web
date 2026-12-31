import React, { useEffect, useRef, useState } from 'react';
import { Pendaftar, PondokSettings } from '../../../types';
import { useAppContext } from '../../../AppContext';
import {
    DECISION_WA_PLACEHOLDERS,
    DEFAULT_PSB_CADANGAN_WA_TEMPLATE,
    DEFAULT_PSB_DITOLAK_WA_TEMPLATE,
    generatePsbDecisionMessage,
    getPendaftarPhone,
    getPendaftarWaliName,
    getPsbRegistrationNumber,
} from '../utils/psbUtils';
import { stripPsbWaFooter } from '../utils/psbExamCardUtils';

export interface PsbDecisionWaOption {
    enabled: boolean;
    catatan?: string;
    template?: string;
}

interface PsbStatusDecisionModalProps {
    isOpen: boolean;
    status: 'Cadangan' | 'Ditolak';
    items: Pendaftar[];
    isBulk: boolean;
    settings: PondokSettings;
    onClose: () => void;
    onConfirmed: (
        status: 'Cadangan' | 'Ditolak',
        items: Pendaftar[],
        waOption: PsbDecisionWaOption
    ) => Promise<void>;
}

export const PsbStatusDecisionModal: React.FC<PsbStatusDecisionModalProps> = ({
    isOpen,
    status,
    items,
    isBulk,
    settings,
    onClose,
    onConfirmed,
}) => {
    const { showToast, onUpdateSettings } = useAppContext();
    const isCadangan = status === 'Cadangan';
    const defaultTemplate = isCadangan
        ? DEFAULT_PSB_CADANGAN_WA_TEMPLATE
        : DEFAULT_PSB_DITOLAK_WA_TEMPLATE;
    const savedTemplate = isCadangan
        ? settings.psbConfig?.cadanganWaTemplateDefault
        : settings.psbConfig?.ditolakWaTemplateDefault;

    const [sendWa, setSendWa] = useState<boolean>(true);
    const [catatanWa, setCatatanWa] = useState<string>('');
    const [waTemplate, setWaTemplate] = useState<string>(savedTemplate || defaultTemplate);
    const [showWaTemplateEditor, setShowWaTemplateEditor] = useState<boolean>(false);
    const [isSavingWaDefault, setIsSavingWaDefault] = useState<boolean>(false);
    const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

    const wasOpenRef = useRef<boolean>(false);
    const prevStatusRef = useRef<'Cadangan' | 'Ditolak'>(status);

    useEffect(() => {
        if (!isOpen) {
            wasOpenRef.current = false;
            return;
        }
        const shouldReset = !wasOpenRef.current || prevStatusRef.current !== status;
        wasOpenRef.current = true;
        prevStatusRef.current = status;
        if (!shouldReset) return;
        const nextDefault =
            status === 'Cadangan'
                ? settings.psbConfig?.cadanganWaTemplateDefault || DEFAULT_PSB_CADANGAN_WA_TEMPLATE
                : settings.psbConfig?.ditolakWaTemplateDefault || DEFAULT_PSB_DITOLAK_WA_TEMPLATE;
        setSendWa(true);
        setCatatanWa('');
        setWaTemplate(nextDefault);
        setShowWaTemplateEditor(false);
        setIsSubmitting(false);
    }, [isOpen, status, settings.psbConfig?.cadanganWaTemplateDefault, settings.psbConfig?.ditolakWaTemplateDefault]);

    if (!isOpen || items.length === 0) return null;

    const firstPendaftar = items[0];
    const jenjang = settings.jenjang.find((j) => j.id === firstPendaftar.jenjangId)?.nama || '-';
    const noReg = getPsbRegistrationNumber(firstPendaftar, jenjang);
    const waliName = getPendaftarWaliName(firstPendaftar);
    const waliPhone = getPendaftarPhone(firstPendaftar);

    const buildWaMessageFor = (p: Pendaftar) =>
        generatePsbDecisionMessage(p, settings, status, {
            catatan: catatanWa,
            tahunAjaran: p.tahunAjaran || settings.psbConfig?.tahunAjaranAktif,
            customTemplate: stripPsbWaFooter(waTemplate) || defaultTemplate,
        });

    const handleSaveWaTemplateDefault = async () => {
        setIsSavingWaDefault(true);
        try {
            const clean = stripPsbWaFooter(waTemplate) || defaultTemplate;
            await onUpdateSettings({
                ...settings,
                psbConfig: {
                    ...settings.psbConfig,
                    ...(isCadangan
                        ? { cadanganWaTemplateDefault: clean }
                        : { ditolakWaTemplateDefault: clean }),
                },
            });
            showToast(
                `Template pesan WA status ${status} disimpan sebagai default.`,
                'success'
            );
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan template default WA.', 'error');
        } finally {
            setIsSavingWaDefault(false);
        }
    };

    const handleSubmit = async () => {
        setIsSubmitting(true);
        try {
            await onConfirmed(status, items, {
                enabled: sendWa,
                catatan: catatanWa.trim(),
                template: stripPsbWaFooter(waTemplate) || defaultTemplate,
            });
            onClose();
        } catch (err: any) {
            showToast(err?.message || 'Gagal mengubah status pendaftar.', 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/60 z-[80] flex justify-center items-center p-3 sm:p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col overflow-hidden my-auto border border-gray-100">
                <div
                    className={`p-4 sm:p-5 border-b text-white flex justify-between items-center ${
                        isCadangan ? 'bg-amber-600' : 'bg-rose-700'
                    }`}
                >
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center text-xl shrink-0">
                            <i
                                className={`bi ${
                                    isCadangan ? 'bi-hourglass-split' : 'bi-x-circle-fill'
                                }`}
                            ></i>
                        </div>
                        <div>
                            <h3 className="text-base sm:text-lg font-bold">
                                {isBulk
                                    ? `Ubah Status Massal ke ${status} (${items.length} Calon Santri)`
                                    : `Konfirmasi Status ${status}`}
                            </h3>
                            <p
                                className={`text-xs ${
                                    isCadangan ? 'text-amber-100' : 'text-rose-100'
                                }`}
                            >
                                Simpan perubahan status dan siapkan konfirmasi pesan WhatsApp ke wali santri
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className={`p-1.5 rounded-lg transition-colors ${
                            isCadangan
                                ? 'text-amber-100 hover:text-white hover:bg-amber-500'
                                : 'text-rose-100 hover:text-white hover:bg-rose-600'
                        }`}
                    >
                        <i className="bi bi-x-lg text-lg"></i>
                    </button>
                </div>

                <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
                    {isBulk ? (
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs">
                            <div className="flex items-center justify-between mb-2">
                                <span className="font-bold text-slate-700 flex items-center gap-1.5">
                                    <i
                                        className={`bi bi-people-fill ${
                                            isCadangan ? 'text-amber-600' : 'text-rose-600'
                                        }`}
                                    ></i>
                                    Daftar Calon Santri ({items.length} Orang):
                                </span>
                                <span
                                    className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                                        isCadangan
                                            ? 'bg-amber-100 text-amber-800'
                                            : 'bg-rose-100 text-rose-800'
                                    }`}
                                >
                                    Status: {status}
                                </span>
                            </div>
                            <div className="max-h-28 overflow-y-auto divide-y divide-slate-200/70 bg-white rounded-lg border border-slate-200 px-3 py-1">
                                {items.map((p, i) => {
                                    const jNama =
                                        settings.jenjang.find((j) => j.id === p.jenjangId)?.nama || '-';
                                    const reg = p.nomorRegistrasi || getPsbRegistrationNumber(p, jNama);
                                    return (
                                        <div
                                            key={p.id}
                                            className="py-1.5 flex items-center justify-between gap-2"
                                        >
                                            <div className="truncate font-semibold text-slate-800">
                                                {i + 1}. {p.namaLengkap}
                                                <span className="ml-2 font-mono text-[10px] text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200">
                                                    {reg}
                                                </span>
                                            </div>
                                            <span className="text-[11px] text-slate-500 shrink-0">
                                                {jNama}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ) : (
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1 text-xs">
                            <div className="flex justify-between items-center mb-1 pb-1 border-b border-slate-200">
                                <span className="font-semibold text-slate-500">No. Registrasi</span>
                                <span className="font-mono font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                                    {noReg}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-slate-500">Nama Lengkap:</span>
                                <span className="font-bold text-slate-900">
                                    {firstPendaftar.namaLengkap}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-slate-500">Jenjang / Jalur:</span>
                                <span className="font-semibold text-slate-800">
                                    {jenjang} ({firstPendaftar.jalurPendaftaran || 'Reguler'})
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-slate-500">Wali / No. HP:</span>
                                <span className="text-slate-800">
                                    {waliName} ({waliPhone || '-'})
                                </span>
                            </div>
                        </div>
                    )}

                    <div
                        className={`border rounded-xl p-4 space-y-2.5 text-xs ${
                            isCadangan
                                ? 'border-amber-200 bg-amber-50/40'
                                : 'border-rose-200 bg-rose-50/40'
                        }`}
                    >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <label className="flex items-start gap-3 cursor-pointer select-none flex-1">
                                <input
                                    type="checkbox"
                                    checked={sendWa}
                                    onChange={(e) => setSendWa(e.target.checked)}
                                    className="mt-0.5 w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-gray-300"
                                />
                                <div>
                                    <span className="font-bold text-slate-800 flex items-center gap-1.5">
                                        <i className="bi bi-whatsapp text-emerald-600 text-sm"></i>
                                        Siapkan Pesan Pemberitahuan {status} via WhatsApp
                                    </span>
                                    <span className="text-[11px] text-slate-600 block">
                                        Tidak langsung membuka WhatsApp otomatis — setelah status disimpan, Anda dapat memeriksa, mengedit per santri, menyalin, atau mengirim manual.
                                    </span>
                                </div>
                            </label>
                            {sendWa && (
                                <button
                                    type="button"
                                    onClick={() => setShowWaTemplateEditor((v) => !v)}
                                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-[11px] font-bold flex items-center gap-1 shrink-0"
                                >
                                    <i
                                        className={`bi ${
                                            showWaTemplateEditor ? 'bi-chevron-up' : 'bi-pencil-square'
                                        }`}
                                    ></i>
                                    {showWaTemplateEditor ? 'Tutup Editor' : 'Edit Template'}
                                </button>
                            )}
                        </div>

                        {sendWa && (
                            <div className="pt-2 pl-7 space-y-2.5">
                                <div>
                                    <label className="block text-[11px] font-semibold text-gray-600 mb-0.5">
                                        Catatan Khusus / Alasan (Opsional):
                                    </label>
                                    <input
                                        type="text"
                                        value={catatanWa}
                                        onChange={(e) => setCatatanWa(e.target.value)}
                                        className="w-full bg-white border border-gray-300 rounded-lg p-1.5 text-xs"
                                        placeholder={
                                            isCadangan
                                                ? 'Mis. Informasi kuota tambahan diumumkan tanggal...'
                                                : 'Mis. Silakan mendaftar kembali pada gelombang berikutnya...'
                                        }
                                    />
                                </div>

                                {showWaTemplateEditor && (
                                    <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="font-bold text-slate-800 text-[11px]">
                                                Template Pesan WA Status {status}
                                            </span>
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => setWaTemplate(defaultTemplate)}
                                                    className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10.5px] font-semibold"
                                                >
                                                    Reset Default
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isSavingWaDefault}
                                                    onClick={() => void handleSaveWaTemplateDefault()}
                                                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-bold flex items-center gap-1 disabled:opacity-50"
                                                >
                                                    <i className="bi bi-bookmark-check-fill"></i>
                                                    Simpan Default WA
                                                </button>
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1">
                                            <span className="text-[10px] font-semibold text-slate-500 mr-1">
                                                Sisipkan variabel:
                                            </span>
                                            {DECISION_WA_PLACEHOLDERS.map((token) => (
                                                <button
                                                    key={token}
                                                    type="button"
                                                    onClick={() =>
                                                        setWaTemplate(
                                                            (prev) =>
                                                                `${prev}${
                                                                    prev &&
                                                                    !prev.endsWith('\n') &&
                                                                    !prev.endsWith(' ')
                                                                        ? ' '
                                                                        : ''
                                                                }${token}`
                                                        )
                                                    }
                                                    className="px-1.5 py-0.5 rounded bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 font-mono text-[10px]"
                                                >
                                                    {token}
                                                </button>
                                            ))}
                                        </div>
                                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                                            <div>
                                                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                                    Isi Template Pesan
                                                </label>
                                                <textarea
                                                    rows={8}
                                                    value={waTemplate}
                                                    onChange={(e) => setWaTemplate(e.target.value)}
                                                    className="w-full border border-slate-300 rounded-lg p-2 text-[11px] font-mono text-slate-900 focus:ring-1 focus:ring-emerald-500 outline-none block"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                                    Pratinjau Pesan ({firstPendaftar.namaLengkap})
                                                </label>
                                                <div className="w-full h-[148px] overflow-y-auto whitespace-pre-wrap break-words bg-slate-50 border border-slate-200 rounded-lg p-2 text-[11px] text-slate-800">
                                                    {buildWaMessageFor(firstPendaftar)}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                <div className="p-4 border-t bg-gray-50 flex justify-end gap-2.5">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isSubmitting}
                        className="px-4 py-2 bg-white hover:bg-gray-100 text-gray-700 rounded-xl text-xs font-semibold border border-gray-300 transition-colors"
                    >
                        Batal
                    </button>
                    <button
                        type="button"
                        onClick={() => void handleSubmit()}
                        disabled={isSubmitting}
                        className={`px-5 py-2 text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-2 shadow-xs disabled:opacity-50 ${
                            isCadangan
                                ? 'bg-amber-600 hover:bg-amber-700'
                                : 'bg-rose-600 hover:bg-rose-700'
                        }`}
                    >
                        {isSubmitting ? (
                            <>
                                <i className="bi bi-arrow-repeat animate-spin"></i>
                                Memproses...
                            </>
                        ) : (
                            <>
                                <i className="bi bi-check2-circle text-base"></i>
                                {isBulk
                                    ? `Simpan ${items.length} ke ${status}`
                                    : `Simpan Status ${status}`}
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
};
