import React, { useState, useEffect, useMemo } from 'react';
import { Pendaftar, PondokSettings } from '../../../types';
import { useAppContext } from '../../../AppContext';
import {
    BERKAS_UNSUPPORTED_BACKEND_LABEL,
    canAccessSantriBerkas,
    isAttachmentBackendOfflineSupported,
} from '../../../services/santriBerkasService';
import {
    getPsbRegistrationNumber,
    openWhatsappChat,
    generatePsbAcceptanceMessage,
    healPendaftarRecord,
    getPendaftarPhone,
    getPendaftarWaliName,
    getTodayIsoDateLocal,
    DEFAULT_PSB_ACCEPTANCE_WA_TEMPLATE,
    ACCEPTANCE_WA_PLACEHOLDERS,
} from '../utils/psbUtils';
import { stripPsbWaFooter } from '../utils/psbExamCardUtils';
import {
    AcademicYearHijriOverride,
    deriveHijriAcademicYearRaw,
    getAcademicYearsFromSettings,
    getDefaultAcademicYear,
    getNextAcademicYearLabel,
    normalizeAcademicYearLabel,
} from '../../../utils/academicYear';
import { DateInput } from '../../common/DateInput';

export type PsbPlacementMode = 'daftar_tunggu' | 'aktif_kelas';

export interface PsbPlacementOption {
    jenjangId: number;
    kelasId: number;
    rombelId: number;
    jenisSantri: 'Mondok - Baru' | 'Mondok - Lama' | 'Laju - Baru' | 'Laju - Lama';
    tahunAjaranMasuk: string;
    placementMode: PsbPlacementMode;
    deferNis?: boolean;
    newAcademicYearHijri?: AcademicYearHijriOverride;
    perPendaftar?: Record<number, { jenjangId: number; kelasId: number; rombelId: number }>;
}

export interface PsbBillingOption {
    createBilling: boolean;
    biayaId: number;
    nominal: number;
    deskripsi: string;
    jatuhTempo?: string;
}

export interface PsbAttachmentOption {
    saveAttachments: boolean;
    simpanAsliTanpaKompresi: boolean;
}

interface PsbAcceptanceModalProps {
    isOpen: boolean;
    onClose: () => void;
    pendaftar?: Pendaftar | null;
    pendaftarList?: Pendaftar[];
    settings: PondokSettings;
    onConfirmed: (
        pendaftarOrList: Pendaftar | Pendaftar[],
        billingOption?: PsbBillingOption,
        placementOption?: PsbPlacementOption,
        attachmentOption?: PsbAttachmentOption
    ) => Promise<'migrated' | 'duplicate' | 'needs_confirmation' | void>;
}

export const PsbAcceptanceModal: React.FC<PsbAcceptanceModalProps> = ({
    isOpen,
    onClose,
    pendaftar: rawPendaftar,
    pendaftarList: rawPendaftarList,
    settings,
    onConfirmed,
}) => {
    const { currentUser, onUpdateSettings, showToast } = useAppContext();
    const canManageBerkas = canAccessSantriBerkas(currentUser);
    const backendSupport = useMemo(() => isAttachmentBackendOfflineSupported(settings), [settings]);

    const items = useMemo(() => {
        const list =
            rawPendaftarList && rawPendaftarList.length > 0
                ? rawPendaftarList
                : rawPendaftar
                  ? [rawPendaftar]
                  : [];
        return list.map((p) => healPendaftarRecord(p, settings));
    }, [rawPendaftar, rawPendaftarList, settings]);

    const firstPendaftar = items[0] || null;
    const isBulk = items.length > 1;

    const waliPhone = getPendaftarPhone(firstPendaftar);
    const waliName = getPendaftarWaliName(firstPendaftar);

    const existingAcademicYears = useMemo(() => getAcademicYearsFromSettings(settings), [settings]);
    const pondokActiveYear = useMemo(
        () => normalizeAcademicYearLabel(getDefaultAcademicYear(settings)),
        [settings]
    );
    const psbConfiguredYear = useMemo(
        () =>
            normalizeAcademicYearLabel(
                firstPendaftar?.tahunAjaran || settings.psbConfig?.tahunAjaranAktif || pondokActiveYear
            ),
        [firstPendaftar?.tahunAjaran, settings.psbConfig?.tahunAjaranAktif, pondokActiveYear]
    );

    const academicYearOptions = useMemo(() => {
        const set = new Set<string>();
        existingAcademicYears.forEach((y) => {
            const norm = normalizeAcademicYearLabel(y.labelMasehi);
            if (norm) set.add(norm);
        });
        if (pondokActiveYear) set.add(pondokActiveYear);
        if (psbConfiguredYear) set.add(psbConfiguredYear);
        const nextFromActive = getNextAcademicYearLabel(pondokActiveYear);
        if (nextFromActive) set.add(nextFromActive);
        return Array.from(set).sort((a, b) => b.localeCompare(a));
    }, [existingAcademicYears, pondokActiveYear, psbConfiguredYear]);

    const [selectedTahunAjaran, setSelectedTahunAjaran] = useState<string>(psbConfiguredYear);
    const [customTahunMode, setCustomTahunMode] = useState<boolean>(false);
    const [placementMode, setPlacementMode] = useState<PsbPlacementMode>('daftar_tunggu');
    const [selectedJenjangId, setSelectedJenjangId] = useState<number>(0);
    const [selectedKelasId, setSelectedKelasId] = useState<number>(0);
    const [selectedRombelId, setSelectedRombelId] = useState<number>(0);
    const [jenisSantri, setJenisSantri] = useState<'Mondok - Baru' | 'Mondok - Lama' | 'Laju - Baru' | 'Laju - Lama'>(
        'Mondok - Baru'
    );
    const [perPendaftarPlacement, setPerPendaftarPlacement] = useState<
        Record<number, { jenjangId: number; kelasId: number; rombelId: number }>
    >({});

    const [createBilling, setCreateBilling] = useState<boolean>(true);
    const [selectedBiayaId, setSelectedBiayaId] = useState<number>(0);
    const [nominal, setNominal] = useState<number>(0);
    const [deskripsi, setDeskripsi] = useState<string>('');
    const [batasDaftarUlang, setBatasDaftarUlang] = useState<string>('');

    const [saveAttachments, setSaveAttachments] = useState<boolean>(canManageBerkas && backendSupport.supported);
    const [simpanAsliTanpaKompresi, setSimpanAsliTanpaKompresi] = useState<boolean>(false);

    const [sendWa, setSendWa] = useState<boolean>(true);
    const [showWaTemplateEditor, setShowWaTemplateEditor] = useState<boolean>(false);
    const [waTemplate, setWaTemplate] = useState<string>(() => {
        const saved = stripPsbWaFooter(settings.psbConfig?.acceptanceWaTemplateDefault);
        return saved || DEFAULT_PSB_ACCEPTANCE_WA_TEMPLATE;
    });
    const [rekeningTujuan, setRekeningTujuan] = useState<string>('');
    const [catatanWa, setCatatanWa] = useState<string>('');
    const [isSavingWaDefault, setIsSavingWaDefault] = useState<boolean>(false);

    const [waReadyQueue, setWaReadyQueue] = useState<
        Array<{ pendaftar: Pendaftar; phone: string; message: string; sent: boolean }>
    | null>(null);
    const [activeWaIdx, setActiveWaIdx] = useState<number>(0);

    const [deferNis, setDeferNis] = useState<boolean>(true);
    const [newTaHijriEnabled, setNewTaHijriEnabled] = useState<boolean>(false);
    const [newTaLabelHijriah, setNewTaLabelHijriah] = useState<string>('');
    const [newTaHijriStartMonth, setNewTaHijriStartMonth] = useState<number>(1);
    const [newTaHijriStartYear, setNewTaHijriStartYear] = useState<number>(1448);
    const [newTaHijriEndMonth, setNewTaHijriEndMonth] = useState<number>(12);
    const [newTaHijriEndYear, setNewTaHijriEndYear] = useState<number>(1449);

    const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

    const normalizedSelectedTa = normalizeAcademicYearLabel(selectedTahunAjaran) || pondokActiveYear;
    const matchedAcademicYear = useMemo(
        () =>
            existingAcademicYears.find(
                (y) => normalizeAcademicYearLabel(y.labelMasehi) === normalizedSelectedTa
            ),
        [existingAcademicYears, normalizedSelectedTa]
    );
    const isSelectedTaNew = Boolean(normalizedSelectedTa && !matchedAcademicYear);

    const hijriahMonths = [
        'Muharram', 'Safar', 'Rabiul Awal', 'Rabiul Akhir', 'Jumadil Awal', 'Jumadil Akhir',
        'Rajab', "Sya'ban", 'Ramadhan', 'Syawwal', "Dzulqa'dah", 'Dzulhijjah',
    ];

    useEffect(() => {
        if (!isOpen || !isSelectedTaNew) return;
        const pair = normalizedSelectedTa.match(/^(\d{4})\/(\d{4})$/);
        const startY = pair ? Number(pair[1]) : new Date().getFullYear();
        const endY = pair ? Number(pair[2]) : startY + 1;
        const derived = deriveHijriAcademicYearRaw(startY, endY, 7, 6, settings.hijriAdjustment || 0);
        const activeCfg = existingAcademicYears.find((y) => y.isActive);
        setNewTaHijriEnabled(Boolean(activeCfg?.hijriEnabled));
        setNewTaLabelHijriah(derived.raw);
        setNewTaHijriStartMonth(1);
        setNewTaHijriStartYear(derived.startHijri);
        setNewTaHijriEndMonth(12);
        setNewTaHijriEndYear(derived.endHijri);
    }, [isOpen, isSelectedTaNew, normalizedSelectedTa, settings.hijriAdjustment, existingAcademicYears]);

    const availableKelas = useMemo(() => {
        if (!selectedJenjangId) return [];
        return settings.kelas.filter((k) => k.jenjangId === selectedJenjangId);
    }, [settings.kelas, selectedJenjangId]);

    const availableRombel = useMemo(() => {
        if (!selectedKelasId) return [];
        return settings.rombel.filter((r) => r.kelasId === selectedKelasId);
    }, [settings.rombel, selectedKelasId]);

    const enrollmentFees = useMemo(() => {
        if (!settings.biaya) return [];
        return settings.biaya.filter(
            (b) => !selectedJenjangId || !b.jenjangId || b.jenjangId === selectedJenjangId
        );
    }, [settings.biaya, selectedJenjangId]);

    const getDefaultPlacementForJenjang = (jId: number) => {
        const validJenjangId = jId || settings.jenjang[0]?.id || 0;
        const firstKelas = settings.kelas.find((k) => k.jenjangId === validJenjangId);
        const firstKelasId = firstKelas?.id || 0;
        const firstRombel = firstKelasId ? settings.rombel.find((r) => r.kelasId === firstKelasId) : undefined;
        return {
            jenjangId: validJenjangId,
            kelasId: firstKelasId,
            rombelId: firstRombel?.id || 0,
        };
    };

    useEffect(() => {
        if (!isOpen || !firstPendaftar) return;

        const targetTa = normalizeAcademicYearLabel(
            firstPendaftar.tahunAjaran || settings.psbConfig?.tahunAjaranAktif || pondokActiveYear
        );
        setSelectedTahunAjaran(targetTa);
        setCustomTahunMode(false);
        const nextMode: PsbPlacementMode =
            targetTa && pondokActiveYear && targetTa !== pondokActiveYear ? 'daftar_tunggu' : 'aktif_kelas';
        setPlacementMode(nextMode);
        setDeferNis(nextMode === 'daftar_tunggu');

        const defaultPlace = getDefaultPlacementForJenjang(firstPendaftar.jenjangId);
        setSelectedJenjangId(defaultPlace.jenjangId);
        setSelectedKelasId(defaultPlace.kelasId);
        setSelectedRombelId(defaultPlace.rombelId);
        setJenisSantri((firstPendaftar as any).jenisSantri || 'Mondok - Baru');

        const initialMap: Record<number, { jenjangId: number; kelasId: number; rombelId: number }> = {};
        items.forEach((p) => {
            initialMap[p.id] = getDefaultPlacementForJenjang(p.jenjangId);
        });
        setPerPendaftarPlacement(initialMap);

        const feesForJenjang = (settings.biaya || []).filter(
            (b) => !defaultPlace.jenjangId || !b.jenjangId || b.jenjangId === defaultPlace.jenjangId
        );
        const match =
            feesForJenjang.find(
                (b) =>
                    b.nama.toLowerCase().includes('pangkal') ||
                    b.nama.toLowerCase().includes('daftar') ||
                    b.nama.toLowerCase().includes('masuk') ||
                    b.jenis === 'Sekali Bayar'
            ) || feesForJenjang[0];

        if (match) {
            setSelectedBiayaId(match.id);
            setNominal(match.nominal);
            setDeskripsi(
                isBulk
                    ? `Daftar Ulang Santri Baru (${match.nama})`
                    : `Daftar Ulang Santri Baru (${match.nama}) - ${firstPendaftar.namaLengkap}`
            );
        } else {
            setSelectedBiayaId(0);
            setNominal(1500000);
            setDeskripsi(
                isBulk ? 'Daftar Ulang Santri Baru' : `Daftar Ulang Santri Baru - ${firstPendaftar.namaLengkap}`
            );
        }

        const d = new Date();
        d.setDate(d.getDate() + 14);
        setBatasDaftarUlang(getTodayIsoDateLocal(d));

        setRekeningTujuan(
            settings.telepon
                ? `Hubungi Bendahara / POSKO (${settings.telepon})`
                : 'Rekening Resmi Pesantren'
        );
        setCatatanWa('');
        const savedTpl = stripPsbWaFooter(settings.psbConfig?.acceptanceWaTemplateDefault);
        setWaTemplate(savedTpl || DEFAULT_PSB_ACCEPTANCE_WA_TEMPLATE);
        setShowWaTemplateEditor(false);
        setCreateBilling(true);
        setSendWa(isBulk ? items.some((p) => Boolean(getPendaftarPhone(p))) : Boolean(waliPhone));
        setSaveAttachments(canManageBerkas && backendSupport.supported);
        setSimpanAsliTanpaKompresi(false);
        setWaReadyQueue(null);
        setActiveWaIdx(0);
    }, [isOpen, firstPendaftar?.id, isBulk, canManageBerkas, backendSupport.supported]);

    const hasMixedJenjang = useMemo(() => {
        if (!isBulk) return false;
        const distinct = new Set(items.map((p) => p.jenjangId).filter(Boolean));
        return distinct.size > 1;
    }, [items, isBulk]);

    const getPlacementSummaryLabel = (p: Pendaftar) => {
        if (placementMode === 'daftar_tunggu') {
            return `Daftar Tunggu Santri Baru (TA ${normalizedSelectedTa})`;
        }
        const entry = perPendaftarPlacement[p.id] || {
            jenjangId: selectedJenjangId,
            kelasId: selectedKelasId,
            rombelId: selectedRombelId,
        };
        const kelasNama = settings.kelas.find((k) => k.id === entry.kelasId)?.nama;
        const rombelNama = settings.rombel.find((r) => r.id === entry.rombelId)?.nama;
        if (kelasNama) {
            return `${kelasNama}${rombelNama ? ` (${rombelNama})` : ''} — TA ${normalizedSelectedTa}`;
        }
        return `Santri Aktif TA ${normalizedSelectedTa}`;
    };

    const buildWaMessageFor = (p: Pendaftar) =>
        generatePsbAcceptanceMessage(p, settings, {
            nominalDaftarUlang: createBilling ? nominal : undefined,
            batasWaktu: batasDaftarUlang,
            rekeningPembayaran: rekeningTujuan,
            catatan: catatanWa,
            tahunAjaran: normalizedSelectedTa,
            statusPenempatan: getPlacementSummaryLabel(p),
            customTemplate: stripPsbWaFooter(waTemplate) || DEFAULT_PSB_ACCEPTANCE_WA_TEMPLATE,
        });

    if (!isOpen || items.length === 0 || !firstPendaftar) return null;

    const handleJenjangChange = (newJenjangId: number) => {
        const defaults = getDefaultPlacementForJenjang(newJenjangId);
        setSelectedJenjangId(defaults.jenjangId);
        setSelectedKelasId(defaults.kelasId);
        setSelectedRombelId(defaults.rombelId);
        const nextMap: Record<number, { jenjangId: number; kelasId: number; rombelId: number }> = {};
        items.forEach((p) => {
            nextMap[p.id] = { ...defaults };
        });
        setPerPendaftarPlacement(nextMap);
    };

    const handleKelasChange = (newKelasId: number) => {
        setSelectedKelasId(newKelasId);
        const firstRombel = settings.rombel.find((r) => r.kelasId === newKelasId);
        const newRombelId = firstRombel?.id || 0;
        setSelectedRombelId(newRombelId);
        setPerPendaftarPlacement((prev) => {
            const next = { ...prev };
            items.forEach((p) => {
                const currentEntry = next[p.id] || getDefaultPlacementForJenjang(p.jenjangId);
                if (!hasMixedJenjang || currentEntry.jenjangId === selectedJenjangId) {
                    next[p.id] = {
                        jenjangId: selectedJenjangId,
                        kelasId: newKelasId,
                        rombelId: newRombelId,
                    };
                }
            });
            return next;
        });
    };

    const handleRombelChange = (newRombelId: number) => {
        setSelectedRombelId(newRombelId);
        setPerPendaftarPlacement((prev) => {
            const next = { ...prev };
            items.forEach((p) => {
                const currentEntry = next[p.id] || getDefaultPlacementForJenjang(p.jenjangId);
                if (!hasMixedJenjang || currentEntry.jenjangId === selectedJenjangId) {
                    next[p.id] = {
                        jenjangId: selectedJenjangId,
                        kelasId: selectedKelasId,
                        rombelId: newRombelId,
                    };
                }
            });
            return next;
        });
    };

    const jenjang = settings.jenjang.find((j) => j.id === selectedJenjangId)?.nama || '-';
    const noReg = firstPendaftar.nomorRegistrasi || getPsbRegistrationNumber(firstPendaftar, jenjang);

    const handleSelectBiaya = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const id = parseInt(e.target.value);
        setSelectedBiayaId(id);
        const item = settings.biaya.find((b) => b.id === id);
        if (item) {
            setNominal(item.nominal);
            setDeskripsi(
                isBulk
                    ? `Daftar Ulang Santri Baru (${item.nama})`
                    : `Daftar Ulang Santri Baru (${item.nama}) - ${firstPendaftar.namaLengkap}`
            );
        }
    };

    const handleSaveWaTemplateDefault = async () => {
        setIsSavingWaDefault(true);
        try {
            await onUpdateSettings({
                ...settings,
                psbConfig: {
                    ...settings.psbConfig,
                    acceptanceWaTemplateDefault:
                        stripPsbWaFooter(waTemplate) || DEFAULT_PSB_ACCEPTANCE_WA_TEMPLATE,
                },
            });
            showToast('Template pesan WA pengumuman diterima disimpan sebagai default.', 'success');
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan template default WA.', 'error');
        } finally {
            setIsSavingWaDefault(false);
        }
    };

    const handleCopyWaText = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            showToast('Pesan WhatsApp berhasil disalin.', 'success');
        } catch {
            showToast('Gagal menyalin otomatis. Silakan blok teks lalu tekan Ctrl+C.', 'error');
        }
    };

    const handleSubmit = async () => {
        setIsSubmitting(true);
        try {
            const placementOption: PsbPlacementOption = {
                jenjangId: selectedJenjangId,
                kelasId: placementMode === 'daftar_tunggu' ? 0 : selectedKelasId,
                rombelId: placementMode === 'daftar_tunggu' ? 0 : selectedRombelId,
                jenisSantri,
                tahunAjaranMasuk: normalizedSelectedTa,
                placementMode,
                deferNis,
                newAcademicYearHijri: isSelectedTaNew
                    ? {
                          hijriEnabled: newTaHijriEnabled,
                          labelHijriah: newTaHijriEnabled ? newTaLabelHijriah.trim() : '',
                          hijriStartMonth: newTaHijriStartMonth,
                          hijriStartYear: newTaHijriStartYear,
                          hijriEndMonth: newTaHijriEndMonth,
                          hijriEndYear: newTaHijriEndYear,
                      }
                    : undefined,
                perPendaftar:
                    placementMode === 'daftar_tunggu'
                        ? Object.fromEntries(
                              items.map((p) => [
                                  p.id,
                                  {
                                      jenjangId:
                                          perPendaftarPlacement[p.id]?.jenjangId ??
                                          selectedJenjangId ??
                                          p.jenjangId,
                                      kelasId: 0,
                                      rombelId: 0,
                                  },
                              ])
                          )
                        : perPendaftarPlacement,
            };

            const billingOption: PsbBillingOption = {
                createBilling,
                biayaId: selectedBiayaId,
                nominal,
                deskripsi:
                    deskripsi ||
                    (isBulk ? 'Daftar Ulang Santri Baru' : `Daftar Ulang - ${firstPendaftar.namaLengkap}`),
                jatuhTempo: batasDaftarUlang || undefined,
            };

            const attachmentOption: PsbAttachmentOption = {
                saveAttachments: canManageBerkas && backendSupport.supported && saveAttachments,
                simpanAsliTanpaKompresi,
            };

            const outcome = await onConfirmed(
                isBulk ? items : firstPendaftar,
                billingOption,
                placementOption,
                attachmentOption
            );

            if (outcome !== 'duplicate' && outcome !== 'needs_confirmation' && sendWa) {
                const queue = items.map((p) => ({
                    pendaftar: p,
                    phone: getPendaftarPhone(p),
                    message: buildWaMessageFor(p),
                    sent: false,
                }));
                setWaReadyQueue(queue);
                setActiveWaIdx(0);
                return;
            }

            onClose();
        } catch (error) {
            console.error('Failed to accept pendaftar', error);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleOpenManualWa = (idx: number) => {
        if (!waReadyQueue) return;
        const entry = waReadyQueue[idx];
        if (!entry || !entry.phone) {
            showToast('Nomor WhatsApp wali belum diisi atau tidak valid.', 'error');
            return;
        }
        const ok = openWhatsappChat(entry.phone, entry.message);
        if (!ok) {
            showToast('Nomor telepon/WhatsApp wali tidak valid.', 'error');
            return;
        }
        setWaReadyQueue((prev) =>
            prev ? prev.map((item, i) => (i === idx ? { ...item, sent: true } : item)) : prev
        );
    };

    if (waReadyQueue && waReadyQueue.length > 0) {
        const currentItem = waReadyQueue[activeWaIdx] || waReadyQueue[0];
        return (
            <div className="fixed inset-0 bg-black/60 z-[80] flex justify-center items-center p-3 sm:p-4 overflow-y-auto">
                <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col overflow-hidden my-auto border border-gray-100">
                    <div className="p-4 sm:p-5 border-b bg-emerald-700 text-white flex justify-between items-center">
                        <div className="flex items-center gap-2.5">
                            <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center text-xl shrink-0">
                                <i className="bi bi-whatsapp"></i>
                            </div>
                            <div>
                                <h3 className="text-base font-bold">
                                    Santri Berhasil Diterima — Siap Kirim WhatsApp
                                </h3>
                                <p className="text-xs text-emerald-100">
                                    Aplikasi tidak membuka WhatsApp otomatis. Periksa/edit pesan lalu klik kirim secara manual.
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            className="p-1.5 rounded-lg text-emerald-100 hover:text-white hover:bg-emerald-600 transition-colors"
                        >
                            <i className="bi bi-x-lg text-lg"></i>
                        </button>
                    </div>

                    <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
                        {waReadyQueue.length > 1 && (
                            <div className="space-y-1.5">
                                <label className="block font-bold text-slate-700">
                                    Pilih Penerima ({waReadyQueue.length} Santri)
                                </label>
                                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                                    {waReadyQueue.map((entry, idx) => (
                                        <button
                                            key={entry.pendaftar.id}
                                            type="button"
                                            onClick={() => setActiveWaIdx(idx)}
                                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 transition ${
                                                idx === activeWaIdx
                                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                                    : entry.sent
                                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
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
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                                {placementMode === 'daftar_tunggu'
                                    ? `Daftar Tunggu TA ${normalizedSelectedTa}`
                                    : `Aktif TA ${normalizedSelectedTa}`}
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
                                    setWaReadyQueue((prev) =>
                                        prev
                                            ? prev.map((item, i) =>
                                                  i === activeWaIdx ? { ...item, message: nextMsg } : item
                                              )
                                            : prev
                                    );
                                }}
                                className="w-full border border-slate-300 rounded-xl p-3 text-xs font-mono text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-none"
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
                                onClick={() => handleOpenManualWa(activeWaIdx)}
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
    }

    return (
        <div className="fixed inset-0 bg-black/60 z-[80] flex justify-center items-center p-3 sm:p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col overflow-hidden my-auto border border-gray-100 animate-in fade-in zoom-in duration-150">
                <div className="p-4 sm:p-5 border-b bg-green-700 text-white flex justify-between items-center">
                    <div className="flex items-center gap-2.5">
                        <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center text-xl font-bold shrink-0">
                            <i className="bi bi-person-check-fill"></i>
                        </div>
                        <div>
                            <h3 className="text-base sm:text-lg font-bold">
                                {isBulk
                                    ? `Terima & Migrasi Massal (${items.length} Calon Santri)`
                                    : 'Konfirmasi Penerimaan Santri Baru'}
                            </h3>
                            <p className="text-xs text-green-100">
                                Atur tahun ajaran masuk, tujuan Daftar Tunggu atau Kelas Aktif, dan template pesan WhatsApp
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-green-200 hover:text-white hover:bg-green-600 transition-colors"
                    >
                        <i className="bi bi-x-lg text-lg"></i>
                    </button>
                </div>

                <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
                    {isBulk ? (
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs">
                            <div className="flex items-center justify-between mb-2">
                                <span className="font-bold text-slate-700 flex items-center gap-1.5">
                                    <i className="bi bi-people-fill text-green-700"></i>
                                    Daftar Calon Santri yang Akan Diterima ({items.length} Orang):
                                </span>
                                <span className="bg-green-100 text-green-800 px-2 py-0.5 rounded-full font-bold text-[11px]">
                                    Siap Migrasi
                                </span>
                            </div>
                            <div className="max-h-28 overflow-y-auto divide-y divide-slate-200/70 bg-white rounded-lg border border-slate-200 px-3 py-1">
                                {items.map((p, i) => {
                                    const jNama = settings.jenjang.find((j) => j.id === p.jenjangId)?.nama || '-';
                                    const reg = p.nomorRegistrasi || getPsbRegistrationNumber(p, jNama);
                                    return (
                                        <div key={p.id} className="py-1.5 flex items-center justify-between gap-2">
                                            <div className="truncate font-semibold text-slate-800">
                                                {i + 1}. {p.namaLengkap}
                                                <span className="ml-2 font-mono text-[10px] text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200">
                                                    {reg}
                                                </span>
                                            </div>
                                            <span className="text-[11px] text-slate-500 shrink-0">{jNama}</span>
                                        </div>
                                    );
                                })}
                            </div>
                            {hasMixedJenjang && placementMode === 'aktif_kelas' && (
                                <p className="mt-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                                    <i className="bi bi-info-circle-fill text-amber-600 shrink-0"></i>
                                    <span>
                                        Terdeteksi lintas jenjang. Penempatan Kelas & Rombel di bawah hanya berlaku untuk jenjang terpilih (kecuali Anda mengganti pilihan Jenjang secara global).
                                    </span>
                                </p>
                            )}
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
                                <span className="font-bold text-slate-900">{firstPendaftar.namaLengkap}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-slate-500">Jenjang / TA Form PSB:</span>
                                <span className="font-semibold text-slate-800">
                                    {jenjang} ({firstPendaftar.jalurPendaftaran || 'Reguler'}) • TA{' '}
                                    {psbConfiguredYear}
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

                    <div className="border-2 border-emerald-300 bg-emerald-50/60 rounded-xl p-4 space-y-3 text-xs">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <i className="bi bi-calendar-check-fill text-emerald-700 text-base"></i>
                                <div>
                                    <h4 className="text-xs sm:text-sm font-bold text-emerald-950">
                                        Tahun Ajaran Masuk & Tujuan Penempatan
                                    </h4>
                                    <p className="text-[11px] text-emerald-800">
                                        TA aktif pondok saat ini: <strong>{pondokActiveYear}</strong>. Santri PSB tahun depan disarankan masuk <strong>Daftar Tunggu</strong>.
                                    </p>
                                </div>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                            <div>
                                <label className="block font-bold text-gray-700 mb-1">
                                    Tahun Ajaran Masuk <span className="text-red-500">*</span>
                                </label>
                                {!customTahunMode ? (
                                    <select
                                        value={normalizedSelectedTa}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            if (val === '__custom__') {
                                                setCustomTahunMode(true);
                                                return;
                                            }
                                            setSelectedTahunAjaran(val);
                                            setPlacementMode(
                                                val !== pondokActiveYear ? 'daftar_tunggu' : 'aktif_kelas'
                                            );
                                        }}
                                        className="w-full bg-white border border-emerald-300 rounded-lg p-2 text-xs font-bold text-emerald-950 focus:ring-2 focus:ring-emerald-500"
                                    >
                                        {academicYearOptions.map((ta) => {
                                            const cfg = existingAcademicYears.find(
                                                (y) => normalizeAcademicYearLabel(y.labelMasehi) === ta
                                            );
                                            const suffix = cfg
                                                ? cfg.isActive
                                                    ? ' (Aktif Sekarang)'
                                                    : ` (${cfg.status || 'Terdaftar'})`
                                                : ' (Akan Dibuat Otomatis)';
                                            return (
                                                <option key={ta} value={ta}>
                                                    {ta}
                                                    {suffix}
                                                </option>
                                            );
                                        })}
                                        <option value="__custom__">+ Ketik Tahun Ajaran Lain...</option>
                                    </select>
                                ) : (
                                    <div className="flex gap-1.5">
                                        <input
                                            type="text"
                                            value={selectedTahunAjaran}
                                            onChange={(e) => setSelectedTahunAjaran(e.target.value)}
                                            placeholder="Contoh: 2027/2028"
                                            className="flex-1 bg-white border border-emerald-300 rounded-lg p-2 text-xs font-bold text-emerald-950 focus:ring-2 focus:ring-emerald-500"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setCustomTahunMode(false);
                                                setSelectedTahunAjaran(psbConfiguredYear);
                                            }}
                                            className="px-2.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                                        >
                                            Batal
                                        </button>
                                    </div>
                                )}
                                {isSelectedTaNew ? (
                                    <p className="mt-1 text-[10.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                                        <i className="bi bi-magic mr-1"></i>
                                        TA <strong>{normalizedSelectedTa}</strong> belum ada di Data Master — akan dibuat otomatis berstatus <strong>Mendatang</strong> tanpa mengubah TA aktif saat ini.
                                    </p>
                                ) : (
                                    <p className="mt-1 text-[10.5px] text-emerald-800">
                                        <i className="bi bi-check-circle-fill mr-1"></i>
                                        TA <strong>{normalizedSelectedTa}</strong> terdaftar ({matchedAcademicYear?.isActive ? 'Aktif' : matchedAcademicYear?.status || 'Tersedia'}).
                                    </p>
                                )}
                            </div>

                            <div>
                                <label className="block font-bold text-gray-700 mb-1">
                                    Kategori Status Santri
                                </label>
                                <select
                                    value={jenisSantri}
                                    onChange={(e) => setJenisSantri(e.target.value as any)}
                                    className="w-full bg-white border border-emerald-300 rounded-lg p-2 text-xs font-semibold text-gray-900 focus:ring-2 focus:ring-emerald-500"
                                >
                                    <option value="Mondok - Baru">Mondok - Baru (Mukim)</option>
                                    <option value="Laju - Baru">Laju - Baru (Non-Mukim)</option>
                                    <option value="Mondok - Lama">Mondok - Lama (Lanjutan)</option>
                                    <option value="Laju - Lama">Laju - Lama (Lanjutan)</option>
                                </select>
                            </div>
                        </div>

                        {isSelectedTaNew && (
                            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 space-y-2.5">
                                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                                    <input
                                        type="checkbox"
                                        checked={newTaHijriEnabled}
                                        onChange={(e) => setNewTaHijriEnabled(e.target.checked)}
                                        className="mt-0.5 w-4 h-4 rounded text-amber-600 focus:ring-amber-500 border-gray-300"
                                    />
                                    <span>
                                        <strong className="block text-amber-950 text-[11.5px]">
                                            Atur Tahun Hijriah untuk TA Baru ({normalizedSelectedTa}) — Opsional
                                        </strong>
                                        <span className="text-[10.5px] text-amber-800">
                                            Aktifkan bila ingin langsung menyertakan pasangan Hijriah (bisa disesuaikan lagi nanti di Data Master → Tahun Ajaran).
                                        </span>
                                    </span>
                                </label>
                                {newTaHijriEnabled && (
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 pl-6 text-[11px]">
                                        <div className="sm:col-span-3">
                                            <label className="block font-semibold text-amber-900 mb-0.5">
                                                Label Tahun Hijriah
                                            </label>
                                            <input
                                                type="text"
                                                value={newTaLabelHijriah}
                                                onChange={(e) => setNewTaLabelHijriah(e.target.value)}
                                                placeholder="Contoh: 1449/1450"
                                                className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                                            />
                                        </div>
                                        <div>
                                            <label className="block font-semibold text-amber-900 mb-0.5">Bulan Mulai (H)</label>
                                            <select
                                                value={newTaHijriStartMonth}
                                                onChange={(e) => setNewTaHijriStartMonth(Number(e.target.value))}
                                                className="w-full bg-white border border-amber-300 rounded-lg px-2 py-1.5 text-[11px]"
                                            >
                                                {hijriahMonths.map((m, i) => (
                                                    <option key={m} value={i + 1}>{m}</option>
                                                ))}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="block font-semibold text-amber-900 mb-0.5">Tahun Mulai (H)</label>
                                            <input
                                                type="number"
                                                value={newTaHijriStartYear}
                                                onChange={(e) => setNewTaHijriStartYear(Number(e.target.value) || newTaHijriStartYear)}
                                                className="w-full bg-white border border-amber-300 rounded-lg px-2 py-1.5 text-[11px]"
                                            />
                                        </div>
                                        <div>
                                            <label className="block font-semibold text-amber-900 mb-0.5">Tahun Selesai (H)</label>
                                            <input
                                                type="number"
                                                value={newTaHijriEndYear}
                                                onChange={(e) => setNewTaHijriEndYear(Number(e.target.value) || newTaHijriEndYear)}
                                                className="w-full bg-white border border-amber-300 rounded-lg px-2 py-1.5 text-[11px]"
                                            />
                                        </div>
                                        <div className="sm:col-span-3">
                                            <label className="block font-semibold text-amber-900 mb-0.5">Bulan Selesai (H)</label>
                                            <select
                                                value={newTaHijriEndMonth}
                                                onChange={(e) => setNewTaHijriEndMonth(Number(e.target.value))}
                                                className="w-full bg-white border border-amber-300 rounded-lg px-2 py-1.5 text-[11px]"
                                            >
                                                {hijriahMonths.map((m, i) => (
                                                    <option key={m} value={i + 1}>{m}</option>
                                                ))}
                                            </select>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => {
                                    setPlacementMode('daftar_tunggu');
                                    setDeferNis(true);
                                }}
                                className={`text-left p-2.5 rounded-xl border-2 transition ${
                                    placementMode === 'daftar_tunggu'
                                        ? 'border-teal-600 bg-white ring-1 ring-teal-500'
                                        : 'border-emerald-200 bg-white/60 hover:bg-white'
                                }`}
                            >
                                <div className="font-bold text-teal-950 flex items-center gap-1.5">
                                    <i className="bi bi-hourglass-split text-teal-700"></i>
                                    Daftar Tunggu Santri Baru
                                </div>
                                <div className="text-[10.5px] text-slate-600 mt-0.5">
                                    Status <strong>Diterima</strong>, belum masuk kelas aktif (tidak bercampur dengan Kelas 1 tahun ini).
                                </div>
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setPlacementMode('aktif_kelas');
                                    setDeferNis(false);
                                }}
                                className={`text-left p-2.5 rounded-xl border-2 transition ${
                                    placementMode === 'aktif_kelas'
                                        ? 'border-emerald-600 bg-white ring-1 ring-emerald-500'
                                        : 'border-emerald-200 bg-white/60 hover:bg-white'
                                }`}
                            >
                                <div className="font-bold text-emerald-950 flex items-center gap-1.5">
                                    <i className="bi bi-diagram-3-fill text-emerald-700"></i>
                                    Langsung Aktif & Masuk Kelas
                                </div>
                                <div className="text-[10.5px] text-slate-600 mt-0.5">
                                    Status <strong>Aktif</strong>, langsung ditempatkan ke Kelas & Rombel berjalan.
                                </div>
                            </button>
                        </div>

                        <label className="flex items-start gap-2.5 cursor-pointer select-none rounded-lg border border-emerald-200 bg-white/80 px-3 py-2 text-[11px]">
                            <input
                                type="checkbox"
                                checked={deferNis}
                                onChange={(e) => setDeferNis(e.target.checked)}
                                className="mt-0.5 w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-gray-300"
                            />
                            <span>
                                <strong className="text-emerald-950 block">
                                    Tunda pembuatan NIS sampai santri diaktifkan di Data Santri
                                </strong>
                                <span className="text-slate-600">
                                    Jika tidak dicentang, NIS langsung dibuat sekarang mengikuti tahun mulai <strong>TA {normalizedSelectedTa}</strong> (bukan tahun hari ini).
                                </span>
                            </span>
                        </label>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                            <div className={placementMode === 'daftar_tunggu' ? 'sm:col-span-2' : ''}>
                                <label className="block font-bold text-gray-700 mb-1">
                                    Jenjang Pendidikan <span className="text-red-500">*</span>
                                </label>
                                <select
                                    value={selectedJenjangId}
                                    onChange={(e) => handleJenjangChange(Number(e.target.value))}
                                    className="w-full bg-white border border-emerald-300 rounded-lg p-2 text-xs font-semibold text-gray-900 focus:ring-2 focus:ring-emerald-500"
                                >
                                    <option value={0}>-- Pilih Jenjang --</option>
                                    {settings.jenjang.map((j) => (
                                        <option key={j.id} value={j.id}>
                                            {j.nama}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {placementMode === 'aktif_kelas' && (
                                <>
                                    <div>
                                        <label className="block font-bold text-gray-700 mb-1">
                                            Pilih Kelas <span className="text-red-500">*</span>
                                        </label>
                                        <select
                                            value={selectedKelasId}
                                            onChange={(e) => handleKelasChange(Number(e.target.value))}
                                            disabled={!selectedJenjangId || availableKelas.length === 0}
                                            className="w-full bg-white border border-emerald-300 rounded-lg p-2 text-xs font-bold text-emerald-950 focus:ring-2 focus:ring-emerald-500 disabled:bg-gray-100"
                                        >
                                            <option value={0}>
                                                {availableKelas.length === 0
                                                    ? '-- Belum Ada Kelas di Jenjang Ini --'
                                                    : '-- Pilih Kelas --'}
                                            </option>
                                            {availableKelas.map((k) => (
                                                <option key={k.id} value={k.id}>
                                                    {k.nama}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="sm:col-span-2">
                                        <label className="block font-bold text-gray-700 mb-1">
                                            Pilih Rombel <span className="text-red-500">*</span>
                                        </label>
                                        <select
                                            value={selectedRombelId}
                                            onChange={(e) => handleRombelChange(Number(e.target.value))}
                                            disabled={!selectedKelasId || availableRombel.length === 0}
                                            className="w-full bg-white border border-emerald-300 rounded-lg p-2 text-xs font-bold text-emerald-950 focus:ring-2 focus:ring-emerald-500 disabled:bg-gray-100"
                                        >
                                            <option value={0}>
                                                {availableRombel.length === 0
                                                    ? '-- Belum Ada Rombel di Kelas Ini --'
                                                    : '-- Pilih Rombel --'}
                                            </option>
                                            {availableRombel.map((r) => (
                                                <option key={r.id} value={r.id}>
                                                    {r.nama} {r.kapasitas ? `(Kapasitas: ${r.kapasitas})` : ''}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                </>
                            )}
                        </div>
                    </div>

                    <div className="border border-teal-200 bg-teal-50/50 rounded-xl p-4 space-y-3">
                        <label className="flex items-start gap-3 cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={createBilling}
                                onChange={(e) => setCreateBilling(e.target.checked)}
                                className="mt-1 w-4 h-4 rounded text-teal-600 focus:ring-teal-500 border-gray-300"
                            />
                            <div>
                                <span className="font-bold text-sm text-teal-950 block">
                                    Otomatis Buat Tagihan Daftar Ulang / Uang Pangkal{' '}
                                    {isBulk ? `(${items.length} Santri)` : ''}
                                </span>
                                <span className="text-xs text-teal-800 block">
                                    Menambahkan tagihan baru di Modul Keuangan santri agar siap dibayar / dicicil oleh wali.
                                </span>
                            </div>
                        </label>

                        {createBilling && (
                            <div className="space-y-3 pt-2 border-t border-teal-100 pl-7 text-xs">
                                <div>
                                    <label className="block font-semibold text-gray-700 mb-1">
                                        Komponen Biaya (dari Pengaturan Keuangan):
                                    </label>
                                    <select
                                        value={selectedBiayaId}
                                        onChange={handleSelectBiaya}
                                        className="w-full bg-white border border-gray-300 rounded-lg p-2 text-xs focus:ring-1 focus:ring-teal-500"
                                    >
                                        <option value={0}>-- Biaya Kustom / Lainnya --</option>
                                        {enrollmentFees.map((b) => (
                                            <option key={b.id} value={b.id}>
                                                {b.nama} ({b.jenis}) - Rp {b.nominal.toLocaleString('id-ID')}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div>
                                        <label className="block font-semibold text-gray-700 mb-1">
                                            Nominal Tagihan per Santri (Rp):
                                        </label>
                                        <input
                                            type="number"
                                            value={nominal}
                                            onChange={(e) => setNominal(Number(e.target.value))}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-xs font-bold font-mono focus:ring-1 focus:ring-teal-500"
                                            placeholder="0"
                                        />
                                    </div>
                                    <div>
                                        <label className="block font-semibold text-gray-700 mb-1">
                                            Batas Waktu Pelunasan:
                                        </label>
                                        <DateInput
                                            value={batasDaftarUlang}
                                            onChange={(e) => setBatasDaftarUlang(e.target.value)}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-xs focus:ring-1 focus:ring-teal-500"
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="block font-semibold text-gray-700 mb-1">
                                        Deskripsi Tagihan:
                                    </label>
                                    <input
                                        type="text"
                                        value={deskripsi}
                                        onChange={(e) => setDeskripsi(e.target.value)}
                                        className="w-full bg-white border border-gray-300 rounded-lg p-2 text-xs focus:ring-1 focus:ring-teal-500"
                                        placeholder="Keterangan tagihan..."
                                    />
                                </div>
                            </div>
                        )}
                    </div>

                    {canManageBerkas && (
                        <div className="border border-sky-200 bg-sky-50/50 rounded-xl p-4 space-y-2.5 text-xs">
                            <label
                                className={`flex items-start gap-3 select-none ${
                                    backendSupport.supported
                                        ? 'cursor-pointer'
                                        : 'cursor-not-allowed opacity-80'
                                }`}
                            >
                                <input
                                    type="checkbox"
                                    checked={backendSupport.supported ? saveAttachments : false}
                                    disabled={!backendSupport.supported}
                                    onChange={(e) => setSaveAttachments(e.target.checked)}
                                    className="mt-1 w-4 h-4 rounded text-sky-600 focus:ring-sky-500 border-gray-300 disabled:opacity-50"
                                />
                                <div className="space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-bold text-sm text-sky-950">
                                            Simpan lampiran ke perangkat
                                        </span>
                                        {!backendSupport.supported && (
                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                                {BERKAS_UNSUPPORTED_BACKEND_LABEL}
                                            </span>
                                        )}
                                    </div>
                                    <span className="text-xs text-sky-800 block">
                                        {backendSupport.supported
                                            ? 'Mengunduh berkas lampiran pendaftar (KK, akta, ijazah, pas foto) ke penyimpanan offline perangkat setelah diterima. Jika unduhan gagal, penerimaan santri tetap berhasil dan dapat diulang nanti.'
                                            : backendSupport.reason ||
                                              `Penarikan lampiran otomatis ${BERKAS_UNSUPPORTED_BACKEND_LABEL}.`}
                                    </span>
                                </div>
                            </label>
                            {backendSupport.supported && saveAttachments && (
                                <label className="flex items-center gap-2 pl-7 text-[11px] text-sky-900 cursor-pointer select-none">
                                    <input
                                        type="checkbox"
                                        checked={simpanAsliTanpaKompresi}
                                        onChange={(e) => setSimpanAsliTanpaKompresi(e.target.checked)}
                                        className="w-3.5 h-3.5 rounded text-sky-600 focus:ring-sky-500 border-gray-300"
                                    />
                                    <span>
                                        Simpan gambar asli tanpa kompresi (ukuran penuh, default dikompresi ke 1600px JPEG)
                                    </span>
                                </label>
                            )}
                        </div>
                    )}

                    <div className="border border-emerald-200 bg-emerald-50/40 rounded-xl p-4 space-y-2.5 text-xs">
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
                                        Siapkan Pesan Pengumuman Diterima via WhatsApp
                                    </span>
                                    <span className="text-[11px] text-slate-600 block">
                                        Tidak langsung membuka WhatsApp otomatis — setelah disimpan, Anda tetap bisa memeriksa, menyalin, atau mengirim manual.
                                    </span>
                                </div>
                            </label>
                            {sendWa && (
                                <button
                                    type="button"
                                    onClick={() => setShowWaTemplateEditor((v) => !v)}
                                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 text-[11px] font-bold flex items-center gap-1 shrink-0"
                                >
                                    <i className={`bi ${showWaTemplateEditor ? 'bi-chevron-up' : 'bi-pencil-square'}`}></i>
                                    {showWaTemplateEditor ? 'Tutup Editor' : 'Edit Template'}
                                </button>
                            )}
                        </div>

                        {sendWa && (
                            <div className="pt-2 pl-7 space-y-2.5">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <div>
                                        <label className="block text-[11px] font-semibold text-gray-600 mb-0.5">
                                            Informasi Rekening / Kontak Pembayaran:
                                        </label>
                                        <input
                                            type="text"
                                            value={rekeningTujuan}
                                            onChange={(e) => setRekeningTujuan(e.target.value)}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-1.5 text-xs"
                                            placeholder="BSI No. Rek 123456789 a.n Pondok"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] font-semibold text-gray-600 mb-0.5">
                                            Catatan Khusus (Opsional):
                                        </label>
                                        <input
                                            type="text"
                                            value={catatanWa}
                                            onChange={(e) => setCatatanWa(e.target.value)}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-1.5 text-xs"
                                            placeholder="Mis. Daftar ulang mulai Senin..."
                                        />
                                    </div>
                                </div>

                                {showWaTemplateEditor && (
                                    <div className="bg-white border border-emerald-200 rounded-xl p-3 space-y-2.5">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="font-bold text-slate-800 text-[11px]">
                                                Template Pesan WA Pengumuman Diterima
                                            </span>
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => setWaTemplate(DEFAULT_PSB_ACCEPTANCE_WA_TEMPLATE)}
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
                                            {ACCEPTANCE_WA_PLACEHOLDERS.map((token) => (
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
                                                    className="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-mono text-[10px]"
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
                                                <div className="w-full h-[148px] overflow-y-auto whitespace-pre-wrap break-words bg-emerald-50/40 border border-emerald-200 rounded-lg p-2 text-[11px] text-slate-800">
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
                        onClick={handleSubmit}
                        disabled={isSubmitting}
                        className="px-5 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl text-xs font-bold transition-colors flex items-center gap-2 shadow-xs disabled:opacity-50"
                    >
                        {isSubmitting ? (
                            <>
                                <i className="bi bi-arrow-repeat animate-spin"></i>
                                Memproses...
                            </>
                        ) : (
                            <>
                                <i className="bi bi-check2-circle text-base"></i>
                                {placementMode === 'daftar_tunggu'
                                    ? isBulk
                                        ? `Terima ${items.length} ke Daftar Tunggu`
                                        : 'Terima ke Daftar Tunggu'
                                    : isBulk
                                      ? `Terima & Migrasi ${items.length} Santri`
                                      : 'Terima & Masukkan ke Kelas'}
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
};
