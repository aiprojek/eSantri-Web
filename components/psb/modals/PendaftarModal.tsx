import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Pendaftar, PondokSettings, PsbBerkasFisik, PsbNilaiUjian, PendaftarStatus, SantriBerkas } from '../../../types';
import { db } from '../../../db';
import { useAppContext } from '../../../AppContext';
import { loadFirebasePsbUploadRuntime } from '../../../utils/lazyFirebaseRuntimes';
import { isFirebaseClientConfigReady } from '../../../firebaseStorage';
import { getPsbRegistrationNumber, calculatePsbAverageScore, healPendaftarRecordWithDetails, normalizePhoneLocal, resolveCustomFieldLabel, getAllConfiguredCustomFields, PSB_PENDIDIKAN_OPTIONS, PSB_PENGHASILAN_OPTIONS, PSB_PEKERJAAN_OPTIONS, withCurrentOption, getPsbAcademicYearOptions, extractLocalIsoDate, parsePsbGelombangNumber } from '../utils/psbUtils';
import { SAFE_IMG, SAFE_DOC, createSafeBlobPreviewUrl, isSafeHttpUrl, openPreview } from '../../../utils/safePreview';
import { openExternalLinkSafe } from '../../../services/waService';
import {
    BERKAS_UNSUPPORTED_BACKEND_LABEL,
    canAccessSantriBerkas,
    decryptSantriBerkasBlob,
    deleteCloudCopiesForBerkasRows,
    deleteLocalSantriBerkas,
    detectPendaftarAttachments,
    getSantriBerkasByPendaftar,
    isAttachmentBackendOfflineSupported,
    isAttachmentRefValue,
    isBerkasEligibleForCloudDeletion,
    openPsbBerkasPreviewSafe,
    SaveAttachmentsProgress,
    SaveAttachmentsSummary,
    savePendaftarAttachmentsToDevice,
    saveUploadedPendaftarBerkas,
} from '../../../services/santriBerkasService';
import { MarkdownEditor } from '../../common/MarkdownEditor';
import { MarkdownViewer } from '../../common/MarkdownViewer';
import { DateInput } from '../../common/DateInput';

interface PendaftarModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (
        data: Omit<Pendaftar, 'id'>,
        options?: { onDuplicateResolved?: (targetId: number) => Promise<void> }
    ) => Promise<number | 'deferred' | void>;
    onUpdate: (data: Pendaftar) => Promise<'deferred' | void>;
    pendaftarData: Pendaftar | null;
    settings: PondokSettings;
}

export const PendaftarModal: React.FC<PendaftarModalProps> = ({ isOpen, onClose, onSave, onUpdate, pendaftarData, settings }) => {
    const { showAlert, showToast, showConfirmation, currentUser } = useAppContext();
    const canManageBerkas = canAccessSantriBerkas(currentUser);
    const backendSupport = useMemo(() => isAttachmentBackendOfflineSupported(settings), [settings]);
    const [activeTab, setActiveTab] = useState<'dataDiri' | 'alamat' | 'ortu' | 'sekolah' | 'seleksi' | 'tambahan'>('dataDiri');
    const wasOpenRef = useRef<boolean>(false);
    const lastPendaftarIdRef = useRef<number | null>(null);
    
    // State to hold parsed custom data
    const [parsedCustomData, setParsedCustomData] = useState<Record<string, any>>({});

    // Use 'any' for formData to allow flat address fields and avoid type conflicts with Pendaftar interface
    const [formData, setFormData] = useState<any>({
        nomorRegistrasi: '',
        namaLengkap: '',
        namaHijrah: '',
        nisn: '',
        nik: '',
        jenisKelamin: 'Laki-laki',
        tempatLahir: '',
        tanggalLahir: '',
        kewarganegaraan: 'WNI',
        agama: 'Islam',
        golonganDarah: '',
        statusKeluarga: '',
        anakKe: undefined,
        jumlahSaudara: undefined,
        citaCita: '',
        hobi: '',
        
        alamat: '', // Detail address as string
        desaKelurahan: '',
        kecamatan: '',
        kabupatenKota: '',
        provinsi: '',
        kodePos: '',
        telepon: '',
        jarakKePondok: '',

        // Fisik & Kesehatan
        tinggiBadan: undefined,
        beratBadan: undefined,
        riwayatPenyakit: '',
        berkebutuhanKhusus: '',

        namaAyah: '',
        nikAyah: '',
        statusAyah: '',
        pekerjaanAyah: '',
        pendidikanAyah: '',
        penghasilanAyah: '',
        teleponAyah: '',
        tempatLahirAyah: '',
        tanggalLahirAyah: '',
        
        namaIbu: '',
        nikIbu: '',
        statusIbu: '',
        pekerjaanIbu: '',
        pendidikanIbu: '',
        penghasilanIbu: '',
        teleponIbu: '',
        tempatLahirIbu: '',
        tanggalLahirIbu: '',

        namaWali: '',
        nikWali: '',
        nomorHpWali: '',
        statusWali: '',
        pekerjaanWali: '',
        pendidikanWali: '',
        penghasilanWali: '',
        
        jenjangId: 0,
        asalSekolah: '',
        alamatSekolahAsal: '',
        nomorIjazahSebelumnya: '',
        tahunLulusSebelumnya: '',
        jalurPendaftaran: 'Reguler',
        jenisSantri: 'Mondok - Baru',
        targetJuz: undefined,
        catatan: '',
        status: 'Baru',
        tanggalDaftar: new Date().toISOString(),
        customData: '{}',

        berkasFisik: {
            kk: false,
            akta: false,
            ijazahSkl: false,
            suratSehat: false,
            pasFoto: false,
            catatanBerkas: ''
        },

        nilaiUjian: {
            bacaQuran: '',
            tahfizh: '',
            akademik: '',
            wawancara: '',
            totalSkor: '',
            rekomendasi: '',
            penguji: '',
            ruangUjian: '',
            tanggalUjian: '',
            catatanUjian: ''
        }
    });

    const [isUploading, setIsUploading] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [isPullingBerkas, setIsPullingBerkas] = useState(false);
    const [isDeletingCloudBerkas, setIsDeletingCloudBerkas] = useState(false);
    const [pullRawBerkas, setPullRawBerkas] = useState(false);
    const [pullProgress, setPullProgress] = useState<SaveAttachmentsProgress | null>(null);
    const [pullSummary, setPullSummary] = useState<SaveAttachmentsSummary | null>(null);
    const [pendingLocalUploads, setPendingLocalUploads] = useState<Record<string, { file: File; fieldLabel: string }>>({});
    const initialPhonesRef = useRef<{
        telepon: string;
        teleponAyah: string;
        teleponIbu: string;
        nomorHpWali: string;
    }>({ telepon: '', teleponAyah: '', teleponIbu: '', nomorHpWali: '' });

    const localBerkasList = useLiveQuery(async (): Promise<SantriBerkas[]> => {
        if (!isOpen || !canManageBerkas || !pendaftarData?.id) return [];
        return getSantriBerkasByPendaftar(pendaftarData.id, currentUser);
    }, [isOpen, canManageBerkas, pendaftarData?.id, currentUser]) || [];

    const detectedAttachments = useMemo(() => {
        if (!canManageBerkas || !pendaftarData?.id) return [];
        return detectPendaftarAttachments(
            {
                ...pendaftarData,
                customData: JSON.stringify(parsedCustomData),
                fotoUrl: formData.fotoUrl || pendaftarData.fotoUrl,
            },
            settings
        );
    }, [canManageBerkas, pendaftarData, parsedCustomData, formData.fotoUrl, settings]);

    useEffect(() => {
        if (!isOpen) {
            wasOpenRef.current = false;
            lastPendaftarIdRef.current = null;
            return;
        }
        const currentId = pendaftarData?.id ?? null;
        const shouldInit = !wasOpenRef.current || lastPendaftarIdRef.current !== currentId;
        wasOpenRef.current = true;
        lastPendaftarIdRef.current = currentId;
        if (!shouldInit) return;

        {
            if (pendaftarData) {
                const { healed, cleanedCustomObj } = healPendaftarRecordWithDetails(pendaftarData, settings);
                // Flatten address object for form state
                const { alamat, ...rest } = healed;
                const initTelepon = normalizePhoneLocal(healed.telepon || (healed as any).noHp || '');
                const initTeleponAyah = normalizePhoneLocal(healed.teleponAyah || '');
                const initTeleponIbu = normalizePhoneLocal(healed.teleponIbu || '');
                const initNomorHpWali = normalizePhoneLocal(healed.nomorHpWali || '');
                initialPhonesRef.current = {
                    telepon: initTelepon,
                    teleponAyah: initTeleponAyah,
                    teleponIbu: initTeleponIbu,
                    nomorHpWali: initNomorHpWali,
                };
                setFormData({
                    ...rest,
                    nomorRegistrasi: healed.nomorRegistrasi || '',
                    namaHijrah: healed.namaHijrah || '',
                    tanggalLahir: extractLocalIsoDate(healed.tanggalLahir),
                    agama: healed.agama || 'Islam',
                    golonganDarah: healed.golonganDarah || '',
                    citaCita: healed.citaCita || '',
                    hobi: Array.isArray(healed.hobi) ? healed.hobi.join(', ') : (healed.hobi || ''),
                    telepon: initTelepon,
                    teleponAyah: initTeleponAyah,
                    teleponIbu: initTeleponIbu,
                    nomorHpWali: initNomorHpWali,
                    jarakKePondok: healed.jarakKePondok || '',
                    tinggiBadan: healed.tinggiBadan ?? '',
                    beratBadan: healed.beratBadan ?? '',
                    riwayatPenyakit: healed.riwayatPenyakit || '',
                    berkebutuhanKhusus: healed.berkebutuhanKhusus || '',
                    tempatLahirAyah: healed.tempatLahirAyah || '',
                    tanggalLahirAyah: extractLocalIsoDate(healed.tanggalLahirAyah),
                    tempatLahirIbu: healed.tempatLahirIbu || '',
                    tanggalLahirIbu: extractLocalIsoDate(healed.tanggalLahirIbu),
                    nikWali: healed.nikWali || '',
                    pekerjaanWali: healed.pekerjaanWali || '',
                    pendidikanWali: healed.pendidikanWali || '',
                    penghasilanWali: healed.penghasilanWali || '',
                    asalSekolah: healed.asalSekolah || healed.sekolahAsal || '',
                    nomorIjazahSebelumnya: healed.nomorIjazahSebelumnya || '',
                    tahunLulusSebelumnya: healed.tahunLulusSebelumnya || '',
                    jenisSantri: healed.jenisSantri || 'Mondok - Baru',
                    targetJuz: healed.targetJuz ?? '',
                    catatan: healed.catatan || '',
                    alamat: alamat?.detail || '',
                    desaKelurahan: alamat?.desaKelurahan || '',
                    kecamatan: alamat?.kecamatan || '',
                    kabupatenKota: alamat?.kabupatenKota || '',
                    provinsi: alamat?.provinsi || '',
                    kodePos: alamat?.kodePos || '',
                    berkasFisik: healed.berkasFisik || {
                        kk: false,
                        akta: false,
                        ijazahSkl: false,
                        suratSehat: false,
                        pasFoto: false,
                        catatanBerkas: ''
                    },
                    nilaiUjian: healed.nilaiUjian ? {
                        ...healed.nilaiUjian,
                        bacaQuran: healed.nilaiUjian.bacaQuran ?? '',
                        tahfizh: healed.nilaiUjian.tahfizh ?? '',
                        akademik: healed.nilaiUjian.akademik ?? '',
                        wawancara: healed.nilaiUjian.wawancara ?? '',
                        totalSkor: healed.nilaiUjian.totalSkor ?? '',
                        rekomendasi: healed.nilaiUjian.rekomendasi || '',
                        penguji: healed.nilaiUjian.penguji || '',
                        ruangUjian: healed.nilaiUjian.ruangUjian || '',
                        tanggalUjian: extractLocalIsoDate(healed.nilaiUjian.tanggalUjian),
                        catatanUjian: healed.nilaiUjian.catatanUjian || ''
                    } : {
                        bacaQuran: '',
                        tahfizh: '',
                        akademik: '',
                        wawancara: '',
                        totalSkor: '',
                        rekomendasi: '',
                        penguji: '',
                        ruangUjian: '',
                        tanggalUjian: '',
                        catatanUjian: ''
                    },
                    customData: JSON.stringify(cleanedCustomObj)
                });
                setParsedCustomData(cleanedCustomObj);
            } else {
                initialPhonesRef.current = { telepon: '', teleponAyah: '', teleponIbu: '', nomorHpWali: '' };
                setFormData({
                    nomorRegistrasi: '',
                    namaLengkap: '',
                    namaHijrah: '',
                    nisn: '',
                    nik: '',
                    jenisKelamin: 'Laki-laki',
                    tempatLahir: '',
                    tanggalLahir: '',
                    kewarganegaraan: 'WNI',
                    agama: 'Islam',
                    golonganDarah: '',
                    statusKeluarga: '',
                    anakKe: undefined,
                    jumlahSaudara: undefined,
                    citaCita: '',
                    hobi: '',
                    alamat: '',
                    desaKelurahan: '',
                    kecamatan: '',
                    kabupatenKota: '',
                    provinsi: '',
                    kodePos: '',
                    telepon: '',
                    jarakKePondok: '',
                    tinggiBadan: undefined,
                    beratBadan: undefined,
                    riwayatPenyakit: '',
                    berkebutuhanKhusus: '',
                    namaAyah: '',
                    nikAyah: '',
                    statusAyah: '',
                    pekerjaanAyah: '',
                    pendidikanAyah: '',
                    penghasilanAyah: '',
                    teleponAyah: '',
                    tempatLahirAyah: '',
                    tanggalLahirAyah: '',
                    namaIbu: '',
                    nikIbu: '',
                    statusIbu: '',
                    pekerjaanIbu: '',
                    pendidikanIbu: '',
                    penghasilanIbu: '',
                    teleponIbu: '',
                    tempatLahirIbu: '',
                    tanggalLahirIbu: '',
                    namaWali: '',
                    nikWali: '',
                    nomorHpWali: '',
                    statusWali: '',
                    pekerjaanWali: '',
                    pendidikanWali: '',
                    penghasilanWali: '',
                    jenjangId: settings.jenjang[0]?.id || 0,
                    asalSekolah: '',
                    alamatSekolahAsal: '',
                    nomorIjazahSebelumnya: '',
                    tahunLulusSebelumnya: '',
                    jalurPendaftaran: 'Reguler',
                    jenisSantri: 'Mondok - Baru',
                    targetJuz: undefined,
                    catatan: '',
                    status: 'Baru',
                    gelombang: settings.psbConfig?.activeGelombang || 1,
                    tahunAjaran: settings.psbConfig?.tahunAjaranAktif || getPsbAcademicYearOptions(settings).activeYear,
                    tanggalDaftar: new Date().toISOString(),
                    customData: '{}',
                    berkasFisik: {
                        kk: false,
                        akta: false,
                        ijazahSkl: false,
                        suratSehat: false,
                        pasFoto: false,
                        catatanBerkas: ''
                    },
                    nilaiUjian: {
                        bacaQuran: '',
                        tahfizh: '',
                        akademik: '',
                        wawancara: '',
                        totalSkor: '',
                        rekomendasi: '',
                        penguji: '',
                        ruangUjian: '',
                        tanggalUjian: '',
                        catatanUjian: ''
                    }
                });
                setParsedCustomData({});
            }
            setActiveTab('dataDiri');
            setPullProgress(null);
            setPullSummary(null);
            setPullRawBerkas(false);
            setPendingLocalUploads({});
        }
    }, [isOpen, pendaftarData, settings.jenjang]);

    if (!isOpen) return null;

    const handleChange = (key: string, value: any) => {
        setFormData((prev: any) => ({ ...prev, [key]: value }));
    };

    const handleCustomDataChange = (key: string, value: string) => {
        const updated = { ...parsedCustomData, [key]: value };
        setParsedCustomData(updated);
        // Sync back to formData string immediately
        setFormData((prev: any) => ({ ...prev, customData: JSON.stringify(updated) }));
    };

    const normalizeSlotMatch = (value: string) =>
        String(value || '').trim().toLowerCase().replace(/^custom_/, '').replace(/[^a-z0-9]+/g, '');

    const findLocalBerkasForSlot = (slotKey: string, slotLabel: string): SantriBerkas | undefined => {
        const keyNorm = normalizeSlotMatch(slotKey);
        const labelNorm = normalizeSlotMatch(slotLabel);
        return localBerkasList.find((row) => {
            if (row.fieldId === slotKey || row.fieldId === slotLabel) return true;
            const rIdNorm = normalizeSlotMatch(row.fieldId);
            const rLblNorm = normalizeSlotMatch(row.fieldLabel || '');
            return (
                (keyNorm && (rIdNorm === keyNorm || rLblNorm === keyNorm)) ||
                (labelNorm && (rIdNorm === labelNorm || rLblNorm === labelNorm))
            );
        });
    };

    const handleRemoveFile = (fieldName: string, displayLabel?: string) => {
        const localRow = findLocalBerkasForSlot(fieldName, displayLabel || fieldName);
        if (localRow?.id !== undefined) {
            showConfirmation(
                'Hapus Berkas Lokal?',
                `Hapus "${displayLabel || localRow.fieldLabel || fieldName}" dari penyimpanan lokal perangkat ini?`,
                async () => {
                    try {
                        await deleteLocalSantriBerkas(localRow.id!, currentUser);
                        if (parsedCustomData[fieldName] && String(parsedCustomData[fieldName]).startsWith('data:')) {
                            const updated = { ...parsedCustomData };
                            delete updated[fieldName];
                            setParsedCustomData(updated);
                            setFormData((prev: any) => ({ ...prev, customData: JSON.stringify(updated) }));
                        }
                        showToast(`Berkas ${displayLabel || fieldName} dihapus dari perangkat.`, 'success');
                    } catch (err: any) {
                        showAlert('Gagal Menghapus Berkas', err?.message || 'Terjadi kesalahan saat menghapus berkas lokal.');
                    }
                },
                { confirmText: 'Ya, Hapus', confirmColor: 'red' }
            );
            return;
        }

        if (pendingLocalUploads[fieldName]) {
            setPendingLocalUploads((prev) => {
                const next = { ...prev };
                delete next[fieldName];
                return next;
            });
            showToast(`Berkas ${displayLabel || fieldName} dibatalkan dari daftar unggah.`, 'info');
            return;
        }

        const updated = { ...parsedCustomData };
        delete updated[fieldName];
        setParsedCustomData(updated);
        setFormData((prev: any) => ({ ...prev, customData: JSON.stringify(updated) }));
        showAlert('Dihapus dari Formulir', `Dokumen ${displayLabel || fieldName} dihapus dari formulir. Klik tombol "Simpan Data" agar perubahan tersimpan.`);
    };

    const handleOpenLocalBerkasRow = async (row: SantriBerkas) => {
        try {
            const plainBlob = await decryptSantriBerkasBlob(row, settings, currentUser);
            const { url } = createSafeBlobPreviewUrl(plainBlob, row.mime);
            openExternalLinkSafe(url);
            if (typeof setTimeout === 'function' && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
                setTimeout(() => {
                    try { URL.revokeObjectURL(url); } catch { /* noop */ }
                }, 60000);
            }
        } catch (err: any) {
            showAlert('Gagal Membuka Berkas', err?.message || 'Berkas lokal tidak dapat dibuka.');
        }
    };

    const handleOpenPendingLocalFile = (file: File) => {
        try {
            const { url } = createSafeBlobPreviewUrl(file, file.type);
            openExternalLinkSafe(url);
            if (typeof setTimeout === 'function' && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
                setTimeout(() => {
                    try { URL.revokeObjectURL(url); } catch { /* noop */ }
                }, 60000);
            }
        } catch (err: any) {
            showAlert('Gagal Membuka Berkas', err?.message || 'Pratinjau berkas tidak dapat dibuka.');
        }
    };

    const handleFileUpload = async (fieldName: string, file: File, displayLabel?: string) => {
        const label = (displayLabel || fieldName).trim();
        if (!formData.namaLengkap?.trim()) {
            showAlert('Nama Wajib Diisi', 'Mohon isi nama lengkap santri terlebih dahulu untuk penamaan file otomatis.');
            return;
        }
        if (file.size <= 0) {
            showAlert('File Kosong', 'File yang dipilih kosong (0 byte). Silakan pilih ulang berkas yang valid.');
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            showAlert('File Terlalu Besar', 'Ukuran file melebihi 5MB. Mohon gunakan dokumen atau foto yang telah dikompres (di bawah 5MB).');
            return;
        }

        setIsUploading(fieldName);
        try {
            let fileUrl = '';
            const isFirebaseReady = isFirebaseClientConfigReady;

            // 1. Jika Firebase Storage aktif, coba unggah ke cloud terlebih dahulu
            if (isFirebaseReady) {
                try {
                    const { uploadPsbDocument } = await loadFirebasePsbUploadRuntime();
                    fileUrl = await uploadPsbDocument({
                        fieldName,
                        santriName: formData.namaLengkap,
                        file,
                    });
                } catch (fbErr: any) {
                    console.warn("Firebase upload failed, falling back to local santriBerkas storage:", fbErr);
                }
            }

            if (fileUrl && fileUrl.startsWith('http')) {
                handleCustomDataChange(fieldName, fileUrl);
                showAlert(
                    'Berkas Terunggah ke Cloud',
                    `Dokumen ${label} berhasil diunggah ke Firebase Storage. Klik tombol "Simpan Data" agar tautan tersimpan ke data pendaftar.`
                );
                return;
            }

            // 2. Mode offline / fallback: simpan ke tabel khusus db.santriBerkas (bukan Base64 di customData)
            if (!canManageBerkas) {
                throw new Error('Akses ditolak: izin tulis PSB/Santri atau peran Admin diperlukan untuk menyimpan berkas lokal.');
            }

            if (pendaftarData?.id) {
                const existingLocal = findLocalBerkasForSlot(fieldName, label);
                await saveUploadedPendaftarBerkas({
                    pendaftarId: pendaftarData.id,
                    santriId: pendaftarData.santriId,
                    fieldId: existingLocal?.fieldId || fieldName,
                    fieldLabel: label,
                    file,
                    settings,
                    currentUser,
                });
                // Bersihkan Base64 lama dari customData agar tidak membengkakkan sinkronisasi / terpotong batas 50 KB
                if (typeof parsedCustomData[fieldName] === 'string' && parsedCustomData[fieldName].startsWith('data:')) {
                    const cleaned = { ...parsedCustomData };
                    delete cleaned[fieldName];
                    setParsedCustomData(cleaned);
                    setFormData((prev: any) => ({ ...prev, customData: JSON.stringify(cleaned) }));
                }
                showToast(`Dokumen ${label} tersimpan di penyimpanan berkas lokal perangkat.`, 'success');
            } else {
                // Pendaftar baru belum punya ID: tahan sementara di state, lalu simpan setelah onSave mengembalikan newId
                setPendingLocalUploads((prev) => ({
                    ...prev,
                    [fieldName]: { file, fieldLabel: label },
                }));
                showAlert(
                    'Berkas Siap Disimpan',
                    `Dokumen ${label} sudah dipilih. Klik tombol "Simpan Data" agar data pendaftar dan berkas ikut tersimpan ke penyimpanan lokal perangkat.`
                );
            }
        } catch (error: any) {
            console.error("Upload failed:", error);
            showAlert('Gagal Menyimpan', `Gagal memproses berkas: ${error.message}`);
        } finally {
            setIsUploading(null);
        }
    };

    const handleSaveAttachmentsToDevice = async (onlyFailedOrCloud = false) => {
        if (!canManageBerkas || !pendaftarData?.id) return;
        setIsPullingBerkas(true);
        setPullProgress(null);
        setPullSummary(null);
        try {
            const targetPendaftar: Pendaftar = {
                ...pendaftarData,
                ...formData,
                id: pendaftarData.id,
                customData: JSON.stringify(parsedCustomData),
            };
            const summary = await savePendaftarAttachmentsToDevice([targetPendaftar], {
                settings,
                currentUser,
                simpanAsliTanpaKompresi: pullRawBerkas,
                onlyFailedOrCloud,
                onProgress: (prog) => setPullProgress(prog),
            });
            setPullSummary(summary);
            if (summary.totalAttachments === 0) {
                showToast('Tidak ada URL atau data lampiran yang terdeteksi pada pendaftar ini.', 'info');
            } else if (summary.saved > 0) {
                showToast(`${summary.saved} lampiran berhasil disimpan ke perangkat.`, 'success');
            } else if (summary.lockedWaitingUnlock > 0) {
                showToast('E2EE terkunci: buka Master Password dulu agar lampiran terenkripsi lokal dapat disimpan.', 'info');
            } else if (summary.unsupported > 0) {
                showToast(`Lampiran ${BERKAS_UNSUPPORTED_BACKEND_LABEL}.`, 'info');
            } else if (summary.failed > 0) {
                showToast(`${summary.failed} lampiran gagal diunduh.`, 'error');
            } else {
                showToast(`Semua ${summary.skipped} lampiran sudah tersimpan di perangkat.`, 'info');
            }
        } catch (err: any) {
            showAlert('Gagal Menyimpan Lampiran', err?.message || 'Terjadi kesalahan saat menarik lampiran.');
        } finally {
            setIsPullingBerkas(false);
        }
    };

    const cloudEligibleBerkas = useMemo(
        () => localBerkasList.filter((b) => isBerkasEligibleForCloudDeletion(b).eligible),
        [localBerkasList]
    );

    const handleDeleteCloudCopies = () => {
        if (!canManageBerkas || cloudEligibleBerkas.length === 0) return;
        showConfirmation(
            'Hapus Salinan Cloud Lampiran?',
            `Sebanyak ${cloudEligibleBerkas.length} lampiran pendaftar ini sudah tersimpan & terverifikasi offline. Hapus salinan di cloud (Google Drive Trash / Cloudflare R2 / Bucket Privat Supabase / Firebase Storage)? Salinan lokal di perangkat tetap aman, tetapi pastikan Anda sudah mencadangkan ZIP berkas terlebih dahulu.`,
            async () => {
                setIsDeletingCloudBerkas(true);
                try {
                    const summary = await deleteCloudCopiesForBerkasRows(cloudEligibleBerkas, {
                        settings,
                        currentUser,
                    });
                    if (summary.failed > 0) {
                        showAlert(
                            'Sebagian Salinan Cloud Gagal Dihapus',
                            `Berhasil: ${summary.deleted}, Gagal: ${summary.failed}. ${summary.errors[0]?.message || ''}`
                        );
                    } else {
                        showToast(
                            `${summary.deleted} salinan cloud berhasil dihapus; salinan offline tetap aman.`,
                            'success'
                        );
                    }
                } catch (err: any) {
                    showAlert('Gagal Hapus Salinan Cloud', err?.message || 'Terjadi kesalahan.');
                } finally {
                    setIsDeletingCloudBerkas(false);
                }
            },
            { confirmText: 'Ya, Hapus Salinan Cloud', confirmColor: 'red' }
        );
    };

    const handleSave = async () => {
        if (isSaving) return;
        if (!formData.namaLengkap?.trim() || !formData.jenjangId) {
            showAlert('Validasi Gagal', 'Nama Lengkap dan Jenjang wajib diisi.');
            return;
        }

        const jenjangName = settings.jenjang.find(j => j.id === Number(formData.jenjangId))?.nama;
        const nomorRegistrasi = formData.nomorRegistrasi?.trim() || getPsbRegistrationNumber({
            id: pendaftarData?.id || Date.now(),
            tanggalDaftar: formData.tanggalDaftar,
            nomorRegistrasi: formData.nomorRegistrasi
        } as any, jenjangName);

        const rawNilai = formData.nilaiUjian || {};
        const parsedNilai: PsbNilaiUjian = {
            bacaQuran: rawNilai.bacaQuran !== '' && rawNilai.bacaQuran !== undefined ? Number(rawNilai.bacaQuran) : undefined,
            tahfizh: rawNilai.tahfizh !== '' && rawNilai.tahfizh !== undefined ? Number(rawNilai.tahfizh) : undefined,
            akademik: rawNilai.akademik !== '' && rawNilai.akademik !== undefined ? Number(rawNilai.akademik) : undefined,
            wawancara: rawNilai.wawancara !== '' && rawNilai.wawancara !== undefined ? Number(rawNilai.wawancara) : undefined,
            rekomendasi: rawNilai.rekomendasi || undefined,
            penguji: rawNilai.penguji || '',
            ruangUjian: rawNilai.ruangUjian || '',
            tanggalUjian: rawNilai.tanggalUjian || '',
            catatanUjian: rawNilai.catatanUjian || ''
        };
        parsedNilai.totalSkor = calculatePsbAverageScore(parsedNilai);
        const hasAnyNilai =
            parsedNilai.bacaQuran !== undefined ||
            parsedNilai.tahfizh !== undefined ||
            parsedNilai.akademik !== undefined ||
            parsedNilai.wawancara !== undefined ||
            Boolean(parsedNilai.rekomendasi) ||
            Boolean(parsedNilai.penguji?.trim()) ||
            Boolean(parsedNilai.ruangUjian?.trim()) ||
            Boolean(parsedNilai.tanggalUjian?.trim()) ||
            Boolean(parsedNilai.catatanUjian?.trim());

        const parsedBerkas: PsbBerkasFisik = {
            kk: !!formData.berkasFisik?.kk,
            akta: !!formData.berkasFisik?.akta,
            ijazahSkl: !!formData.berkasFisik?.ijazahSkl,
            suratSehat: !!formData.berkasFisik?.suratSehat,
            pasFoto: !!formData.berkasFisik?.pasFoto,
            catatanBerkas: formData.berkasFisik?.catatanBerkas || ''
        };

        const nextTelepon = normalizePhoneLocal(formData.telepon);
        const nextTeleponAyah = normalizePhoneLocal(formData.teleponAyah);
        const nextTeleponIbu = normalizePhoneLocal(formData.teleponIbu);
        let nextNomorHpWali = normalizePhoneLocal(formData.nomorHpWali);

        const initPhones = initialPhonesRef.current;
        const waliUntouched = nextNomorHpWali === initPhones.nomorHpWali;
        if (waliUntouched && initPhones.nomorHpWali) {
            if (initPhones.nomorHpWali === initPhones.teleponAyah && nextTeleponAyah !== initPhones.teleponAyah) {
                nextNomorHpWali = nextTeleponAyah || nextTeleponIbu || nextTelepon;
            } else if (initPhones.nomorHpWali === initPhones.teleponIbu && nextTeleponIbu !== initPhones.teleponIbu) {
                nextNomorHpWali = nextTeleponIbu || nextTeleponAyah || nextTelepon;
            } else if (initPhones.nomorHpWali === initPhones.telepon && nextTelepon !== initPhones.telepon) {
                nextNomorHpWali = nextTelepon || nextTeleponAyah || nextTeleponIbu;
            }
        }

        // Bersihkan alias lama telepon & tanggal lahir di customData agar tidak membayangi nilai hasil edit
        const cleanedCustomForSave: Record<string, any> = { ...parsedCustomData };
        const staleCustomKeys = new Set([
            'telepon', 'nohp', 'nohpsantri', 'teleponayah', 'nohpayah', 'waayah',
            'teleponibu', 'nohpibu', 'waibu', 'nomorhpwali', 'nohpwali', 'teleponwali',
            'teleponwa', 'nohpwhatsapp', 'nomorwhatsapp', 'tanggallahir', 'tgllahir',
            'tanggallahirayah', 'tanggallahiribu'
        ]);
        for (const ck of Object.keys(cleanedCustomForSave)) {
            const normCk = ck.toLowerCase().replace(/^custom_/, '').replace(/[^a-z0-9]/g, '');
            if (staleCustomKeys.has(normCk)) {
                delete cleanedCustomForSave[ck];
            }
        }

        const dataToSave = {
            ...formData,
            tahunAjaran: formData.tahunAjaran || settings.psbConfig?.tahunAjaranAktif || getPsbAcademicYearOptions(settings).activeYear,
            gelombang: parsePsbGelombangNumber(formData.gelombang, settings.psbConfig?.activeGelombang || 1),
            nomorRegistrasi,
            tanggalLahir: extractLocalIsoDate(formData.tanggalLahir),
            tanggalLahirAyah: extractLocalIsoDate(formData.tanggalLahirAyah),
            tanggalLahirIbu: extractLocalIsoDate(formData.tanggalLahirIbu),
            telepon: nextTelepon,
            teleponAyah: nextTeleponAyah,
            teleponIbu: nextTeleponIbu,
            nomorHpWali: nextNomorHpWali,
            // Hapus alias lama di root objek agar tidak membayangi field kanonis
            noHp: undefined,
            noHpAyah: undefined,
            noHpIbu: undefined,
            noHpWali: undefined,
            teleponWali: undefined,
            berkasFisik: parsedBerkas,
            nilaiUjian: hasAnyNilai ? parsedNilai : undefined,
            // Reconstruct nested Alamat object
            alamat: {
                detail: formData.alamat,
                desaKelurahan: formData.desaKelurahan,
                kecamatan: formData.kecamatan,
                kabupatenKota: formData.kabupatenKota,
                provinsi: formData.provinsi,
                kodePos: formData.kodePos
            },
            jenjangId: Number(formData.jenjangId),
            anakKe: formData.anakKe ? Number(formData.anakKe) : undefined,
            jumlahSaudara: formData.jumlahSaudara ? Number(formData.jumlahSaudara) : undefined,
            tinggiBadan: formData.tinggiBadan !== '' && formData.tinggiBadan !== undefined ? Number(formData.tinggiBadan) : undefined,
            beratBadan: formData.beratBadan !== '' && formData.beratBadan !== undefined ? Number(formData.beratBadan) : undefined,
            targetJuz: formData.targetJuz !== '' && formData.targetJuz !== undefined ? Number(formData.targetJuz) : undefined,
            // Ensure customData matches the current cleaned state
            customData: JSON.stringify(cleanedCustomForSave)
        } as Pendaftar;

        const uploadPendingFilesToId = async (targetId: number) => {
            const pendingEntries = Object.entries(pendingLocalUploads);
            if (pendingEntries.length === 0) return;
            const failedLabels: string[] = [];
            for (const [fieldKey, pending] of pendingEntries) {
                try {
                    await saveUploadedPendaftarBerkas({
                        pendaftarId: targetId,
                        fieldId: fieldKey,
                        fieldLabel: pending.fieldLabel,
                        file: pending.file,
                        settings,
                        currentUser,
                    });
                } catch (upErr: any) {
                    console.error('Gagal menyimpan berkas pendaftar baru:', pending.fieldLabel, upErr);
                    failedLabels.push(`${pending.fieldLabel} (${upErr?.message || 'error'})`);
                }
            }
            if (failedLabels.length > 0) {
                showAlert(
                    'Data Tersimpan, Sebagian Berkas Gagal',
                    `Data pendaftar sudah tersimpan, namun berkas berikut gagal disimpan ke perangkat: ${failedLabels.join(', ')}. Silakan buka kembali Edit Pendaftar untuk mengunggah ulang.`
                );
            } else {
                showToast(`${pendingEntries.length} berkas berhasil disimpan ke perangkat.`, 'success');
            }
            setPendingLocalUploads({});
        };

        setIsSaving(true);
        try {
            if (pendaftarData?.id) {
                const updateRes = await onUpdate(dataToSave);
                if (updateRes === 'deferred') {
                    return;
                }
            } else {
                const saveRes = await onSave(dataToSave, {
                    onDuplicateResolved: async (targetId: number) => {
                        await uploadPendingFilesToId(targetId);
                    },
                });
                if (saveRes === 'deferred') {
                    return;
                }
                const pendingEntries = Object.entries(pendingLocalUploads);
                if (pendingEntries.length > 0) {
                    if (typeof saveRes === 'number' && saveRes > 0) {
                        await uploadPendingFilesToId(saveRes);
                    } else {
                        showAlert(
                            'Data Tersimpan, Berkas Belum Tersimpan',
                            'ID pendaftar baru tidak dikembalikan. Silakan buka kembali Edit Pendaftar untuk mengunggah berkas lampiran.'
                        );
                        setPendingLocalUploads({});
                    }
                }
            }
            onClose();
        } catch (err: any) {
            showAlert('Gagal Menyimpan Data', err?.message || 'Terjadi kesalahan saat menyimpan data pendaftar.');
        } finally {
            setIsSaving(false);
        }
    };

    const TabButton: React.FC<{ id: string; label: string }> = ({ id, label }) => (
        <button
            type="button"
            onClick={() => setActiveTab(id as any)}
            className={`px-4 py-2 text-sm font-medium rounded-t-lg transition-colors whitespace-nowrap ${
                activeTab === id
                    ? 'border-b-2 border-teal-600 text-teal-600 bg-gray-50'
                    : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'
            }`}
        >
            {label}
        </button>
    );

    const handleOpenPendaftarAttachment = async (fileRef: string) => {
        try {
            await openPsbBerkasPreviewSafe(fileRef, {
                settings,
                currentUser,
                pendaftarId: pendaftarData?.id,
            });
        } catch (err: any) {
            showAlert('Gagal Membuka Berkas', err?.message || 'Pratinjau berkas tidak dapat dibuka.');
        }
    };

    const renderCustomValue = (key: string, val: any) => {
        const stringVal = String(val || '');
        const isUrl = isSafeHttpUrl(stringVal) || (isAttachmentRefValue(stringVal) && !stringVal.startsWith('data:'));
        const isBase64Image = SAFE_IMG.test(stringVal);
        const isBase64Doc = !isBase64Image && SAFE_DOC.test(stringVal);

        if (isUrl) {
            return (
                <div className="flex items-center gap-2 mt-1">
                    <input 
                        type="text" 
                        value={stringVal} 
                        onChange={(e) => handleCustomDataChange(key, e.target.value)}
                        className="flex-grow bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm"
                    />
                    <button
                        type="button"
                        onClick={() => handleOpenPendaftarAttachment(stringVal)}
                        className="bg-blue-100 text-blue-700 px-3 py-2.5 rounded-lg hover:bg-blue-200 text-sm font-medium flex items-center gap-2 shrink-0 cursor-pointer"
                    >
                        <i className="bi bi-box-arrow-up-right"></i> Buka
                    </button>
                </div>
            );
        } else if (isBase64Image) {
            return (
                <div className="mt-1 space-y-2">
                    <img src={stringVal} alt={key} className="max-h-40 rounded border p-1 bg-white" />
                    <button 
                        type="button"
                        onClick={() => {
                            if (!openPreview(stringVal, SAFE_IMG)) {
                                showAlert('Gagal Membuka', 'Pratinjau berkas tidak dapat dibuka di peramban ini.');
                            }
                        }}
                        className="text-xs text-blue-600 hover:underline"
                    >
                        Lihat Ukuran Penuh
                    </button>
                    {/* Hidden input to hold value */}
                    <input type="hidden" value={stringVal} /> 
                </div>
            );
        } else if (isBase64Doc) {
            return (
                <div className="mt-1 flex items-center gap-2">
                    <span className="text-xs text-gray-600 bg-white border border-gray-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
                        <i className="bi bi-file-earmark-pdf-fill text-rose-600"></i> Dokumen PDF (Data URL)
                    </span>
                    <button
                        type="button"
                        onClick={() => {
                            if (!openPreview(stringVal, SAFE_DOC)) {
                                showAlert('Gagal Membuka', 'Pratinjau dokumen tidak dapat dibuka di peramban ini.');
                            }
                        }}
                        className="bg-blue-100 text-blue-700 px-3 py-2 rounded-lg hover:bg-blue-200 text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                        <i className="bi bi-eye"></i> Buka Dokumen
                    </button>
                </div>
            );
        } else {
            const isLongOrFormatted = stringVal.includes('\n') || stringVal.length > 60 || /[#*`_~]/.test(stringVal);
            if (isLongOrFormatted) {
                return (
                    <div className="mt-1">
                        <MarkdownEditor
                            value={stringVal}
                            onChange={(newVal) => handleCustomDataChange(key, newVal)}
                            placeholder={`Isi ${key.replace(/_/g, ' ')}...`}
                            rows={3}
                        />
                    </div>
                );
            }
            return (
                <input 
                    type="text" 
                    value={stringVal} 
                    onChange={(e) => handleCustomDataChange(key, e.target.value)}
                    className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm mt-1"
                />
            );
        }
    };

    const pendidikanOptions = PSB_PENDIDIKAN_OPTIONS;
    const pekerjaanOptions = PSB_PEKERJAAN_OPTIONS;
    const penghasilanOptions = PSB_PENGHASILAN_OPTIONS;
    const statusOrtuOptions = ['Hidup', 'Meninggal', 'Cerai'];
    const hubunganWaliOptions = ['Ayah Kandung', 'Ibu Kandung', 'Kakek/Nenek', 'Paman/Bibi', 'Kakak Kandung', 'Orang Tua Asuh', 'Orang Tua Angkat', 'Lainnya'];

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 z-[70] flex justify-center items-center p-4">
            <div className="bg-white rounded-lg shadow-xl w-full max-w-4xl h-[90vh] flex flex-col">
                <div className="p-5 border-b flex justify-between items-center bg-gray-50 rounded-t-lg">
                    <h3 className="text-xl font-bold text-gray-800">{pendaftarData ? 'Edit' : 'Tambah'} Pendaftar Baru</h3>
                    <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><i className="bi bi-x-lg text-xl"></i></button>
                </div>
                
                <div className="bg-white border-b px-6 pt-2">
                    <nav className="flex space-x-2 overflow-x-auto pb-1 scrollbar-hide">
                        <TabButton id="dataDiri" label="Identitas" />
                        <TabButton id="alamat" label="Alamat" />
                        <TabButton id="ortu" label="Orang Tua" />
                        <TabButton id="sekolah" label="Sekolah" />
                        <TabButton id="seleksi" label="Seleksi & Ujian" />
                        <TabButton id="tambahan" label="Data Tambahan & Dokumen" />
                    </nav>
                </div>

                <div className="flex-grow overflow-y-auto p-6 bg-white">
                    {Boolean(pendaftarData?.santriId) && (
                        <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                            <i className="bi bi-info-circle-fill text-amber-600 mt-0.5 shrink-0"></i>
                            <span>
                                Data pendaftar ini sudah terhubung dengan <strong>Data Santri</strong>. Perubahan biodata (nama, NIK, NISN, tanggal lahir, dll.) di sini hanya memperbarui arsip PSB dan tidak otomatis mengubah Data Santri.
                            </span>
                        </div>
                    )}
                    {/* --- TAB 1: IDENTITAS DIRI --- */}
                    {activeTab === 'dataDiri' && (
                        <div className="space-y-6">
                            <h4 className="font-semibold text-gray-700 border-b pb-2">Identitas Utama</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="md:col-span-2">
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Nama Lengkap *</label>
                                    <input type="text" value={formData.namaLengkap} onChange={e => handleChange('namaLengkap', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-teal-500 focus:border-teal-500" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Nama Hijrah / Panggilan</label>
                                    <input type="text" value={formData.namaHijrah || ''} onChange={e => handleChange('namaHijrah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Jenis Kelamin</label>
                                    <select value={formData.jenisKelamin} onChange={e => handleChange('jenisKelamin', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value="Laki-laki">Laki-laki</option>
                                        <option value="Perempuan">Perempuan</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Tempat Lahir</label>
                                    <input type="text" value={formData.tempatLahir} onChange={e => handleChange('tempatLahir', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Tanggal Lahir</label>
                                    <DateInput value={formData.tanggalLahir ? formData.tanggalLahir.split('T')[0] : ''} onChange={e => handleChange('tanggalLahir', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                </div>
                            </div>

                            <h4 className="font-semibold text-gray-700 border-b pb-2 mt-6">Data Kependudukan & Kontak</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">NIK (Nomor Induk Kependudukan)</label>
                                    <input type="text" value={formData.nik || ''} onChange={e => handleChange('nik', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" maxLength={16} />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">NISN</label>
                                    <input type="text" value={formData.nisn || ''} onChange={e => handleChange('nisn', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Agama</label>
                                    <select value={formData.agama || 'Islam'} onChange={e => handleChange('agama', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value="Islam">Islam</option>
                                        <option value="Lainnya">Lainnya</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Golongan Darah</label>
                                    <select value={formData.golonganDarah || ''} onChange={e => handleChange('golonganDarah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value="">- Belum Diketahui -</option>
                                        <option value="A">A</option>
                                        <option value="B">B</option>
                                        <option value="AB">AB</option>
                                        <option value="O">O</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">No. HP / WA Calon Santri</label>
                                    <input type="tel" inputMode="numeric" value={formData.telepon || ''} onChange={e => handleChange('telepon', normalizePhoneLocal(e.target.value))} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm font-mono" placeholder="081234567890 (Tanpa spasi)" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Kewarganegaraan</label>
                                    <select value={formData.kewarganegaraan || 'WNI'} onChange={e => handleChange('kewarganegaraan', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value="WNI">WNI</option>
                                        <option value="WNA">WNA</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Anak Ke-</label>
                                    <input type="number" value={formData.anakKe || ''} onChange={e => handleChange('anakKe', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Jumlah Saudara</label>
                                    <input type="number" value={formData.jumlahSaudara || ''} onChange={e => handleChange('jumlahSaudara', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Status Keluarga</label>
                                    <select value={formData.statusKeluarga || ''} onChange={e => handleChange('statusKeluarga', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value="">- Pilih -</option>
                                        <option value="Anak Kandung">Anak Kandung</option>
                                        <option value="Anak Yatim">Anak Yatim</option>
                                        <option value="Anak Piatu">Anak Piatu</option>
                                        <option value="Anak Yatim Piatu">Anak Yatim Piatu</option>
                                        <option value="Anak Angkat">Anak Angkat</option>
                                    </select>
                                </div>
                            </div>

                            <h4 className="font-semibold text-gray-700 border-b pb-2 mt-6">Data Fisik, Kesehatan & Bakat</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Tinggi Badan (cm)</label>
                                    <input type="number" value={formData.tinggiBadan || ''} onChange={e => handleChange('tinggiBadan', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" placeholder="Contoh: 155" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Berat Badan (kg)</label>
                                    <input type="number" value={formData.beratBadan || ''} onChange={e => handleChange('beratBadan', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" placeholder="Contoh: 45" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Hobi</label>
                                    <input type="text" value={formData.hobi || ''} onChange={e => handleChange('hobi', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" placeholder="Membaca, Memanah..." />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Cita-Cita</label>
                                    <input type="text" value={formData.citaCita || ''} onChange={e => handleChange('citaCita', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" placeholder="Ulama, Dokter..." />
                                </div>
                                <div className="md:col-span-2 lg:col-span-4">
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Riwayat Penyakit / Alergi Khusus</label>
                                    <input type="text" value={formData.riwayatPenyakit || ''} onChange={e => handleChange('riwayatPenyakit', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" placeholder="Asma, alergi dingin, dll (kosongkan jika tidak ada)" />
                                </div>
                            </div>
                        </div>
                    )}

                    {/* --- TAB 2: ALAMAT & KONTAK --- */}
                    {activeTab === 'alamat' && (
                        <div className="space-y-4">
                            <h4 className="font-semibold text-gray-700 border-b pb-2">Alamat Domisili</h4>
                            <div className="grid grid-cols-1 gap-4">
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Alamat Lengkap (Jalan, RT/RW, Dusun)</label>
                                    <textarea rows={2} value={formData.alamat} onChange={e => handleChange('alamat', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" placeholder="Contoh: Jl. Merdeka No. 10, RT 01/RW 02, Dusun Krajan"></textarea>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Desa / Kelurahan</label>
                                        <input type="text" value={formData.desaKelurahan || ''} onChange={e => handleChange('desaKelurahan', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Kecamatan</label>
                                        <input type="text" value={formData.kecamatan || ''} onChange={e => handleChange('kecamatan', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Kabupaten / Kota</label>
                                        <input type="text" value={formData.kabupatenKota || ''} onChange={e => handleChange('kabupatenKota', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Provinsi</label>
                                        <input type="text" value={formData.provinsi || ''} onChange={e => handleChange('provinsi', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Kode Pos</label>
                                        <input type="text" value={formData.kodePos || ''} onChange={e => handleChange('kodePos', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* --- TAB 3: DATA ORANG TUA --- */}
                    {activeTab === 'ortu' && (
                        <div className="space-y-6">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                {/* Ayah */}
                                <div className="space-y-4">
                                    <h4 className="font-semibold text-gray-700 border-b pb-2">Data Ayah</h4>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Nama Ayah</label>
                                        <input type="text" value={formData.namaAyah || ''} onChange={e => handleChange('namaAyah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">NIK Ayah</label>
                                        <input type="text" value={formData.nikAyah || ''} onChange={e => handleChange('nikAyah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" maxLength={16} />
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        <div>
                                            <label className="block mb-1 text-sm font-medium text-gray-700">Tempat Lahir</label>
                                            <input type="text" value={formData.tempatLahirAyah || ''} onChange={e => handleChange('tempatLahirAyah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                        </div>
                                        <div>
                                            <label className="block mb-1 text-sm font-medium text-gray-700">Tanggal Lahir</label>
                                            <DateInput value={formData.tanggalLahirAyah ? formData.tanggalLahirAyah.split('T')[0] : ''} onChange={e => handleChange('tanggalLahirAyah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                        </div>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Status Ayah</label>
                                        <select value={formData.statusAyah || ''} onChange={e => handleChange('statusAyah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                            <option value="">- Pilih -</option>
                                            {withCurrentOption(statusOrtuOptions, formData.statusAyah).map(s => <option key={s} value={s}>{s}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Pendidikan Terakhir</label>
                                        <select value={formData.pendidikanAyah || ''} onChange={e => handleChange('pendidikanAyah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                            <option value="">- Pilih Pendidikan -</option>
                                            {withCurrentOption(pendidikanOptions, formData.pendidikanAyah).map(p => <option key={p} value={p}>{p}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Pekerjaan</label>
                                        <select value={formData.pekerjaanAyah || ''} onChange={e => handleChange('pekerjaanAyah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                            <option value="">- Pilih Pekerjaan -</option>
                                            {withCurrentOption(pekerjaanOptions, formData.pekerjaanAyah).map(p => <option key={p} value={p}>{p}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Penghasilan Bulanan</label>
                                        <select value={formData.penghasilanAyah || ''} onChange={e => handleChange('penghasilanAyah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                            <option value="">- Pilih Penghasilan -</option>
                                            {withCurrentOption(penghasilanOptions, formData.penghasilanAyah).map(p => <option key={p} value={p}>{p}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">No. HP Ayah</label>
                                        <input type="tel" inputMode="numeric" value={formData.teleponAyah || ''} onChange={e => handleChange('teleponAyah', normalizePhoneLocal(e.target.value))} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm font-mono" placeholder="081234567890" />
                                    </div>
                                </div>

                                {/* Ibu */}
                                <div className="space-y-4">
                                    <h4 className="font-semibold text-gray-700 border-b pb-2">Data Ibu</h4>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Nama Ibu</label>
                                        <input type="text" value={formData.namaIbu || ''} onChange={e => handleChange('namaIbu', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">NIK Ibu</label>
                                        <input type="text" value={formData.nikIbu || ''} onChange={e => handleChange('nikIbu', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" maxLength={16} />
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        <div>
                                            <label className="block mb-1 text-sm font-medium text-gray-700">Tempat Lahir</label>
                                            <input type="text" value={formData.tempatLahirIbu || ''} onChange={e => handleChange('tempatLahirIbu', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                        </div>
                                        <div>
                                            <label className="block mb-1 text-sm font-medium text-gray-700">Tanggal Lahir</label>
                                            <DateInput value={formData.tanggalLahirIbu ? formData.tanggalLahirIbu.split('T')[0] : ''} onChange={e => handleChange('tanggalLahirIbu', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                        </div>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Status Ibu</label>
                                        <select value={formData.statusIbu || ''} onChange={e => handleChange('statusIbu', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                            <option value="">- Pilih -</option>
                                            {withCurrentOption(statusOrtuOptions, formData.statusIbu).map(s => <option key={s} value={s}>{s}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Pendidikan Terakhir</label>
                                        <select value={formData.pendidikanIbu || ''} onChange={e => handleChange('pendidikanIbu', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                            <option value="">- Pilih Pendidikan -</option>
                                            {withCurrentOption(pendidikanOptions, formData.pendidikanIbu).map(p => <option key={p} value={p}>{p}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Pekerjaan</label>
                                        <select value={formData.pekerjaanIbu || ''} onChange={e => handleChange('pekerjaanIbu', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                            <option value="">- Pilih Pekerjaan -</option>
                                            {withCurrentOption(pekerjaanOptions, formData.pekerjaanIbu).map(p => <option key={p} value={p}>{p}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">Penghasilan Bulanan</label>
                                        <select value={formData.penghasilanIbu || ''} onChange={e => handleChange('penghasilanIbu', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                            <option value="">- Pilih Penghasilan -</option>
                                            {withCurrentOption(penghasilanOptions, formData.penghasilanIbu).map(p => <option key={p} value={p}>{p}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-sm font-medium text-gray-700">No. HP Ibu</label>
                                        <input type="tel" inputMode="numeric" value={formData.teleponIbu || ''} onChange={e => handleChange('teleponIbu', normalizePhoneLocal(e.target.value))} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm font-mono" placeholder="081234567890" />
                                    </div>
                                </div>
                            </div>
                            
                            <h4 className="font-semibold text-gray-700 border-b pb-2 mt-6">Data Wali (Jika Ada)</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Nama Wali</label>
                                    <input type="text" value={formData.namaWali || ''} onChange={e => handleChange('namaWali', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">NIK Wali</label>
                                    <input type="text" value={formData.nikWali || ''} onChange={e => handleChange('nikWali', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" maxLength={16} />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">No. HP Wali</label>
                                    <input type="tel" inputMode="numeric" value={formData.nomorHpWali || ''} onChange={e => handleChange('nomorHpWali', normalizePhoneLocal(e.target.value))} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm font-mono" placeholder="081234567890" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Hubungan dengan Santri</label>
                                    <select value={formData.statusWali || ''} onChange={e => handleChange('statusWali', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value="">- Pilih Hubungan -</option>
                                        {withCurrentOption(hubunganWaliOptions, formData.statusWali).map(h => <option key={h} value={h}>{h}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Pendidikan Terakhir Wali</label>
                                    <select value={formData.pendidikanWali || ''} onChange={e => handleChange('pendidikanWali', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value="">- Pilih Pendidikan -</option>
                                        {withCurrentOption(pendidikanOptions, formData.pendidikanWali).map(p => <option key={p} value={p}>{p}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Pekerjaan Wali</label>
                                    <select value={formData.pekerjaanWali || ''} onChange={e => handleChange('pekerjaanWali', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value="">- Pilih Pekerjaan -</option>
                                        {withCurrentOption(pekerjaanOptions, formData.pekerjaanWali).map(p => <option key={p} value={p}>{p}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Penghasilan Wali</label>
                                    <select value={formData.penghasilanWali || ''} onChange={e => handleChange('penghasilanWali', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value="">- Pilih Penghasilan -</option>
                                        {withCurrentOption(penghasilanOptions, formData.penghasilanWali).map(p => <option key={p} value={p}>{p}</option>)}
                                    </select>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* --- TAB 4: SEKOLAH --- */}
                    {activeTab === 'sekolah' && (
                        <div className="space-y-4">
                            <h4 className="font-semibold text-gray-700 border-b pb-2">Pendidikan Sebelumnya & Tujuan</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Mendaftar ke Jenjang</label>
                                    <select value={formData.jenjangId} onChange={e => handleChange('jenjangId', parseInt(e.target.value))} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value={0}>-- Pilih Jenjang --</option>
                                        {settings.jenjang.map(j => <option key={j.id} value={j.id}>{j.nama}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Jalur Pendaftaran</label>
                                    <select value={formData.jalurPendaftaran || 'Reguler'} onChange={e => handleChange('jalurPendaftaran', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm">
                                        <option value="Reguler">Reguler</option>
                                        <option value="Prestasi">Prestasi</option>
                                        <option value="Beasiswa">Beasiswa</option>
                                        <option value="Pindahan">Pindahan</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Gelombang Pendaftaran</label>
                                    <select
                                        value={parsePsbGelombangNumber(formData.gelombang, settings.psbConfig?.activeGelombang || 1)}
                                        onChange={e => handleChange('gelombang', parsePsbGelombangNumber(e.target.value, 1))}
                                        className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm font-semibold text-teal-900"
                                    >
                                        {[1, 2, 3, 4, 5].map(w => (
                                            <option key={w} value={w}>Gelombang {w}</option>
                                        ))}
                                        {parsePsbGelombangNumber(formData.gelombang, 1) > 5 && (
                                            <option value={parsePsbGelombangNumber(formData.gelombang, 1)}>
                                                Gelombang {parsePsbGelombangNumber(formData.gelombang, 1)}
                                            </option>
                                        )}
                                    </select>
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Sekolah Asal</label>
                                    <input type="text" value={formData.asalSekolah || ''} onChange={e => handleChange('asalSekolah', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" placeholder="Nama Sekolah Sebelumnya" />
                                </div>
                                <div>
                                    <label className="block mb-1 text-sm font-medium text-gray-700">Alamat Sekolah Asal</label>
                                    <input type="text" value={formData.alamatSekolahAsal || ''} onChange={e => handleChange('alamatSekolahAsal', e.target.value)} className="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 text-sm" />
                                </div>
                            </div>
                        </div>
                    )}

                    {/* --- TAB 5: SELEKSI & UJIAN --- */}
                    {activeTab === 'seleksi' && (
                        <div className="space-y-6">
                            {/* Status Pendaftaran & Nomor Registrasi */}
                            <div className="p-4 bg-teal-50/70 border border-teal-200 rounded-xl space-y-4">
                                <h4 className="font-bold text-teal-950 text-sm flex items-center gap-2">
                                    <i className="bi bi-shield-check text-teal-700"></i>
                                    Status Alur Seleksi & Nomor Registrasi
                                </h4>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block mb-1 text-xs font-semibold text-gray-700">Tahapan / Status Pendaftar</label>
                                        <select
                                            value={formData.status || 'Baru'}
                                            onChange={e => handleChange('status', e.target.value)}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2.5 text-sm font-semibold text-gray-800 focus:ring-teal-500 focus:border-teal-500"
                                        >
                                            <option value="Baru">Baru (Belum Diverifikasi)</option>
                                            <option value="Verifikasi Berkas">Verifikasi Berkas</option>
                                            <option value="Ujian Masuk">Ujian Masuk / Seleksi</option>
                                            <option value="Cadangan">Cadangan</option>
                                            <option value="Diterima">Diterima (Lulus Seleksi)</option>
                                            <option value="Ditolak">Tidak Lulus / Ditolak</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-xs font-semibold text-gray-700">Nomor Registrasi PSB</label>
                                        <div className="flex gap-2">
                                            <input
                                                type="text"
                                                value={formData.nomorRegistrasi || ''}
                                                onChange={e => handleChange('nomorRegistrasi', e.target.value)}
                                                className="w-full bg-white border border-gray-300 rounded-lg p-2.5 text-sm font-mono font-bold text-teal-900"
                                                placeholder="Contoh: PSB-2025-SMP-0001"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const jenjangName = settings.jenjang.find(j => j.id === Number(formData.jenjangId))?.nama;
                                                    const autoNo = getPsbRegistrationNumber({
                                                        id: pendaftarData?.id || Date.now(),
                                                        tanggalDaftar: formData.tanggalDaftar
                                                    } as any, jenjangName);
                                                    handleChange('nomorRegistrasi', autoNo);
                                                }}
                                                className="px-3 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-xs font-medium whitespace-nowrap"
                                                title="Buat Nomor Registrasi Baru"
                                            >
                                                Auto
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Checklist Berkas Fisik */}
                            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                                    <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                                        <i className="bi bi-file-earmark-check text-slate-700"></i>
                                        Checklist Kelengkapan Berkas Fisik (Posko)
                                    </h4>
                                    <span className="text-xs text-slate-500">Centang dokumen yang diserahkan fisik</span>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 pt-1">
                                    <label className="flex items-center gap-2.5 p-2 bg-white rounded-lg border border-gray-200 text-xs font-medium cursor-pointer hover:bg-teal-50/50">
                                        <input
                                            type="checkbox"
                                            checked={!!formData.berkasFisik?.kk}
                                            onChange={e => handleChange('berkasFisik', { ...formData.berkasFisik, kk: e.target.checked })}
                                            className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 border-gray-300"
                                        />
                                        <span>Fotokopi Kartu Keluarga (KK)</span>
                                    </label>

                                    <label className="flex items-center gap-2.5 p-2 bg-white rounded-lg border border-gray-200 text-xs font-medium cursor-pointer hover:bg-teal-50/50">
                                        <input
                                            type="checkbox"
                                            checked={!!formData.berkasFisik?.akta}
                                            onChange={e => handleChange('berkasFisik', { ...formData.berkasFisik, akta: e.target.checked })}
                                            className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 border-gray-300"
                                        />
                                        <span>Fotokopi Akta Kelahiran</span>
                                    </label>

                                    <label className="flex items-center gap-2.5 p-2 bg-white rounded-lg border border-gray-200 text-xs font-medium cursor-pointer hover:bg-teal-50/50">
                                        <input
                                            type="checkbox"
                                            checked={!!formData.berkasFisik?.ijazahSkl}
                                            onChange={e => handleChange('berkasFisik', { ...formData.berkasFisik, ijazahSkl: e.target.checked })}
                                            className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 border-gray-300"
                                        />
                                        <span>Fotokopi Ijazah / SKL</span>
                                    </label>

                                    <label className="flex items-center gap-2.5 p-2 bg-white rounded-lg border border-gray-200 text-xs font-medium cursor-pointer hover:bg-teal-50/50">
                                        <input
                                            type="checkbox"
                                            checked={!!formData.berkasFisik?.suratSehat}
                                            onChange={e => handleChange('berkasFisik', { ...formData.berkasFisik, suratSehat: e.target.checked })}
                                            className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 border-gray-300"
                                        />
                                        <span>Surat Keterangan Sehat Dokter</span>
                                    </label>

                                    <label className="flex items-center gap-2.5 p-2 bg-white rounded-lg border border-gray-200 text-xs font-medium cursor-pointer hover:bg-teal-50/50">
                                        <input
                                            type="checkbox"
                                            checked={!!formData.berkasFisik?.pasFoto}
                                            onChange={e => handleChange('berkasFisik', { ...formData.berkasFisik, pasFoto: e.target.checked })}
                                            className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 border-gray-300"
                                        />
                                        <span>Pas Foto Calon Santri (3x4)</span>
                                    </label>
                                </div>

                                <div className="pt-2">
                                    <label className="block mb-1 text-xs font-medium text-gray-700">Catatan Administrasi Berkas Fisik</label>
                                    <input
                                        type="text"
                                        value={formData.berkasFisik?.catatanBerkas || ''}
                                        onChange={e => handleChange('berkasFisik', { ...formData.berkasFisik, catatanBerkas: e.target.value })}
                                        className="w-full bg-white border border-gray-300 rounded-lg p-2 text-xs"
                                        placeholder="Contoh: SKL asli belum dilegalisir, janji serahkan saat daftar ulang"
                                    />
                                </div>
                            </div>

                            {/* Lembar Penilaian Ujian Masuk */}
                            <div className="p-4 bg-amber-50/60 border border-amber-200 rounded-xl space-y-4">
                                <div className="flex items-center justify-between border-b border-amber-200/80 pb-2">
                                    <h4 className="font-bold text-amber-950 text-sm flex items-center gap-2">
                                        <i className="bi bi-pencil-square text-amber-800"></i>
                                        Lembar Penilaian Ujian Masuk & Seleksi
                                    </h4>
                                    <span className="text-xs font-bold text-amber-900 bg-amber-100 px-2.5 py-0.5 rounded-full">
                                        Rata-rata:{' '}
                                        {calculatePsbAverageScore({
                                            bacaQuran: formData.nilaiUjian?.bacaQuran !== '' && formData.nilaiUjian?.bacaQuran !== undefined && formData.nilaiUjian?.bacaQuran !== null && !Number.isNaN(Number(formData.nilaiUjian.bacaQuran)) ? Number(formData.nilaiUjian.bacaQuran) : undefined,
                                            tahfizh: formData.nilaiUjian?.tahfizh !== '' && formData.nilaiUjian?.tahfizh !== undefined && formData.nilaiUjian?.tahfizh !== null && !Number.isNaN(Number(formData.nilaiUjian.tahfizh)) ? Number(formData.nilaiUjian.tahfizh) : undefined,
                                            akademik: formData.nilaiUjian?.akademik !== '' && formData.nilaiUjian?.akademik !== undefined && formData.nilaiUjian?.akademik !== null && !Number.isNaN(Number(formData.nilaiUjian.akademik)) ? Number(formData.nilaiUjian.akademik) : undefined,
                                            wawancara: formData.nilaiUjian?.wawancara !== '' && formData.nilaiUjian?.wawancara !== undefined && formData.nilaiUjian?.wawancara !== null && !Number.isNaN(Number(formData.nilaiUjian.wawancara)) ? Number(formData.nilaiUjian.wawancara) : undefined
                                        }) || 0}
                                    </span>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                    <div>
                                        <label className="block mb-1 text-xs font-medium text-gray-700">Tanggal Pelaksanaan Ujian</label>
                                        <DateInput
                                            value={formData.nilaiUjian?.tanggalUjian || ''}
                                            onChange={e => handleChange('nilaiUjian', { ...formData.nilaiUjian, tanggalUjian: e.target.value })}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-xs"
                                        />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-xs font-medium text-gray-700">Ruang / Meja Seleksi</label>
                                        <input
                                            type="text"
                                            value={formData.nilaiUjian?.ruangUjian || ''}
                                            onChange={e => handleChange('nilaiUjian', { ...formData.nilaiUjian, ruangUjian: e.target.value })}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-xs"
                                            placeholder="Ruang 1"
                                        />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-xs font-medium text-gray-700">Nama Penguji / Asatidz</label>
                                        <input
                                            type="text"
                                            value={formData.nilaiUjian?.penguji || ''}
                                            onChange={e => handleChange('nilaiUjian', { ...formData.nilaiUjian, penguji: e.target.value })}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-xs"
                                            placeholder="Ust. Ahmad"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1">
                                    <div>
                                        <label className="block mb-1 text-xs font-semibold text-gray-700">1. Baca Al-Qur'an (0-100)</label>
                                        <input
                                            type="number"
                                            min={0}
                                            max={100}
                                            value={formData.nilaiUjian?.bacaQuran ?? ''}
                                            onChange={e => handleChange('nilaiUjian', { ...formData.nilaiUjian, bacaQuran: e.target.value })}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-sm font-bold font-mono text-center"
                                            placeholder="85"
                                        />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-xs font-semibold text-gray-700">2. Tahfizh/Hafalan (0-100)</label>
                                        <input
                                            type="number"
                                            min={0}
                                            max={100}
                                            value={formData.nilaiUjian?.tahfizh ?? ''}
                                            onChange={e => handleChange('nilaiUjian', { ...formData.nilaiUjian, tahfizh: e.target.value })}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-sm font-bold font-mono text-center"
                                            placeholder="80"
                                        />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-xs font-semibold text-gray-700">3. Diniyah/Akademik (0-100)</label>
                                        <input
                                            type="number"
                                            min={0}
                                            max={100}
                                            value={formData.nilaiUjian?.akademik ?? ''}
                                            onChange={e => handleChange('nilaiUjian', { ...formData.nilaiUjian, akademik: e.target.value })}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-sm font-bold font-mono text-center"
                                            placeholder="78"
                                        />
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-xs font-semibold text-gray-700">4. Wawancara (0-100)</label>
                                        <input
                                            type="number"
                                            min={0}
                                            max={100}
                                            value={formData.nilaiUjian?.wawancara ?? ''}
                                            onChange={e => handleChange('nilaiUjian', { ...formData.nilaiUjian, wawancara: e.target.value })}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-sm font-bold font-mono text-center"
                                            placeholder="90"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                                    <div>
                                        <label className="block mb-1 text-xs font-semibold text-gray-700">Rekomendasi Dewan Penguji</label>
                                        <select
                                            value={formData.nilaiUjian?.rekomendasi || ''}
                                            onChange={e => handleChange('nilaiUjian', { ...formData.nilaiUjian, rekomendasi: e.target.value })}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-xs font-semibold"
                                        >
                                            <option value="">-- Belum Dinilai --</option>
                                            <option value="Sangat Direkomendasikan">Sangat Direkomendasikan</option>
                                            <option value="Direkomendasikan">Direkomendasikan</option>
                                            <option value="Dipertimbangkan">Dipertimbangkan (Cadangan)</option>
                                            <option value="Tidak Direkomendasikan">Tidak Direkomendasikan</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-xs font-semibold text-gray-700">Catatan / Evaluasi Khusus Penguji</label>
                                        <input
                                            type="text"
                                            value={formData.nilaiUjian?.catatanUjian || ''}
                                            onChange={e => handleChange('nilaiUjian', { ...formData.nilaiUjian, catatanUjian: e.target.value })}
                                            className="w-full bg-white border border-gray-300 rounded-lg p-2 text-xs"
                                            placeholder="Contoh: Makharijul huruf baik, tajwid perlu pembinaan dasar"
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* --- TAB 5: DATA TAMBAHAN --- */}
                    {activeTab === 'tambahan' && (
                        <div className="space-y-4">
                            <h4 className="font-semibold text-gray-700 border-b pb-2">Catatan & Data Kustom</h4>
                            <div>
                                <label className="block mb-1 text-sm font-medium text-gray-700">Catatan Panitia / Harapan Wali (Markdown)</label>
                                <MarkdownEditor
                                    value={formData.catatan || ''}
                                    onChange={val => handleChange('catatan', val)}
                                    placeholder="Catatan khusus calon santri, riwayat wawancara, pesan orang tua (mendukung markdown)..."
                                    rows={4}
                                />
                            </div>
                            
                            {Object.keys(parsedCustomData).length > 0 && (
                                <div className="mt-4">
                                    <h5 className="font-bold text-gray-600 mb-2 text-sm uppercase">Data Tambahan (dari Formulir Online)</h5>
                                    <div className="space-y-3 bg-gray-50 p-4 rounded-lg border border-gray-200">
                                        {Object.entries(parsedCustomData).map(([key, val]) => {
                                            const resolvedLabel = resolveCustomFieldLabel(key, settings, Number(formData.jenjangId), val);
                                            return (
                                                <div key={key}>
                                                    <label className="block text-xs font-bold text-gray-700 mb-1">
                                                        {resolvedLabel}
                                                    </label>
                                                    {renderCustomValue(key, val)}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {canManageBerkas && pendaftarData?.id && (
                                <div className="mt-6 p-4 bg-sky-50/70 border border-sky-200 rounded-xl space-y-3">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-sky-200 pb-2.5">
                                        <div>
                                            <h5 className="font-bold text-sky-950 text-sm flex items-center gap-2">
                                                <i className="bi bi-hdd-stack-fill text-sky-700"></i>
                                                Status Lampiran Offline di Perangkat
                                            </h5>
                                            <p className="text-[11px] text-sky-800">
                                                Ringkasan status baca-saja lampiran di perangkat ini. Setelah pendaftar diterima, pratinjau penuh & pengelolaan tersedia di tab Berkas pada profil Santri.
                                            </p>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                                            <button
                                                type="button"
                                                disabled={isPullingBerkas || isDeletingCloudBerkas || !backendSupport.supported || detectedAttachments.length === 0}
                                                onClick={() => handleSaveAttachmentsToDevice(false)}
                                                className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                                            >
                                                {isPullingBerkas ? (
                                                    <i className="bi bi-arrow-repeat animate-spin"></i>
                                                ) : (
                                                    <i className="bi bi-cloud-arrow-down-fill"></i>
                                                )}
                                                Simpan lampiran ke perangkat
                                            </button>
                                            {localBerkasList.some(b => b.statusUnduh === 'gagal' || b.statusUnduh === 'cloud') && backendSupport.supported && (
                                                <button
                                                    type="button"
                                                    disabled={isPullingBerkas || isDeletingCloudBerkas}
                                                    onClick={() => handleSaveAttachmentsToDevice(true)}
                                                    className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                                                >
                                                    <i className="bi bi-arrow-clockwise"></i>
                                                    Ulangi Gagal/Cloud
                                                </button>
                                            )}
                                            {cloudEligibleBerkas.length > 0 && (
                                                <button
                                                    type="button"
                                                    disabled={isPullingBerkas || isDeletingCloudBerkas}
                                                    onClick={handleDeleteCloudCopies}
                                                    className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                                                >
                                                    {isDeletingCloudBerkas ? (
                                                        <i className="bi bi-arrow-repeat animate-spin"></i>
                                                    ) : (
                                                        <i className="bi bi-cloud-slash-fill"></i>
                                                    )}
                                                    Hapus Salinan Cloud ({cloudEligibleBerkas.length})
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {!backendSupport.supported && (
                                        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                                            <i className="bi bi-exclamation-triangle-fill text-amber-600 shrink-0"></i>
                                            <span>
                                                Status provider: <strong>{BERKAS_UNSUPPORTED_BACKEND_LABEL}</strong>. {backendSupport.reason}
                                            </span>
                                        </div>
                                    )}

                                    <label className="flex items-center gap-2 text-xs text-sky-900 cursor-pointer select-none">
                                        <input
                                            type="checkbox"
                                            checked={pullRawBerkas}
                                            onChange={e => setPullRawBerkas(e.target.checked)}
                                            disabled={isPullingBerkas || !backendSupport.supported}
                                            className="w-3.5 h-3.5 rounded text-sky-600 border-gray-300"
                                        />
                                        <span>Simpan gambar asli tanpa kompresi (default: resize maks 1600px JPEG kualitas 0,8)</span>
                                    </label>

                                    {isPullingBerkas && pullProgress && (
                                        <div className="p-2.5 bg-white border border-sky-200 rounded-lg text-xs space-y-1">
                                            <div className="flex justify-between font-semibold text-sky-900">
                                                <span>Mengunduh: {pullProgress.currentLabel}</span>
                                                <span>{pullProgress.completed} / {pullProgress.total}</span>
                                            </div>
                                            <div className="w-full bg-sky-100 rounded-full h-1.5 overflow-hidden">
                                                <div
                                                    className="bg-sky-600 h-1.5 transition-all"
                                                    style={{ width: `${pullProgress.total > 0 ? Math.round((pullProgress.completed / pullProgress.total) * 100) : 0}%` }}
                                                />
                                            </div>
                                        </div>
                                    )}

                                    {pullSummary && !isPullingBerkas && (
                                        <div className="p-2.5 bg-white border border-sky-200 rounded-lg text-xs text-slate-700 flex flex-wrap gap-3">
                                            <span>Total: <strong>{pullSummary.totalAttachments}</strong></span>
                                            <span className="text-emerald-700">Tersimpan: <strong>{pullSummary.saved}</strong></span>
                                            <span className="text-slate-600">Dilewati: <strong>{pullSummary.skipped}</strong></span>
                                            {pullSummary.failed > 0 && <span className="text-red-700">Gagal: <strong>{pullSummary.failed}</strong></span>}
                                            {pullSummary.lockedWaitingUnlock > 0 && <span className="text-amber-700">Menunggu E2EE: <strong>{pullSummary.lockedWaitingUnlock}</strong></span>}
                                            {pullSummary.unsupported > 0 && <span className="text-amber-700">Tidak didukung: <strong>{pullSummary.unsupported}</strong></span>}
                                        </div>
                                    )}

                                    {detectedAttachments.length === 0 && localBerkasList.length === 0 ? (
                                        <p className="text-xs text-slate-500 italic">Belum ada berkas lampiran yang terdeteksi pada pendaftar ini.</p>
                                    ) : (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                            {(detectedAttachments.length > 0 ? detectedAttachments : localBerkasList.map(lb => ({
                                                fieldId: lb.fieldId,
                                                fieldLabel: lb.fieldLabel || lb.fieldId,
                                                jenis: lb.jenis,
                                                sumber: lb.sumber,
                                            }))).map(att => {
                                                const stored = localBerkasList.find(b => b.fieldId === att.fieldId);
                                                const status = stored?.statusUnduh || (!backendSupport.supported ? 'tidak_didukung' : 'cloud');
                                                const statusBadge =
                                                    status === 'tersimpan'
                                                        ? { cls: 'bg-emerald-100 text-emerald-800 border-emerald-200', label: 'Tersimpan offline' }
                                                        : status === 'gagal'
                                                        ? { cls: 'bg-red-100 text-red-800 border-red-200', label: 'Gagal' }
                                                        : status === 'tidak_didukung'
                                                        ? { cls: 'bg-amber-100 text-amber-800 border-amber-200', label: BERKAS_UNSUPPORTED_BACKEND_LABEL }
                                                        : { cls: 'bg-slate-100 text-slate-700 border-slate-200', label: stored?.pesanError || 'Di cloud' };
                                                return (
                                                    <div key={att.fieldId} className="p-2.5 bg-white border border-sky-100 rounded-lg text-xs flex items-center justify-between gap-2">
                                                        <div className="min-w-0">
                                                            <div className="font-semibold text-slate-800 truncate">{att.fieldLabel}</div>
                                                            <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                                                                <span>{stored?.ukuran ? `${(stored.ukuran / 1024).toFixed(1)} KB` : att.sumber.toUpperCase()}</span>
                                                                {stored?.terenkripsi && (
                                                                    <span className="text-indigo-700 font-semibold">• Terenkripsi lokal</span>
                                                                )}
                                                                {stored?.cloudDeletedAt && (
                                                                    <span className="text-amber-800 font-semibold">• Cloud dihapus</span>
                                                                )}
                                                            </div>
                                                        </div>
                                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${statusBadge.cls}`}>
                                                            {statusBadge.label}
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            )}

                            <div className="mt-8 pt-4 border-t border-dashed">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                                    <h5 className="font-bold text-gray-700 flex items-center gap-2 text-sm">
                                        <i className="bi bi-file-earmark-arrow-up text-teal-600"></i>
                                        Unggah Dokumen & Berkas Lampiran
                                    </h5>
                                    {isFirebaseClientConfigReady ? (
                                        <span className="text-[11px] bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-0.5 rounded-full font-semibold flex items-center gap-1 shrink-0">
                                            <i className="bi bi-cloud-check-fill text-blue-600"></i> Cloud: Firebase Storage Aktif
                                        </span>
                                    ) : (
                                        <span className="text-[11px] bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-0.5 rounded-full font-semibold flex items-center gap-1 shrink-0">
                                            <i className="bi bi-hdd-fill text-amber-600"></i> Mode Offline: Penyimpanan Berkas Lokal (IndexedDB)
                                        </span>
                                    )}
                                </div>
                                <p className="text-xs text-gray-500 mb-3">
                                    Unggah file berkas calon santri (format JPG, PNG, WebP, atau PDF maks 5 MB). Berkas offline disimpan ke tabel berkas lokal perangkat sehingga tidak terpotong batas teks formulir.
                                </p>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {(() => {
                                        const docSlots: Array<{ key: string; label: string }> = [];
                                        const seenLabels = new Set<string>();
                                        const addSlot = (key: string, label: string) => {
                                            const norm = label.trim().toLowerCase();
                                            if (!norm || seenLabels.has(norm)) return;
                                            seenLabels.add(norm);
                                            docSlots.push({ key, label: label.trim() });
                                        };

                                        // 1. Standard document slots
                                        ['Kartu Keluarga', 'Akte Kelahiran', 'KTP Orang Tua', 'Ijazah Terakhir', 'Pas Foto'].forEach(stdDoc => {
                                            addSlot(stdDoc, stdDoc);
                                        });

                                        // 2. Configured custom file fields from PSB form design
                                        const customFileFields = getAllConfiguredCustomFields(settings, Number(formData.jenjangId)).filter(
                                            f => f.type === 'file' && f.label
                                        );
                                        customFileFields.forEach(cf => {
                                            const existingRawKey = Object.keys(parsedCustomData).find(
                                                k => resolveCustomFieldLabel(k, settings, Number(formData.jenjangId), parsedCustomData[k]).toLowerCase() === cf.label.trim().toLowerCase()
                                            );
                                            addSlot(existingRawKey || cf.label.trim(), cf.label.trim());
                                        });

                                        // 3. Any uploaded file URLs/data URLs already in parsedCustomData
                                        Object.entries(parsedCustomData).forEach(([k, v]) => {
                                            if (typeof v === 'string' && (v.startsWith('http://') || v.startsWith('https://') || v.startsWith('data:'))) {
                                                const resolvedLbl = resolveCustomFieldLabel(k, settings, Number(formData.jenjangId), v);
                                                addSlot(k, resolvedLbl);
                                            }
                                        });

                                        // 4. Any local files already stored in db.santriBerkas for this pendaftar
                                        localBerkasList.forEach((lb) => {
                                            const label = lb.fieldLabel || resolveCustomFieldLabel(lb.fieldId, settings, Number(formData.jenjangId), '');
                                            addSlot(lb.fieldId, label);
                                        });

                                        return docSlots.map((slot, sIdx) => {
                                            const docName = slot.key;
                                            const displayLabel = slot.label;
                                            const activeKey = parsedCustomData[docName] !== undefined ? docName : displayLabel;
                                            const fileVal = parsedCustomData[docName] ?? parsedCustomData[displayLabel];
                                            const localRow = findLocalBerkasForSlot(docName, displayLabel);
                                            const hasLocalBlob = Boolean(localRow && localRow.statusUnduh === 'tersimpan' && localRow.blob);
                                            const pendingEntry = pendingLocalUploads[activeKey] || pendingLocalUploads[docName];
                                            const hasAnyFile = hasLocalBlob || Boolean(pendingEntry) || Boolean(fileVal);
                                            return (
                                                <div key={`${docName}-${sIdx}`} className="p-3.5 bg-white border border-gray-200 rounded-xl shadow-xs">
                                                    <div className="flex items-center justify-between gap-2 mb-2">
                                                        <label className="block text-xs font-bold text-gray-700">{displayLabel}</label>
                                                        {hasLocalBlob ? (
                                                            <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full font-bold flex items-center gap-1 shrink-0">
                                                                <i className="bi bi-hdd-fill"></i> Tersimpan Lokal
                                                            </span>
                                                        ) : pendingEntry ? (
                                                            <span className="text-[10px] bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full font-bold flex items-center gap-1 shrink-0">
                                                                <i className="bi bi-clock-fill"></i> Menunggu Simpan
                                                            </span>
                                                        ) : fileVal ? (
                                                            <span className="text-[10px] bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-full font-bold flex items-center gap-1 shrink-0">
                                                                <i className="bi bi-check-circle-fill"></i> Terunggah
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                    {hasLocalBlob && localRow && (
                                                        <div className="text-[10px] text-gray-500 mb-2 truncate" title={localRow.namaBerkas || displayLabel}>
                                                            {localRow.namaBerkas || displayLabel}
                                                            {localRow.ukuran ? ` • ${(localRow.ukuran / 1024).toFixed(1)} KB` : ''}
                                                            {localRow.terenkripsi ? ' • Terenkripsi' : ''}
                                                        </div>
                                                    )}
                                                    {!hasLocalBlob && pendingEntry && (
                                                        <div className="text-[10px] text-amber-800 mb-2 truncate" title={pendingEntry.file.name}>
                                                            {pendingEntry.file.name} • {(pendingEntry.file.size / 1024).toFixed(1)} KB (klik Simpan Data)
                                                        </div>
                                                    )}
                                                    <div className="flex items-center gap-2">
                                                        <input 
                                                            type="file" 
                                                            id={`upload-slot-${sIdx}`}
                                                            className="hidden"
                                                            accept="image/*,.pdf"
                                                            onChange={(e) => {
                                                                const file = e.target.files?.[0];
                                                                e.target.value = '';
                                                                if (file) handleFileUpload(activeKey, file, displayLabel);
                                                            }}
                                                        />
                                                        <button 
                                                            type="button"
                                                            onClick={() => document.getElementById(`upload-slot-${sIdx}`)?.click()}
                                                            disabled={!!isUploading}
                                                            className="flex-grow flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-semibold transition-colors border border-slate-300 disabled:opacity-50"
                                                        >
                                                            {isUploading === activeKey ? (
                                                                <i className="bi bi-arrow-repeat animate-spin text-teal-600"></i>
                                                            ) : (
                                                                <i className="bi bi-upload text-teal-600"></i>
                                                            )}
                                                            {isUploading === activeKey ? 'Memproses...' : hasAnyFile ? 'Ganti Berkas' : `Pilih File`}
                                                        </button>
                                                        {hasAnyFile && (
                                                            <>
                                                                {hasLocalBlob && localRow ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => void handleOpenLocalBerkasRow(localRow)}
                                                                        className="px-2.5 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 rounded-lg text-xs font-semibold cursor-pointer"
                                                                        title="Lihat Berkas Lokal"
                                                                    >
                                                                        <i className="bi bi-eye"></i>
                                                                    </button>
                                                                ) : pendingEntry ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleOpenPendingLocalFile(pendingEntry.file)}
                                                                        className="px-2.5 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 rounded-lg text-xs font-semibold cursor-pointer"
                                                                        title="Pratinjau Berkas"
                                                                    >
                                                                        <i className="bi bi-eye"></i>
                                                                    </button>
                                                                ) : isSafeHttpUrl(fileVal) || (typeof fileVal === 'string' && isAttachmentRefValue(fileVal) && !fileVal.startsWith('data:')) ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleOpenPendaftarAttachment(String(fileVal))}
                                                                        className="px-2.5 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 rounded-lg text-xs font-semibold cursor-pointer"
                                                                        title="Buka Pratinjau Berkas Terautentikasi"
                                                                    >
                                                                        <i className="bi bi-box-arrow-up-right"></i>
                                                                    </button>
                                                                ) : typeof fileVal === 'string' && SAFE_DOC.test(fileVal) ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => openPreview(fileVal, SAFE_DOC)}
                                                                        className="px-2.5 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 rounded-lg text-xs font-semibold"
                                                                        title="Lihat Berkas"
                                                                    >
                                                                        <i className="bi bi-eye"></i>
                                                                    </button>
                                                                ) : null}
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleRemoveFile(activeKey, displayLabel)}
                                                                    className="px-2.5 py-2 bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 rounded-lg text-xs font-semibold"
                                                                    title="Hapus Berkas"
                                                                >
                                                                    <i className="bi bi-trash"></i>
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        });
                                    })()}
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                <div className="p-4 border-t bg-gray-50 flex justify-end gap-2 rounded-b-lg">
                    <button type="button" onClick={onClose} disabled={isSaving} className="px-4 py-2 text-gray-600 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg text-sm font-medium disabled:opacity-50">Batal</button>
                    <button type="button" onClick={() => void handleSave()} disabled={isSaving} className="px-6 py-2 bg-teal-600 text-white hover:bg-teal-700 rounded-lg text-sm font-bold shadow-sm disabled:opacity-50">
                        {isSaving ? 'Menyimpan...' : 'Simpan Data'}
                    </button>
                </div>
            </div>
        </div>
    );
};
