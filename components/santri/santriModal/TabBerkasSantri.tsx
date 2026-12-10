import React, { useEffect, useMemo, useRef, useState } from 'react';
import { UseFormReturn } from 'react-hook-form';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../db';
import { Pendaftar, Santri, SantriBerkas, SantriBerkasJenis } from '../../../types';
import { useAppContext } from '../../../AppContext';
import { formatBytes } from '../../../utils/formatters';
import { createSafeBlobPreviewUrl } from '../../../utils/safePreview';
import {
    applyLocalFotoBerkasToSantri,
    BERKAS_UNSUPPORTED_BACKEND_LABEL,
    canAccessSantriBerkas,
    decryptSantriBerkasBlob,
    DEFAULT_BERKAS_JENIS_LABELS,
    deleteAllLocalBerkasForSantri,
    deleteCloudCopiesForBerkasRows,
    deleteCloudCopyForSantriBerkas,
    deleteLocalSantriBerkas,
    detectPendaftarAttachments,
    getSantriBerkasBySantri,
    isAttachmentBackendOfflineSupported,
    isBerkasEligibleForCloudDeletion,
    linkPendaftarBerkasToSantri,
    redownloadSingleSantriBerkas,
    savePendaftarAttachmentsToDevice,
    saveUploadedSantriBerkas,
} from '../../../services/santriBerkasService';

export interface PendingSantriBerkasUpload {
    tempId: string;
    jenis: SantriBerkasJenis;
    fieldLabel: string;
    file: File;
    simpanAsli: boolean;
}

interface TabBerkasSantriProps {
    formMethods: UseFormReturn<Santri>;
    santriData: Santri | null;
    pendingUploads?: PendingSantriBerkasUpload[];
    onChangePendingUploads?: React.Dispatch<React.SetStateAction<PendingSantriBerkasUpload[]>>;
}

interface PreviewState {
    title: string;
    url: string;
    mime: string;
    fileName: string;
}

const ACCEPTED_BERKAS_ATTR = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';

const JENIS_OPTIONS: { value: SantriBerkasJenis; label: string }[] = [
    { value: 'kk', label: 'Kartu Keluarga (KK)' },
    { value: 'akta', label: 'Akta Kelahiran' },
    { value: 'ijazah', label: 'Ijazah / SKL' },
    { value: 'foto', label: 'Pas Foto Santri' },
    { value: 'lainnya', label: 'Berkas Pendukung / Lainnya' },
];

export const TabBerkasSantri: React.FC<TabBerkasSantriProps> = ({
    formMethods,
    santriData,
    pendingUploads = [],
    onChangePendingUploads,
}) => {
    const { settings, currentUser, showToast, showAlert, showConfirmation } = useAppContext();
    const canManageBerkas = canAccessSantriBerkas(currentUser);
    const santriId = santriData?.id || formMethods.watch('id') || 0;
    const isNewSantri = !santriId || santriId <= 0;
    const backendSupport = useMemo(() => isAttachmentBackendOfflineSupported(settings), [settings]);

    const [simpanAsli, setSimpanAsli] = useState(false);
    const [busyId, setBusyId] = useState<number | 'all' | 'pull' | 'cloud-all' | 'upload' | null>(null);
    const [preview, setPreview] = useState<PreviewState | null>(null);

    // Upload form state
    const [uploadJenis, setUploadJenis] = useState<SantriBerkasJenis>('kk');
    const [uploadLabel, setUploadLabel] = useState<string>('');
    const uploadInputRef = useRef<HTMLInputElement | null>(null);
    const replaceInputRef = useRef<HTMLInputElement | null>(null);
    const replaceTargetRef = useRef<{ mode: 'existing'; item: SantriBerkas } | { mode: 'pending'; tempId: string } | null>(null);

    useEffect(() => {
        return () => {
            if (preview?.url) {
                URL.revokeObjectURL(preview.url);
            }
        };
    }, [preview]);

    const linkedData = useLiveQuery(async (): Promise<{
        berkasList: SantriBerkas[];
        linkedPendaftar: Pendaftar | null;
    }> => {
        if (!canManageBerkas || !santriId || santriId <= 0) {
            return { berkasList: [], linkedPendaftar: null };
        }
        const matchingPendaftar = await db.pendaftar.where('santriId').equals(santriId).toArray();
        const linkedPendaftar = matchingPendaftar.find((p) => !p.deleted) || matchingPendaftar[0] || null;
        const berkasList = await getSantriBerkasBySantri(santriId, linkedPendaftar?.id, currentUser);
        return { berkasList, linkedPendaftar };
    }, [canManageBerkas, santriId, currentUser]) || { berkasList: [], linkedPendaftar: null };

    const { berkasList, linkedPendaftar } = linkedData;

    const unpulledRefsCount = useMemo(() => {
        if (!linkedPendaftar) return 0;
        const detected = detectPendaftarAttachments(linkedPendaftar, settings);
        const savedFieldSet = new Set(
            berkasList.filter((b) => b.statusUnduh === 'tersimpan' && b.blob).map((b) => b.fieldId)
        );
        return detected.filter((d) => !savedFieldSet.has(d.fieldId)).length;
    }, [linkedPendaftar, berkasList, settings]);

    if (!canManageBerkas) {
        return (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                Akses ditolak: izin tulis PSB/Santri atau peran Admin diperlukan untuk melihat dan mengelola berkas lokal santri.
            </div>
        );
    }

    const closePreview = () => {
        if (preview?.url) {
            URL.revokeObjectURL(preview.url);
        }
        setPreview(null);
    };

    const showBerkasErrorAlert = (title: string, err: any) => {
        const msg = String(err?.message || 'Terjadi kesalahan saat memproses berkas.');
        if (msg.includes('E2EE_LOCKED')) {
            showAlert(
                'E2EE Terkunci',
                'Berkas lokal terenkripsi aktif. Buka Master Password di Pengaturan > Keamanan E2EE terlebih dahulu.'
            );
        } else {
            showAlert(title, msg);
        }
    };

    const handlePreview = async (item: SantriBerkas) => {
        if (!item.id) return;
        setBusyId(item.id);
        try {
            const plainBlob = await decryptSantriBerkasBlob(item, settings, currentUser);
            const { url, mime } = createSafeBlobPreviewUrl(plainBlob, item.mime);
            if (preview?.url) URL.revokeObjectURL(preview.url);
            setPreview({
                title: item.fieldLabel || item.namaBerkas || item.fieldId,
                url,
                mime,
                fileName: item.namaBerkas || `${item.fieldId}`,
            });
        } catch (err: any) {
            showBerkasErrorAlert('Gagal Pratinjau', err);
        } finally {
            setBusyId(null);
        }
    };

    const handlePreviewPending = (pending: PendingSantriBerkasUpload) => {
        try {
            const { url, mime } = createSafeBlobPreviewUrl(pending.file, pending.file.type);
            if (preview?.url) URL.revokeObjectURL(preview.url);
            setPreview({
                title: pending.fieldLabel || pending.file.name,
                url,
                mime,
                fileName: pending.file.name,
            });
        } catch (err: any) {
            showBerkasErrorAlert('Gagal Pratinjau', err);
        }
    };

    const handleUploadFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        const resolvedLabel = uploadLabel.trim() || DEFAULT_BERKAS_JENIS_LABELS[uploadJenis];

        if (isNewSantri) {
            if (!onChangePendingUploads) return;
            if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
                showAlert('Ukuran Berkas Tidak Valid', 'Ukuran berkas harus antara 1 byte hingga 5 MB.');
                return;
            }
            const allowedExt = /\.(pdf|jpe?g|png|webp)$/i.test(file.name);
            const allowedMime = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(
                (file.type || '').toLowerCase()
            );
            if (!allowedMime && !allowedExt) {
                showAlert('Format Tidak Didukung', 'Gunakan berkas format PDF, JPG, PNG, atau WEBP.');
                return;
            }
            onChangePendingUploads((prev) => [
                ...prev,
                {
                    tempId: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                    jenis: uploadJenis,
                    fieldLabel: resolvedLabel,
                    file,
                    simpanAsli,
                },
            ]);
            setUploadLabel('');
            showToast(`"${resolvedLabel}" siap disimpan bersama data santri baru.`, 'success');
            return;
        }

        setBusyId('upload');
        try {
            await saveUploadedSantriBerkas({
                santriId,
                file,
                fileName: file.name,
                jenis: uploadJenis,
                fieldLabel: resolvedLabel,
                settings,
                currentUser,
                simpanAsliTanpaKompresi: simpanAsli,
            });
            setUploadLabel('');
            showToast(`Berkas "${resolvedLabel}" berhasil diunggah dan disimpan offline.`, 'success');
        } catch (err: any) {
            showBerkasErrorAlert('Gagal Upload Berkas', err);
        } finally {
            setBusyId(null);
        }
    };

    const triggerReplaceExisting = (item: SantriBerkas) => {
        replaceTargetRef.current = { mode: 'existing', item };
        replaceInputRef.current?.click();
    };

    const triggerReplacePending = (tempId: string) => {
        replaceTargetRef.current = { mode: 'pending', tempId };
        replaceInputRef.current?.click();
    };

    const handleReplaceFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        const target = replaceTargetRef.current;
        replaceTargetRef.current = null;
        if (!file || !target) return;

        if (target.mode === 'pending') {
            if (!onChangePendingUploads) return;
            if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
                showAlert('Ukuran Berkas Tidak Valid', 'Ukuran berkas pengganti harus antara 1 byte hingga 5 MB.');
                return;
            }
            onChangePendingUploads((prev) =>
                prev.map((p) => (p.tempId === target.tempId ? { ...p, file, simpanAsli } : p))
            );
            showToast('Berkas antrean berhasil diganti.', 'success');
            return;
        }

        const item = target.item;
        if (!item.id) return;
        setBusyId(item.id);
        try {
            await saveUploadedSantriBerkas({
                santriId,
                file,
                fileName: file.name,
                jenis: item.jenis,
                fieldLabel: item.fieldLabel,
                replaceBerkasId: item.id,
                settings,
                currentUser,
                simpanAsliTanpaKompresi: simpanAsli,
            });
            showToast(
                `Berkas "${item.fieldLabel || item.namaBerkas || item.fieldId}" berhasil diganti dengan salinan baru.`,
                'success'
            );
        } catch (err: any) {
            showBerkasErrorAlert('Gagal Mengganti Berkas', err);
        } finally {
            setBusyId(null);
        }
    };

    const handleRemovePending = (tempId: string) => {
        if (!onChangePendingUploads) return;
        onChangePendingUploads((prev) => prev.filter((p) => p.tempId !== tempId));
    };

    const handleRedownloadItem = async (item: SantriBerkas) => {
        if (!item.id) return;
        setBusyId(item.id);
        try {
            const updated = await redownloadSingleSantriBerkas(item.id, {
                settings,
                currentUser,
                simpanAsliTanpaKompresi: simpanAsli,
            });
            if (updated.statusUnduh === 'tersimpan') {
                showToast(`Berkas "${item.fieldLabel || item.fieldId}" berhasil diunduh ulang.`, 'success');
            } else if (updated.statusUnduh === 'cloud') {
                showToast('E2EE terkunci: buka Master Password dulu sebelum mengunduh ulang.', 'info');
            } else {
                showToast(updated.pesanError || 'Berkas gagal diunduh ulang.', 'info');
            }
        } catch (err: any) {
            showAlert('Gagal Unduh Ulang', err?.message || 'Terjadi kesalahan saat mengunduh ulang berkas.');
        } finally {
            setBusyId(null);
        }
    };

    const handlePullFromLinkedPendaftar = async () => {
        if (!linkedPendaftar) return;
        setBusyId('pull');
        try {
            const summary = await savePendaftarAttachmentsToDevice([linkedPendaftar], {
                settings,
                currentUser,
                simpanAsliTanpaKompresi: simpanAsli,
                onlyFailedOrCloud: true,
            });
            await linkPendaftarBerkasToSantri(linkedPendaftar.id, santriId, currentUser);
            if (summary.saved > 0) {
                showToast(`${summary.saved} berkas berhasil ditarik ke penyimpanan offline.`, 'success');
            } else if (summary.lockedWaitingUnlock > 0) {
                showToast('E2EE terkunci: buka Master Password terlebih dahulu.', 'info');
            } else if (summary.unsupported > 0) {
                showToast(`Lampiran ${BERKAS_UNSUPPORTED_BACKEND_LABEL}.`, 'info');
            } else if (summary.failed > 0) {
                showToast(`${summary.failed} berkas gagal diunduh.`, 'error');
            } else {
                showToast('Semua berkas dari pendaftar sudah tersimpan di perangkat.', 'info');
            }
        } catch (err: any) {
            showAlert('Gagal Tarik Lampiran', err?.message || 'Terjadi kesalahan.');
        } finally {
            setBusyId(null);
        }
    };

    const handleApplyFoto = (item: SantriBerkas) => {
        if (!item.id) return;
        showConfirmation(
            'Jadikan Foto Profil Santri?',
            `Terapkan berkas "${item.fieldLabel || item.fieldId}" sebagai foto profil santri ini? Foto profil saat ini akan diganti dengan gambar lokal tersebut.`,
            async () => {
                setBusyId(item.id!);
                try {
                    const dataUrl = await applyLocalFotoBerkasToSantri(santriId, item.id!, currentUser, settings);
                    formMethods.setValue('fotoUrl', dataUrl, { shouldDirty: false });
                    showToast('Foto profil santri berhasil diperbarui dari berkas lokal.', 'success');
                } catch (err: any) {
                    showAlert('Gagal Memperbarui Foto', err?.message || 'Terjadi kesalahan.');
                } finally {
                    setBusyId(null);
                }
            },
            { confirmText: 'Ya, Terapkan Foto', confirmColor: 'blue' }
        );
    };

    const handleDeleteOne = (item: SantriBerkas) => {
        if (!item.id) return;
        showConfirmation(
            'Hapus Berkas Lokal?',
            `Hapus berkas "${item.fieldLabel || item.fieldId}" dari penyimpanan perangkat ini? Salinan di cloud tidak ikut terhapus.`,
            async () => {
                setBusyId(item.id!);
                try {
                    await deleteLocalSantriBerkas(item.id!, currentUser);
                    showToast('Berkas lokal dihapus dari perangkat.', 'success');
                } catch (err: any) {
                    showAlert('Gagal Menghapus', err?.message || 'Terjadi kesalahan.');
                } finally {
                    setBusyId(null);
                }
            },
            { confirmText: 'Ya, Hapus', confirmColor: 'red' }
        );
    };

    const handleDeleteAllForSantri = () => {
        if (berkasList.length === 0) return;
        showConfirmation(
            'Hapus Semua Berkas Lokal Santri Ini?',
            `Tindakan ini akan menghapus ${berkasList.length} entri berkas lokal milik santri ini dari penyimpanan perangkat. Salinan di cloud tetap aman.`,
            async () => {
                setBusyId('all');
                try {
                    const count = await deleteAllLocalBerkasForSantri(santriId, currentUser);
                    showToast(`${count} berkas lokal santri dihapus.`, 'success');
                } catch (err: any) {
                    showAlert('Gagal Menghapus Semua Berkas', err?.message || 'Terjadi kesalahan.');
                } finally {
                    setBusyId(null);
                }
            },
            { confirmText: 'Ya, Hapus Semua', confirmColor: 'red' }
        );
    };

    const cloudEligibleItems = berkasList.filter((item) => isBerkasEligibleForCloudDeletion(item).eligible);

    const handleDeleteCloudOne = (item: SantriBerkas) => {
        if (!item.id) return;
        const targetCloudDesc =
            item.sumber === 'gas'
                ? 'memindahkan berkas asli ke Trash Google Drive'
                : 'menghapus berkas asli secara permanen dari Firebase Storage';
        showConfirmation(
            'Hapus Salinan Cloud Berkas?',
            `Tindakan ini akan ${targetCloudDesc} untuk "${item.fieldLabel || item.namaBerkas || item.fieldId}". Salinan offline yang sudah tersimpan & terverifikasi di perangkat ini TETAP aman, namun pastikan Anda sudah mencadangkan arsip ZIP berkas lebih dulu.`,
            async () => {
                setBusyId(item.id!);
                try {
                    await deleteCloudCopyForSantriBerkas(item.id!, { settings, currentUser });
                    showToast('Salinan cloud berkas berhasil dihapus; salinan offline tetap tersimpan.', 'success');
                } catch (err: any) {
                    showAlert('Gagal Hapus Salinan Cloud', err?.message || 'Terjadi kesalahan saat menghapus salinan cloud.');
                } finally {
                    setBusyId(null);
                }
            },
            { confirmText: 'Ya, Hapus Salinan Cloud', confirmColor: 'red' }
        );
    };

    const handleDeleteCloudAllForSantri = () => {
        if (cloudEligibleItems.length === 0) return;
        showConfirmation(
            'Hapus Semua Salinan Cloud Santri Ini?',
            `Sebanyak ${cloudEligibleItems.length} berkas santri ini sudah tersimpan & terverifikasi offline. Lanjutkan menghapus salinan cloud (Drive Trash / Firebase Storage)? Salinan offline di perangkat tetap aman, tetapi sebaiknya buat cadangan ZIP berkas dulu.`,
            async () => {
                setBusyId('cloud-all');
                try {
                    const summary = await deleteCloudCopiesForBerkasRows(cloudEligibleItems, {
                        settings,
                        currentUser,
                    });
                    if (summary.failed > 0) {
                        showAlert(
                            'Sebagian Salinan Cloud Gagal Dihapus',
                            `Berhasil: ${summary.deleted}, Gagal: ${summary.failed}. ${summary.errors[0]?.message || ''}`
                        );
                    } else {
                        showToast(`${summary.deleted} salinan cloud berhasil dihapus; salinan offline tetap aman.`, 'success');
                    }
                } catch (err: any) {
                    showAlert('Gagal Hapus Salinan Cloud', err?.message || 'Terjadi kesalahan.');
                } finally {
                    setBusyId(null);
                }
            },
            { confirmText: 'Ya, Hapus Semua Cloud', confirmColor: 'red' }
        );
    };

    const totalSize = berkasList.reduce((acc, item) => acc + (item.ukuran || item.blob?.size || 0), 0);

    return (
        <div className="space-y-4">
            {/* Hidden file inputs */}
            <input
                ref={uploadInputRef}
                type="file"
                accept={ACCEPTED_BERKAS_ATTR}
                onChange={handleUploadFileSelected}
                className="hidden"
            />
            <input
                ref={replaceInputRef}
                type="file"
                accept={ACCEPTED_BERKAS_ATTR}
                onChange={handleReplaceFileSelected}
                className="hidden"
            />

            <div className="p-4 rounded-xl bg-sky-50/70 border border-sky-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <h4 className="text-sm font-bold text-sky-950 flex items-center gap-2">
                        <i className="bi bi-folder2-open text-sky-700"></i>
                        Lampiran Berkas Offline Santri
                    </h4>
                    <p className="text-xs text-sky-800 mt-0.5">
                        {isNewSantri ? (
                            <>
                                Antrean unggahan: <strong>{pendingUploads.length}</strong> berkas (akan disimpan otomatis saat klik <strong>Simpan Data</strong>).
                            </>
                        ) : (
                            <>
                                Total tersimpan: <strong>{berkasList.length}</strong> entri ({formatBytes(totalSize)}). Berkas lokal tidak ikut disinkronkan ke cloud atau cadangan JSON.
                            </>
                        )}
                    </p>
                </div>
                {!isNewSantri && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {linkedPendaftar && unpulledRefsCount > 0 && (
                            <button
                                type="button"
                                disabled={busyId !== null || !backendSupport.supported}
                                onClick={handlePullFromLinkedPendaftar}
                                className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                            >
                                {busyId === 'pull' ? <i className="bi bi-arrow-repeat animate-spin"></i> : <i className="bi bi-cloud-arrow-down-fill"></i>}
                                Tarik Lampiran PSB ({unpulledRefsCount})
                            </button>
                        )}
                        {cloudEligibleItems.length > 0 && (
                            <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={handleDeleteCloudAllForSantri}
                                className="px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                            >
                                {busyId === 'cloud-all' ? <i className="bi bi-arrow-repeat animate-spin"></i> : <i className="bi bi-cloud-slash-fill"></i>}
                                Hapus Salinan Cloud ({cloudEligibleItems.length})
                            </button>
                        )}
                        {berkasList.length > 0 && (
                            <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={handleDeleteAllForSantri}
                                className="px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                            >
                                <i className="bi bi-trash3"></i>
                                Hapus Semua Berkas Lokal
                            </button>
                        )}
                    </div>
                )}
            </div>

            {!isNewSantri && !backendSupport.supported && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                    <i className="bi bi-exclamation-triangle-fill text-amber-600 shrink-0"></i>
                    <span>
                        Backend saat ini (<strong>{backendSupport.provider.toUpperCase()}</strong>) berstatus <strong>{BERKAS_UNSUPPORTED_BACKEND_LABEL}</strong> untuk penarikan ulang dari cloud.
                    </span>
                </div>
            )}

            {/* Panel Upload Berkas Pendaftaran (untuk Edit maupun Tambah Santri Pindahan / Susulan) */}
            <div className="p-4 rounded-xl border border-teal-200 bg-teal-50/50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h5 className="text-xs font-bold text-teal-950 flex items-center gap-1.5">
                            <i className="bi bi-cloud-arrow-up-fill text-teal-700"></i>
                            Upload Berkas Pendaftaran / Fisik Baru
                        </h5>
                        <p className="text-[11px] text-teal-800">
                            {isNewSantri
                                ? 'Tambahkan berkas KK, Akta, Ijazah, atau Foto untuk santri pindahan / susulan di luar PSB.'
                                : 'Tambahkan berkas fisik santri (PDF/JPG/PNG/WEBP, maks. 5 MB) ke penyimpanan lokal perangkat.'}
                        </p>
                    </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-4">
                        <label className="block mb-1 text-[11px] font-semibold text-slate-700">Jenis Berkas</label>
                        <select
                            value={uploadJenis}
                            onChange={(e) => setUploadJenis(e.target.value as SantriBerkasJenis)}
                            className="bg-white border border-slate-300 text-slate-900 text-xs rounded-lg w-full p-2"
                        >
                            {JENIS_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                        </select>
                    </div>
                    <div className="sm:col-span-5">
                        <label className="block mb-1 text-[11px] font-semibold text-slate-700">Label Dokumen (Opsional)</label>
                        <input
                            type="text"
                            value={uploadLabel}
                            onChange={(e) => setUploadLabel(e.target.value)}
                            placeholder={DEFAULT_BERKAS_JENIS_LABELS[uploadJenis]}
                            className="bg-white border border-slate-300 text-slate-900 text-xs rounded-lg w-full p-2"
                        />
                    </div>
                    <div className="sm:col-span-3">
                        <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => uploadInputRef.current?.click()}
                            className="w-full px-3 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 shadow-2xs"
                        >
                            {busyId === 'upload' ? (
                                <i className="bi bi-arrow-repeat animate-spin"></i>
                            ) : (
                                <i className="bi bi-upload"></i>
                            )}
                            Pilih &amp; Upload
                        </button>
                    </div>
                </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                    type="checkbox"
                    checked={simpanAsli}
                    onChange={(e) => setSimpanAsli(e.target.checked)}
                    className="w-4 h-4 rounded text-teal-600 border-gray-300"
                />
                <span>Simpan gambar asli tanpa kompresi saat mengunduh/mengunggah/mengganti berkas (default: 1600px JPEG 0,8)</span>
            </label>

            {isNewSantri ? (
                pendingUploads.length === 0 ? (
                    <div className="p-8 rounded-xl border border-dashed border-slate-300 text-center text-sm text-slate-500 space-y-1.5">
                        <i className="bi bi-file-earmark-arrow-up text-3xl text-slate-300 block"></i>
                        <div>Belum ada berkas yang dipilih untuk santri baru ini.</div>
                        <div className="text-xs text-slate-400">
                            Gunakan panel Upload di atas untuk melampirkan berkas santri pindahan atau susulan.
                        </div>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {pendingUploads.map((pending) => (
                            <div key={pending.tempId} className="p-4 rounded-xl border border-teal-200 bg-white shadow-2xs space-y-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="font-bold text-sm text-slate-800 truncate">
                                            {pending.fieldLabel || pending.file.name}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-slate-500">
                                            <span className="uppercase font-semibold px-1.5 py-0.2 bg-slate-100 rounded border border-slate-200">
                                                {pending.jenis}
                                            </span>
                                            <span>{pending.file.name}</span>
                                            <span>• {formatBytes(pending.file.size)}</span>
                                        </div>
                                    </div>
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold border bg-teal-50 text-teal-800 border-teal-200 shrink-0">
                                        Menunggu Simpan
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                                    <button
                                        type="button"
                                        onClick={() => handlePreviewPending(pending)}
                                        className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center gap-1"
                                    >
                                        <i className="bi bi-eye-fill"></i>
                                        Pratinjau
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => triggerReplacePending(pending.tempId)}
                                        className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-semibold flex items-center gap-1"
                                    >
                                        <i className="bi bi-arrow-left-right"></i>
                                        Ganti Berkas
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleRemovePending(pending.tempId)}
                                        className="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold flex items-center gap-1 ml-auto"
                                    >
                                        <i className="bi bi-trash"></i>
                                        Hapus
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                )
            ) : berkasList.length === 0 ? (
                <div className="p-8 rounded-xl border border-dashed border-slate-300 text-center text-sm text-slate-500 space-y-2">
                    <i className="bi bi-inbox text-3xl text-slate-300 block"></i>
                    <div>Belum ada berkas lampiran yang tersimpan secara offline untuk santri ini.</div>
                    {linkedPendaftar && unpulledRefsCount > 0 && (
                        <div className="text-xs text-sky-700">
                            Terdeteksi {unpulledRefsCount} lampiran di data PSB pendaftar. Klik tombol <strong>Tarik Lampiran PSB</strong> di atas untuk mengunduh, atau unggah berkas fisik langsung melalui form di atas.
                        </div>
                    )}
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {berkasList.map((item) => {
                        const isSaved = item.statusUnduh === 'tersimpan' && !!item.blob;
                        const isImage = item.mime?.startsWith('image/');
                        const statusInfo =
                            item.statusUnduh === 'tersimpan'
                                ? { label: 'Tersimpan offline', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' }
                                : item.statusUnduh === 'gagal'
                                ? { label: 'Gagal', cls: 'bg-red-100 text-red-800 border-red-200' }
                                : item.statusUnduh === 'tidak_didukung'
                                ? { label: BERKAS_UNSUPPORTED_BACKEND_LABEL, cls: 'bg-amber-100 text-amber-800 border-amber-200' }
                                : { label: 'Hanya di cloud', cls: 'bg-slate-100 text-slate-700 border-slate-200' };

                        return (
                            <div key={item.id ?? item.fieldId} className="p-4 rounded-xl border border-slate-200 bg-white shadow-2xs space-y-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="font-bold text-sm text-slate-800 truncate">
                                            {item.fieldLabel || item.namaBerkas || item.fieldId}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-slate-500">
                                            <span className="uppercase font-semibold px-1.5 py-0.2 bg-slate-100 rounded border border-slate-200">
                                                {item.jenis}
                                            </span>
                                            {item.sumber === 'lokal' && (
                                                <span className="px-1.5 py-0.2 bg-teal-50 text-teal-700 border border-teal-200 rounded font-semibold">
                                                    Upload Lokal
                                                </span>
                                            )}
                                            <span>{item.mime || item.sumber.toUpperCase()}</span>
                                            {item.ukuran > 0 && <span>• {formatBytes(item.ukuran)}</span>}
                                            {item.terenkripsi && (
                                                <span className="text-indigo-700 font-semibold flex items-center gap-0.5">
                                                    <i className="bi bi-lock-fill"></i> Terenkripsi lokal
                                                </span>
                                            )}
                                            {item.cloudDeletedAt && (
                                                <span className="text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded font-semibold flex items-center gap-0.5">
                                                    <i className="bi bi-cloud-slash"></i> Cloud dihapus
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${statusInfo.cls}`}>
                                        {statusInfo.label}
                                    </span>
                                </div>

                                {item.pesanError && item.statusUnduh !== 'tersimpan' && (
                                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                                        {item.pesanError}
                                    </div>
                                )}

                                {item.sha256 && (
                                    <div className="text-[10px] font-mono text-slate-400 truncate">
                                        SHA-256: {item.sha256}
                                    </div>
                                )}

                                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                                    {isSaved && (
                                        <button
                                            type="button"
                                            disabled={busyId !== null}
                                            onClick={() => handlePreview(item)}
                                            className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
                                        >
                                            <i className="bi bi-eye-fill"></i>
                                            Pratinjau
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        disabled={busyId !== null}
                                        onClick={() => triggerReplaceExisting(item)}
                                        title="Ganti berkas rusak/buram dengan file scan atau foto fisik yang lebih jelas"
                                        className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
                                    >
                                        <i className={`bi ${busyId === item.id ? 'bi-arrow-repeat animate-spin' : 'bi-arrow-left-right'}`}></i>
                                        Ganti Berkas
                                    </button>
                                    {item.sumber !== 'lokal' && Boolean(item.sumberRef) && (
                                        <button
                                            type="button"
                                            disabled={busyId !== null || !backendSupport.supported || Boolean(item.cloudDeletedAt)}
                                            onClick={() => handleRedownloadItem(item)}
                                            title={item.cloudDeletedAt ? 'Salinan cloud telah dihapus' : 'Unduh ulang dari cloud'}
                                            className="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
                                        >
                                            <i className={`bi ${busyId === item.id ? 'bi-arrow-repeat animate-spin' : 'bi-arrow-clockwise'}`}></i>
                                            Unduh Ulang
                                        </button>
                                    )}
                                    {isSaved && isImage && (
                                        <button
                                            type="button"
                                            disabled={busyId !== null}
                                            onClick={() => handleApplyFoto(item)}
                                            className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
                                        >
                                            <i className="bi bi-person-bounding-box"></i>
                                            Jadikan Foto Profil
                                        </button>
                                    )}
                                    {isBerkasEligibleForCloudDeletion(item).eligible && (
                                        <button
                                            type="button"
                                            disabled={busyId !== null}
                                            onClick={() => handleDeleteCloudOne(item)}
                                            title="Hapus salinan berkas di cloud (salinan offline tetap dipertahankan)"
                                            className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
                                        >
                                            <i className="bi bi-cloud-slash"></i>
                                            Hapus Cloud
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        disabled={busyId !== null}
                                        onClick={() => handleDeleteOne(item)}
                                        className="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold flex items-center gap-1 ml-auto disabled:opacity-50"
                                    >
                                        <i className="bi bi-trash"></i>
                                        Hapus Lokal
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {preview && (
                <div className="fixed inset-0 bg-black/75 z-[110] flex items-center justify-center p-4" onClick={closePreview}>
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
                        <div className="p-4 border-b flex items-center justify-between bg-slate-50">
                            <div className="font-bold text-sm text-slate-800 truncate">{preview.title}</div>
                            <div className="flex items-center gap-2">
                                <a
                                    href={preview.url}
                                    download={preview.fileName}
                                    className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5"
                                >
                                    <i className="bi bi-download"></i>
                                    Simpan File
                                </a>
                                <button
                                    type="button"
                                    onClick={closePreview}
                                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200"
                                >
                                    <i className="bi bi-x-lg"></i>
                                </button>
                            </div>
                        </div>
                        <div className="p-4 flex-1 overflow-auto flex items-center justify-center bg-slate-100">
                            {preview.mime === 'application/pdf' ? (
                                <iframe
                                    src={preview.url}
                                    title={preview.title}
                                    className="w-full h-[70vh] rounded-lg border bg-white"
                                />
                            ) : (
                                <img
                                    src={preview.url}
                                    alt={preview.title}
                                    className="max-w-full max-h-[72vh] object-contain rounded-lg shadow-sm bg-white"
                                />
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

