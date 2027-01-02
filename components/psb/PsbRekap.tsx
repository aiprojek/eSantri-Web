import React, { Suspense, useState, useMemo, useEffect, useRef } from 'react';
import { useAppContext } from '../../AppContext';
import { useSantriContext } from '../../contexts/SantriContext';
import { Pendaftar, PondokSettings, Santri, RiwayatStatus, Tagihan, PendaftarStatus, PsbConfig, PsbCloudProvider } from '../../types';
import { db } from '../../db';
import { loadSyncService } from '../../utils/lazyCloudServices';
import { loadFirebaseRealtimeRuntime } from '../../utils/lazyFirebaseRuntimes';
import { buildStandardExportFileName } from '../../utils/exportFileName';
import { generateSyncSafeId } from '../../utils/idGenerator';
import { generateNis } from '../../utils/nisGenerator';
import { ensureAcademicYearInSettings, normalizeAcademicYearLabel } from '../../utils/academicYear';
import { logActivity, setAuditSyncMute } from '../../services/logService';
import {
    buildPsbGasScriptV31,
    clearPsbGasProbeCache,
    clearPsbSupabaseProbeCache,
    clearPsbWorkerProbeCache,
    decryptPsbCloudRowsWithReport,
    fetchPsbFromCloudWithMeta,
    generatePsbAdminKey,
    generatePsbPublicKey,
    getPsbCloudProviderMeta,
    isPsbCloudEndpointValid,
    PSB_CLOUDFLARE_D1_WORKER_SCRIPT,
    PSB_CLOUDFLARE_R2_WORKER_SCRIPT,
    PSB_SUPABASE_SQL_SETUP,
} from '../../services/psbCloudService';
import { decryptAnyEnvelope, ensureDeviceVaultHydrated, isDeviceUnlockedForConfig, tryParseE2eeEnvelope } from '../../services/e2eeService';
import { sanitizePendaftar } from '../../utils/sanitizePendaftar';
import { isWrittenTestSubmissionRow } from './utils/psbWrittenTestUtils';
import { LoadingFallback } from '../common/LoadingFallback';
import { PsbExamCardModal } from './modals/PsbExamCardModal';
import { PsbAcceptanceModal, PsbAcceptanceWaOption, PsbAttachmentOption, PsbBillingOption, PsbPlacementOption } from './modals/PsbAcceptanceModal';
import { PsbAcceptanceWaModal, PsbAcceptanceWaQueueItem, PsbWaModalTone } from './modals/PsbAcceptanceWaModal';
import { PsbDecisionWaOption, PsbStatusDecisionModal } from './modals/PsbStatusDecisionModal';
import { PsbPrintFormModal } from './modals/PsbPrintFormModal';
import { PsbGasConfigModal } from './modals/PsbGasConfigModal';
import { PsbAnnouncementModal } from './modals/PsbAnnouncementModal';
import { PsbDashboardReportModal } from './modals/PsbDashboardReportModal';
import { PsbArchiveHistoryModal } from './modals/PsbArchiveHistoryModal';
import { PsbPendaftarListPrintModal } from './modals/PsbPendaftarListPrintModal';
import {
    BERKAS_UNSUPPORTED_BACKEND_LABEL,
    buildPsbArchiveZip,
    canAccessSantriBerkas,
    deleteCloudCopiesForPendaftarList,
    DeleteCloudCopySummary,
    isAttachmentBackendOfflineSupported,
    isAttachmentRefValue,
    linkPendaftarBerkasToSantri,
    openPsbBerkasPreviewSafe,
    SaveAttachmentsProgress,
    SaveAttachmentsSummary,
    savePendaftarAttachmentsToDevice,
} from '../../services/santriBerkasService';
import {
    buildConsolidatedPendaftarUpdates,
    deriveDeterministicPsbId,
    findMatchingPendaftarInPool,
    getPsbRegistrationNumber,
    calculatePsbAverageScore,
    hasPsbExamScore,
    generatePsbAcceptanceMessage,
    generatePsbDecisionMessage,
    openWhatsappChat,
    healPendaftarRecord,
    healPendaftarRecordWithDetails,
    getPendaftarPhone,
    getPendaftarWaliName,
    mergePendaftarRecordsPreservingProgress,
    normalizePhoneLocal,
    reconcileDuplicatePendaftarInDb,
    resolvePendaftarTahunAjaran,
    matchesPsbTahunAjaran,
    resolveJenjangIdFromInput,
    isSamePendaftarIdentity,
    getPsbAcademicYearOptions,
    extractDriveFolderId,
    withPsbCloudSubmissionId,
    parsePsbCustomDataSafe,
    getTodayIsoDateLocal,
    extractLocalIsoDate,
    formatIndonesianDateSafe,
    parsePsbGelombangNumber,
    resolvePendaftarGelombang,
    PSB_ALL_STANDARD_FIELD_KEYS
} from './utils/psbUtils';

import {
    checkPendaftarAgainstSantriPool,
    describeExistingSantriLocation,
    partitionPendaftarForAcceptance,
} from './utils/psbAcceptanceGuard';

const PendaftarModal = React.lazy(() => import('./modals/PendaftarModal').then((module) => ({ default: module.PendaftarModal })));
const BulkPendaftarEditor = React.lazy(() => import('./modals/BulkPendaftarEditor').then((module) => ({ default: module.BulkPendaftarEditor })));

interface PsbRekapProps {
    pendaftarList: Pendaftar[];
    settings: PondokSettings;
    onUpdateList: () => void;
    canWrite: boolean;
    onSaveConfig?: (newConfig: PsbConfig) => void;
}

export const PsbRekap: React.FC<PsbRekapProps> = ({ pendaftarList, settings, onUpdateList, canWrite, onSaveConfig }) => {
    const { showToast, showConfirmation, showAlert, currentUser, onUpdateSettings } = useAppContext();
    const { santriList, setSantriFilters } = useSantriContext();
    const { activeYear: defaultActiveYear } = getPsbAcademicYearOptions(settings);
    const activePsbTa = (settings.psbConfig?.tahunAjaranAktif || defaultActiveYear || '').trim();

    const [searchTerm, setSearchTerm] = useState('');
    const [filterTahunAjaran, setFilterTahunAjaran] = useState<string>(activePsbTa);
    const [filterGelombang, setFilterGelombang] = useState<string>('');

    const prevActivePsbTaRef = useRef<string>(activePsbTa);
    useEffect(() => {
        const prev = prevActivePsbTaRef.current;
        if (prev !== activePsbTa) {
            setFilterTahunAjaran(current => (current === prev ? activePsbTa : current));
            prevActivePsbTaRef.current = activePsbTa;
        }
    }, [activePsbTa]);

    const promptPromoteRejectedReRegistrations = (
        candidates: Array<{ pendaftar: Pendaftar; existingWave: number; incomingWave: number; incoming?: Partial<Pendaftar> }>,
        sourceLabel: string,
        onAfterPromote?: (promotedRecords: Pendaftar[]) => Promise<void>
    ) => {
        if (candidates.length === 0) return;
        const preview = candidates
            .slice(0, 5)
            .map((c) => `• ${c.pendaftar.namaLengkap} (Gel. ${c.existingWave} → Gel. ${c.incomingWave})`)
            .join('\n');
        const extra = candidates.length > 5 ? `\n(+${candidates.length - 5} pendaftar lainnya)` : '';
        showConfirmation(
            'Pendaftar Ditolak Mendaftar Ulang',
            `Ditemukan ${candidates.length} pendaftar dari ${sourceLabel} yang sebelumnya berstatus "Ditolak" dan mendaftar ulang di gelombang baru:\n\n${preview}${extra}\n\nPindahkan ke gelombang baru, ubah status menjadi "Baru", perbarui tanggal daftar ke hari ini, dan arsipkan nilai ujian lama ke catatan agar dapat dinilai ulang?`,
            async () => {
                const now = Date.now();
                const nowIso = new Date(now).toISOString();
                const updates: Pendaftar[] = [];
                for (const item of candidates) {
                    const latest = await db.pendaftar.get(item.pendaftar.id);
                    const base = latest || item.pendaftar;
                    const customObj = { ...parsePsbCustomDataSafe(base.customData) };
                    for (const k of Object.keys(customObj)) {
                        const nk = k.toLowerCase().replace(/^custom_/, '').replace(/[^a-z0-9]/g, '');
                        if (nk === 'gelombang' || nk === 'gelombangpendaftaran') delete customObj[k];
                    }
                    const noteLines: string[] = [];
                    const prevNote = (base.catatan || '').trim();
                    if (prevNote) noteLines.push(prevNote);
                    const oldScores = base.nilaiUjian;
                    if (oldScores) {
                        const scoreParts: string[] = [];
                        if (oldScores.bacaQuran !== undefined && oldScores.bacaQuran !== null && String(oldScores.bacaQuran).trim() !== '') scoreParts.push(`Qur'an: ${oldScores.bacaQuran}`);
                        if (oldScores.tahfizh !== undefined && oldScores.tahfizh !== null && String(oldScores.tahfizh).trim() !== '') scoreParts.push(`Tahfidz: ${oldScores.tahfizh}`);
                        if (oldScores.akademik !== undefined && oldScores.akademik !== null && String(oldScores.akademik).trim() !== '') scoreParts.push(`Akademik: ${oldScores.akademik}`);
                        if (oldScores.wawancara !== undefined && oldScores.wawancara !== null && String(oldScores.wawancara).trim() !== '') scoreParts.push(`Wawancara: ${oldScores.wawancara}`);
                        if (scoreParts.length > 0) {
                            noteLines.push(`Arsip nilai Gel. ${item.existingWave}: ${scoreParts.join(', ')}.`);
                        }
                    }
                    noteLines.push(`Daftar ulang Gel. ${item.incomingWave} (sebelumnya Ditolak di Gel. ${item.existingWave}).`);
                    const inc = item.incoming;
                    const refreshedAlamat = inc?.alamat && Object.values(inc.alamat).some(v => typeof v === 'string' && v.trim() !== '')
                        ? { ...(base.alamat || {}), ...Object.fromEntries(Object.entries(inc.alamat).filter(([, v]) => typeof v === 'string' && v.trim() !== '')) }
                        : base.alamat;
                    updates.push(
                        sanitizePendaftar({
                            ...base,
                            ...(inc?.noHp?.trim() ? { noHp: inc.noHp.trim() } : {}),
                            ...(inc?.telepon?.trim() ? { telepon: inc.telepon.trim() } : {}),
                            ...(inc?.nomorHpWali?.trim() ? { nomorHpWali: inc.nomorHpWali.trim() } : {}),
                            ...(inc?.noHpWali?.trim() ? { noHpWali: inc.noHpWali.trim() } : {}),
                            ...(inc?.teleponAyah?.trim() ? { teleponAyah: inc.teleponAyah.trim() } : {}),
                            ...(inc?.noHpAyah?.trim() ? { noHpAyah: inc.noHpAyah.trim() } : {}),
                            ...(inc?.teleponIbu?.trim() ? { teleponIbu: inc.teleponIbu.trim() } : {}),
                            ...(inc?.noHpIbu?.trim() ? { noHpIbu: inc.noHpIbu.trim() } : {}),
                            ...(inc?.namaWali?.trim() ? { namaWali: inc.namaWali.trim() } : {}),
                            alamat: refreshedAlamat,
                            gelombang: item.incomingWave,
                            status: 'Baru',
                            tanggalDaftar: nowIso,
                            tanggalMasuk: nowIso,
                            tanggalStatus: nowIso,
                            nilaiUjian: undefined,
                            catatan: noteLines.join('\n'),
                            customData: Object.keys(customObj).length > 0 ? JSON.stringify(customObj) : '{}',
                            lastModified: now,
                        })
                    );
                }
                if (updates.length > 0) {
                    await db.pendaftar.bulkPut(updates);
                    await logActivity(
                        'UPDATE',
                        'pendaftar',
                        're-register-gelombang',
                        { count: updates.length },
                        { source: sourceLabel, status: 'Baru' },
                        currentUser?.username || 'Admin'
                    );
                    onUpdateList();
                    showToast(`${updates.length} pendaftar dipindahkan ke gelombang baru dengan status "Baru".`, 'success');
                    if (onAfterPromote) {
                        await onAfterPromote(updates);
                    }
                }
            },
            {
                confirmText: 'Pindahkan & Reset ke Baru',
                confirmColor: 'blue',
            }
        );
    };
    const [filterJenjang, setFilterJenjang] = useState('');
    const [filterStatus, setFilterStatus] = useState('');
    const [waInput, setWaInput] = useState('');
    const [isWaModalOpen, setIsWaModalOpen] = useState(false);
    const [isSyncing, setIsSyncing] = useState(false);
    const [isGasModalOpen, setIsGasModalOpen] = useState(false);
    
    const [isPendaftarModalOpen, setIsPendaftarModalOpen] = useState(false);
    const [editingPendaftar, setEditingPendaftar] = useState<Pendaftar | null>(null);
    const [examCardPendaftar, setExamCardPendaftar] = useState<Pendaftar | null>(null);
    const [acceptancePendaftar, setAcceptancePendaftar] = useState<Pendaftar | null>(null);
    const [printFormPendaftar, setPrintFormPendaftar] = useState<Pendaftar | null>(null);
    const [bulkPrintFormList, setBulkPrintFormList] = useState<Pendaftar[] | null>(null);
    const [bulkExamCardList, setBulkExamCardList] = useState<Pendaftar[] | null>(null);
    const [bulkAcceptanceList, setBulkAcceptanceList] = useState<Pendaftar[] | null>(null);
    const [acceptanceWaQueue, setAcceptanceWaQueue] = useState<PsbAcceptanceWaQueueItem[] | null>(null);
    const [acceptanceWaMeta, setAcceptanceWaMeta] = useState<{
        title: string;
        subtitle: string;
        tone: PsbWaModalTone;
    } | null>(null);
    const [decisionModalState, setDecisionModalState] = useState<{
        status: 'Cadangan' | 'Ditolak';
        items: Pendaftar[];
        isBulk: boolean;
        allowOverrideAccepted?: boolean;
    } | null>(null);
    const [selectedIds, setSelectedIds] = useState<number[]>([]);
    const [bulkStatusTarget, setBulkStatusTarget] = useState<PendaftarStatus | '__delete__' | ''>('');
    const [isBulkEditorOpen, setIsBulkEditorOpen] = useState(false);
    const [isArchiving, setIsArchiving] = useState(false);
    const [isAnnouncementModalOpen, setIsAnnouncementModalOpen] = useState(false);
    const [isReportModalOpen, setIsReportModalOpen] = useState(false);
    const [isArchiveModalOpen, setIsArchiveModalOpen] = useState(false);
    const [isListPrintModalOpen, setIsListPrintModalOpen] = useState(false);
    const [listPrintInitialScope, setListPrintInitialScope] = useState<'filtered' | 'selected' | 'all_year'>('filtered');
    const [legacyBackendAlert, setLegacyBackendAlert] = useState<{
        provider: PsbCloudProvider;
        scriptVersion: number | null;
        copied: boolean;
    } | null>(null);
    const [quarantinedPlaintextRows, setQuarantinedPlaintextRows] = useState<{ rows: any[]; source: string } | null>(null);
    const [isReencryptingPlaintext, setIsReencryptingPlaintext] = useState(false);

    const canManageBerkas = canAccessSantriBerkas(currentUser);
    const berkasBackendSupport = useMemo(() => isAttachmentBackendOfflineSupported(settings), [settings]);
    const [isBulkBerkasModalOpen, setIsBulkBerkasModalOpen] = useState(false);
    const [isPullingBulkBerkas, setIsPullingBulkBerkas] = useState(false);
    const [bulkBerkasRaw, setBulkBerkasRaw] = useState(false);
    const [bulkBerkasProgress, setBulkBerkasProgress] = useState<SaveAttachmentsProgress | null>(null);
    const [bulkBerkasSummary, setBulkBerkasSummary] = useState<SaveAttachmentsSummary | null>(null);
    const [isDeletingBulkCloud, setIsDeletingBulkCloud] = useState(false);
    const [bulkCloudDeleteSummary, setBulkCloudDeleteSummary] = useState<DeleteCloudCopySummary | null>(null);
    const [isZipArchiveModalOpen, setIsZipArchiveModalOpen] = useState(false);
    const [zipFriendlyName, setZipFriendlyName] = useState(false);
    const [zipProgress, setZipProgress] = useState<{ processedPendaftar: number; totalPendaftar: number; currentName: string; fileCount: number } | null>(null);

    // Submission method from settings
    const rawMethod = settings.psbConfig?.submissionMethod || 'whatsapp';
    const method = rawMethod === 'portal' ? 'hybrid' : rawMethod;
    const scriptUrl = settings.psbConfig?.googleScriptUrl || '';

    const lastAutoHealSignatureRef = useRef<string>('');
    const isAutoHealingRef = useRef<boolean>(false);

    // Auto-heal existing pendaftar records and consolidate any duplicate identity twins (e.g. stale 'Baru' copies)
    useEffect(() => {
        if (!canWrite || !pendaftarList || pendaftarList.length === 0 || isAutoHealingRef.current) return;
        const updatesById = new Map<number, Pendaftar>();
        let hasNonNumericKey = false;
        const normalizedPool: Pendaftar[] = pendaftarList.map((p) => {
            const isValidNumericId =
                typeof p.id === 'number' && Number.isFinite(p.id) && p.id > 0 && Math.floor(p.id) === p.id;
            if (!isValidNumericId) {
                hasNonNumericKey = true;
            }
            const { healed, changed } = healPendaftarRecordWithDetails(p, settings);
            const clean = sanitizePendaftar(healed);
            if (changed && isValidNumericId) {
                updatesById.set(clean.id, clean);
            }
            return clean;
        });
        const consolidated = hasNonNumericKey
            ? []
            : buildConsolidatedPendaftarUpdates(normalizedPool, activePsbTa);
        for (const row of consolidated) {
            updatesById.set(row.id, row);
        }
        const recordsToUpdate = Array.from(updatesById.values());
        if (recordsToUpdate.length > 0 || hasNonNumericKey) {
            const batchSig = `${activePsbTa}::${recordsToUpdate.map((r) => `${r.id}:${r.lastModified || 0}:${r.status}`).join(',')}${hasNonNumericKey ? ':nnk' : ''}`;
            if (lastAutoHealSignatureRef.current === batchSig) {
                return;
            }
            lastAutoHealSignatureRef.current = batchSig;
            isAutoHealingRef.current = true;
            void (async () => {
                setAuditSyncMute(true);
                try {
                    await db.transaction('rw', db.pendaftar, async () => {
                        if (recordsToUpdate.length > 0) {
                            await db.pendaftar.bulkPut(recordsToUpdate);
                        }
                        await reconcileDuplicatePendaftarInDb(db, activePsbTa);
                    });
                    onUpdateList();
                } catch (err) {
                    console.warn('Auto-heal pendaftar warning:', err);
                } finally {
                    setAuditSyncMute(false);
                    isAutoHealingRef.current = false;
                }
            })();
        }
    }, [canWrite, pendaftarList, settings, activePsbTa, onUpdateList]);

    const healedPendaftarList = useMemo(() => {
        return pendaftarList.map(p => healPendaftarRecord(p, settings));
    }, [pendaftarList, settings]);

    useEffect(() => {
        if (selectedIds.length === 0) return;
        const validIds = new Set(healedPendaftarList.map(p => p.id));
        setSelectedIds(prev => {
            const next = prev.filter(id => validIds.has(id));
            return next.length === prev.length ? prev : next;
        });
    }, [healedPendaftarList, selectedIds.length]);

    const tahunAjaranOptions = useMemo(() => {
        const { options } = getPsbAcademicYearOptions(settings);
        const set = new Set<string>(options);
        if (activePsbTa) set.add(activePsbTa);
        healedPendaftarList.forEach(p => {
            const ta = resolvePendaftarTahunAjaran(p);
            if (ta) set.add(ta);
        });
        return Array.from(set).filter(Boolean).sort((a, b) => b.localeCompare(a));
    }, [settings, activePsbTa, healedPendaftarList]);

    const yearScopedData = useMemo(() => {
        if (!filterTahunAjaran || filterTahunAjaran === '__all__') return healedPendaftarList;
        return healedPendaftarList.filter(p => matchesPsbTahunAjaran(p, filterTahunAjaran, activePsbTa));
    }, [healedPendaftarList, filterTahunAjaran, activePsbTa]);

    const gelombangOptions = useMemo(() => {
        const set = new Set<number>([1, 2]);
        if (settings.psbConfig?.activeGelombang) {
            set.add(parsePsbGelombangNumber(settings.psbConfig.activeGelombang, 1));
        }
        (settings.psbConfig?.templates || []).forEach(t => {
            if (t.gelombang) set.add(parsePsbGelombangNumber(t.gelombang, 1));
        });
        yearScopedData.forEach(p => {
            set.add(resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1));
        });
        return Array.from(set).sort((a, b) => a - b);
    }, [yearScopedData, settings.psbConfig]);

    const waveScopedData = useMemo(() => {
        if (!filterGelombang) return yearScopedData;
        return yearScopedData.filter(
            p => String(resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1)) === filterGelombang
        );
    }, [yearScopedData, filterGelombang, settings.psbConfig?.activeGelombang]);

    const filteredData = useMemo(() => {
        return waveScopedData.filter(p => {
            const noReg = p.nomorRegistrasi || '';
            const phone = getPendaftarPhone(p);
            const matchSearch = p.namaLengkap.toLowerCase().includes(searchTerm.toLowerCase()) || 
                               (p.nisn && p.nisn.includes(searchTerm)) ||
                               (phone && phone.includes(searchTerm)) ||
                               noReg.toLowerCase().includes(searchTerm.toLowerCase());
            const matchJenjang = !filterJenjang || p.jenjangId === parseInt(filterJenjang);
            const matchStatus = !filterStatus || p.status === filterStatus;
            return matchSearch && matchJenjang && matchStatus;
        });
    }, [waveScopedData, searchTerm, filterJenjang, filterStatus]);

    const psbStats = useMemo(() => {
        return {
            total: waveScopedData.length,
            baru: waveScopedData.filter((p) => p.status === 'Baru').length,
            verifikasi: waveScopedData.filter((p) => p.status === 'Verifikasi Berkas').length,
            ujian: waveScopedData.filter((p) => p.status === 'Ujian Masuk').length,
            cadangan: waveScopedData.filter((p) => p.status === 'Cadangan').length,
            diterima: waveScopedData.filter((p) => p.status === 'Diterima').length,
            ditolak: waveScopedData.filter((p) => p.status === 'Ditolak').length,
        };
    }, [waveScopedData]);

    const getStatusBadgeClass = (status: string) => {
        switch (status) {
            case 'Diterima':
                return 'bg-green-100 text-green-800 border border-green-300';
            case 'Verifikasi Berkas':
                return 'bg-amber-100 text-amber-800 border border-amber-300';
            case 'Ujian Masuk':
                return 'bg-purple-100 text-purple-800 border border-purple-300';
            case 'Cadangan':
                return 'bg-yellow-100 text-yellow-800 border border-yellow-300';
            case 'Baru':
                return 'bg-blue-100 text-blue-800 border border-blue-300';
            case 'Ditolak':
                return 'bg-red-100 text-red-800 border border-red-300';
            default:
                return 'bg-gray-100 text-gray-800 border border-gray-300';
        }
    };

    const handleInternalSync = async () => {
        if (!canWrite) return;
        const config = settings.cloudSyncConfig;
        if (!config || config.provider === 'none') {
            showAlert('Konfigurasi Cloud Belum Aktif', 'Silakan aktifkan Cloud (Firebase Realtime atau Dropbox) di menu Pengaturan untuk menggunakan fitur sinkronisasi antar-admin.');
            return;
        }

        setIsSyncing(true);
        try {
            if (config.provider === 'firebase') {
                const { auth } = await import('../../firebaseAuth');
                const actualTenantId = config.firebasePairedTenantId || auth?.currentUser?.uid || 'default';
                const { syncPsbWithFirebaseHub } = await loadFirebaseRealtimeRuntime();
                const result = await syncPsbWithFirebaseHub(actualTenantId);
                onUpdateList();
                showToast(`Sinkronisasi Firebase Hub selesai! ${result.pulledCount} data ditarik, ${result.pushedCount} data diunggah ke Cloud. Total: ${result.total} pendaftar.`, 'success');
                if (result.plaintextRejectedCount > 0) {
                    showToast(`${result.plaintextRejectedCount} dokumen PSB plaintext di Firebase ditolak (buka Pusat Sinkronisasi Cloud untuk "Terima & enkripsi ulang").`, 'error');
                }
                return;
            }

            if (config.provider === 'dropbox') {
                // Get valid token first to ensure auth
                const { getValidDropboxToken, fetchPsbFromDropboxWithReport } = await loadSyncService();
                const token = await getValidDropboxToken(config);
                const dropboxReport = await fetchPsbFromDropboxWithReport(token);
                const rawDropboxItems = dropboxReport.rows;
                if (dropboxReport.rejectedPlaintextFiles.length > 0) {
                    showToast(`${dropboxReport.rejectedPlaintextFiles.length} file inbox Dropbox plaintext ditolak (cek Pusat Sinkronisasi Cloud untuk "Terima & enkripsi ulang").`, 'error');
                }
                const requirePsbE2ee = Boolean(settings.e2eeConfig?.enabled && settings.e2eeConfig?.modules?.psb);
                const psbDecryptRes = rawDropboxItems.length > 0
                    ? await decryptPsbCloudRowsWithReport(
                        rawDropboxItems,
                        settings.e2eeConfig?.enabled ? settings.e2eeConfig.keyId : undefined,
                        { requireEncrypted: requirePsbE2ee }
                    )
                    : { rows: [], failedCount: 0, failedReasons: [], rejectedPlaintextRows: [], rejectedPlaintextCount: 0 };
                const newItems = psbDecryptRes.rows;
                if (psbDecryptRes.rejectedPlaintextCount > 0) {
                    setQuarantinedPlaintextRows({ rows: psbDecryptRes.rejectedPlaintextRows, source: 'Dropbox' });
                    showToast(`${psbDecryptRes.rejectedPlaintextCount} baris PSB plaintext ditolak karena E2EE PSB aktif (tidak disimpan otomatis).`, 'error');
                }
                if (psbDecryptRes.failedCount > 0) {
                    showToast(`${psbDecryptRes.failedCount} berkas PSB di Dropbox memakai kunci E2EE lama/berbeda sehingga dilewati.`, 'info');
                }

                if (newItems.length > 0) {
                    const allLocal = await db.pendaftar.toArray();
                    const workingPool: Pendaftar[] = [...allLocal];
                    const reservedIds = new Set(allLocal.map(p => p.id));
                    const itemsWithId: Pendaftar[] = [];
                    let mergedExistingCount = 0;
                    const rejectedReRegistrations: Array<{ pendaftar: Pendaftar; existingWave: number; incomingWave: number; incoming?: Partial<Pendaftar> }> = [];
                    for (const rawItem of newItems) {
                        const rawExternalId = (rawItem as any)?.__cloudSubmissionId ?? (rawItem as any)?.submissionId ?? (rawItem as any)?.id;
                        const itemWithSubId = {
                            ...rawItem,
                            customData: withPsbCloudSubmissionId((rawItem as any)?.customData, rawExternalId),
                        };
                        const rawWaveVal = (itemWithSubId as any)?.gelombang ?? (itemWithSubId as any)?.Gelombang;
                        const hasExplicitDropboxWave = rawWaveVal !== undefined && rawWaveVal !== null && String(rawWaveVal).trim() !== '';
                        const healedItem = healPendaftarRecord({
                            ...itemWithSubId,
                            ...(hasExplicitDropboxWave ? { gelombang: parsePsbGelombangNumber(rawWaveVal, 1) } : { gelombang: undefined }),
                            tahunAjaran: resolvePendaftarTahunAjaran(itemWithSubId, activePsbTa),
                            jenjangId: resolveJenjangIdFromInput((itemWithSubId as any).jenjangId || (itemWithSubId as any).jenjang, settings, settings.psbConfig?.targetJenjangId || 0)
                        }, settings);
                        const candidateTa = healedItem.tahunAjaran || activePsbTa;
                        const existingMatch = findMatchingPendaftarInPool(workingPool, healedItem, candidateTa);
                        if (existingMatch) {
                            const hasResolvedIncomingWave = typeof healedItem.gelombang === 'number' && Number.isFinite(healedItem.gelombang) && healedItem.gelombang >= 1;
                            const incomingForMerge = (hasExplicitDropboxWave || hasResolvedIncomingWave)
                                ? healedItem
                                : { ...healedItem, gelombang: existingMatch.gelombang };
                            const existingWave = resolvePendaftarGelombang(existingMatch, 1);
                            const incomingWave = resolvePendaftarGelombang(incomingForMerge, existingWave);
                            if (existingMatch.status === 'Ditolak' && incomingWave > existingWave) {
                                rejectedReRegistrations.push({ pendaftar: existingMatch, existingWave, incomingWave, incoming: incomingForMerge });
                                continue;
                            }
                            const merged = mergePendaftarRecordsPreservingProgress(existingMatch, incomingForMerge, {
                                sourceType: 'cloud_form',
                            });
                            if (JSON.stringify({ ...merged, lastModified: 0 }) !== JSON.stringify({ ...existingMatch, lastModified: 0 })) {
                                const savedExisting = sanitizePendaftar({
                                    ...merged,
                                    id: existingMatch.id,
                                    lastModified: Date.now(),
                                });
                                const idx = workingPool.findIndex(w => w.id === existingMatch.id);
                                if (idx >= 0) workingPool[idx] = savedExisting;
                                itemsWithId.push(savedExisting);
                                mergedExistingCount++;
                            }
                            continue;
                        }
                        const prepared: Pendaftar = sanitizePendaftar({
                            ...healedItem,
                            gelombang: healedItem.gelombang || parsePsbGelombangNumber(settings.psbConfig?.activeGelombang, 1),
                            id: deriveDeterministicPsbId(healedItem, candidateTa, reservedIds),
                            deleted: false,
                            lastModified: healedItem.lastModified || Date.now()
                        });
                        workingPool.push(prepared);
                        itemsWithId.push(prepared);
                    }

                    if (itemsWithId.length > 0) {
                        await db.pendaftar.bulkPut(itemsWithId);
                        await reconcileDuplicatePendaftarInDb(db, activePsbTa);
                        onUpdateList();
                        const newCount = itemsWithId.length - mergedExistingCount;
                        showToast(
                            newCount > 0
                                ? `${newCount} data pendaftar baru ditarik dari Dropbox${mergedExistingCount > 0 ? ` (${mergedExistingCount} dilengkapi)` : ''}.`
                                : `${mergedExistingCount} data pendaftar dari Dropbox dilengkapi (status tetap terjaga).`,
                            'success'
                        );
                    } else if (psbDecryptRes.rejectedPlaintextCount === 0) {
                        showToast('Data di cloud sudah sinkron dengan lokal.', 'info');
                    }
                    if (rejectedReRegistrations.length > 0) {
                        promptPromoteRejectedReRegistrations(rejectedReRegistrations, 'Dropbox');
                    }
                } else if (psbDecryptRes.rejectedPlaintextCount === 0 && dropboxReport.rejectedPlaintextFiles.length === 0) {
                    showToast('Tidak ada data pendaftaran baru di Cloud (Folder Inbox).', 'info');
                }
                return;
            }

            showAlert('Provider Tidak Didukung', `Provider "${config.provider}" belum mendukung fitur tarik data posko.`);
        } catch (e: any) {
            showAlert('Gagal Sinkronisasi', e.message);
        } finally {
            setIsSyncing(false);
        }
    };

    const copyTextWithFallback = async (text: string): Promise<boolean> => {
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                await navigator.clipboard.writeText(text);
                return true;
            }
        } catch {
            // fallback ke execCommand di bawah
        }
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            return ok;
        } catch {
            return false;
        }
    };

    const handleCopyLatestBackendScript = async () => {
        const currentPsb = settings.psbConfig;
        const targetProvider: PsbCloudProvider =
            legacyBackendAlert?.provider || currentPsb?.backendProvider || 'gas';

        if (targetProvider === 'cloudflare_d1') {
            const ok = await copyTextWithFallback(PSB_CLOUDFLARE_D1_WORKER_SCRIPT.trim());
            if (!ok) {
                showToast('Gagal menyalin skrip Worker D1. Silakan salin manual dari menu Desain Formulir.', 'error');
                return;
            }
            clearPsbWorkerProbeCache();
            setLegacyBackendAlert((prev) =>
                prev ? { ...prev, copied: true } : { provider: targetProvider, scriptVersion: null, copied: true }
            );
            showToast(
                'Kode Worker Cloudflare D1 + R2 (v1 Privat) disalin! Tempel ke Cloudflare Worker, pasang Secret PUBLIC_WRITE_KEY & ADMIN_KEY, deploy ulang, lalu terbitkan ulang formulir.',
                'success'
            );
            return;
        }
        if (targetProvider === 'cloudflare_r2') {
            const ok = await copyTextWithFallback(PSB_CLOUDFLARE_R2_WORKER_SCRIPT.trim());
            if (!ok) {
                showToast('Gagal menyalin skrip Worker R2. Silakan salin manual dari menu Desain Formulir.', 'error');
                return;
            }
            clearPsbWorkerProbeCache();
            setLegacyBackendAlert((prev) =>
                prev ? { ...prev, copied: true } : { provider: targetProvider, scriptVersion: null, copied: true }
            );
            showToast(
                'Kode Worker Cloudflare R2 Only (v1 Privat) disalin! Tempel ke Cloudflare Worker, pasang Secret PUBLIC_WRITE_KEY & ADMIN_KEY, deploy ulang, lalu terbitkan ulang formulir.',
                'success'
            );
            return;
        }
        if (targetProvider === 'supabase') {
            const ok = await copyTextWithFallback(PSB_SUPABASE_SQL_SETUP.trim());
            if (!ok) {
                showToast('Gagal menyalin skrip SQL Supabase. Silakan salin manual dari menu Desain Formulir.', 'error');
                return;
            }
            clearPsbSupabaseProbeCache();
            setLegacyBackendAlert((prev) =>
                prev ? { ...prev, copied: true } : { provider: targetProvider, scriptVersion: null, copied: true }
            );
            showToast(
                'Skrip SQL Supabase Setup v3 disalin! Jalankan di Supabase SQL Editor, daftarkan akun ke public.psb_admins, lalu pastikan Login Admin Supabase aktif.',
                'success'
            );
            return;
        }

        let pubKey = (currentPsb?.cloudPublicKey || settings.portalConfig?.gasPublicKey || settings.portalConfig?.gasApiKey || '').trim();
        let admKey = (currentPsb?.cloudAdminKey || settings.portalConfig?.gasAdminKey || '').trim();
        let needsSave = false;
        if (!pubKey) {
            pubKey = generatePsbPublicKey();
            needsSave = true;
        }
        if (admKey.length < 32 || admKey === pubKey) {
            admKey = generatePsbAdminKey(pubKey);
            needsSave = true;
        }
        if (needsSave && onSaveConfig && currentPsb) {
            try {
                await Promise.resolve(onSaveConfig({
                    ...currentPsb,
                    cloudPublicKey: pubKey,
                    cloudAdminKey: admKey,
                }));
            } catch {
                showToast('Gagal menyimpan kunci GAS baru ke pengaturan. Pastikan Anda menyimpannya di Desain Formulir agar cocok dengan skrip yang disalin.', 'error');
            }
        }
        const cleanFolder = extractDriveFolderId(currentPsb?.driveFolderId || '');
        const latestScript = buildPsbGasScriptV31(cleanFolder, pubKey, admKey);
        const ok = await copyTextWithFallback(latestScript.trim());
        if (!ok) {
            showToast('Gagal menyalin skrip GAS. Silakan salin manual dari menu Desain Formulir.', 'error');
            return;
        }
        clearPsbGasProbeCache();
        setLegacyBackendAlert(prev => prev ? { ...prev, copied: true } : { provider: 'gas', scriptVersion: null, copied: true });
        showToast('Skrip GAS terbaru disalin! Tempel ke Apps Script, Deploy > Manage deployments > Edit > Version: New version, lalu jalankan makeExistingFilesPrivate() & terbitkan ulang formulir.', 'success');
    };

    const handleGoogleSync = async () => {
        if (!canWrite) return;
        const primaryProvider: PsbCloudProvider = settings.psbConfig?.backendProvider || 'gas';
        const endpointConfigs = new Map<string, { endpointUrl: string; backendProvider: PsbCloudProvider; apiKey?: string; publicKey?: string; adminKey?: string }>();

        const addEndpointIfValid = (
            url?: string,
            provider?: PsbCloudProvider,
            apiKey?: string,
            publicKey?: string,
            adminKey?: string
        ) => {
            const p: PsbCloudProvider = provider || primaryProvider || 'gas';
            const clean = (url || '').trim();
            if (!clean || !isPsbCloudEndpointValid(clean, p)) return;
            const key = `${p}::${clean}`;
            if (!endpointConfigs.has(key)) {
                endpointConfigs.set(key, {
                    endpointUrl: clean,
                    backendProvider: p,
                    apiKey: (apiKey || '').trim(),
                    publicKey: (publicKey || '').trim(),
                    adminKey: (adminKey || '').trim(),
                });
            }
        };

        const pickNonEmptyKey = (...candidates: Array<string | undefined>): string => {
            for (const c of candidates) {
                const v = (c || '').trim();
                if (v) return v;
            }
            return '';
        };

        addEndpointIfValid(
            scriptUrl,
            primaryProvider,
            settings.psbConfig?.cloudApiKey,
            pickNonEmptyKey(settings.psbConfig?.cloudPublicKey, settings.portalConfig?.gasPublicKey, settings.portalConfig?.gasApiKey),
            pickNonEmptyKey(settings.psbConfig?.cloudAdminKey, settings.portalConfig?.gasAdminKey)
        );
        (settings.psbConfig?.templates || []).forEach((t) => {
            addEndpointIfValid(
                t.googleScriptUrl,
                t.backendProvider || primaryProvider,
                pickNonEmptyKey(t.cloudApiKey, settings.psbConfig?.cloudApiKey),
                pickNonEmptyKey(t.cloudPublicKey, settings.psbConfig?.cloudPublicKey, settings.portalConfig?.gasPublicKey, settings.portalConfig?.gasApiKey),
                pickNonEmptyKey(t.cloudAdminKey, settings.psbConfig?.cloudAdminKey, settings.portalConfig?.gasAdminKey)
            );
        });
        if (endpointConfigs.size === 0 && settings.portalConfig?.gasEndpoint) {
            addEndpointIfValid(
                settings.portalConfig.gasEndpoint,
                'gas',
                settings.portalConfig.gasApiKey,
                pickNonEmptyKey(settings.portalConfig.gasPublicKey, settings.portalConfig.gasApiKey),
                settings.portalConfig.gasAdminKey
            );
        }

        if (endpointConfigs.size === 0) {
            setIsGasModalOpen(true);
            return;
        }

        setIsSyncing(true);
        const usedProviders = new Set<string>();
        let detectedLegacy: { provider: PsbCloudProvider; scriptVersion: number | null } | null = null;
        try {
            const combinedRawData: any[] = [];
            for (const cfg of Array.from(endpointConfigs.values())) {
                usedProviders.add(getPsbCloudProviderMeta(cfg.backendProvider).name);
                const fetched = await fetchPsbFromCloudWithMeta(cfg);
                if (cfg.backendProvider === 'gas' && fetched.isLegacyGas) {
                    detectedLegacy = { provider: 'gas', scriptVersion: fetched.scriptVersion };
                } else if (
                    (cfg.backendProvider === 'cloudflare_d1' || cfg.backendProvider === 'cloudflare_r2') &&
                    fetched.isLegacyWorker
                ) {
                    detectedLegacy = { provider: cfg.backendProvider, scriptVersion: fetched.scriptVersion };
                } else if (cfg.backendProvider === 'supabase' && fetched.isLegacySchema) {
                    detectedLegacy = { provider: 'supabase', scriptVersion: fetched.scriptVersion };
                }
                combinedRawData.push(...fetched.rows);
            }
            if (detectedLegacy) {
                setLegacyBackendAlert(prev => ({
                    provider: detectedLegacy!.provider,
                    scriptVersion: detectedLegacy!.scriptVersion,
                    copied: prev?.copied || false,
                }));
            } else {
                setLegacyBackendAlert(null);
            }

            const requirePsbE2ee = Boolean(settings.e2eeConfig?.enabled && settings.e2eeConfig?.modules?.psb);
            const pendaftarOnlyRaw = combinedRawData.filter((row) => !isWrittenTestSubmissionRow(row));
            const psbDecryptRes = await decryptPsbCloudRowsWithReport(
                pendaftarOnlyRaw,
                settings.e2eeConfig?.enabled ? settings.e2eeConfig.keyId : undefined,
                { requireEncrypted: requirePsbE2ee }
            );
            const rawData = psbDecryptRes.rows;
            if (psbDecryptRes.rejectedPlaintextCount > 0) {
                setQuarantinedPlaintextRows({
                    rows: psbDecryptRes.rejectedPlaintextRows,
                    source: usedProviders.size > 0 ? Array.from(usedProviders).join(', ') : 'Cloud PSB',
                });
                showToast(`${psbDecryptRes.rejectedPlaintextCount} data pendaftar plaintext dari cloud ditolak karena E2EE PSB aktif (tidak disimpan otomatis & tidak dihapus dari cloud).`, 'error');
            } else {
                setQuarantinedPlaintextRows(null);
            }
            if (psbDecryptRes.failedCount > 0) {
                showToast(`${psbDecryptRes.failedCount} baris pendaftar dengan kunci E2EE berbeda/rusak dilewati; data lain tetap diproses.`, 'info');
            }

            let addedCount = 0;
            let updatedCount = 0;
            const cloudRejectedReRegistrations: Array<{ pendaftar: Pendaftar; existingWave: number; incomingWave: number; incoming?: Partial<Pendaftar> }> = [];
            const allLocalPendaftar = await db.pendaftar.toArray();
            const workingExistingPool: Pendaftar[] = allLocalPendaftar.map(p => healPendaftarRecord(p, settings));
            const reservedIds = new Set<number>(allLocalPendaftar.map(p => p.id));

            // Define fields that map directly to Pendaftar, others go to customData
            const standardFields = [
                ...PSB_ALL_STANDARD_FIELD_KEYS,
                'tanggalDaftar', 'Timestamp', 'sheetName', 'driveFolderId', 'folderId', 'docs', 'status', 'customData',
                'rawJson', 'submittedAt', 'portalId', 'targetJenjangId', 'targetJenjangNama', 'namaJenjang', 'submissionSource',
                'tahunAjaranAktif', 'fields',
                'pekerjaan', 'Pekerjaan', 'pendidikan', 'Pendidikan', 'penghasilan', 'Penghasilan',
                'pekerjaanAyah', 'Pekerjaan Ayah', 'pendidikanAyah', 'Pendidikan Ayah', 'Pendidikan Terakhir Ayah', 'penghasilanAyah', 'Penghasilan Ayah', 'Penghasilan Rata-rata Ayah / Bulan',
                'pekerjaanIbu', 'Pekerjaan Ibu', 'pendidikanIbu', 'Pendidikan Ibu', 'Pendidikan Terakhir Ibu', 'penghasilanIbu', 'Penghasilan Ibu', 'Penghasilan Rata-rata Ibu / Bulan',
                'pekerjaanWali', 'Pekerjaan Wali', 'pendidikanWali', 'Pendidikan Wali', 'Pendidikan Terakhir Wali', 'penghasilanWali', 'Penghasilan Wali', 'Penghasilan Wali / Bulan',
                'namaAyah', 'Nama Ayah', 'namaIbu', 'Nama Ibu', 'namaWali', 'Nama Wali', 'nomorHpWali', 'No HP Wali', 'teleponAyah', 'teleponIbu'
            ];

            for (const rawEntry of rawData) {
                if (!rawEntry || typeof rawEntry !== 'object') continue;
                // Lewati baris konfigurasi internal (_psb_portal_config / portals) jika script lama tidak menyaringnya
                if (rawEntry.partCount !== undefined && rawEntry.payloadPart1 !== undefined && !rawEntry.namaLengkap) continue;
                // Lewati baris hasil Tes Tertulis PSB agar tidak masuk sebagai data pendaftar ganda
                if (isWrittenTestSubmissionRow(rawEntry)) continue;

                // Unpack rawJson jika berasal dari portal_psb_submissions
                const item: Record<string, any> = { ...rawEntry };
                if (typeof rawEntry.rawJson === 'string' && rawEntry.rawJson.trim()) {
                    try {
                        const parsedRaw = JSON.parse(rawEntry.rawJson);
                        if (parsedRaw && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw)) {
                            Object.keys(parsedRaw).forEach((rk) => {
                                if (item[rk] === undefined || item[rk] === '') {
                                    item[rk] = parsedRaw[rk];
                                }
                            });
                        }
                    } catch {
                        // abaikan jika rawJson korup
                    }
                }
                delete item.rawJson;

                // Flexible value getter supporting case-insensitivity, spaces, and aliases
                const getVal = (...keys: string[]): any => {
                    for (const k of keys) {
                        if (item[k] !== undefined && item[k] !== null && String(item[k]).trim() !== '') {
                            return item[k];
                        }
                    }
                    const itemKeyMap = new Map<string, string>();
                    for (const ik of Object.keys(item)) {
                        itemKeyMap.set(ik.toLowerCase().replace(/[^a-z0-9]/g, ''), ik);
                    }
                    for (const k of keys) {
                        const norm = k.toLowerCase().replace(/[^a-z0-9]/g, '');
                        const matched = itemKeyMap.get(norm);
                        if (matched && item[matched] !== undefined && item[matched] !== null && String(item[matched]).trim() !== '') {
                            return item[matched];
                        }
                    }
                    return '';
                };

                const resolvedNama = String(getVal('namaLengkap', 'Nama Lengkap', 'namaSantri', 'nama') || '').trim();
                // Validation: Must have name
                if (!resolvedNama) continue;

                // Separate Custom Fields / Files, unpacking item.customData if present
                let customDataObj: Record<string, any> = {};
                if (item.customData) {
                    if (typeof item.customData === 'string' && item.customData.trim()) {
                        try {
                            const parsed = JSON.parse(item.customData);
                            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                                customDataObj = { ...parsed };
                            }
                        } catch {
                            // ignore parse error
                        }
                    } else if (typeof item.customData === 'object' && !Array.isArray(item.customData)) {
                        customDataObj = { ...item.customData };
                    }
                }
                const rawCloudSubId = rawEntry.id ?? rawEntry.submissionId ?? item.__cloudSubmissionId;
                if (rawCloudSubId !== undefined && rawCloudSubId !== null && String(rawCloudSubId).trim() !== '' && !customDataObj.__cloudSubmissionId) {
                    customDataObj.__cloudSubmissionId = String(rawCloudSubId).trim();
                }
                Object.keys(item).forEach(key => {
                    if (key === '_hp' || key === 'website_hp') return;
                    const normKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
                    const isKnownCol = standardFields.some(sf => sf.toLowerCase().replace(/[^a-z0-9]/g, '') === normKey);
                    // If key is NOT a standard field, treat it as custom data (this handles File Links too)
                    if (!isKnownCol && item[key] !== undefined && item[key] !== '') {
                        customDataObj[key] = item[key];
                    }
                });

                // Resolve pekerjaan, pendidikan, penghasilan with fallback
                const genericPekerjaan = getVal('pekerjaan', 'Pekerjaan', 'profesi', 'Profesi');
                const genericPendidikan = getVal('pendidikan', 'Pendidikan', 'pendidikanTerakhir', 'Pendidikan Terakhir');
                const genericPenghasilan = getVal('penghasilan', 'Penghasilan', 'penghasilanBulanan', 'gaji', 'Gaji');

                const resolvedPekerjaanAyah = getVal('pekerjaanAyah', 'Pekerjaan Ayah', 'pekerjaan_ayah', 'pekerjaanBapak', 'pekerjaanAbi', 'pekerjaanOrtu', 'pekerjaanOrangTua', 'profesiAyah') || '';
                const resolvedPendidikanAyah = getVal('pendidikanAyah', 'Pendidikan Ayah', 'pendidikan_ayah', 'pendidikanTerakhirAyah', 'Pendidikan Terakhir Ayah', 'pendidikanBapak', 'pendidikanAbi', 'pendidikanOrtu', 'pendidikanOrangTua') || '';
                const resolvedPenghasilanAyah = getVal('penghasilanAyah', 'Penghasilan Ayah', 'penghasilan_ayah', 'penghasilanAyahBulan', 'Penghasilan Rata-rata Ayah / Bulan', 'penghasilanBapak', 'penghasilanOrtu', 'gajiAyah') || '';

                const resolvedPekerjaanIbu = getVal('pekerjaanIbu', 'Pekerjaan Ibu', 'pekerjaan_ibu', 'pekerjaanUmmi', 'profesiIbu') || '';
                const resolvedPendidikanIbu = getVal('pendidikanIbu', 'Pendidikan Ibu', 'pendidikan_ibu', 'pendidikanTerakhirIbu', 'Pendidikan Terakhir Ibu', 'pendidikanUmmi') || '';
                const resolvedPenghasilanIbu = getVal('penghasilanIbu', 'Penghasilan Ibu', 'penghasilan_ibu', 'penghasilanIbuBulan', 'Penghasilan Rata-rata Ibu / Bulan', 'penghasilanUmmi', 'gajiIbu') || '';

                const resolvedPekerjaanWali = getVal('pekerjaanWali', 'Pekerjaan Wali', 'pekerjaan_wali', 'pekerjaanWalimurid', 'profesiWali') || genericPekerjaan || resolvedPekerjaanAyah || '';
                const resolvedPendidikanWali = getVal('pendidikanWali', 'Pendidikan Wali', 'pendidikan_wali', 'pendidikanTerakhirWali', 'Pendidikan Terakhir Wali', 'pendidikanWalimurid') || genericPendidikan || resolvedPendidikanAyah || '';
                const resolvedPenghasilanWali = getVal('penghasilanWali', 'Penghasilan Wali', 'penghasilan_wali', 'penghasilanWaliBulan', 'Penghasilan Wali / Bulan', 'penghasilanWalimurid', 'gajiWali') || genericPenghasilan || resolvedPenghasilanAyah || '';

                const rawCloudWave = getVal('gelombang', 'Gelombang', 'gelombangPendaftaran', 'Gelombang Pendaftaran');
                const hasExplicitCloudWave = rawCloudWave !== undefined && rawCloudWave !== null && String(rawCloudWave).trim() !== '';
                const parsedCloudWave = hasExplicitCloudWave ? parsePsbGelombangNumber(rawCloudWave, 1) : undefined;
                const cloudTahunAjaran = String(getVal('tahunAjaran', 'tahunAjaranAktif', 'Tahun Ajaran', 'psbTahunAjaran') || activePsbTa).trim();

                const rawPendaftar: Pendaftar = {
                    id: 0,
                    deleted: false,
                    namaLengkap: resolvedNama,
                    namaHijrah: String(getVal('namaHijrah', 'namaPanggilan', 'nama_hijrah') || '').trim(),
                    nisn: String(getVal('nisn', 'NISN') || '').trim(),
                    nik: String(getVal('nik', 'NIK') || '').trim(),
                    nis: '',
                    jenisSantri: getVal('jenisSantri', 'jenis_santri', 'statusSantri') || 'Mondok - Baru',
                    kelasId: 0,
                    rombelId: 0,
                    jenisKelamin: (() => {
                        const rawJk = String(getVal('jenisKelamin', 'Jenis Kelamin', 'gender', 'jk') || '').trim().toLowerCase();
                        if (rawJk === 'p' || rawJk.startsWith('peremp') || rawJk.includes('wanita') || rawJk.includes('putri') || rawJk.includes('akhwat') || rawJk === 'female' || rawJk === 'f') {
                            return 'Perempuan';
                        }
                        return 'Laki-laki';
                    })(),
                    tempatLahir: getVal('tempatLahir', 'Tempat Lahir', 'tempat_lahir') || '',
                    tanggalLahir: getVal('tanggalLahir', 'Tanggal Lahir', 'tanggal_lahir', 'tglLahir') || '',
                    agama: getVal('agama', 'Agama') || 'Islam',
                    golonganDarah: getVal('golonganDarah', 'Golongan Darah', 'golDarah') || '',
                    statusKeluarga: getVal('statusKeluarga', 'Status Keluarga') || '',
                    anakKe: getVal('anakKe', 'Anak Ke', 'anak_ke') !== '' ? Number(getVal('anakKe', 'Anak Ke', 'anak_ke')) : undefined,
                    jumlahSaudara: getVal('jumlahSaudara', 'Jumlah Saudara', 'jmlSaudara') !== '' ? Number(getVal('jumlahSaudara', 'Jumlah Saudara', 'jmlSaudara')) : undefined,
                    citaCita: getVal('citaCita', 'Cita-cita', 'cita_cita') || '',
                    hobi: getVal('hobi', 'Hobi') || '',
                    telepon: normalizePhoneLocal(getVal('telepon', 'No HP', 'teleponSantri', 'noHp')),
                    jarakKePondok: getVal('jarakKePondok', 'Jarak ke Pondok') || '',
                    tinggiBadan: getVal('tinggiBadan', 'Tinggi Badan', 'tb') !== '' ? Number(String(getVal('tinggiBadan', 'Tinggi Badan', 'tb')).replace(/[^0-9.]/g, '')) : undefined,
                    beratBadan: getVal('beratBadan', 'Berat Badan', 'bb') !== '' ? Number(String(getVal('beratBadan', 'Berat Badan', 'bb')).replace(/[^0-9.]/g, '')) : undefined,
                    riwayatPenyakit: getVal('riwayatPenyakit', 'Riwayat Penyakit') || '',
                    berkebutuhanKhusus: getVal('berkebutuhanKhusus', 'Berkebutuhan Khusus') || '',
                    alamat: {
                        detail: getVal('alamat', 'Alamat', 'alamatRumah', 'alamatLengkap') || '',
                        desaKelurahan: getVal('desaKelurahan', 'Desa/Kelurahan', 'desa') || '',
                        kecamatan: getVal('kecamatan', 'Kecamatan') || '',
                        kabupatenKota: getVal('kabupatenKota', 'Kabupaten/Kota', 'kota') || '',
                        provinsi: getVal('provinsi', 'Provinsi') || '',
                        kodePos: getVal('kodePos', 'Kode Pos') ? String(getVal('kodePos', 'Kode Pos')) : '',
                    },
                    
                    namaWali: getVal('namaWali', 'Nama Wali', 'nama_wali') || '',
                    nikWali: getVal('nikWali', 'NIK Wali') ? String(getVal('nikWali', 'NIK Wali')) : '',
                    nomorHpWali: normalizePhoneLocal(getVal('nomorHpWali', 'No HP Wali', 'nomor_hp_wali', 'teleponWali', 'noHpWali') || getVal('teleponAyah', 'teleponIbu', 'telepon')),
                    statusWali: getVal('statusWali', 'Status Wali', 'hubunganWali', 'Hubungan dengan Santri') || '',
                    pekerjaanWali: resolvedPekerjaanWali,
                    pendidikanWali: resolvedPendidikanWali,
                    penghasilanWali: resolvedPenghasilanWali,
                    jenjangId: resolveJenjangIdFromInput(
                        getVal('jenjangId', 'targetJenjangId', 'Jenjang', 'namaJenjang', 'targetJenjangNama'),
                        settings,
                        settings.psbConfig?.targetJenjangId || 0
                    ),
                    asalSekolah: getVal('asalSekolah', 'Asal Sekolah', 'sekolahAsal', 'Nama Sekolah Sebelumnya') || '',
                    alamatSekolahAsal: getVal('alamatSekolahAsal', 'Alamat Sekolah Asal') || '',
                    nomorIjazahSebelumnya: getVal('nomorIjazahSebelumnya', 'Nomor Ijazah') ? String(getVal('nomorIjazahSebelumnya', 'Nomor Ijazah')) : '',
                    tahunLulusSebelumnya: getVal('tahunLulusSebelumnya', 'Tahun Kelulusan', 'tahunLulus') ? String(getVal('tahunLulusSebelumnya', 'Tahun Kelulusan', 'tahunLulus')) : '',
                    targetJuz: getVal('targetJuz', 'Target Hafalan') !== '' ? Number(String(getVal('targetJuz', 'Target Hafalan')).replace(/[^0-9.]/g, '')) : undefined,
                    tanggalDaftar: getVal('tanggalDaftar', 'Timestamp') || new Date().toISOString(),
                    tanggalMasuk: getVal('tanggalDaftar', 'Timestamp') || new Date().toISOString(),
                    status: 'Baru',
                    kewarganegaraan: getVal('kewarganegaraan') || 'WNI',
                    gelombang: parsedCloudWave,
                    tahunAjaran: cloudTahunAjaran,
                    
                    catatan: getVal('catatan', 'Catatan') || '',
                    jalurPendaftaran: getVal('jalurPendaftaran', 'Jalur Pendaftaran') || 'Reguler',

                    // Store extra fields (including Google Drive Links and __cloudSubmissionId) here
                    customData: JSON.stringify(customDataObj),
                    
                    namaAyah: getVal('namaAyah', 'Nama Lengkap Ayah', 'Nama Ayah', 'nama_ayah', 'namaBapak') || '',
                    nikAyah: getVal('nikAyah', 'NIK Ayah') ? String(getVal('nikAyah', 'NIK Ayah')) : '',
                    statusAyah: getVal('statusAyah', 'Status Ayah') || '',
                    tempatLahirAyah: getVal('tempatLahirAyah', 'Tempat Lahir Ayah') || '',
                    tanggalLahirAyah: getVal('tanggalLahirAyah', 'Tanggal Lahir Ayah') || '',
                    pendidikanAyah: resolvedPendidikanAyah || (genericPendidikan ? resolvedPendidikanWali : ''),
                    pekerjaanAyah: resolvedPekerjaanAyah || (genericPekerjaan ? resolvedPekerjaanWali : ''),
                    penghasilanAyah: resolvedPenghasilanAyah || (genericPenghasilan ? resolvedPenghasilanWali : ''),
                    teleponAyah: normalizePhoneLocal(getVal('teleponAyah', 'No HP Ayah', 'telepon_ayah', 'noHpAyah')),
                    
                    namaIbu: getVal('namaIbu', 'Nama Lengkap Ibu', 'Nama Ibu', 'nama_ibu', 'namaUmmi') || '',
                    nikIbu: getVal('nikIbu', 'NIK Ibu') ? String(getVal('nikIbu', 'NIK Ibu')) : '',
                    statusIbu: getVal('statusIbu', 'Status Ibu') || '',
                    tempatLahirIbu: getVal('tempatLahirIbu', 'Tempat Lahir Ibu') || '',
                    tanggalLahirIbu: getVal('tanggalLahirIbu', 'Tanggal Lahir Ibu') || '',
                    pendidikanIbu: resolvedPendidikanIbu,
                    pekerjaanIbu: resolvedPekerjaanIbu,
                    penghasilanIbu: resolvedPenghasilanIbu,
                    teleponIbu: normalizePhoneLocal(getVal('teleponIbu', 'No HP Ibu', 'telepon_ibu', 'noHpIbu')),
                    lastModified: Date.now(),
                };

                const healedCandidate = healPendaftarRecordWithDetails(rawPendaftar, settings).healed;
                const candidateTa = healedCandidate.tahunAjaran || activePsbTa;
                const existingPendaftar = findMatchingPendaftarInPool(workingExistingPool, healedCandidate, candidateTa);

                if (existingPendaftar) {
                    const hasResolvedIncomingWave = typeof healedCandidate.gelombang === 'number' && Number.isFinite(healedCandidate.gelombang) && healedCandidate.gelombang >= 1;
                    const incomingForMerge = (hasExplicitCloudWave || hasResolvedIncomingWave)
                        ? healedCandidate
                        : { ...healedCandidate, gelombang: existingPendaftar.gelombang };
                    const existingWave = resolvePendaftarGelombang(existingPendaftar, 1);
                    const incomingWave = resolvePendaftarGelombang(incomingForMerge, existingWave);
                    if (existingPendaftar.status === 'Ditolak' && incomingWave > existingWave) {
                        cloudRejectedReRegistrations.push({ pendaftar: existingPendaftar, existingWave, incomingWave, incoming: incomingForMerge });
                        continue;
                    }
                    const merged = mergePendaftarRecordsPreservingProgress(existingPendaftar, incomingForMerge, {
                        sourceType: 'cloud_form',
                    });
                    const { healed: healedExisting, changed: healedChanged } = healPendaftarRecordWithDetails(merged, settings);
                    const prevComp = JSON.stringify({ ...existingPendaftar, lastModified: 0 });
                    const nextComp = JSON.stringify({ ...healedExisting, id: existingPendaftar.id, lastModified: 0 });
                    if (healedChanged || prevComp !== nextComp) {
                        const savedExisting = sanitizePendaftar({ ...healedExisting, id: existingPendaftar.id, lastModified: Date.now() });
                        await db.pendaftar.put(savedExisting);
                        const existingIdx = workingExistingPool.findIndex(w => w.id === existingPendaftar.id);
                        if (existingIdx >= 0) workingExistingPool[existingIdx] = savedExisting;
                        updatedCount++;
                    }
                    continue;
                }

                const cleanNewPendaftar = sanitizePendaftar({
                    ...healedCandidate,
                    gelombang: healedCandidate.gelombang || parsePsbGelombangNumber(settings.psbConfig?.activeGelombang, 1),
                    id: deriveDeterministicPsbId(healedCandidate, candidateTa, reservedIds),
                    status: 'Baru',
                    deleted: false,
                });
                await db.pendaftar.put(cleanNewPendaftar);
                workingExistingPool.push(cleanNewPendaftar);
                addedCount++;
            }

            await reconcileDuplicatePendaftarInDb(db, activePsbTa);

            const providerLabel = usedProviders.size > 0 ? Array.from(usedProviders).join(', ') : 'Cloud PSB';
            if (addedCount > 0 || updatedCount > 0) {
                onUpdateList();
                const msgParts = [];
                if (addedCount > 0) msgParts.push(`${addedCount} pendaftar baru ditarik`);
                if (updatedCount > 0) msgParts.push(`${updatedCount} data pendaftar dilengkapi`);
                showToast(`Berhasil: ${msgParts.join(' & ')} dari ${providerLabel}.`, 'success');
            } else {
                showToast(`Tidak ada data baru. Semua data di ${providerLabel} sudah sinkron dengan aplikasi.`, 'info');
            }
            if (cloudRejectedReRegistrations.length > 0) {
                promptPromoteRejectedReRegistrations(cloudRejectedReRegistrations, providerLabel);
            }

        } catch (e: any) {
            console.error(e);
            showAlert('Gagal Tarik Data Cloud', `Terjadi kesalahan: ${e.message}. Pastikan endpoint backend aktif & dapat diakses.`);
        } finally {
            setIsSyncing(false);
        }
    };

    const handleProcessWA = async () => {
        if (!canWrite || !waInput.trim()) return;
        const requirePsbE2ee = Boolean(settings.e2eeConfig?.enabled && settings.e2eeConfig?.modules?.psb);
        
        try {
            // Check for New Hybrid Format (Base64 Encoded Backup)
            const backupMatch = waInput.match(/PSB_BACKUP_START([\s\S]*?)PSB_BACKUP_END/);
            
            if (backupMatch && backupMatch[1]) {
                const encoded = backupMatch[1].trim();
                // Decode Base64 UTF-8 safely without deprecated escape()
                const binaryStr = atob(encoded);
                const bytes = Uint8Array.from(binaryStr, (ch) => ch.charCodeAt(0));
                const jsonString = new TextDecoder('utf-8').decode(bytes);
                let data = JSON.parse(jsonString);
                const env = tryParseE2eeEnvelope(data);
                if (env) {
                    data = await decryptAnyEnvelope(env, { expectedContext: 'psb' });
                } else if (requirePsbE2ee) {
                    setQuarantinedPlaintextRows({ rows: [data], source: 'WhatsApp' });
                    setIsWaModalOpen(false);
                    showToast('Pesan PSB plaintext ditolak karena E2EE PSB aktif. Gunakan tombol "Terima & enkripsi ulang" di banner peringatan bila sumber tepercaya.', 'error');
                    return;
                }
                
                await processPendaftarData(data);
                showToast(env ? 'Data Backup E2EE berhasil didekripsi & diproses!' : 'Data Backup berhasil diproses!', 'success');
                setWaInput('');
                setIsWaModalOpen(false);
                return;
            }

            // Fallback to Old JSON Format
            const jsonMatch = waInput.match(/PSB_START([\s\S]*?)PSB_END/);
            if (jsonMatch && jsonMatch[1]) {
                let data = JSON.parse(jsonMatch[1].trim());
                const env = tryParseE2eeEnvelope(data);
                if (env) {
                    data = await decryptAnyEnvelope(env, { expectedContext: 'psb' });
                } else if (requirePsbE2ee) {
                    setQuarantinedPlaintextRows({ rows: [data], source: 'WhatsApp' });
                    setIsWaModalOpen(false);
                    showToast('Data WA PSB plaintext ditolak karena E2EE PSB aktif. Gunakan tombol "Terima & enkripsi ulang" bila sumber tepercaya.', 'error');
                    return;
                }
                await processPendaftarData(data);
                showToast('Data JSON berhasil diimpor.', 'success');
                setWaInput('');
                setIsWaModalOpen(false);
                return;
            }

            showToast('Format pesan tidak valid. Pastikan menyalin kode PSB_BACKUP_START atau PSB_START.', 'error');

        } catch (e: any) {
            console.error(e);
            showToast(e?.message?.includes('E2EE_LOCKED') ? e.message : 'Gagal memproses data. Kode mungkin rusak atau tidak lengkap.', 'error');
        }
    }

    const handleAcceptAndReencryptPlaintextPsb = async () => {
        if (!canWrite || !quarantinedPlaintextRows || quarantinedPlaintextRows.rows.length === 0) return;
        setIsReencryptingPlaintext(true);
        try {
            await ensureDeviceVaultHydrated();
            if (settings.e2eeConfig?.enabled && !isDeviceUnlockedForConfig(settings.e2eeConfig)) {
                throw new Error('E2EE_LOCKED: Buka kunci Master Password E2EE pada banner atas terlebih dahulu sebelum menerima & mengenkripsi ulang data.');
            }
            const allLocal = await db.pendaftar.toArray();
            const workingPool: Pendaftar[] = [...allLocal];
            const reservedIds = new Set(allLocal.map((p) => p.id));
            const toSave: Pendaftar[] = [];
            const quarantinedRejectedReRegs: Array<{ pendaftar: Pendaftar; existingWave: number; incomingWave: number; incoming?: Partial<Pendaftar> }> = [];
            for (const item of quarantinedPlaintextRows.rows) {
                const rawExternalId = (item as any)?.__cloudSubmissionId ?? (item as any)?.submissionId ?? (item as any)?.id;
                const healed = healPendaftarRecord({
                    ...item,
                    customData: withPsbCloudSubmissionId((item as any)?.customData, rawExternalId),
                    tahunAjaran: resolvePendaftarTahunAjaran(item, activePsbTa),
                    jenjangId: resolveJenjangIdFromInput((item as any).jenjangId || (item as any).jenjang, settings, settings.psbConfig?.targetJenjangId || 0),
                }, settings);
                const candidateTa = healed.tahunAjaran || activePsbTa;
                const existingMatch = findMatchingPendaftarInPool(workingPool, healed, candidateTa);
                if (existingMatch) {
                    const existingWave = resolvePendaftarGelombang(existingMatch, 1);
                    const incomingWave = resolvePendaftarGelombang(healed, existingWave);
                    if (existingMatch.status === 'Ditolak' && incomingWave > existingWave) {
                        quarantinedRejectedReRegs.push({ pendaftar: existingMatch, existingWave, incomingWave, incoming: healed });
                        continue;
                    }
                    const merged = mergePendaftarRecordsPreservingProgress(existingMatch, healed, {
                        sourceType: 'cloud_form',
                    });
                    const savedExisting = sanitizePendaftar({
                        ...merged,
                        id: existingMatch.id,
                        lastModified: Date.now(),
                    });
                    const idx = workingPool.findIndex((w) => w.id === existingMatch.id);
                    if (idx >= 0) workingPool[idx] = savedExisting;
                    toSave.push(savedExisting);
                } else {
                    const prepared = sanitizePendaftar({
                        ...healed,
                        id: deriveDeterministicPsbId(healed, candidateTa, reservedIds),
                        status: 'Baru',
                        gelombang: healed.gelombang || parsePsbGelombangNumber(settings.psbConfig?.activeGelombang, 1),
                        deleted: false,
                        lastModified: Date.now(),
                    });
                    workingPool.push(prepared);
                    toSave.push(prepared);
                }
            }
            if (toSave.length > 0) {
                await db.pendaftar.bulkPut(toSave);
                await reconcileDuplicatePendaftarInDb(db, activePsbTa);
                onUpdateList();
            }
            if (quarantinedRejectedReRegs.length > 0) {
                promptPromoteRejectedReRegistrations(quarantinedRejectedReRegs, quarantinedPlaintextRows.source);
            }
            if (settings.cloudSyncConfig?.provider === 'firebase' && settings.e2eeConfig?.modules?.sync) {
                try {
                    const { auth } = await import('../../firebaseAuth');
                    const actualTenantId = settings.cloudSyncConfig.firebasePairedTenantId || auth?.currentUser?.uid || 'default';
                    const { syncPsbWithFirebaseHub } = await loadFirebaseRealtimeRuntime();
                    await syncPsbWithFirebaseHub(actualTenantId);
                } catch {
                    // non-fatal; data sudah tersimpan lokal & otomatis terenkripsi saat sync berikutnya
                }
            }
            const acceptedCount = quarantinedPlaintextRows.rows.length;
            setQuarantinedPlaintextRows(null);
            setWaInput('');
            showToast(`${acceptedCount} data pendaftar plaintext diterima ke database lokal (tersimpan aman untuk sinkronisasi terenkripsi E2EE).`, 'success');
        } catch (e: any) {
            showAlert('Gagal Terima & Enkripsi Ulang', e?.message || 'Terjadi kesalahan.');
        } finally {
            setIsReencryptingPlaintext(false);
        }
    };

    const processPendaftarData = async (data: any) => {
        const standardFields = [
            ...PSB_ALL_STANDARD_FIELD_KEYS,
            'id', 'tanggalDaftar', 'tanggalMasuk', 'Timestamp', 'sheetName', 'driveFolderId', 'folderId', 'docs', 'status', 'customData', 'lastModified', 'gelombang', 'jenjangId', 'kelasId', 'rombelId', 'nis', 'nomorRegistrasi', 'berkasFisik', 'nilaiUjian'
        ];
        // Collect custom_ fields and non-standard question label fields into customDataObj
        const customDataObj: Record<string, any> = { ...parsePsbCustomDataSafe(data.customData) };
        Object.keys(data).forEach(key => {
            if (key.startsWith('custom_')) {
                const cleanKey = key.replace('custom_', '');
                customDataObj[cleanKey] = data[key];
            } else if (!standardFields.includes(key) && data[key] !== undefined && data[key] !== '') {
                customDataObj[key] = data[key];
            }
        });

        // Ensure alamat is properly shaped as Alamat object
        let alamatObj: any = { detail: '' };
        if (typeof data.alamat === 'object' && data.alamat !== null) {
            alamatObj = { ...data.alamat };
        } else {
            alamatObj = {
                detail: data.alamat || '',
                desaKelurahan: data.desaKelurahan || '',
                kecamatan: data.kecamatan || '',
                kabupatenKota: data.kabupatenKota || '',
                provinsi: data.provinsi || '',
                kodePos: data.kodePos || ''
            };
        }

        const now = Date.now();
        const rawPendaftar: Pendaftar = {
            ...data,
            id: 0,
            alamat: alamatObj,
            jenjangId: resolveJenjangIdFromInput(data.jenjangId || data.jenjang, settings, settings.psbConfig?.targetJenjangId || settings.jenjang[0]?.id || 0),
            tanggalDaftar: data.tanggalDaftar || new Date().toISOString(),
            tanggalMasuk: data.tanggalDaftar || new Date().toISOString(),
            status: 'Baru',
            kewarganegaraan: data.kewarganegaraan || 'WNI',
            gelombang: resolvePendaftarGelombang({ gelombang: data.gelombang, customData: JSON.stringify(customDataObj) }, settings.psbConfig?.activeGelombang || 1),
            tahunAjaran: data.tahunAjaran || data.tahunAjaranAktif || activePsbTa,
            customData: withPsbCloudSubmissionId(
                Object.keys(customDataObj).length > 0 ? JSON.stringify(customDataObj) : (data.customData || '{}'),
                data.__cloudSubmissionId ?? data.submissionId ?? data.id
            ),
            deleted: false,
            lastModified: now,
        };

        const healedCandidate = healPendaftarRecord(rawPendaftar, settings);
        const candidateTa = healedCandidate.tahunAjaran || activePsbTa;
        const allLocal = await db.pendaftar.toArray();
        const existingMatch = findMatchingPendaftarInPool(allLocal, healedCandidate, candidateTa);

        if (existingMatch) {
            const existingWave = resolvePendaftarGelombang(existingMatch, 1);
            const incomingWave = resolvePendaftarGelombang(healedCandidate, existingWave);
            if (existingMatch.status === 'Ditolak' && incomingWave > existingWave) {
                promptPromoteRejectedReRegistrations(
                    [{ pendaftar: existingMatch, existingWave, incomingWave, incoming: healedCandidate }],
                    'WhatsApp'
                );
                return;
            }
            const merged = mergePendaftarRecordsPreservingProgress(existingMatch, healedCandidate, {
                sourceType: 'cloud_form',
            });
            const saved = sanitizePendaftar({ ...merged, id: existingMatch.id, lastModified: now });
            await db.pendaftar.put(saved);
            void logActivity('UPDATE', 'pendaftar', saved.id, { status: existingMatch.status }, { namaLengkap: saved.namaLengkap, source: 'WhatsApp (Gabung)' }, currentUser?.username || 'Admin');
            onUpdateList();
            return;
        }

        const reservedIds = new Set(allLocal.map(p => p.id));
        const newPendaftar = sanitizePendaftar({
            ...healedCandidate,
            id: deriveDeterministicPsbId(healedCandidate, candidateTa, reservedIds),
        });
        await db.pendaftar.put(newPendaftar);
        void logActivity('INSERT', 'pendaftar', newPendaftar.id, null, { namaLengkap: newPendaftar.namaLengkap, source: 'WhatsApp' }, currentUser?.username || 'Admin');
        onUpdateList();
    }

    const handleDelete = (id: number) => {
        if (!canWrite) return;
        const target = healedPendaftarList.find(p => Number(p.id) === Number(id) || (p.id as unknown) === (id as unknown));
        const isAccepted = target ? isProtectedAccepted(target) : false;
        const title = isAccepted ? 'Hapus Pendaftar Diterima?' : 'Hapus Pendaftar?';
        const message = isAccepted
            ? `${target?.namaLengkap || 'Pendaftar ini'} saat ini berstatus "Diterima"${target?.santriId ? ' dan sudah terhubung ke Data Santri' : ''}.\n\nMenghapus data PSB ini tidak akan menghapus Data Santri maupun tagihan aktif. Lanjutkan?`
            : 'Data pendaftar akan dipindahkan ke arsip hapus.';
        showConfirmation(title, message, async () => {
            try {
                let deletedLogTarget: { id: number; namaLengkap: string; status: PendaftarStatus } | null = null;
                await db.transaction('rw', db.pendaftar, async () => {
                    const rawKey = id as unknown;
                    const numericCandidate = Number(rawKey);
                    const existing =
                        (await db.pendaftar.get(rawKey as any)) ||
                        (Number.isFinite(numericCandidate) && numericCandidate > 0
                            ? await db.pendaftar.get(Math.floor(numericCandidate))
                            : undefined);
                    if (typeof rawKey !== 'number' && rawKey !== undefined && rawKey !== null) {
                        await db.pendaftar.delete(rawKey as any);
                    }
                    if (existing) {
                        const resolvedId =
                            Number.isFinite(Number(existing.id)) && Number(existing.id) > 0
                                ? Math.floor(Number(existing.id))
                                : deriveDeterministicPsbId(existing, activePsbTa);
                        await db.pendaftar.put(sanitizePendaftar({ ...existing, id: resolvedId, deleted: true, lastModified: Date.now() }));
                        deletedLogTarget = { id: resolvedId, namaLengkap: existing.namaLengkap, status: existing.status };
                    }
                });
                if (deletedLogTarget) {
                    const logItem: { id: number; namaLengkap: string; status: PendaftarStatus } = deletedLogTarget;
                    await logActivity('DELETE', 'pendaftar', logItem.id, { namaLengkap: logItem.namaLengkap, status: logItem.status }, null, currentUser?.username || 'Admin');
                }
                onUpdateList();
                showToast('Pendaftar dihapus', 'success');
            } catch (err: any) {
                showAlert('Gagal Hapus Pendaftar', err?.message || 'Terjadi kesalahan saat menghapus data pendaftar.');
            }
        }, { confirmColor: 'red', confirmText: isAccepted ? 'Ya, Tetap Hapus' : undefined });
    }

    const handleBulkDelete = () => {
        if (!canWrite || selectedIds.length === 0) return;
        const targetIds = Array.from(new Set(selectedIds));
        const count = targetIds.length;
        const protectedCount = selectedPendaftarObjects.filter(p => isProtectedAccepted(p)).length;
        const title = protectedCount > 0 ? `Hapus ${count} Pendaftar (Termasuk Diterima)?` : `Hapus ${count} Pendaftar?`;
        const message = protectedCount > 0
            ? `${protectedCount} dari ${count} pendaftar terpilih berstatus "Diterima" atau sudah terhubung ke Data Santri.\n\nMenghapus data PSB tidak akan menghapus Data Santri maupun tagihan aktif. Tetap lanjutkan menghapus ${count} data pendaftar?`
            : `Apakah Anda yakin ingin menghapus ${count} data pendaftar yang dipilih?`;
        showConfirmation(
            title,
            message,
            async () => {
                try {
                    const now = Date.now();
                    const softDeleted: Pendaftar[] = [];
                    const rawKeysToDelete: any[] = [];
                    for (const rawKey of targetIds as unknown[]) {
                        const numericCandidate = Number(rawKey);
                        const existing =
                            (await db.pendaftar.get(rawKey as any)) ||
                            (Number.isFinite(numericCandidate) && numericCandidate > 0
                                ? await db.pendaftar.get(Math.floor(numericCandidate))
                                : undefined);
                        if (typeof rawKey !== 'number' && rawKey !== undefined && rawKey !== null) {
                            rawKeysToDelete.push(rawKey);
                        }
                        if (existing) {
                            const resolvedId =
                                Number.isFinite(Number(existing.id)) && Number(existing.id) > 0
                                    ? Math.floor(Number(existing.id))
                                    : deriveDeterministicPsbId(existing, activePsbTa);
                            softDeleted.push(sanitizePendaftar({ ...existing, id: resolvedId, deleted: true, lastModified: now }));
                        }
                    }
                    await db.transaction('rw', db.pendaftar, async () => {
                        for (const rk of rawKeysToDelete) {
                            await db.pendaftar.delete(rk);
                        }
                        if (softDeleted.length > 0) {
                            await db.pendaftar.bulkPut(softDeleted);
                        }
                    });
                    if (softDeleted.length > 0) {
                        await logActivity('DELETE', 'pendaftar', 'bulk', { count: softDeleted.length, ids: targetIds }, null, currentUser?.username || 'Admin');
                    }
                    setSelectedIds([]);
                    onUpdateList();
                    if (softDeleted.length > 0) {
                        showToast(`${softDeleted.length} data pendaftar berhasil dihapus`, 'success');
                    } else {
                        showToast('Data pendaftar sudah terhapus sebelumnya.', 'info');
                    }
                } catch (e: any) {
                    showAlert('Gagal Menghapus Data', e.message || 'Terjadi kesalahan saat menghapus data.');
                }
            },
            { confirmColor: 'red', confirmText: protectedCount > 0 ? `Ya, Hapus (${count})` : `Hapus (${count})` }
        );
    };

    const selectedPendaftarObjects = useMemo(() => {
        if (selectedIds.length === 0) return [];
        const idSet = new Set(selectedIds);
        return healedPendaftarList.filter(p => idSet.has(p.id));
    }, [healedPendaftarList, selectedIds]);

    const isAllFilteredSelected = useMemo(() => {
        return filteredData.length > 0 && filteredData.every(p => selectedIds.includes(p.id));
    }, [filteredData, selectedIds]);

    const toggleSelectAll = () => {
        if (isAllFilteredSelected) {
            const filteredIdSet = new Set(filteredData.map(p => p.id));
            setSelectedIds(prev => prev.filter(id => !filteredIdSet.has(id)));
        } else {
            const combined = new Set([...selectedIds, ...filteredData.map(p => p.id)]);
            setSelectedIds(Array.from(combined));
        }
    };

    const toggleSelectOne = (id: number) => {
        setSelectedIds(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
    };

    const handleAccept = (pendaftar: Pendaftar) => {
        if (!canWrite) return;
        setAcceptancePendaftar(pendaftar);
    };

    const buildSantriFromPendaftar = (
        pendaftar: Pendaftar,
        santriId: number,
        placementOption?: PsbPlacementOption
    ): Santri => {
        const customData = parsePsbCustomDataSafe(pendaftar.customData);
        const pendaftarAny = pendaftar as any;

        const targetTahunAjaran = normalizeAcademicYearLabel(
            placementOption?.tahunAjaranMasuk || pendaftar.tahunAjaran || activePsbTa
        );
        const isWaitingList = placementOption?.placementMode === 'daftar_tunggu';

        const targetJenjangId = placementOption?.perPendaftar?.[pendaftar.id]?.jenjangId ?? placementOption?.jenjangId ?? pendaftar.jenjangId;
        const targetKelasId = isWaitingList
            ? 0
            : (placementOption?.perPendaftar?.[pendaftar.id]?.kelasId ?? placementOption?.kelasId ?? 0);
        const targetRombelId = isWaitingList
            ? 0
            : (placementOption?.perPendaftar?.[pendaftar.id]?.rombelId ?? placementOption?.rombelId ?? 0);
        const targetJenisSantri = placementOption?.jenisSantri || pendaftarAny.jenisSantri || 'Mondok - Baru';

        const kelasNama = targetKelasId ? settings.kelas.find(k => k.id === targetKelasId)?.nama : undefined;
        const rombelNama = targetRombelId ? settings.rombel.find(r => r.id === targetRombelId)?.nama : undefined;

        const firstRiwayat: RiwayatStatus = {
            id: santriId,
            status: isWaitingList ? 'Diterima' : 'Masuk',
            tanggal: getTodayIsoDateLocal(),
            keterangan: isWaitingList
                ? `Diterima melalui PSB (TA ${targetTahunAjaran}) — Masuk Daftar Tunggu / Calon Santri Baru`
                : `Diterima melalui Penerimaan Santri Baru (PSB TA ${targetTahunAjaran})${kelasNama ? ` — Penempatan: ${kelasNama}${rombelNama ? ` (${rombelNama})` : ''}` : ''}`
        };

        return {
            id: santriId,
            namaLengkap: pendaftar.namaLengkap,
            namaHijrah: pendaftar.namaHijrah,
            nis: '', // Will be generated later
            nisn: pendaftar.nisn,
            nik: pendaftar.nik,
            tempatLahir: pendaftar.tempatLahir,
            tanggalLahir: extractLocalIsoDate(pendaftar.tanggalLahir) || pendaftar.tanggalLahir,
            jenisKelamin: pendaftar.jenisKelamin,
            kewarganegaraan: (pendaftar.kewarganegaraan as 'WNI' | 'WNA' | 'Keturunan') || 'WNI',
            agama: pendaftarAny.agama || customData.agama || 'Islam',
            golonganDarah: pendaftarAny.golonganDarah || customData.golonganDarah || undefined,
            fotoUrl: pendaftar.fotoUrl || 'https://placehold.co/150x200/e2e8f0/334155?text=Foto',
            jenisSantri: targetJenisSantri,

            // Address Mapping
            alamat: {
                detail: pendaftar.alamat?.detail || (typeof pendaftar.alamat === 'string' ? pendaftar.alamat : '') || '',
                desaKelurahan: pendaftar.alamat?.desaKelurahan || pendaftarAny.desaKelurahan || '',
                kecamatan: pendaftar.alamat?.kecamatan || pendaftarAny.kecamatan || '',
                kabupatenKota: pendaftar.alamat?.kabupatenKota || pendaftarAny.kabupatenKota || '',
                provinsi: pendaftar.alamat?.provinsi || pendaftarAny.provinsi || '',
                kodePos: pendaftar.alamat?.kodePos || pendaftarAny.kodePos || ''
            },

            // Contact (prioritize canonical edited fields; never let stale customData/alias override)
            telepon: normalizePhoneLocal(pendaftar.telepon) || normalizePhoneLocal(pendaftar.teleponAyah) || normalizePhoneLocal(pendaftar.teleponIbu) || normalizePhoneLocal(pendaftar.nomorHpWali) || '',
            noHp: normalizePhoneLocal(pendaftar.telepon) || '',

            // Physical & Health
            tinggiBadan: pendaftarAny.tinggiBadan ? Number(pendaftarAny.tinggiBadan) : (customData.tinggiBadan ? Number(customData.tinggiBadan) : undefined),
            beratBadan: pendaftarAny.beratBadan ? Number(pendaftarAny.beratBadan) : (customData.beratBadan ? Number(customData.beratBadan) : undefined),
            riwayatPenyakit: pendaftarAny.riwayatPenyakit || customData.riwayatPenyakit || undefined,
            berkebutuhanKhusus: pendaftar.berkebutuhanKhusus || customData.berkebutuhanKhusus || undefined,
            hobi: pendaftarAny.hobi ? (Array.isArray(pendaftarAny.hobi) ? pendaftarAny.hobi : [pendaftarAny.hobi]) : (customData.hobi ? [customData.hobi] : []),
            citaCita: pendaftarAny.citaCita || customData.citaCita || undefined,
            jarakKePondok: pendaftarAny.jarakKePondok || customData.jarakKePondok || undefined,

            // Parent Data Mapping
            namaAyah: pendaftar.namaAyah,
            nikAyah: pendaftar.nikAyah,
            statusAyah: pendaftar.statusAyah,
            pekerjaanAyah: pendaftar.pekerjaanAyah,
            pendidikanAyah: pendaftar.pendidikanAyah,
            penghasilanAyah: pendaftar.penghasilanAyah,
            teleponAyah: normalizePhoneLocal(pendaftar.teleponAyah),
            tempatLahirAyah: pendaftarAny.tempatLahirAyah || customData.tempatLahirAyah || undefined,
            tanggalLahirAyah: extractLocalIsoDate(pendaftarAny.tanggalLahirAyah || customData.tanggalLahirAyah) || undefined,

            namaIbu: pendaftar.namaIbu,
            nikIbu: pendaftar.nikIbu,
            statusIbu: pendaftar.statusIbu,
            pekerjaanIbu: pendaftar.pekerjaanIbu,
            pendidikanIbu: pendaftar.pendidikanIbu,
            penghasilanIbu: pendaftar.penghasilanIbu,
            teleponIbu: normalizePhoneLocal(pendaftar.teleponIbu),
            tempatLahirIbu: pendaftarAny.tempatLahirIbu || customData.tempatLahirIbu || undefined,
            tanggalLahirIbu: extractLocalIsoDate(pendaftarAny.tanggalLahirIbu || customData.tanggalLahirIbu) || undefined,

            namaWali: pendaftar.namaWali,
            nikWali: pendaftarAny.nikWali || customData.nikWali || undefined,
            teleponWali: normalizePhoneLocal(pendaftar.nomorHpWali || pendaftar.teleponAyah || pendaftar.teleponIbu || pendaftar.telepon || ''),
            statusWali: pendaftar.statusWali || customData.hubunganWali || customData.statusWali,
            statusHidupWali: pendaftar.statusHidupWali,
            pekerjaanWali: pendaftar.pekerjaanWali || customData.pekerjaanWali || undefined,
            pendidikanWali: pendaftar.pendidikanWali || customData.pendidikanWali || undefined,
            penghasilanWali: pendaftar.penghasilanWali || customData.penghasilanWali || undefined,

            // Academic & Status (Daftar Tunggu / Calon Santri OR Direct Placement to Kelas & Rombel)
            jenjangId: targetJenjangId,
            kelasId: targetKelasId,
            rombelId: targetRombelId,
            status: isWaitingList ? 'Diterima' : 'Aktif',
            tanggalStatus: isWaitingList ? getTodayIsoDateLocal() : undefined,
            tanggalMasuk: getTodayIsoDateLocal(),
            tahunAjaranMasuk: targetTahunAjaran || undefined,
            sekolahAsal: pendaftar.asalSekolah,
            asalSekolah: pendaftar.asalSekolah,
            alamatSekolahAsal: pendaftar.alamatSekolahAsal,
            nomorIjazahSebelumnya: pendaftarAny.nomorIjazahSebelumnya || customData.nomorIjazahSebelumnya || undefined,
            tahunLulusSebelumnya: pendaftarAny.tahunLulusSebelumnya || customData.tahunLulusSebelumnya || undefined,
            targetJuz: pendaftarAny.targetJuz ? Number(pendaftarAny.targetJuz) : (customData.targetJuz ? Number(customData.targetJuz) : undefined),

            statusKeluarga: pendaftar.statusKeluarga,
            anakKe: pendaftar.anakKe,
            jumlahSaudara: pendaftar.jumlahSaudara,

            // Notes, PSB Selection Summary, and Custom Fields Migration
            catatan: (() => {
                const lines: string[] = [];
                if (pendaftar.catatan || customData.catatan) {
                    lines.push(String(pendaftar.catatan || customData.catatan).trim());
                }
                const regNo = getPsbRegistrationNumber(pendaftar, settings.jenjang.find(j => j.id === targetJenjangId)?.nama);
                const berkasDone = pendaftar.berkasFisik ? [
                    pendaftar.berkasFisik.kk && 'KK',
                    pendaftar.berkasFisik.akta && 'Akta',
                    pendaftar.berkasFisik.ijazahSkl && 'Ijazah/SKL',
                    pendaftar.berkasFisik.suratSehat && 'Ket. Sehat',
                    pendaftar.berkasFisik.pasFoto && 'Pas Foto'
                ].filter(Boolean) as string[] : [];
                const avgUjian = calculatePsbAverageScore(pendaftar.nilaiUjian);
                const psbMetaParts: string[] = [`No. Reg PSB: **${regNo}**`];
                if (pendaftar.tahunAjaran) psbMetaParts.push(`TA Masuk: ${pendaftar.tahunAjaran}`);
                psbMetaParts.push(`Gelombang ${resolvePendaftarGelombang(pendaftar, settings.psbConfig?.activeGelombang || 1)}`);
                if (pendaftar.jalurPendaftaran) psbMetaParts.push(`Jalur: ${pendaftar.jalurPendaftaran}`);
                if (berkasDone.length > 0) psbMetaParts.push(`Berkas Posko: ${berkasDone.length}/5 (${berkasDone.join(', ')})`);
                const hasAnyScore = hasPsbExamScore(pendaftar.nilaiUjian);
                if (hasAnyScore) {
                    const rek = pendaftar.nilaiUjian?.rekomendasi ? ` (${pendaftar.nilaiUjian.rekomendasi})` : '';
                    psbMetaParts.push(`Skor Ujian PSB: **${avgUjian}**${rek}`);
                }
                if (pendaftar.nilaiUjian?.catatanUjian) {
                    psbMetaParts.push(`Catatan Penguji: ${pendaftar.nilaiUjian.catatanUjian}`);
                }
                if (psbMetaParts.length > 0) {
                    lines.push(`---\n**Rekap Seleksi PSB:**\n- ${psbMetaParts.join('\n- ')}`);
                }
                return lines.length > 0 ? lines.join('\n\n') : undefined;
            })(),
            customData: pendaftar.customData || (Object.keys(customData).length > 0 ? JSON.stringify(customData) : undefined),

            riwayatStatus: [firstRiwayat],
            deleted: false,
            lastModified: Date.now()
        };
    };

    const handleAcceptConfirmed = async (
        pendaftarOrList: Pendaftar | Pendaftar[],
        billingOption?: PsbBillingOption,
        placementOption?: PsbPlacementOption,
        attachmentOption?: PsbAttachmentOption,
        waOption?: PsbAcceptanceWaOption,
        behaviorOption?: { ignoreIdentifierConflict?: boolean }
    ): Promise<'migrated' | 'duplicate' | 'needs_confirmation' | void> => {
        if (!canWrite) return;
        const inputList = Array.isArray(pendaftarOrList) ? pendaftarOrList : [pendaftarOrList];
        if (inputList.length === 0) return;

        // Selalu baca ulang data pendaftar terbaru dari Dexie agar hasil edit lokal (HP, tgl lahir, dll.) tidak tertimpa state lama
        const rawList: Pendaftar[] = await Promise.all(
            inputList.map(async (item) => {
                if (item?.id) {
                    const fresh = await db.pendaftar.get(item.id);
                    if (fresh && !fresh.deleted) {
                        return healPendaftarRecord(fresh, settings);
                    }
                }
                return healPendaftarRecord(item, settings);
            })
        );

        const clearSantriViewFilters = () => {
            setSantriFilters({
                search: '',
                jenjang: '',
                kelas: '',
                rombel: '',
                status: '',
                gender: '',
                provinsi: '',
                kabupatenKota: '',
                kecamatan: '',
            });
        };

        try {
            // Selalu baca kondisi santri terbaru langsung dari Dexie agar tidak mengandalkan state yang tertinggal
            const freshSantriPool = await db.santri.filter((s) => !s.deleted).toArray();
            const basePool = freshSantriPool.length > 0 || santriList.length === 0 ? freshSantriPool : [...santriList];

            const requestedTaForGuard = normalizeAcademicYearLabel(
                placementOption?.tahunAjaranMasuk || rawList[0]?.tahunAjaran || activePsbTa
            );
            const resolveTargetJenjangId = (p: Pendaftar) =>
                placementOption?.perPendaftar?.[p.id]?.jenjangId ?? placementOption?.jenjangId ?? p.jenjangId ?? 0;

            const { toMigrate, exactDuplicates, identifierConflicts } = partitionPendaftarForAcceptance(
                rawList,
                basePool,
                {
                    ignoreIdentifierConflict: behaviorOption?.ignoreIdentifierConflict,
                    resolveTargetJenjangId,
                    targetTahunAjaran: requestedTaForGuard,
                }
            );

            // Pastikan pendaftar yang memang sudah ada di Data Santri tertaut santriId & status='Diterima'
            const now = Date.now();
            let linkedDuplicateBerkasCount = 0;
            const linkedDuplicatePendaftarForPull: Pendaftar[] = [];
            if (exactDuplicates.length > 0) {
                const syncLinks: Pendaftar[] = [];
                for (const dup of exactDuplicates) {
                    const linkedPendaftar: Pendaftar = sanitizePendaftar({
                        ...dup.pendaftar,
                        status: 'Diterima',
                        santriId: dup.matchedSantri.id,
                        nis: dup.matchedSantri.nis || dup.pendaftar.nis,
                        deleted: false,
                        lastModified: now,
                    });
                    linkedDuplicatePendaftarForPull.push(linkedPendaftar);
                    if (dup.pendaftar.status !== 'Diterima' || dup.pendaftar.santriId !== dup.matchedSantri.id) {
                        syncLinks.push(linkedPendaftar);
                    }
                    if (canManageBerkas && dup.pendaftar.id && dup.matchedSantri.id) {
                        try {
                            linkedDuplicateBerkasCount += await linkPendaftarBerkasToSantri(
                                dup.pendaftar.id,
                                dup.matchedSantri.id,
                                currentUser
                            );
                        } catch {
                            // non-fatal
                        }
                    }
                }
                if (syncLinks.length > 0) {
                    await db.pendaftar.bulkPut(syncLinks);
                    onUpdateList();
                }
            }

            if (toMigrate.length === 0) {
                if (identifierConflicts.length > 0 && exactDuplicates.length === 0) {
                    const firstConflict = identifierConflicts[0];
                    const matchedDesc = describeExistingSantriLocation(firstConflict.matchedSantri, settings);
                    const conflictNames = identifierConflicts.map((c) => c.pendaftar.namaLengkap).join(', ');
                    const isCrossJenjang = firstConflict.reason === 'cross_jenjang';
                    const isNameConflict = firstConflict.reason === 'status_nama';
                    const targetJenjangNama =
                        settings.jenjang.find((j) => j.id === resolveTargetJenjangId(firstConflict.pendaftar))?.nama ||
                        'marhalah tujuan';
                    const idLabel = firstConflict.reason === 'nik' ? 'NIK' : 'NISN';
                    const title = isCrossJenjang
                        ? 'Konfirmasi Santri Lanjutan / Naik Marhalah'
                        : isNameConflict
                          ? 'Konfirmasi Nama Santri yang Sama'
                          : `Konfirmasi Kemiripan ${idLabel}`;
                    const message = isCrossJenjang
                        ? `${conflictNames} sudah tercatat di Data Santri sebagai:\n${matchedDesc}\n\nTetap terima sebagai calon santri baru di ${targetJenjangNama} (TA ${requestedTaForGuard}) tanpa mengubah data lamanya?`
                        : isNameConflict
                          ? `Pendaftar "${conflictNames}" berstatus Diterima memiliki nama yang sama dengan santri yang sudah ada (${matchedDesc}), namun tanggal lahir belum lengkap untuk memastikan orang yang sama. Jika ini memang calon santri baru yang berbeda, klik "Tetap Terima Sebagai Santri Baru".`
                          : `${idLabel} milik ${conflictNames} cocok dengan santri yang sudah ada di Data Santri: ${matchedDesc}. Jika ini memang calon santri baru yang berbeda, klik "Tetap Terima" untuk memasukkannya ke Data Santri.`;
                    showConfirmation(
                        title,
                        message,
                        () => {
                            void handleAcceptConfirmed(
                                rawList,
                                billingOption,
                                placementOption,
                                attachmentOption,
                                waOption,
                                { ignoreIdentifierConflict: true }
                            );
                        },
                        {
                            confirmText: isCrossJenjang
                                ? `Tetap Terima ke ${targetJenjangNama}`
                                : 'Tetap Terima Sebagai Santri Baru',
                            confirmColor: 'blue',
                        }
                    );
                    return 'needs_confirmation';
                }

                if (canManageBerkas && attachmentOption?.saveAttachments && linkedDuplicatePendaftarForPull.length > 0) {
                    try {
                        const dupPull = await savePendaftarAttachmentsToDevice(linkedDuplicatePendaftarForPull, {
                            settings,
                            currentUser,
                            simpanAsliTanpaKompresi: attachmentOption.simpanAsliTanpaKompresi,
                        });
                        if (dupPull.saved > 0) {
                            showToast(`${dupPull.saved} lampiran pendaftar disimpan ke perangkat dan ditautkan ke Data Santri.`, 'success');
                        }
                    } catch {
                        // non-fatal
                    }
                }

                clearSantriViewFilters();
                const details = exactDuplicates
                    .slice(0, 5)
                    .map((d) => `• ${describeExistingSantriLocation(d.matchedSantri, settings)}`)
                    .join('\n');
                const extraNote = exactDuplicates.length > 5
                    ? `\n(+${exactDuplicates.length - 5} santri lainnya)`
                    : '';
                const berkasNote = linkedDuplicateBerkasCount > 0
                    ? `\n\nSebanyak ${linkedDuplicateBerkasCount} berkas offline (santriBerkas) pendaftar juga ikut ditautkan ke santri yang sudah ada.`
                    : '';
                showAlert(
                    'Santri Sudah Terdaftar di Data Santri',
                    `Calon santri berikut sudah ada di Data Santri sehingga tidak digandakan:\n\n${details}${extraNote}${berkasNote}\n\nFilter pencarian di menu Data Santri telah direset agar data langsung terlihat.`
                );
                return 'duplicate';
            }

            // Deduplikasi internal jika dalam satu batch ada dua baris pendaftar yang sama persis
            const workingSantriPool: Santri[] = [...basePool];
            const list: Pendaftar[] = [];
            const batchDuplicateNames: string[] = exactDuplicates.map((d) => d.pendaftar.namaLengkap);

            const operatorName = currentUser?.fullName || currentUser?.username || 'Panitia PSB';
            const newSantriList: Santri[] = [];
            const newTagihanList: Tagihan[] = [];
            const updatedPendaftarList: Pendaftar[] = [];

            // Pastikan Tahun Ajaran tujuan (dari form PSB / pilihan admin) tersedia di Data Master
            const requestedTa = normalizeAcademicYearLabel(
                placementOption?.tahunAjaranMasuk || rawList[0]?.tahunAjaran || activePsbTa
            );
            const ensuredTa = ensureAcademicYearInSettings(
                settings,
                requestedTa,
                placementOption?.newAcademicYearHijri
            );
            if (ensuredTa.created && onUpdateSettings) {
                try {
                    await onUpdateSettings({
                        ...settings,
                        academicYears: ensuredTa.academicYears,
                    });
                } catch (taErr) {
                    console.warn('Gagal menyimpan tahun ajaran baru otomatis:', taErr);
                }
            }

            // Hitung periode tagihan wajar berdasarkan jatuhTempo atau awal tahun ajaran masuk/PSB
            const nowDate = new Date();
            let billingMonth = nowDate.getMonth() + 1;
            let billingYear = nowDate.getFullYear();
            if (billingOption?.jatuhTempo) {
                const jtIso = extractLocalIsoDate(billingOption.jatuhTempo);
                if (jtIso && jtIso.length >= 7) {
                    const parsedYear = parseInt(jtIso.slice(0, 4), 10);
                    const parsedMonth = parseInt(jtIso.slice(5, 7), 10);
                    if (Number.isFinite(parsedYear) && Number.isFinite(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12) {
                        billingYear = parsedYear;
                        billingMonth = parsedMonth;
                    }
                }
            } else {
                const targetAcadYear = ensuredTa.yearConfig || settings.academicYears?.find(
                    ay => ay.labelMasehi === activePsbTa || ay.isActive
                );
                if (targetAcadYear && targetAcadYear.masehiStartYear && targetAcadYear.masehiStartMonth) {
                    const acadStart = new Date(targetAcadYear.masehiStartYear, targetAcadYear.masehiStartMonth - 1, 1);
                    if (acadStart > nowDate) {
                        billingMonth = targetAcadYear.masehiStartMonth;
                        billingYear = targetAcadYear.masehiStartYear;
                    }
                }
            }

            const createdTagihanTotalByPendaftarId = new Map<number, number>();
            toMigrate.forEach((pendaftar) => {
                const inBatchCheck = checkPendaftarAgainstSantriPool(pendaftar, workingSantriPool, {
                    ignoreIdentifierConflict: true,
                    targetJenjangId: resolveTargetJenjangId(pendaftar),
                    targetTahunAjaran: requestedTaForGuard,
                });
                if (inBatchCheck.kind === 'exact_duplicate') {
                    batchDuplicateNames.push(pendaftar.namaLengkap);
                    return;
                }

                list.push(pendaftar);
                const santriId = generateSyncSafeId();
                const newSantri = buildSantriFromPendaftar(pendaftar, santriId, placementOption);

                // Auto-generate sequential NIS according to Pondok NIS Settings unless deferred
                if (!placementOption?.deferNis) {
                    try {
                        const effectiveSettingsForNis = ensuredTa.created
                            ? { ...settings, academicYears: ensuredTa.academicYears }
                            : settings;
                        const generatedNis = generateNis(effectiveSettingsForNis, workingSantriPool, newSantri);
                        if (generatedNis) {
                            newSantri.nis = generatedNis;
                        }
                    } catch {
                        // Fallback to empty NIS if jenjang kode / format is not yet configured
                    }
                }

                workingSantriPool.push(newSantri);
                newSantriList.push(newSantri);

                if (billingOption?.createBilling) {
                    if (
                        billingOption.mode === 'auto_form' &&
                        billingOption.resolvedItemsByPendaftarId
                    ) {
                        const resolvedItems = (
                            billingOption.resolvedItemsByPendaftarId[pendaftar.id] || []
                        ).filter(item => Number(item.nominal) > 0);
                        let sumForPendaftar = 0;
                        resolvedItems.forEach((item) => {
                            const nom = Math.max(0, Number(item.nominal) || 0);
                            const baseDesc = (item.deskripsi || 'Daftar Ulang Santri Baru').trim();
                            newTagihanList.push({
                                id: generateSyncSafeId(),
                                santriId,
                                biayaId: item.biayaId || 0,
                                deskripsi: toMigrate.length > 1
                                    ? `${baseDesc} - ${pendaftar.namaLengkap}`
                                    : baseDesc,
                                bulan: billingMonth,
                                tahun: billingYear,
                                nominal: nom,
                                jatuhTempo: billingOption.jatuhTempo,
                                status: 'Belum Lunas',
                                deleted: false,
                                lastModified: now
                            });
                            sumForPendaftar += nom;
                        });
                        createdTagihanTotalByPendaftarId.set(pendaftar.id, sumForPendaftar);
                    } else if (billingOption.nominal > 0) {
                        newTagihanList.push({
                            id: generateSyncSafeId(),
                            santriId,
                            biayaId: billingOption.biayaId || 0,
                            deskripsi: toMigrate.length > 1
                                ? `${billingOption.deskripsi || 'Daftar Ulang Santri Baru'} - ${pendaftar.namaLengkap}`
                                : (billingOption.deskripsi || `Daftar Ulang - ${pendaftar.namaLengkap}`),
                            bulan: billingMonth,
                            tahun: billingYear,
                            nominal: billingOption.nominal,
                            jatuhTempo: billingOption.jatuhTempo,
                            status: 'Belum Lunas',
                            deleted: false,
                            lastModified: now
                        });
                        createdTagihanTotalByPendaftarId.set(pendaftar.id, billingOption.nominal);
                    }
                }

                const prevLinkedSantri = pendaftar.santriId
                    ? basePool.find((s) => s.id === pendaftar.santriId)
                    : undefined;
                const replacedCrossJenjangLink = Boolean(
                    prevLinkedSantri &&
                        Number(prevLinkedSantri.jenjangId || 0) !== Number(resolveTargetJenjangId(pendaftar) || 0)
                );

                updatedPendaftarList.push(sanitizePendaftar({
                    ...pendaftar,
                    status: 'Diterima',
                    nis: newSantri.nis || (replacedCrossJenjangLink ? '' : pendaftar.nis),
                    santriId,
                    jenjangId: placementOption?.perPendaftar?.[pendaftar.id]?.jenjangId ?? placementOption?.jenjangId ?? pendaftar.jenjangId,
                    deleted: false,
                    lastModified: now
                }));
            });

            if (newSantriList.length > 0) {
                await (db as any).transaction('rw', db.santri, db.tagihan, db.pendaftar, async () => {
                    await db.santri.bulkPut(newSantriList);
                    if (newTagihanList.length > 0) {
                        await db.tagihan.bulkPut(newTagihanList);
                    }
                    await db.pendaftar.bulkPut(updatedPendaftarList);
                });

                clearSantriViewFilters();

                await logActivity(
                    'INSERT',
                    'santri',
                    newSantriList.length === 1 ? newSantriList[0].id : `psb-accept-${now}`,
                    null,
                    {
                        source: 'PSB',
                        acceptedCount: newSantriList.length,
                        skippedDuplicates: batchDuplicateNames.length,
                        generatedBillingCount: newTagihanList.length,
                        sampleSantri: newSantriList.slice(0, 5).map(s => ({ id: s.id, nama: s.namaLengkap, nis: s.nis }))
                    },
                    operatorName
                );
            }

            const isWaitingPlacement = placementOption?.placementMode === 'daftar_tunggu';
            const kelasNama = !isWaitingPlacement ? settings.kelas.find(k => k.id === placementOption?.kelasId)?.nama : undefined;
            const rombelNama = !isWaitingPlacement ? settings.rombel.find(r => r.id === placementOption?.rombelId)?.nama : undefined;
            const infoPenempatan = isWaitingPlacement
                ? ` ke Daftar Tunggu Santri Baru (TA ${ensuredTa.normalizedLabel})`
                : kelasNama
                  ? ` ke ${kelasNama}${rombelNama ? ` (${rombelNama})` : ''} (TA ${ensuredTa.normalizedLabel})`
                  : ` (TA ${ensuredTa.normalizedLabel})`;
            const createdTaInfo = ensuredTa.created ? ` TA ${ensuredTa.normalizedLabel} otomatis dibuat di Data Master.` : '';
            const skippedInfo = batchDuplicateNames.length > 0 ? ` (${batchDuplicateNames.length} duplikat dilewati)` : '';

            setSelectedIds(prev => prev.filter(id => !updatedPendaftarList.some(p => p.id === id)));
            onUpdateList();

            const deferredNisInfo = placementOption?.deferNis
                ? ' NIS ditunda (dapat dibuat otomatis saat aktivasi di Data Santri).'
                : '';

            const billingCreatedInfo = newTagihanList.length > 0
                ? newTagihanList.length > 1
                    ? ` ${newTagihanList.length} tagihan daftar ulang telah dibuat.`
                    : ' Tagihan daftar ulang telah dibuat.'
                : '';

            if (list.length === 1 && newSantriList.length === 1) {
                const nisLabel = newSantriList[0].nis ? ` [NIS: ${newSantriList[0].nis}]` : '';
                showToast(
                    `${list[0].namaLengkap}${nisLabel} resmi diterima${infoPenempatan}!${billingCreatedInfo}${createdTaInfo}${deferredNisInfo}${skippedInfo}`,
                    'success'
                );
            } else if (newSantriList.length > 0) {
                showToast(
                    `${newSantriList.length} santri resmi diterima${infoPenempatan}!${billingCreatedInfo}${createdTaInfo}${deferredNisInfo}${skippedInfo}`,
                    'success'
                );
            }

            if (newSantriList.length > 0 && waOption?.enabled) {
                const exactDuplicateIdSet = new Set(exactDuplicates.map(d => d.pendaftar.id));
                const effectiveSettingsForWa = ensuredTa.created
                    ? { ...settings, academicYears: ensuredTa.academicYears }
                    : settings;
                const waQueue: PsbAcceptanceWaQueueItem[] = list.map((p) => {
                    const entry = placementOption?.perPendaftar?.[p.id];
                    const pKelasNama = !isWaitingPlacement
                        ? settings.kelas.find(k => k.id === (entry?.kelasId ?? placementOption?.kelasId))?.nama
                        : undefined;
                    const pRombelNama = !isWaitingPlacement
                        ? settings.rombel.find(r => r.id === (entry?.rombelId ?? placementOption?.rombelId))?.nama
                        : undefined;
                    const statusLabel = isWaitingPlacement
                        ? `Daftar Tunggu Santri Baru (TA ${ensuredTa.normalizedLabel})`
                        : pKelasNama
                          ? `${pKelasNama}${pRombelNama ? ` (${pRombelNama})` : ''} — TA ${ensuredTa.normalizedLabel}`
                          : `Santri Aktif TA ${ensuredTa.normalizedLabel}`;
                    const pTotalTagihan = createdTagihanTotalByPendaftarId.has(p.id)
                        ? createdTagihanTotalByPendaftarId.get(p.id)
                        : exactDuplicateIdSet.has(p.id)
                          ? undefined
                          : billingOption?.mode === 'auto_form'
                            ? (billingOption.resolvedItemsByPendaftarId?.[p.id] || [])
                                  .filter(it => Number(it.nominal) > 0)
                                  .reduce((sum, it) => sum + Math.max(0, Number(it.nominal) || 0), 0)
                            : billingOption?.nominal;
                    let message = '';
                    try {
                        message = generatePsbAcceptanceMessage(p, effectiveSettingsForWa, {
                            nominalDaftarUlang:
                                billingOption?.createBilling && (pTotalTagihan || 0) > 0
                                    ? pTotalTagihan
                                    : undefined,
                            batasWaktu: billingOption?.jatuhTempo,
                            rekeningPembayaran: waOption.rekeningPembayaran,
                            catatan: waOption.catatan,
                            tahunAjaran: ensuredTa.normalizedLabel,
                            statusPenempatan: statusLabel,
                            customTemplate: waOption.template,
                        });
                    } catch {
                        message = `Assalamu'alaikum. Selamat, ${p.namaLengkap} dinyatakan DITERIMA (${statusLabel}).`;
                    }
                    return {
                        pendaftar: p,
                        phone: getPendaftarPhone(p),
                        message,
                        statusLabel,
                        sent: false,
                    };
                });
                setAcceptanceWaMeta(null);
                setAcceptanceWaQueue(waQueue);
            }

            if (identifierConflicts.length > 0) {
                const firstConflict = identifierConflicts[0];
                const isCrossJenjang = firstConflict.reason === 'cross_jenjang';
                const isNameConflict = firstConflict.reason === 'status_nama';
                const targetJenjangNama =
                    settings.jenjang.find((j) => j.id === resolveTargetJenjangId(firstConflict.pendaftar))?.nama ||
                    'marhalah tujuan';
                const idLabel = firstConflict.reason === 'nik' ? 'NIK' : 'NISN';
                const matchedDesc = describeExistingSantriLocation(firstConflict.matchedSantri, settings);
                const conflictNames = identifierConflicts.map(c => c.pendaftar.namaLengkap).join(', ');
                showConfirmation(
                    isCrossJenjang
                        ? 'Konfirmasi Santri Lanjutan / Naik Marhalah (Sebagian Data)'
                        : isNameConflict
                          ? 'Konfirmasi Nama Santri yang Sama (Sebagian Data)'
                          : `Konfirmasi Kemiripan ${idLabel} (Sebagian Data)`,
                    isCrossJenjang
                        ? `${identifierConflicts.length} calon santri (${conflictNames}) sudah tercatat di marhalah/jenjang lain (${matchedDesc}). Tetap terima sebagai calon santri baru di ${targetJenjangNama} (TA ${requestedTaForGuard}) tanpa mengubah data lamanya?`
                        : isNameConflict
                          ? `${identifierConflicts.length} calon santri (${conflictNames}) berstatus Diterima memiliki nama yang sama dengan santri yang sudah ada (${matchedDesc}), namun tanggal lahir belum lengkap. Tetap masukkan sebagai santri baru?`
                          : `${identifierConflicts.length} calon santri (${conflictNames}) memiliki ${idLabel} yang sama dengan santri lain (${matchedDesc}). Tetap masukkan sebagai santri baru?`,
                    () => {
                        void handleAcceptConfirmed(
                            identifierConflicts.map((c) => c.pendaftar),
                            billingOption,
                            placementOption,
                            attachmentOption,
                            waOption,
                            { ignoreIdentifierConflict: true }
                        );
                    },
                    {
                        confirmText: isCrossJenjang
                            ? `Tetap Terima ke ${targetJenjangNama}`
                            : 'Tetap Terima Sebagai Santri Baru',
                        confirmColor: 'blue',
                    }
                );
            }

            // 3.4: Pindahkan rujukan berkas (pendaftarId -> santriId) & tarik lampiran bila diminta (kegagalan unduh TIDAK menggagalkan penerimaan)
            if (canManageBerkas) {
                for (const updatedP of updatedPendaftarList) {
                    if (updatedP.id && updatedP.santriId) {
                        try {
                            await linkPendaftarBerkasToSantri(updatedP.id, updatedP.santriId, currentUser);
                        } catch (linkErr) {
                            console.warn('Gagal menautkan rujukan berkas santri:', linkErr);
                        }
                    }
                }
                const pullTargets = [...updatedPendaftarList, ...linkedDuplicatePendaftarForPull];
                if (attachmentOption?.saveAttachments && pullTargets.length > 0) {
                    try {
                        const pullSummary = await savePendaftarAttachmentsToDevice(pullTargets, {
                            settings,
                            currentUser,
                            simpanAsliTanpaKompresi: attachmentOption.simpanAsliTanpaKompresi,
                        });
                        if (pullSummary.totalAttachments > 0) {
                            if (pullSummary.failed > 0 || pullSummary.lockedWaitingUnlock > 0) {
                                showToast(
                                    `Lampiran offline: ${pullSummary.saved} tersimpan, ${pullSummary.failed} gagal, ${pullSummary.lockedWaitingUnlock} menunggu buka kunci E2EE.`,
                                    'info'
                                );
                            } else if (pullSummary.saved > 0) {
                                showToast(`${pullSummary.saved} lampiran pendaftar disimpan ke perangkat.`, 'success');
                            }
                        }
                    } catch (pullErr: any) {
                        console.warn('Gagal menyimpan lampiran saat penerimaan:', pullErr);
                        showToast(
                            `Penerimaan berhasil, tetapi simpan lampiran gagal: ${pullErr?.message || 'Dapat diulang nanti.'}`,
                            'info'
                        );
                    }
                }
            }
            return newSantriList.length > 0 ? 'migrated' : 'duplicate';
        } catch (e: any) {
            console.error(e);
            showAlert('Gagal Menerima Santri', e.message || 'Terjadi kesalahan saat memproses penerimaan.');
        }
    };

    const handleBulkPullBerkas = async (onlyFailedOrCloud = false) => {
        if (!canManageBerkas || selectedPendaftarObjects.length === 0) return;
        setIsPullingBulkBerkas(true);
        setBulkBerkasProgress(null);
        setBulkBerkasSummary(null);
        try {
            const summary = await savePendaftarAttachmentsToDevice(selectedPendaftarObjects, {
                settings,
                currentUser,
                simpanAsliTanpaKompresi: bulkBerkasRaw,
                onlyFailedOrCloud,
                onProgress: (prog) => setBulkBerkasProgress(prog),
            });
            setBulkBerkasSummary(summary);
            if (summary.saved > 0) {
                showToast(`${summary.saved} berkas berhasil disimpan ke perangkat.`, 'success');
            } else if (summary.totalAttachments === 0) {
                showToast('Tidak ada lampiran yang terdeteksi pada pendaftar terpilih.', 'info');
            } else if (summary.lockedWaitingUnlock > 0) {
                showToast('E2EE terkunci: buka Master Password terlebih dahulu.', 'info');
            } else if (summary.unsupported > 0) {
                showToast(`Lampiran ${BERKAS_UNSUPPORTED_BACKEND_LABEL}.`, 'info');
            } else if (summary.failed > 0) {
                showToast(`${summary.failed} berkas gagal diunduh.`, 'error');
            } else {
                showToast(`Semua ${summary.skipped} berkas sudah tersimpan di perangkat.`, 'info');
            }
        } catch (err: any) {
            showAlert('Gagal Tarik Lampiran Massal', err?.message || 'Terjadi kesalahan.');
        } finally {
            setIsPullingBulkBerkas(false);
        }
    };

    const handleBulkDeleteCloudCopies = () => {
        if (!canManageBerkas || selectedPendaftarObjects.length === 0) return;
        const selectedPendaftarIds = selectedPendaftarObjects.map((p) => p.id);
        showConfirmation(
            `Hapus Salinan Cloud (${selectedPendaftarIds.length} Pendaftar Terpilih)?`,
            'Hanya lampiran yang SUDAH tersimpan & terverifikasi SHA-256 secara offline di perangkat yang salinan cloud-nya akan dihapus (Google Drive Trash / Cloudflare R2 / Bucket Privat Supabase / Firebase Storage). Berkas yang belum ditarik offline otomatis dilewati. Pastikan Anda sudah mencadangkan ZIP berkas sebelum melanjutkan.',
            async () => {
                setIsDeletingBulkCloud(true);
                setBulkCloudDeleteSummary(null);
                try {
                    const summary = await deleteCloudCopiesForPendaftarList(selectedPendaftarIds, {
                        settings,
                        currentUser,
                    });
                    setBulkCloudDeleteSummary(summary);
                    if (summary.deleted > 0 && summary.failed === 0) {
                        showToast(
                            `${summary.deleted} salinan cloud berhasil dihapus; ${summary.skippedNotSavedLocally} belum tersimpan offline dilewati.`,
                            'success'
                        );
                    } else if (summary.failed > 0) {
                        showAlert(
                            'Hasil Hapus Salinan Cloud Massal',
                            `Berhasil: ${summary.deleted}, Gagal: ${summary.failed}, Dilewati (belum offline): ${summary.skippedNotSavedLocally}. ${summary.errors[0]?.message || ''}`
                        );
                    } else if (summary.unsupported > 0) {
                        showToast(`Lampiran ${BERKAS_UNSUPPORTED_BACKEND_LABEL}.`, 'info');
                    } else {
                        showToast(
                            `Tidak ada salinan cloud yang dihapus (${summary.skippedNotSavedLocally} belum tersimpan offline, ${summary.skippedAlreadyDeleted} sudah dihapus sebelumnya).`,
                            'info'
                        );
                    }
                } catch (err: any) {
                    showAlert('Gagal Hapus Salinan Cloud Massal', err?.message || 'Terjadi kesalahan.');
                } finally {
                    setIsDeletingBulkCloud(false);
                }
            },
            { confirmText: 'Ya, Hapus Salinan Cloud', confirmColor: 'red' }
        );
    };

    const handleBulkWaveApply = async (targetWave: number) => {
        if (!canWrite || selectedPendaftarObjects.length === 0) return;
        const cleanWave = parsePsbGelombangNumber(targetWave, 1);
        const executeMove = async () => {
            const targetIds = new Set(selectedPendaftarObjects.map(p => p.id));
            const now = Date.now();
            try {
                await db.transaction('rw', db.pendaftar, async () => {
                    const updates: Pendaftar[] = [];
                    for (const p of selectedPendaftarObjects) {
                        const rawKey = p.id as unknown;
                        const numericCandidate = Number(rawKey);
                        const existing =
                            (await db.pendaftar.get(rawKey as any)) ||
                            (Number.isFinite(numericCandidate) && numericCandidate > 0
                                ? await db.pendaftar.get(Math.floor(numericCandidate))
                                : undefined);
                        const base = existing || p;
                        const resolvedId =
                            Number.isFinite(Number(base.id)) && Number(base.id) > 0
                                ? Math.floor(Number(base.id))
                                : deriveDeterministicPsbId(base, activePsbTa);
                        if (typeof rawKey !== 'number' && rawKey !== undefined && rawKey !== null) {
                            await db.pendaftar.delete(rawKey as any);
                        }
                        const customObj = { ...parsePsbCustomDataSafe(base.customData) };
                        for (const k of Object.keys(customObj)) {
                            const nk = k.toLowerCase().replace(/^custom_/, '').replace(/[^a-z0-9]/g, '');
                            if (nk === 'gelombang' || nk === 'gelombangpendaftaran') {
                                delete customObj[k];
                            }
                        }
                        updates.push(sanitizePendaftar({
                            ...base,
                            id: resolvedId,
                            gelombang: cleanWave,
                            customData: Object.keys(customObj).length > 0 ? JSON.stringify(customObj) : '{}',
                            lastModified: now,
                        }));
                    }
                    if (updates.length > 0) {
                        await db.pendaftar.bulkPut(updates);
                    }
                });
                await logActivity('UPDATE', 'pendaftar', 'bulk-gelombang', { count: targetIds.size }, { gelombang: cleanWave }, currentUser?.username || 'Admin');
                setBulkStatusTarget('');
                onUpdateList();
                showToast(`${targetIds.size} pendaftar dipindahkan ke Gelombang ${cleanWave}.`, 'success');
            } catch (err: any) {
                showAlert('Gagal Ubah Gelombang', err?.message || 'Terjadi kesalahan saat memindahkan gelombang.');
            }
        };

        const protectedCount = selectedPendaftarObjects.filter(p => isProtectedAccepted(p)).length;
        const rejectedCount = selectedPendaftarObjects.filter(p => p.status === 'Ditolak').length;
        if (protectedCount > 0 || rejectedCount > 0) {
            const notes: string[] = [];
            if (protectedCount > 0) {
                notes.push(`${protectedCount} pendaftar berstatus "Diterima" atau sudah terhubung ke Data Santri`);
            }
            if (rejectedCount > 0) {
                notes.push(`${rejectedCount} pendaftar berstatus "Ditolak" (status tidak otomatis direset)`);
            }
            showConfirmation(
                `Pindahkan ${selectedPendaftarObjects.length} Pendaftar ke Gelombang ${cleanWave}?`,
                `Perhatian: ${notes.join(' dan ')}. Tetap pindahkan ke Gelombang ${cleanWave}?`,
                () => {
                    void executeMove();
                },
                { confirmText: `Ya, Pindahkan ke Gel. ${cleanWave}`, confirmColor: 'amber' }
            );
            return;
        }
        await executeMove();
    };

    const isProtectedAccepted = (p: Pendaftar) => p.status === 'Diterima' || Boolean(p.santriId);

    const handleQuickStatusChange = async (pendaftar: Pendaftar, newStatus: PendaftarStatus) => {
        if (!canWrite) return;
        if (newStatus === 'Diterima') {
            setAcceptancePendaftar(pendaftar);
            return;
        }
        const runUpdate = async () => {
            try {
                const now = Date.now();
                await db.transaction('rw', db.pendaftar, async () => {
                    const rawKey = pendaftar.id as unknown;
                    const numericCandidate = Number(rawKey);
                    const existing =
                        (await db.pendaftar.get(rawKey as any)) ||
                        (Number.isFinite(numericCandidate) && numericCandidate > 0
                            ? await db.pendaftar.get(Math.floor(numericCandidate))
                            : undefined);
                    const base = existing || pendaftar;
                    const resolvedId =
                        Number.isFinite(Number(base.id)) && Number(base.id) > 0
                            ? Math.floor(Number(base.id))
                            : deriveDeterministicPsbId(base, activePsbTa);
                    if (typeof rawKey !== 'number' && rawKey !== undefined && rawKey !== null) {
                        await db.pendaftar.delete(rawKey as any);
                    }
                    const updated: Pendaftar = sanitizePendaftar({
                        ...base,
                        id: resolvedId,
                        tahunAjaran: base.tahunAjaran || activePsbTa,
                        status: newStatus,
                        tanggalStatus: base.status !== newStatus ? new Date(now).toISOString() : base.tanggalStatus,
                        deleted: false,
                        lastModified: now
                    });
                    await db.pendaftar.put(updated);
                    await reconcileDuplicatePendaftarInDb(db, activePsbTa);
                });
                onUpdateList();
                showToast(`Status ${pendaftar.namaLengkap} diubah menjadi "${newStatus}".`, 'success');
            } catch (e: any) {
                showAlert('Gagal Ubah Status', e.message);
            }
        };

        if (isProtectedAccepted(pendaftar)) {
            const linkNote = pendaftar.santriId
                ? ' Data ini sudah terhubung dengan Data Santri & kemungkinan memiliki tagihan aktif.'
                : '';
            showConfirmation(
                'Ubah Status Pendaftar Diterima?',
                `${pendaftar.namaLengkap} saat ini berstatus "Diterima".${linkNote}\n\nMengubah status PSB menjadi "${newStatus}" tidak akan menghapus data Santri maupun tagihan. Lanjutkan?`,
                () => {
                    if (newStatus === 'Cadangan' || newStatus === 'Ditolak') {
                        setDecisionModalState({
                            status: newStatus,
                            items: [pendaftar],
                            isBulk: false,
                            allowOverrideAccepted: true,
                        });
                    } else {
                        void runUpdate();
                    }
                },
                { confirmText: `Ya, Ubah ke ${newStatus}`, confirmColor: 'red' }
            );
            return;
        }

        if (newStatus === 'Cadangan' || newStatus === 'Ditolak') {
            setDecisionModalState({
                status: newStatus,
                items: [pendaftar],
                isBulk: false,
            });
            return;
        }

        await runUpdate();
    };

    const handleBulkStatusApply = async (targetStatus: PendaftarStatus) => {
        if (!canWrite || selectedPendaftarObjects.length === 0) return;

        if (targetStatus === 'Diterima') {
            // Directly open Kelas & Rombel placement modal for all selected pendaftar!
            setBulkAcceptanceList(selectedPendaftarObjects);
            return;
        }

        const eligibleItems = selectedPendaftarObjects.filter((p) => !isProtectedAccepted(p));
        const protectedCount = selectedPendaftarObjects.length - eligibleItems.length;
        if (eligibleItems.length === 0) {
            showAlert(
                'Status Diterima Dilindungi',
                `Semua (${protectedCount}) pendaftar terpilih sudah berstatus "Diterima" atau terhubung ke Data Santri. Ubah satu per satu jika memang perlu membatalkan status Diterima.`
            );
            setBulkStatusTarget('');
            return;
        }

        if (targetStatus === 'Cadangan' || targetStatus === 'Ditolak') {
            if (protectedCount > 0) {
                showToast(`${protectedCount} pendaftar berstatus "Diterima" dilewati dan tetap terlindungi.`, 'info');
            }
            setDecisionModalState({
                status: targetStatus,
                items: eligibleItems,
                isBulk: true,
                allowOverrideAccepted: false,
            });
            return;
        }

        try {
            const now = Date.now();
            const statusIso = new Date(now).toISOString();
            await db.transaction('rw', db.pendaftar, async () => {
                const updatedItems: Pendaftar[] = [];
                for (const p of eligibleItems) {
                    const rawKey = p.id as unknown;
                    const numericCandidate = Number(rawKey);
                    const existing =
                        (await db.pendaftar.get(rawKey as any)) ||
                        (Number.isFinite(numericCandidate) && numericCandidate > 0
                            ? await db.pendaftar.get(Math.floor(numericCandidate))
                            : undefined);
                    const base = existing || p;
                    if (isProtectedAccepted(base)) continue;
                    const resolvedId =
                        Number.isFinite(Number(base.id)) && Number(base.id) > 0
                            ? Math.floor(Number(base.id))
                            : deriveDeterministicPsbId(base, activePsbTa);
                    if (typeof rawKey !== 'number' && rawKey !== undefined && rawKey !== null) {
                        await db.pendaftar.delete(rawKey as any);
                    }
                    updatedItems.push(sanitizePendaftar({
                        ...base,
                        id: resolvedId,
                        tahunAjaran: base.tahunAjaran || activePsbTa,
                        status: targetStatus,
                        tanggalStatus: base.status !== targetStatus ? statusIso : base.tanggalStatus,
                        deleted: false,
                        lastModified: now
                    }));
                }
                if (updatedItems.length > 0) {
                    await db.pendaftar.bulkPut(updatedItems);
                }
                await reconcileDuplicatePendaftarInDb(db, activePsbTa);
            });
            onUpdateList();
            showToast(
                protectedCount > 0
                    ? `Status ${eligibleItems.length} pendaftar diubah ke "${targetStatus}" (${protectedCount} status "Diterima" dipertahankan).`
                    : `Status ${eligibleItems.length} pendaftar berhasil diubah menjadi "${targetStatus}".`,
                protectedCount > 0 ? 'info' : 'success'
            );
            setBulkStatusTarget('');
        } catch (e: any) {
            showAlert('Gagal Ubah Status Massal', e.message || 'Terjadi kesalahan.');
        }
    };

    const handleDecisionStatusConfirmed = async (
        targetStatus: 'Cadangan' | 'Ditolak',
        targetItems: Pendaftar[],
        waOption: PsbDecisionWaOption
    ) => {
        if (!canWrite || targetItems.length === 0) return;
        const allowOverrideAccepted = Boolean(decisionModalState?.allowOverrideAccepted);
        const now = Date.now();
        const statusIso = new Date(now).toISOString();
        const updatedRecords: Pendaftar[] = [];
        let protectedSkippedCount = 0;

        await db.transaction('rw', db.pendaftar, async () => {
            for (const p of targetItems) {
                const rawKey = p.id as unknown;
                const numericCandidate = Number(rawKey);
                const existing =
                    (await db.pendaftar.get(rawKey as any)) ||
                    (Number.isFinite(numericCandidate) && numericCandidate > 0
                        ? await db.pendaftar.get(Math.floor(numericCandidate))
                        : undefined);
                const base = existing || p;
                if (!allowOverrideAccepted && isProtectedAccepted(base)) {
                    protectedSkippedCount++;
                    continue;
                }
                const resolvedId =
                    Number.isFinite(Number(base.id)) && Number(base.id) > 0
                        ? Math.floor(Number(base.id))
                        : deriveDeterministicPsbId(base, activePsbTa);
                if (typeof rawKey !== 'number' && rawKey !== undefined && rawKey !== null) {
                    await db.pendaftar.delete(rawKey as any);
                }
                updatedRecords.push(
                    sanitizePendaftar({
                        ...base,
                        id: resolvedId,
                        tahunAjaran: base.tahunAjaran || activePsbTa,
                        status: targetStatus,
                        tanggalStatus: base.status !== targetStatus ? statusIso : base.tanggalStatus,
                        deleted: false,
                        lastModified: now,
                    })
                );
            }
            if (updatedRecords.length > 0) {
                await db.pendaftar.bulkPut(updatedRecords);
            }
            await reconcileDuplicatePendaftarInDb(db, activePsbTa);
        });

        onUpdateList();
        setBulkStatusTarget('');
        if (updatedRecords.length === 0 && protectedSkippedCount > 0) {
            showToast(`${protectedSkippedCount} pendaftar berstatus "Diterima" dipertahankan.`, 'info');
            return;
        }
        const protectedSuffix = protectedSkippedCount > 0 ? ` (${protectedSkippedCount} status "Diterima" dipertahankan)` : '';
        showToast(
            updatedRecords.length === 1
                ? `Status ${updatedRecords[0].namaLengkap} diubah menjadi "${targetStatus}"${protectedSuffix}.`
                : `Status ${updatedRecords.length} pendaftar berhasil diubah menjadi "${targetStatus}"${protectedSuffix}.`,
            protectedSkippedCount > 0 ? 'info' : 'success'
        );

        if (waOption?.enabled && updatedRecords.length > 0) {
            const statusLabel = targetStatus === 'Cadangan' ? 'Daftar Cadangan' : 'Belum Dapat Diterima';
            const waQueue: PsbAcceptanceWaQueueItem[] = updatedRecords.map((p) => {
                let message = '';
                try {
                    message = generatePsbDecisionMessage(p, settings, targetStatus, {
                        catatan: waOption.catatan,
                        tahunAjaran: p.tahunAjaran || activePsbTa,
                        customTemplate: waOption.template,
                    });
                } catch {
                    message = `Assalamu'alaikum. Informasi hasil seleksi PSB untuk ${p.namaLengkap}: status ${statusLabel}.`;
                }
                return {
                    pendaftar: p,
                    phone: getPendaftarPhone(p),
                    message,
                    statusLabel,
                    sent: false,
                };
            });
            setAcceptanceWaMeta({
                title:
                    targetStatus === 'Cadangan'
                        ? 'Status Cadangan Tersimpan — Siap Kirim WhatsApp'
                        : 'Status Ditolak Tersimpan — Siap Kirim WhatsApp',
                subtitle:
                    'Aplikasi tidak membuka WhatsApp otomatis. Periksa/edit pesan lalu klik kirim secara manual.',
                tone: targetStatus === 'Cadangan' ? 'amber' : 'rose',
            });
            setAcceptanceWaQueue(waQueue);
        }
    };

    const handleSavePendaftar = async (
        data: Omit<Pendaftar, 'id'>,
        options?: { onDuplicateResolved?: (targetId: number) => Promise<void> }
    ): Promise<number | 'deferred' | void> => {
        if (!canWrite) return;
        const now = Date.now();
        const candidateTa = data.tahunAjaran || activePsbTa;
        const healedCandidate = healPendaftarRecord({
            ...data,
            tahunAjaran: candidateTa,
            deleted: false,
            lastModified: now,
        }, settings);
        const allLocal = await db.pendaftar.toArray();
        const existingMatch = findMatchingPendaftarInPool(allLocal, healedCandidate, candidateTa);
        if (existingMatch) {
            const existingWave = resolvePendaftarGelombang(existingMatch, 1);
            const incomingWave = resolvePendaftarGelombang(healedCandidate, existingWave);
            if (existingMatch.status === 'Ditolak' && incomingWave > existingWave) {
                promptPromoteRejectedReRegistrations(
                    [{ pendaftar: existingMatch, existingWave, incomingWave, incoming: healedCandidate }],
                    'Input Manual',
                    async (promotedRecords) => {
                        const target = promotedRecords[0] || existingMatch;
                        if (options?.onDuplicateResolved) {
                            await options.onDuplicateResolved(target.id);
                        }
                        setIsPendaftarModalOpen(false);
                    }
                );
                return 'deferred';
            }
            showConfirmation(
                'Data Serupa Ditemukan',
                `Ditemukan data serupa atas nama "${existingMatch.namaLengkap}" (Gel. ${existingWave}, Status: "${existingMatch.status}").\n\nGabungkan field yang belum terisi ke data lama tanpa mengubah status dan informasi yang sudah ada?`,
                async () => {
                    try {
                        const merged = mergePendaftarRecordsPreservingProgress(existingMatch, healedCandidate, {
                            sourceType: 'cloud_form',
                        });
                        const saved = sanitizePendaftar({ ...merged, id: existingMatch.id, lastModified: Date.now() });
                        await db.pendaftar.put(saved);
                        await logActivity('UPDATE', 'pendaftar', saved.id, { status: existingMatch.status }, { namaLengkap: saved.namaLengkap, source: 'Input Manual (Gabung Duplikat)' }, currentUser?.username || 'Admin');
                        onUpdateList();
                        showToast(`Data ${saved.namaLengkap} digabung ke data lama (status "${saved.status}" dipertahankan).`, 'info');
                        if (options?.onDuplicateResolved) {
                            await options.onDuplicateResolved(saved.id);
                        }
                        setIsPendaftarModalOpen(false);
                    } catch (err: any) {
                        showAlert('Gagal Menggabung Data', err?.message || 'Terjadi kesalahan saat menggabungkan data pendaftar.');
                    }
                },
                { confirmText: 'Gabung ke Data Lama', confirmColor: 'blue' }
            );
            return 'deferred';
        }
        const reservedIds = new Set(allLocal.map(p => p.id));
        const newId = deriveDeterministicPsbId(healedCandidate, candidateTa, reservedIds);
        const newRecord: Pendaftar = sanitizePendaftar({
            ...healedCandidate,
            id: newId,
            tahunAjaran: candidateTa,
            deleted: false,
            lastModified: now,
        });
        await db.pendaftar.put(newRecord);
        await logActivity('INSERT', 'pendaftar', newId, null, { namaLengkap: newRecord.namaLengkap, status: newRecord.status }, currentUser?.username || 'Admin');
        onUpdateList();
        showToast('Pendaftar berhasil ditambahkan', 'success');
        return newId;
    }

    const handleUpdatePendaftar = async (data: Pendaftar): Promise<'deferred' | void> => {
        if (!canWrite) return;
        const performUpdate = async () => {
            const now = Date.now();
            let resolvedId = Number(data.id);
            let prevSnap: { namaLengkap: string; status: PendaftarStatus } | null = null;
            let savedRecord: Pendaftar | null = null;

            await db.transaction('rw', db.pendaftar, async () => {
                const rawKey = data.id as unknown;
                const numericCandidate = Number(rawKey);
                const existing =
                    (await db.pendaftar.get(rawKey as any)) ||
                    (Number.isFinite(numericCandidate) && numericCandidate > 0
                        ? await db.pendaftar.get(Math.floor(numericCandidate))
                        : undefined);
                resolvedId =
                    Number.isFinite(Number(existing?.id ?? data.id)) && Number(existing?.id ?? data.id) > 0
                        ? Math.floor(Number(existing?.id ?? data.id))
                        : deriveDeterministicPsbId(data, activePsbTa);
                if (typeof rawKey !== 'number' && rawKey !== undefined && rawKey !== null) {
                    await db.pendaftar.delete(rawKey as any);
                }
                if (existing) {
                    prevSnap = { namaLengkap: existing.namaLengkap, status: existing.status };
                }
                const updated = sanitizePendaftar({
                    ...data,
                    id: resolvedId,
                    tahunAjaran: data.tahunAjaran || existing?.tahunAjaran || activePsbTa,
                    tanggalStatus: existing && existing.status !== data.status ? new Date(now).toISOString() : (data.tanggalStatus || existing?.tanggalStatus),
                    deleted: false,
                    lastModified: now
                });
                savedRecord = updated;
                await db.pendaftar.put(updated);
                await reconcileDuplicatePendaftarInDb(db, activePsbTa);
            });

            await logActivity(
                'UPDATE',
                'pendaftar',
                resolvedId,
                prevSnap,
                { namaLengkap: (savedRecord as any)?.namaLengkap || data.namaLengkap, status: (savedRecord as any)?.status || data.status },
                currentUser?.username || 'Admin'
            );
            onUpdateList();
            showToast('Data pendaftar diperbarui', 'success');
        };

        const rawKey = data.id as unknown;
        const numericCandidate = Number(rawKey);
        const currentExisting =
            (await db.pendaftar.get(rawKey as any)) ||
            (Number.isFinite(numericCandidate) && numericCandidate > 0
                ? await db.pendaftar.get(Math.floor(numericCandidate))
                : undefined);
        if (currentExisting && isProtectedAccepted(currentExisting) && data.status !== 'Diterima') {
            const linkNote = currentExisting.santriId
                ? ' Data ini sudah terhubung dengan Data Santri & kemungkinan memiliki tagihan aktif.'
                : '';
            showConfirmation(
                'Ubah Status Pendaftar Diterima?',
                `${currentExisting.namaLengkap} saat ini berstatus "Diterima".${linkNote}\n\nMengubah status PSB menjadi "${data.status}" tidak akan menghapus Data Santri maupun tagihan. Lanjutkan menyimpan perubahan?`,
                async () => {
                    await performUpdate();
                    setIsPendaftarModalOpen(false);
                },
                { confirmText: `Ya, Ubah ke ${data.status}`, confirmColor: 'red' }
            );
            return 'deferred';
        }

        await performUpdate();
    }

    const handleOpenZipArchiveModal = () => {
        if (!canManageBerkas) {
            showAlert('Akses Ditolak', 'Izin tulis PSB/Santri atau peran Admin diperlukan untuk mengekspor arsip berkas.');
            return;
        }
        const exportSource = selectedPendaftarObjects.length > 0
            ? selectedPendaftarObjects
            : (filteredData.length > 0 ? filteredData : yearScopedData);
        if (exportSource.length === 0) {
            showAlert('Kosong', 'Tidak ada data pendaftar untuk diarsipkan.');
            return;
        }
        setZipProgress(null);
        setIsZipArchiveModalOpen(true);
    };

    const handleDownloadArchive = async () => {
        if (!canManageBerkas) return;
        const exportSource = selectedPendaftarObjects.length > 0
            ? selectedPendaftarObjects
            : (filteredData.length > 0 ? filteredData : yearScopedData);
        if (exportSource.length === 0) {
            showAlert('Kosong', 'Tidak ada data pendaftar untuk diarsipkan.');
            return;
        }

        setIsArchiving(true);
        setZipProgress({
            processedPendaftar: 0,
            totalPendaftar: exportSource.length,
            currentName: 'Menyiapkan arsip...',
            fileCount: 0,
        });

        try {
            const res = await buildPsbArchiveZip(exportSource, {
                settings,
                currentUser,
                useFriendlyName: zipFriendlyName,
                onProgress: (info) => setZipProgress(info),
            });

            if (res.fileCount === 0) {
                const detail = res.skippedLocked > 0
                    ? `${res.skippedLocked} berkas terkunci E2EE (buka Master Password terlebih dahulu).`
                    : res.skippedUnsupported > 0
                    ? `Backend saat ini ${BERKAS_UNSUPPORTED_BACKEND_LABEL}.`
                    : 'Tidak ditemukan berkas yang bisa diunduh dari daftar pendaftar terpilih.';
                showAlert('Tidak Ada Dokumen Terarsip', detail);
                return;
            }

            const url = window.URL.createObjectURL(res.zipBlob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `${buildStandardExportFileName('arsip-psb', ['dokumen'])}.zip`;
            link.click();
            setTimeout(() => window.URL.revokeObjectURL(url), 10000);

            const warnParts: string[] = [];
            if (res.skippedLocked > 0) warnParts.push(`${res.skippedLocked} terkunci E2EE`);
            if (res.skippedUnsupported > 0) warnParts.push(`${res.skippedUnsupported} tak didukung backend`);
            if (res.failedCount > 0) warnParts.push(`${res.failedCount} gagal`);
            const suffix = warnParts.length > 0 ? ` (${warnParts.join(', ')})` : '';

            showToast(`Berhasil mengarsipkan ${res.fileCount} dokumen${suffix}.`, 'success');
            setIsZipArchiveModalOpen(false);
        } catch (error: any) {
            showAlert('Gagal Arsip', `Terjadi kesalahan saat membuat arsip: ${error.message}`);
        } finally {
            setIsArchiving(false);
        }
    };

    const handleBulkSave = async (data: Partial<Pendaftar>[]) => {
        const now = Date.now();
        const allLocal = await db.pendaftar.toArray();
        const workingPool: Pendaftar[] = [...allLocal];
        const reservedIds = new Set(allLocal.map(p => p.id));
        const toPut: Pendaftar[] = [];
        const bulkRejectedReRegs: Array<{ pendaftar: Pendaftar; existingWave: number; incomingWave: number; incoming?: Partial<Pendaftar> }> = [];

        for (const d of data) {
            const candidateTa = d.tahunAjaran || activePsbTa;
            const candidate = sanitizePendaftar({
                ...d,
                id: d.id || 0,
                status: d.status || 'Baru',
                tahunAjaran: candidateTa,
                gelombang: parsePsbGelombangNumber(d.gelombang, settings.psbConfig?.activeGelombang || 1),
                tanggalDaftar: d.tanggalDaftar || new Date().toISOString(),
                tanggalMasuk: d.tanggalDaftar || new Date().toISOString(),
                jalurPendaftaran: d.jalurPendaftaran || 'Reguler',
                deleted: false,
                lastModified: now,
            });
            const existingMatch = findMatchingPendaftarInPool(workingPool, candidate, candidateTa);
            if (existingMatch) {
                const existingWave = resolvePendaftarGelombang(existingMatch, 1);
                const incomingWave = resolvePendaftarGelombang(candidate, existingWave);
                if (existingMatch.status === 'Ditolak' && incomingWave > existingWave) {
                    bulkRejectedReRegs.push({ pendaftar: existingMatch, existingWave, incomingWave, incoming: candidate });
                    continue;
                }
                const merged = mergePendaftarRecordsPreservingProgress(existingMatch, candidate, {
                    sourceType: 'cloud_form',
                });
                const saved = sanitizePendaftar({ ...merged, id: existingMatch.id, lastModified: now });
                const idx = workingPool.findIndex(w => w.id === existingMatch.id);
                if (idx >= 0) workingPool[idx] = saved;
                toPut.push(saved);
            } else {
                const saved = sanitizePendaftar({
                    ...candidate,
                    id: d.id || deriveDeterministicPsbId(candidate, candidateTa, reservedIds),
                });
                reservedIds.add(saved.id);
                workingPool.push(saved);
                toPut.push(saved);
            }
        }

        if (toPut.length > 0) {
            await db.pendaftar.bulkPut(toPut);
        }
        await reconcileDuplicatePendaftarInDb(db, activePsbTa);
        onUpdateList();
        showToast(`${toPut.length} pendaftar ditambahkan.`, 'success');
        if (bulkRejectedReRegs.length > 0) {
            promptPromoteRejectedReRegistrations(bulkRejectedReRegs, 'Input Massal');
        }
    }

    const handleOpenDocument = async (urlOrBase64: string, pendaftarId?: number) => {
        if (!urlOrBase64) return;
        try {
            await openPsbBerkasPreviewSafe(urlOrBase64, {
                settings,
                currentUser,
                pendaftarId,
            });
        } catch (err: any) {
            showToast(err?.message || 'Gagal membuka pratinjau berkas.', 'error');
        }
    };

    return (
        <div className="space-y-6">
            <div className="bg-white p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200">
                <div className="space-y-3 sm:space-y-4 mb-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                            <h2 className="text-lg sm:text-xl font-bold text-gray-800">Data Pendaftar Santri Baru</h2>
                            <p className="text-xs text-gray-500">Kelola seleksi, berkas, pengumuman kelulusan, dan sinkronisasi data antar-posko.</p>
                        </div>
                        {!canWrite && (
                            <button
                                type="button"
                                onClick={() => {
                                    setListPrintInitialScope('filtered');
                                    setIsListPrintModalOpen(true);
                                }}
                                className="bg-teal-700 hover:bg-teal-800 text-white px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-2xs whitespace-nowrap shrink-0 cursor-pointer"
                                title="Cetak atau ekspor Excel tabel daftar pendaftar dengan pilihan kolom lengkap & rekap keuangan"
                            >
                                <i className="bi bi-printer-fill"></i>
                                <span>Cetak Daftar Pendaftar</span>
                            </button>
                        )}
                    </div>

                    {canWrite && (
                        <div className="w-full pt-1">
                            {/* Exactly 2 Compact Rows on Mobile (grid-cols-3), Flex Toolbar on Desktop (sm+) */}
                            <div className="grid grid-cols-3 sm:flex sm:flex-wrap sm:items-center gap-1.5 sm:gap-2 w-full">
                                {/* Row 1, Col 1: Tombol Tambah Santri - Primary Action */}
                                <button
                                    onClick={() => { setEditingPendaftar(null); setIsPendaftarModalOpen(true); }}
                                    className="bg-teal-700 hover:bg-teal-800 text-white px-2 sm:px-3.5 py-1 sm:py-2 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 shadow-2xs whitespace-nowrap h-8 sm:h-9 transition-colors min-w-0"
                                    title="Tambah Data Calon Santri Baru secara Manual"
                                >
                                    <i className="bi bi-person-plus-fill text-xs sm:text-sm shrink-0"></i>
                                    <span className="hidden xs:inline truncate">+ Tambah Santri</span>
                                    <span className="xs:hidden truncate">+ Santri</span>
                                </button>

                                {/* Row 1, Col 2: Tombol Tarik Data Cloud & Pengaturan Backend */}
                                <div className="inline-flex rounded-xl shadow-2xs overflow-hidden h-8 sm:h-9 border border-emerald-700 min-w-0">
                                    <button 
                                        onClick={scriptUrl || (settings.psbConfig?.templates || []).some(t => t.googleScriptUrl) ? handleGoogleSync : () => setIsGasModalOpen(true)}
                                        disabled={isSyncing}
                                        className="bg-emerald-700 hover:bg-emerald-800 text-white px-1.5 sm:px-3 py-1 sm:py-2 text-[11px] sm:text-xs flex-1 flex items-center justify-center gap-1 sm:gap-1.5 disabled:bg-emerald-400 font-semibold whitespace-nowrap transition-colors min-w-0"
                                        title={scriptUrl ? `Tarik data pendaftar terbaru dari ${getPsbCloudProviderMeta(settings.psbConfig?.backendProvider).name}` : "Atur koneksi Cloud PSB (GAS / Cloudflare / Supabase) untuk menarik data"}
                                    >
                                        {isSyncing ? <i className="bi bi-arrow-repeat animate-spin text-xs"></i> : <i className="bi bi-cloud-arrow-down-fill text-xs shrink-0"></i>}
                                        <span className="truncate">Tarik Cloud</span>
                                    </button>
                                    <button
                                        onClick={() => setIsGasModalOpen(true)}
                                        className="bg-emerald-800 hover:bg-emerald-900 text-white px-1.5 sm:px-2 py-1 sm:py-2 border-l border-emerald-600 text-xs flex items-center justify-center transition-colors shrink-0"
                                        title="Pengaturan Koneksi Cloud PSB (GAS + Drive / Cloudflare D1 & R2 / Supabase)"
                                    >
                                        <i className="bi bi-gear-fill text-[11px]"></i>
                                    </button>
                                </div>

                                {/* Tombol Pengumuman Hasil Kelulusan (PDF) */}
                                <button
                                    onClick={() => setIsAnnouncementModalOpen(true)}
                                    className="bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-300 px-2 sm:px-3 py-1 sm:py-2 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 shadow-2xs whitespace-nowrap h-8 sm:h-9 transition-colors min-w-0"
                                    title="Ekspor dokumen surat pengumuman kelulusan resmi dalam format PDF siap cetak"
                                >
                                    <i className="bi bi-file-earmark-pdf-fill text-teal-600 text-xs sm:text-sm shrink-0"></i>
                                    <span className="hidden xs:inline truncate">Pengumuman (PDF)</span>
                                    <span className="xs:hidden truncate">Pengumuman</span>
                                </button>

                                {/* Tombol Laporan Rekapitulasi Statistik (PDF) */}
                                <button
                                    onClick={() => setIsReportModalOpen(true)}
                                    className="bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 px-2 sm:px-3 py-1 sm:py-2 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 shadow-2xs whitespace-nowrap h-8 sm:h-9 transition-colors min-w-0"
                                    title="Cetak dokumen laporan rekapitulasi data pendaftar & metrik statistik (PDF)"
                                >
                                    <i className="bi bi-file-earmark-bar-graph-fill text-slate-700 text-xs sm:text-sm shrink-0"></i>
                                    <span className="hidden xs:inline truncate">Laporan Rekap (PDF)</span>
                                    <span className="xs:hidden truncate">Laporan</span>
                                </button>

                                {/* Tombol Cetak Daftar Pendaftar (Kolom Lengkap & Keuangan) */}
                                <button
                                    type="button"
                                    onClick={() => {
                                        setListPrintInitialScope('filtered');
                                        setIsListPrintModalOpen(true);
                                    }}
                                    className="bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 px-2 sm:px-3 py-1 sm:py-2 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 shadow-2xs whitespace-nowrap h-8 sm:h-9 transition-colors min-w-0 cursor-pointer"
                                    title="Cetak atau ekspor Excel tabel daftar pendaftar dengan kolom biodata lengkap & rincian keuangan yang perlu didaftarkan"
                                >
                                    <i className="bi bi-table text-indigo-700 text-xs sm:text-sm shrink-0"></i>
                                    <span className="hidden xs:inline truncate">Cetak Daftar</span>
                                    <span className="xs:hidden truncate">Daftar</span>
                                </button>

                                {/* Tombol Arsip Dokumen PSB */}
                                <button
                                    onClick={() => setIsArchiveModalOpen(true)}
                                    className="bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 px-2 sm:px-3 py-1 sm:py-2 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 shadow-2xs whitespace-nowrap h-8 sm:h-9 transition-colors min-w-0"
                                    title="Buka riwayat arsip dokumen pengumuman & laporan PSB tahun-tahun sebelumnya"
                                >
                                    <i className="bi bi-archive-fill text-amber-600 text-xs sm:text-sm shrink-0"></i>
                                    <span className="hidden xs:inline truncate">Arsip Dokumen</span>
                                    <span className="xs:hidden truncate">Arsip</span>
                                </button>

                                {/* Row 2, Col 1: Tombol Impor WA */}
                                <button 
                                    onClick={() => setIsWaModalOpen(true)} 
                                    className="bg-green-600 hover:bg-green-700 text-white px-2 sm:px-3 py-1 sm:py-2 rounded-xl text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 sm:gap-1.5 shadow-2xs whitespace-nowrap h-8 sm:h-9 transition-colors min-w-0"
                                    title="Impor pendaftar dari format pesan teks WhatsApp"
                                >
                                    <i className="bi bi-whatsapp text-xs shrink-0"></i>
                                    <span className="truncate">Impor WA</span>
                                </button>

                                {/* Row 2, Col 2: Tombol Internal Sync (Dropbox) */}
                                <button 
                                    onClick={handleInternalSync} 
                                    disabled={isSyncing}
                                    className="bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 px-2 sm:px-3 py-1 sm:py-2 rounded-xl text-[11px] sm:text-xs font-medium flex items-center justify-center gap-1 sm:gap-1.5 shadow-2xs disabled:bg-slate-100 whitespace-nowrap h-8 sm:h-9 transition-colors min-w-0"
                                    title="Tarik data pendaftar dari sesama admin via Dropbox (Internal)"
                                >
                                    {isSyncing ? <i className="bi bi-arrow-repeat animate-spin text-xs"></i> : <i className="bi bi-cloud-arrow-down-fill text-slate-600 text-xs shrink-0"></i>}
                                    <span className="truncate">Sync Admin</span>
                                </button>

                                {/* Row 2, Col 3: Tombol Unduh Arsip ZIP */}
                                {canManageBerkas && (
                                    <button 
                                        onClick={handleOpenZipArchiveModal} 
                                        disabled={isArchiving}
                                        className="bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 px-2 sm:px-3 py-1 sm:py-2 rounded-xl text-[11px] sm:text-xs font-medium flex items-center justify-center gap-1 sm:gap-1.5 shadow-2xs disabled:opacity-50 whitespace-nowrap h-8 sm:h-9 transition-colors min-w-0"
                                        title="Unduh seluruh berkas dan dokumen pendaftar sebagai file ZIP"
                                    >
                                        {isArchiving ? <i className="bi bi-arrow-repeat animate-spin text-xs"></i> : <i className="bi bi-file-earmark-zip-fill text-amber-600 text-xs shrink-0"></i>}
                                        <span className="truncate">Arsip ZIP</span>
                                    </button>
                                )}
                            </div>
                        </div>
                    )}

                    {legacyBackendAlert && (
                        <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3.5 sm:p-4 text-xs text-red-950 shadow-2xs space-y-2">
                            <div className="flex items-start gap-2.5">
                                <i className="bi bi-shield-fill-exclamation text-red-600 text-lg shrink-0 mt-0.5"></i>
                                <div className="flex-1 space-y-1">
                                    <div className="font-bold text-sm text-red-900">
                                        {legacyBackendAlert.provider === 'gas'
                                            ? 'Peringatan Keamanan: Skrip Backend GAS Perlu Diperbarui'
                                            : legacyBackendAlert.provider === 'supabase'
                                            ? 'Peringatan Keamanan: Skema SQL Supabase Perlu Diperbarui (v3)'
                                            : legacyBackendAlert.scriptVersion !== null && legacyBackendAlert.scriptVersion >= 1
                                            ? `Pembaruan Keamanan: Cloudflare Worker (${getPsbCloudProviderMeta(legacyBackendAlert.provider).shortName}) Perlu Diperbarui ke v2`
                                            : `Peringatan Keamanan: Cloudflare Worker (${getPsbCloudProviderMeta(legacyBackendAlert.provider).shortName}) Perlu Diperbarui (v2)`}
                                    </div>
                                    {legacyBackendAlert.provider === 'gas' ? (
                                        <>
                                            <p className="leading-relaxed">
                                                Skrip Google Apps Script yang terpasang masih versi lama ({legacyBackendAlert.scriptVersion ? `v${legacyBackendAlert.scriptVersion}` : 'tanpa penanda versi'}). Pada skrip lama, <strong>data pendaftar dapat dibaca oleh siapa pun yang mengetahui URL Web App melalui permintaan GET publik</strong> dan berkas Drive berpotensi terbuka lewat tautan publik.
                                            </p>
                                            <p className="text-[11px] text-red-900/90 leading-relaxed">
                                                Segera salin skrip terbaru, tempel di Apps Script, deploy lewat <strong>Deploy &gt; Manage deployments &gt; Edit &gt; Version: New version</strong>, jalankan <code>makeExistingFilesPrivate()</code> 1x bila pernah memakai skrip lama, lalu <strong>terbitkan ulang formulir HTML</strong>.
                                            </p>
                                        </>
                                    ) : legacyBackendAlert.provider === 'supabase' ? (
                                        <>
                                            <p className="leading-relaxed">
                                                <strong>Policy admin Supabase Anda belum membatasi akun:</strong> siapa pun yang punya akun Supabase di proyek ini dapat membaca data PSB (terdeteksi {legacyBackendAlert.scriptVersion ? `skema v${legacyBackendAlert.scriptVersion}` : 'belum ada fungsi psb_schema_version'}).
                                            </p>
                                            <p className="text-[11px] text-red-900/90 leading-relaxed">
                                                Jalankan SQL terbaru dan daftarkan admin di <code>psb_admins</code>, lalu matikan sign-up publik sebagai lapisan tambahan dan login ulang Admin Supabase di Pengaturan Koneksi Cloud.
                                            </p>
                                        </>
                                    ) : legacyBackendAlert.scriptVersion !== null && legacyBackendAlert.scriptVersion >= 1 ? (
                                        <>
                                            <p className="leading-relaxed">
                                                Worker Cloudflare {getPsbCloudProviderMeta(legacyBackendAlert.provider).name} masih menjalankan <strong>v{legacyBackendAlert.scriptVersion}</strong>. Pada <strong>Worker v2</strong>, honeypot anti-bot membalas sukses palsu (<code>200</code>) tanpa membocorkan penolakan ke bot dan pembatas laju (<code>RATE_LIMITER</code>) diperiksa sebelum parsing body JSON maupun multipart.
                                            </p>
                                            <p className="text-[11px] text-red-900/90 leading-relaxed">
                                                Salin kode Worker v2 terbaru di bawah, tempel ulang ke Cloudflare Dashboard, lalu klik <strong>Deploy</strong>. Secret <code>PUBLIC_WRITE_KEY</code>, <code>ADMIN_KEY</code>, dan binding D1/R2 yang sudah ada tetap berlaku.
                                            </p>
                                        </>
                                    ) : (
                                        <>
                                            <p className="leading-relaxed">
                                                Worker Cloudflare {getPsbCloudProviderMeta(legacyBackendAlert.provider).name} masih menjalankan skrip lama ({legacyBackendAlert.scriptVersion ? `v${legacyBackendAlert.scriptVersion}` : 'tanpa penanda versi ?action=version'}). Skrip lama belum memisahkan <code>PUBLIC_WRITE_KEY</code> dan <code>ADMIN_KEY</code> maupun validasi berkas R2 terautentikasi.
                                            </p>
                                            <p className="text-[11px] text-red-900/90 leading-relaxed">
                                                Segera salin kode Worker v2 terbaru, tempel ke Cloudflare Dashboard, pasang Secret <code>PUBLIC_WRITE_KEY</code> dan <code>ADMIN_KEY</code> (minimal 32 karakter), deploy ulang Worker, lalu <strong>terbitkan ulang formulir HTML</strong>.
                                            </p>
                                        </>
                                    )}
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 pl-7">
                                <button
                                    type="button"
                                    onClick={handleCopyLatestBackendScript}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-bold text-xs shadow-2xs transition-colors cursor-pointer"
                                >
                                    <i className={`bi ${legacyBackendAlert.copied ? 'bi-check2-all' : 'bi-clipboard-check'}`}></i>
                                    <span>
                                        {legacyBackendAlert.provider === 'supabase'
                                            ? (legacyBackendAlert.copied ? 'SQL Terbaru Tersalin' : 'Salin SQL Terbaru')
                                            : (legacyBackendAlert.copied ? 'Skrip Terbaru Tersalin' : 'Salin Skrip Terbaru')}
                                    </span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsGasModalOpen(true)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-red-100 text-red-900 border border-red-300 font-semibold text-xs transition-colors cursor-pointer"
                                >
                                    <i className="bi bi-gear"></i>
                                    <span>Buka Pengaturan Cloud</span>
                                </button>
                            </div>
                        </div>
                    )}

                    {quarantinedPlaintextRows && quarantinedPlaintextRows.rows.length > 0 && (
                        <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3.5 sm:p-4 text-xs text-amber-950 shadow-2xs space-y-2">
                            <div className="flex items-start gap-2.5">
                                <i className="bi bi-shield-lock-fill text-amber-700 text-lg shrink-0 mt-0.5"></i>
                                <div className="flex-1 space-y-1">
                                    <div className="font-bold text-sm text-amber-950">
                                        {quarantinedPlaintextRows.rows.length} Data PSB Plaintext dari {quarantinedPlaintextRows.source} Ditolak (E2EE Aktif)
                                    </div>
                                    <p className="leading-relaxed">
                                        E2EE modul PSB aktif, sehingga baris pendaftar tanpa enkripsi <strong>tidak disimpan otomatis dan tidak dihapus dari backend cloud</strong>. Periksa apakah data tersebut memang kiriman sah sebelum mengimpor.
                                    </p>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 pl-7">
                                <button
                                    type="button"
                                    onClick={() => void handleAcceptAndReencryptPlaintextPsb()}
                                    disabled={isReencryptingPlaintext}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:bg-amber-400 text-white font-bold text-xs shadow-2xs transition-colors cursor-pointer"
                                >
                                    <i className={`bi ${isReencryptingPlaintext ? 'bi-arrow-repeat animate-spin' : 'bi-lock-fill'}`}></i>
                                    <span>{isReencryptingPlaintext ? 'Memproses...' : `Terima & enkripsi ulang (${quarantinedPlaintextRows.rows.length})`}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setQuarantinedPlaintextRows(null)}
                                    disabled={isReencryptingPlaintext}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 font-semibold text-xs transition-colors cursor-pointer"
                                >
                                    Tutup Peringatan
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                <div className="grid grid-cols-2 gap-2 mb-4 sm:grid-cols-3 lg:grid-cols-6">
                    <button
                        type="button"
                        onClick={() => setFilterStatus('')}
                        className={`text-left rounded-xl border p-2.5 sm:p-3 transition-all ${filterStatus === '' ? 'border-teal-500 bg-teal-50/60 ring-2 ring-teal-200' : 'border-slate-200 bg-slate-50 hover:bg-slate-100'}`}
                    >
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Total</div>
                        <div className="text-base sm:text-lg font-black text-slate-800">{psbStats.total}</div>
                    </button>
                    <button
                        type="button"
                        onClick={() => setFilterStatus(filterStatus === 'Baru' ? '' : 'Baru')}
                        className={`text-left rounded-xl border p-2.5 sm:p-3 transition-all ${filterStatus === 'Baru' ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-200' : 'border-blue-100 bg-blue-50/50 hover:bg-blue-50'}`}
                    >
                        <div className="text-[10px] font-bold uppercase tracking-wider text-blue-600">Baru</div>
                        <div className="text-base sm:text-lg font-black text-blue-800">{psbStats.baru}</div>
                    </button>
                    <button
                        type="button"
                        onClick={() => setFilterStatus(filterStatus === 'Verifikasi Berkas' ? '' : 'Verifikasi Berkas')}
                        className={`text-left rounded-xl border p-2.5 sm:p-3 transition-all ${filterStatus === 'Verifikasi Berkas' ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-200' : 'border-amber-100 bg-amber-50/50 hover:bg-amber-50'}`}
                    >
                        <div className="text-[10px] font-bold uppercase tracking-wider text-amber-600">Verifikasi</div>
                        <div className="text-base sm:text-lg font-black text-amber-800">{psbStats.verifikasi}</div>
                    </button>
                    <button
                        type="button"
                        onClick={() => setFilterStatus(filterStatus === 'Ujian Masuk' ? '' : 'Ujian Masuk')}
                        className={`text-left rounded-xl border p-2.5 sm:p-3 transition-all ${filterStatus === 'Ujian Masuk' ? 'border-purple-500 bg-purple-50 ring-2 ring-purple-200' : 'border-purple-100 bg-purple-50/50 hover:bg-purple-50'}`}
                    >
                        <div className="text-[10px] font-bold uppercase tracking-wider text-purple-600">Ujian Masuk</div>
                        <div className="text-base sm:text-lg font-black text-purple-800">{psbStats.ujian}</div>
                    </button>
                    <button
                        type="button"
                        onClick={() => setFilterStatus(filterStatus === 'Cadangan' ? '' : 'Cadangan')}
                        className={`text-left rounded-xl border p-2.5 sm:p-3 transition-all ${filterStatus === 'Cadangan' ? 'border-yellow-500 bg-yellow-50 ring-2 ring-yellow-200' : 'border-yellow-100 bg-yellow-50/50 hover:bg-yellow-50'}`}
                    >
                        <div className="text-[10px] font-bold uppercase tracking-wider text-yellow-600">Cadangan</div>
                        <div className="text-base sm:text-lg font-black text-yellow-800">{psbStats.cadangan}</div>
                    </button>
                    <button
                        type="button"
                        onClick={() => setFilterStatus(filterStatus === 'Diterima' ? '' : 'Diterima')}
                        className={`text-left rounded-xl border p-2.5 sm:p-3 transition-all ${filterStatus === 'Diterima' ? 'border-green-500 bg-green-50 ring-2 ring-green-200' : 'border-green-100 bg-green-50/50 hover:bg-green-50'}`}
                    >
                        <div className="text-[10px] font-bold uppercase tracking-wider text-green-600">Diterima</div>
                        <div className="text-base sm:text-lg font-black text-green-800">{psbStats.diterima}</div>
                    </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-3 mb-4">
                    <div className="relative flex-grow">
                        <i className="bi bi-search absolute left-3 top-3 text-gray-400 text-sm"></i>
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                            placeholder="Cari nama santri, NISN, No. Registrasi, atau No. HP..."
                            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-teal-500 focus:border-teal-500"
                        />
                    </div>
                    <select
                        value={filterTahunAjaran}
                        onChange={e => setFilterTahunAjaran(e.target.value)}
                        className="border border-gray-300 rounded-lg px-3 py-2 text-sm sm:w-44 bg-white font-semibold text-teal-800"
                        title="Filter Tahun Ajaran Pendaftaran"
                    >
                        <option value="__all__">Semua Tahun Ajaran</option>
                        {tahunAjaranOptions.map(ta => (
                            <option key={ta} value={ta}>
                                {ta === activePsbTa ? `TA ${ta} (Aktif)` : `TA ${ta}`}
                            </option>
                        ))}
                    </select>
                    <select
                        value={filterGelombang}
                        onChange={e => setFilterGelombang(e.target.value)}
                        className="border border-gray-300 rounded-lg px-3 py-2 text-sm sm:w-40 bg-white font-semibold text-slate-800"
                        title="Filter Gelombang Pendaftaran"
                    >
                        <option value="">Semua Gelombang</option>
                        {gelombangOptions.map(w => (
                            <option key={w} value={String(w)}>Gelombang {w}</option>
                        ))}
                    </select>
                    <select
                        value={filterStatus}
                        onChange={e => setFilterStatus(e.target.value)}
                        className="border border-gray-300 rounded-lg px-3 py-2 text-sm sm:w-44 bg-white"
                    >
                        <option value="">Semua Status</option>
                        <option value="Baru">Baru</option>
                        <option value="Verifikasi Berkas">Verifikasi Berkas</option>
                        <option value="Ujian Masuk">Ujian Masuk</option>
                        <option value="Cadangan">Cadangan</option>
                        <option value="Diterima">Diterima</option>
                        <option value="Ditolak">Ditolak</option>
                    </select>
                    <select
                        value={filterJenjang}
                        onChange={e => setFilterJenjang(e.target.value)}
                        className="border border-gray-300 rounded-lg px-3 py-2 text-sm sm:w-44 bg-white"
                    >
                        <option value="">Semua Jenjang</option>
                        {settings.jenjang.map(j => <option key={j.id} value={j.id}>{j.nama}</option>)}
                    </select>
                </div>

                {/* Bulk Action Toolbar */}
                {selectedIds.length > 0 && (
                    <div className="mb-4 p-3 sm:p-3.5 rounded-xl bg-teal-900 text-white shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-3 animate-in fade-in duration-150">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="bg-teal-700 border border-teal-500 text-white px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5">
                                <i className="bi bi-check2-square"></i>
                                {selectedIds.length} Pendaftar Dipilih
                            </span>
                            <button
                                type="button"
                                onClick={toggleSelectAll}
                                className="text-xs text-teal-200 hover:text-white underline px-1.5 py-0.5 cursor-pointer"
                            >
                                {isAllFilteredSelected ? 'Batal Pilih Filter Ini' : `Pilih Semua (${filteredData.length})`}
                            </button>
                            <button
                                type="button"
                                onClick={() => setSelectedIds([])}
                                className="text-xs text-red-200 hover:text-white underline px-1.5 py-0.5 cursor-pointer"
                            >
                                Reset Pilihan
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            {/* 1. Bulk Cetak Formulir */}
                            <button
                                type="button"
                                onClick={() => setBulkPrintFormList(selectedPendaftarObjects)}
                                className="px-3 py-1.5 rounded-lg bg-white text-teal-900 hover:bg-teal-50 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
                                title="Cetak Lembar Formulir Pendaftaran (F-PSB) secara massal"
                            >
                                <i className="bi bi-file-earmark-text-fill text-teal-700"></i>
                                Cetak Formulir ({selectedIds.length})
                            </button>

                            {/* 2. Bulk Cetak Kartu Ujian */}
                            <button
                                type="button"
                                onClick={() => setBulkExamCardList(selectedPendaftarObjects)}
                                className="px-3 py-1.5 rounded-lg bg-purple-100 text-purple-900 hover:bg-purple-200 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
                                title="Cetak Kartu Ujian Seleksi PSB secara massal"
                            >
                                <i className="bi bi-card-heading text-purple-700"></i>
                                Cetak Kartu Ujian ({selectedIds.length})
                            </button>

                            {/* 2b. Bulk Cetak Daftar Tabel & Rekap Keuangan */}
                            <button
                                type="button"
                                onClick={() => {
                                    setListPrintInitialScope('selected');
                                    setIsListPrintModalOpen(true);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-indigo-100 text-indigo-950 hover:bg-indigo-200 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                                title="Cetak tabel daftar pendaftar terpilih lengkap dengan pilihan kolom biodata & keuangan"
                            >
                                <i className="bi bi-table text-indigo-700"></i>
                                Cetak Daftar ({selectedIds.length})
                            </button>

                            {/* 3. Bulk Status Pendaftar & Migrasi Kelas Langsung */}
                            {canWrite && (
                                <div className="flex items-center gap-1.5 bg-teal-800/90 p-1 rounded-lg border border-teal-600">
                                    <select
                                        value={bulkStatusTarget}
                                        onChange={e => {
                                            const val = e.target.value;
                                            if (val === '__delete__') {
                                                handleBulkDelete();
                                                setBulkStatusTarget('');
                                                return;
                                            }
                                            if (val.startsWith('__wave__:')) {
                                                const waveNum = parsePsbGelombangNumber(val.split(':')[1], 1);
                                                void handleBulkWaveApply(waveNum);
                                                return;
                                            }
                                            const statusVal = val as PendaftarStatus | '';
                                            setBulkStatusTarget(statusVal);
                                            if (statusVal) {
                                                handleBulkStatusApply(statusVal);
                                            }
                                        }}
                                        className="bg-white text-gray-800 text-xs font-bold rounded-md px-2.5 py-1 focus:outline-none cursor-pointer"
                                    >
                                        <option value="">-- Ubah Status / Gelombang --</option>
                                        <optgroup label="Ubah Status Seleksi">
                                            <option value="Baru">Set Status: Baru</option>
                                            <option value="Verifikasi Berkas">Set Status: Verifikasi Berkas</option>
                                            <option value="Ujian Masuk">Set Status: Ujian Masuk</option>
                                            <option value="Cadangan">Set Status: Cadangan</option>
                                            <option value="Diterima">Set Status: Diterima (Pilih Kelas & Rombel)</option>
                                            <option value="Ditolak">Set Status: Ditolak</option>
                                        </optgroup>
                                        <optgroup label="Pindah Gelombang">
                                            {gelombangOptions.map(w => (
                                                <option key={w} value={`__wave__:${w}`}>Set Gelombang: Gelombang {w}</option>
                                            ))}
                                        </optgroup>
                                        <option value="__delete__">🗑️ Hapus Pendaftar Terpilih</option>
                                    </select>
                                    <button
                                        type="button"
                                        onClick={() => setBulkAcceptanceList(selectedPendaftarObjects)}
                                        className="px-2.5 py-1 rounded-md bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1 whitespace-nowrap transition-colors"
                                        title="Terima pendaftar terpilih & langsung tempatkan ke Kelas dan Rombel"
                                    >
                                        <i className="bi bi-check2-circle"></i>
                                        Terima & Pilih Kelas
                                    </button>
                                </div>
                            )}

                            {/* 3b. Bulk Simpan Lampiran Offline & Hapus Salinan Cloud */}
                            {canManageBerkas && (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setBulkBerkasProgress(null);
                                            setBulkBerkasSummary(null);
                                            setBulkCloudDeleteSummary(null);
                                            setIsBulkBerkasModalOpen(true);
                                        }}
                                        className="px-3 py-1.5 rounded-lg bg-sky-100 text-sky-900 hover:bg-sky-200 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
                                        title="Simpan berkas lampiran pendaftar terpilih ke penyimpanan offline perangkat"
                                    >
                                        <i className="bi bi-cloud-arrow-down-fill text-sky-700"></i>
                                        Simpan Lampiran ({selectedIds.length})
                                    </button>
                                    <button
                                        type="button"
                                        disabled={isDeletingBulkCloud || !berkasBackendSupport.supported}
                                        onClick={handleBulkDeleteCloudCopies}
                                        className="px-3 py-1.5 rounded-lg bg-amber-100 text-amber-900 hover:bg-amber-200 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors disabled:opacity-50"
                                        title="Hapus salinan cloud hanya untuk lampiran pendaftar yang sudah tersimpan & terverifikasi offline"
                                    >
                                        <i className={`bi ${isDeletingBulkCloud ? 'bi-arrow-repeat animate-spin' : 'bi-cloud-slash-fill'} text-amber-800`}></i>
                                        Hapus Cloud ({selectedIds.length})
                                    </button>
                                </>
                            )}

                            {/* 4. Bulk Hapus Pendaftar */}
                            {canWrite && (
                                <button
                                    type="button"
                                    onClick={handleBulkDelete}
                                    className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 active:bg-red-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                                    title="Hapus semua pendaftar yang dipilih secara massal"
                                >
                                    <i className="bi bi-trash3-fill"></i>
                                    Hapus ({selectedIds.length})
                                </button>
                            )}
                        </div>
                    </div>
                )}

                <div className="hidden md:block overflow-x-auto border rounded-lg">
                    <table className="w-full text-sm text-left">
                        <thead className="bg-gray-50 text-gray-600 font-semibold border-b">
                            <tr>
                                <th className="p-3 w-10 text-center">
                                    <input
                                        type="checkbox"
                                        checked={isAllFilteredSelected}
                                        onChange={toggleSelectAll}
                                        className="w-4 h-4 rounded border-gray-300 text-teal-600 focus:ring-teal-500 cursor-pointer"
                                        title="Pilih Semua Pendaftar"
                                    />
                                </th>
                                <th className="p-3 w-10 text-center">No</th>
                                <th className="p-3">Identitas Pendaftar</th>
                                <th className="p-3">Jenjang</th>
                                <th className="p-3">Wali & Kontak</th>
                                <th className="p-3 text-center">Seleksi & Nilai</th>
                                <th className="p-3 text-center">Dokumen</th>
                                <th className="p-3 text-center">Status Tahapan</th>
                                <th className="p-3 text-center">Aksi Alur</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y">
                            {filteredData.map((p, idx) => {
                                const customData = parsePsbCustomDataSafe(p.customData);
                                const files = Object.keys(customData).filter(key => {
                                    const val = customData[key];
                                    return typeof val === 'string' && isAttachmentRefValue(val);
                                });

                                const regNumber = p.nomorRegistrasi || getPsbRegistrationNumber(p, settings.jenjang.find(j => j.id === p.jenjangId)?.nama);
                                const avgScore = calculatePsbAverageScore(p.nilaiUjian);

                                // Physical documents count
                                const berkasCount = p.berkasFisik ? [
                                    p.berkasFisik.kk,
                                    p.berkasFisik.akta,
                                    p.berkasFisik.ijazahSkl,
                                    p.berkasFisik.suratSehat,
                                    p.berkasFisik.pasFoto
                                ].filter(Boolean).length : 0;

                                const isSelected = selectedIds.includes(p.id);

                                return (
                                    <tr key={p.id} className={`transition-colors ${isSelected ? 'bg-teal-50/70 hover:bg-teal-50' : 'hover:bg-gray-50/80'}`}>
                                        <td className="p-3 text-center">
                                            <input
                                                type="checkbox"
                                                checked={isSelected}
                                                onChange={() => toggleSelectOne(p.id)}
                                                className="w-4 h-4 rounded border-gray-300 text-teal-600 focus:ring-teal-500 cursor-pointer"
                                            />
                                        </td>
                                        <td className="p-3 text-center text-gray-400 font-medium">{idx + 1}</td>
                                        <td className="p-3">
                                            <div className="font-bold text-gray-900">{p.namaLengkap}</div>
                                            <div className="flex items-center gap-1.5 mt-0.5">
                                                <span className="text-[10px] font-mono font-semibold bg-teal-50 text-teal-700 px-1.5 py-0.2 rounded border border-teal-200">
                                                    {regNumber}
                                                </span>
                                                <span className="text-xs text-gray-400">• {formatIndonesianDateSafe(p.tanggalDaftar)}</span>
                                            </div>
                                        </td>
                                        <td className="p-3">
                                            <span className="font-medium text-gray-800">{settings.jenjang.find(j => j.id === p.jenjangId)?.nama || '-'}</span>
                                            <div className="text-[11px] text-gray-500 flex items-center gap-1.5 mt-0.5">
                                                <span>{p.jalurPendaftaran || 'Reguler'}</span>
                                                <span className="inline-flex items-center px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 border border-slate-200 font-semibold text-[10px]">
                                                    Gel. {resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1)}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="p-3">
                                            <div className="font-medium text-gray-800">{getPendaftarWaliName(p)}</div>
                                            {getPendaftarPhone(p) ? (
                                                <button
                                                    type="button"
                                                    onClick={() => openWhatsappChat(getPendaftarPhone(p), `Assalamu'alaikum Warahmatullahi Wabarakatuh, terkait pendaftaran PSB di ${settings.namaPonpes || 'Pondok Pesantren'} ananda ${p.namaLengkap}...`)}
                                                    className="inline-flex items-center gap-1 text-xs text-green-700 hover:text-green-800 font-medium hover:underline cursor-pointer"
                                                    title="Hubungi via WhatsApp"
                                                >
                                                    <i className="bi bi-whatsapp text-green-600"></i>
                                                    {getPendaftarPhone(p)}
                                                </button>
                                            ) : (
                                                <span className="text-xs text-gray-400 italic">No. HP belum diisi</span>
                                            )}
                                        </td>
                                        <td className="p-3 text-center">
                                            <div className="flex flex-col items-center gap-1">
                                                <span className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border ${berkasCount >= 4 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : berkasCount > 0 ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-slate-100 text-slate-500 border-slate-200'}`} title="Berkas fisik diverifikasi posko">
                                                    <i className="bi bi-folder-check"></i>
                                                    {berkasCount}/5 Berkas
                                                </span>
                                                {hasPsbExamScore(p.nilaiUjian) ? (
                                                    <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200" title="Rata-rata Skor Ujian Seleksi">
                                                        <i className="bi bi-award-fill text-indigo-600"></i>
                                                        Skor: {avgScore}
                                                    </span>
                                                ) : (
                                                    <span className="text-[10px] text-gray-400 italic">Belum Ujian</span>
                                                )}
                                            </div>
                                        </td>
                                        <td className="p-3 text-center">
                                            {files.length > 0 ? (
                                                <div className="flex flex-wrap justify-center gap-1 max-w-[130px] mx-auto">
                                                    {files.map(fKey => {
                                                        const val = customData[fKey];
                                                        const isLink = val.startsWith('http');
                                                        return (
                                                            <button 
                                                                key={fKey}
                                                                onClick={() => handleOpenDocument(val, p.id)}
                                                                className={`px-2 py-0.5 rounded border text-[10px] flex items-center gap-1 ${isLink ? 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100' : 'bg-blue-50 text-blue-600 border-blue-200 hover:bg-blue-100'}`}
                                                                title={`Lihat ${fKey}`}
                                                            >
                                                                <i className={`bi ${isLink ? 'bi-link-45deg' : 'bi-file-earmark-pdf'}`}></i> 
                                                                {fKey.replace(/_/g, ' ')}
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            ) : (
                                                <span className="text-xs text-gray-400">-</span>
                                            )}
                                        </td>
                                        <td className="p-3 text-center">
                                            {canWrite ? (
                                                <select
                                                    value={p.status}
                                                    onChange={e => handleQuickStatusChange(p, e.target.value as PendaftarStatus)}
                                                    className={`text-xs font-bold rounded-lg px-2.5 py-1 cursor-pointer focus:outline-none focus:ring-2 focus:ring-offset-1 ${getStatusBadgeClass(p.status)}`}
                                                >
                                                    <option value="Baru">Baru</option>
                                                    <option value="Verifikasi Berkas">Verifikasi Berkas</option>
                                                    <option value="Ujian Masuk">Ujian Masuk</option>
                                                    <option value="Cadangan">Cadangan</option>
                                                    <option value="Diterima">Diterima</option>
                                                    <option value="Ditolak">Ditolak</option>
                                                </select>
                                            ) : (
                                                <span className={`px-2.5 py-1 text-xs font-bold rounded-lg ${getStatusBadgeClass(p.status)}`}>
                                                    {p.status}
                                                </span>
                                            )}
                                        </td>
                                        <td className="p-3 text-center">
                                            <div className="flex items-center justify-center gap-1">
                                                {/* Cetak Formulir Pendaftaran Lengkap */}
                                                <button
                                                    onClick={() => setPrintFormPendaftar(p)}
                                                    className="p-1.5 text-teal-700 hover:bg-teal-50 rounded-lg transition-colors"
                                                    title="Cetak Lembar Formulir Pendaftaran (F-PSB)"
                                                >
                                                    <i className="bi bi-file-earmark-text text-sm"></i>
                                                </button>

                                                {/* Cetak Kartu Ujian */}
                                                <button
                                                    onClick={() => setExamCardPendaftar(p)}
                                                    className="p-1.5 text-purple-700 hover:bg-purple-50 rounded-lg transition-colors"
                                                    title="Cetak Kartu Ujian & Kirim Jadwal WA"
                                                >
                                                    <i className="bi bi-card-heading text-sm"></i>
                                                </button>

                                                {/* Terima Santri & Penerbitan Tagihan */}
                                                {canWrite && p.status !== 'Diterima' && (
                                                    <button
                                                        onClick={() => handleAccept(p)}
                                                        className="p-1.5 text-green-700 hover:bg-green-50 rounded-lg transition-colors"
                                                        title="Terima & Terbitkan Tagihan Daftar Ulang"
                                                    >
                                                        <i className="bi bi-check2-circle text-base"></i>
                                                    </button>
                                                )}

                                                {/* Edit Pendaftar */}
                                                {canWrite && (
                                                    <>
                                                        <button
                                                            onClick={() => { setEditingPendaftar(p); setIsPendaftarModalOpen(true); }}
                                                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                                            title="Edit Lengkap Pendaftar"
                                                        >
                                                            <i className="bi bi-pencil-square text-sm"></i>
                                                        </button>
                                                        <button
                                                            onClick={() => handleDelete(p.id)}
                                                            className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                                            title="Hapus Data Pendaftar"
                                                        >
                                                            <i className="bi bi-trash text-sm"></i>
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                            {filteredData.length === 0 && (
                                <tr>
                                    <td colSpan={9} className="p-12 text-center text-gray-500">
                                        <i className="bi bi-inbox text-3xl text-gray-300 block mb-2"></i>
                                        Tidak ada data pendaftar yang sesuai filter.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Mobile Cards */}
                <div className="space-y-3 md:hidden">
                    {filteredData.length > 0 && (
                        <div className="flex items-center justify-between px-3 py-2 bg-slate-100 rounded-xl border border-slate-200 text-xs">
                            <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={isAllFilteredSelected}
                                    onChange={toggleSelectAll}
                                    className="w-4 h-4 rounded border-gray-300 text-teal-600 focus:ring-teal-500"
                                />
                                Pilih Semua ({filteredData.length} Pendaftar)
                            </label>
                            {selectedIds.length > 0 && (
                                <span className="text-teal-800 font-bold">{selectedIds.length} terpilih</span>
                            )}
                        </div>
                    )}
                    {filteredData.map((p) => {
                        const customData = parsePsbCustomDataSafe(p.customData);
                        const files = Object.keys(customData).filter((key) => {
                            const val = customData[key];
                            return typeof val === 'string' && isAttachmentRefValue(val);
                        });

                        const regNumber = p.nomorRegistrasi || getPsbRegistrationNumber(p, settings.jenjang.find(j => j.id === p.jenjangId)?.nama);
                        const avgScore = calculatePsbAverageScore(p.nilaiUjian);
                        const berkasCount = p.berkasFisik ? [
                            p.berkasFisik.kk,
                            p.berkasFisik.akta,
                            p.berkasFisik.ijazahSkl,
                            p.berkasFisik.suratSehat,
                            p.berkasFisik.pasFoto
                        ].filter(Boolean).length : 0;
                        const isSelected = selectedIds.includes(p.id);

                        return (
                            <article key={p.id} className={`rounded-xl border p-4 shadow-sm transition-colors ${isSelected ? 'border-teal-500 bg-teal-50/40' : 'border-slate-200 bg-slate-50/70'}`}>
                                <div className="mb-2 flex items-start justify-between gap-2">
                                    <div className="flex items-start gap-2.5 min-w-0">
                                        <input
                                            type="checkbox"
                                            checked={isSelected}
                                            onChange={() => toggleSelectOne(p.id)}
                                            className="mt-1 w-4 h-4 rounded border-gray-300 text-teal-600 focus:ring-teal-500 shrink-0"
                                        />
                                        <div className="min-w-0">
                                            <h4 className="truncate text-sm font-bold text-slate-800">{p.namaLengkap}</h4>
                                            <div className="flex items-center gap-1.5 mt-0.5">
                                                <span className="text-[10px] font-mono font-semibold bg-teal-50 text-teal-700 px-1.5 py-0.2 rounded border border-teal-200">
                                                    {regNumber}
                                                </span>
                                                <p className="text-xs text-slate-500">{formatIndonesianDateSafe(p.tanggalDaftar)}</p>
                                            </div>
                                        </div>
                                    </div>
                                    {canWrite ? (
                                        <select
                                            value={p.status}
                                            onChange={e => handleQuickStatusChange(p, e.target.value as PendaftarStatus)}
                                            className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-bold ${getStatusBadgeClass(p.status)}`}
                                        >
                                            <option value="Baru">Baru</option>
                                            <option value="Verifikasi Berkas">Verifikasi</option>
                                            <option value="Ujian Masuk">Ujian</option>
                                            <option value="Cadangan">Cadangan</option>
                                            <option value="Diterima">Diterima</option>
                                            <option value="Ditolak">Ditolak</option>
                                        </select>
                                    ) : (
                                        <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-bold ${getStatusBadgeClass(p.status)}`}>
                                            {p.status}
                                        </span>
                                    )}
                                </div>

                                <div className="space-y-1 text-xs text-slate-600">
                                    <p className="flex flex-wrap items-center gap-1.5">
                                        <span><span className="font-semibold text-slate-700">Jenjang:</span> {settings.jenjang.find(j => j.id === p.jenjangId)?.nama || '-'} ({p.jalurPendaftaran || 'Reguler'})</span>
                                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                                            Gel. {resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1)}
                                        </span>
                                    </p>
                                    <p><span className="font-semibold text-slate-700">Wali:</span> {getPendaftarWaliName(p)} {getPendaftarPhone(p) ? `(${getPendaftarPhone(p)})` : ''}</p>
                                </div>

                                <div className="mt-2 pt-2 border-t border-slate-200 flex flex-wrap gap-1.5 items-center justify-between text-xs">
                                    <div className="flex items-center gap-1.5">
                                        <span className={`px-2 py-0.5 rounded text-[10px] border ${berkasCount >= 4 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                                            Berkas: {berkasCount}/5
                                        </span>
                                        {hasPsbExamScore(p.nilaiUjian) ? (
                                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                                                Nilai: {avgScore}
                                            </span>
                                        ) : (
                                            <span className="text-[10px] text-slate-400 italic">Belum Ujian</span>
                                        )}
                                    </div>
                                    {getPendaftarPhone(p) && (
                                        <button
                                            type="button"
                                            onClick={() => openWhatsappChat(getPendaftarPhone(p), `Assalamu'alaikum Warahmatullahi Wabarakatuh, terkait pendaftaran PSB ananda ${p.namaLengkap}...`)}
                                            className="text-green-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                                        >
                                            <i className="bi bi-whatsapp"></i> Chat WA
                                        </button>
                                    )}
                                </div>

                                <div className="mt-2 flex flex-wrap gap-1">
                                    {files.length > 0 ? files.map((fKey) => {
                                        const val = customData[fKey];
                                        const isLink = val.startsWith('http');
                                        return (
                                            <button
                                                key={fKey}
                                                onClick={() => handleOpenDocument(val, p.id)}
                                                className={`px-2 py-0.5 rounded border text-[10px] flex items-center gap-1 ${isLink ? 'bg-green-50 text-green-700 border-green-200' : 'bg-blue-50 text-blue-600 border-blue-200'}`}
                                            >
                                                <i className={`bi ${isLink ? 'bi-link-45deg' : 'bi-file-earmark-pdf'}`}></i>
                                                {fKey.replace(/_/g, ' ')}
                                            </button>
                                        );
                                    }) : (
                                        <span className="text-[11px] text-slate-400">Tidak ada dokumen upload</span>
                                    )}
                                </div>

                                <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-200">
                                    <button
                                        onClick={() => setPrintFormPendaftar(p)}
                                        className="h-8 sm:h-9 px-2.5 rounded-lg border border-teal-200 bg-teal-50 text-teal-700 text-xs font-medium flex items-center gap-1 whitespace-nowrap"
                                        title="Cetak Formulir Lengkap"
                                    >
                                        <i className="bi bi-file-earmark-text"></i> Formulir
                                    </button>
                                    <button
                                        onClick={() => setExamCardPendaftar(p)}
                                        className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-purple-200 bg-purple-50 text-purple-700 text-xs font-medium flex items-center gap-1 whitespace-nowrap"
                                        title="Kartu Ujian"
                                    >
                                        <i className="bi bi-card-heading"></i> Kartu Ujian
                                    </button>
                                    {canWrite && p.status !== 'Diterima' && (
                                        <button
                                            onClick={() => handleAccept(p)}
                                            className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-green-200 bg-green-50 text-green-700 text-xs font-bold flex items-center gap-1 whitespace-nowrap"
                                            title="Terima Santri"
                                        >
                                            <i className="bi bi-check2-circle"></i> Terima
                                        </button>
                                    )}
                                    {canWrite && (
                                        <div className="flex items-center gap-1 shrink-0">
                                            <button
                                                onClick={() => { setEditingPendaftar(p); setIsPendaftarModalOpen(true); }}
                                                className="h-8 sm:h-9 w-8 sm:w-9 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 flex items-center justify-center shrink-0"
                                                title="Edit Data Pendaftar"
                                            >
                                                <i className="bi bi-pencil-square text-xs"></i>
                                            </button>
                                            <button
                                                onClick={() => handleDelete(p.id)}
                                                className="h-8 sm:h-9 w-8 sm:w-9 rounded-lg border border-red-200 bg-red-50 text-red-700 flex items-center justify-center shrink-0"
                                                title="Hapus Data Pendaftar"
                                            >
                                                <i className="bi bi-trash text-xs"></i>
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </article>
                        );
                    })}
                    {filteredData.length === 0 && (
                        <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
                            Tidak ada data pendaftar yang sesuai filter.
                        </div>
                    )}
                </div>
            </div>

            {/* WA Import Modal */}
            {isWaModalOpen && (
                <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[100] p-4">
                    <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-6">
                        <h3 className="text-lg font-bold mb-4">Impor Data dari WhatsApp</h3>
                        <p className="text-sm text-gray-600 mb-2">Tempelkan seluruh pesan pendaftaran (termasuk kode <code>PSB_BACKUP_START</code> atau <code>PSB_START</code>) di bawah ini:</p>
                        <textarea 
                            className="w-full border rounded-lg p-3 text-sm h-40 font-mono"
                            value={waInput}
                            onChange={e => setWaInput(e.target.value)}
                            placeholder="Paste pesan di sini..."
                        ></textarea>
                        <div className="flex justify-end gap-2 mt-4">
                            <button onClick={() => setIsWaModalOpen(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded">Batal</button>
                            <button onClick={handleProcessWA} className="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700">Proses</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modals */}
            {(examCardPendaftar || (bulkExamCardList && bulkExamCardList.length > 0)) && (
                <PsbExamCardModal
                    isOpen={!!examCardPendaftar || !!(bulkExamCardList && bulkExamCardList.length > 0)}
                    onClose={() => {
                        setExamCardPendaftar(null);
                        setBulkExamCardList(null);
                    }}
                    pendaftar={examCardPendaftar}
                    pendaftarList={bulkExamCardList || undefined}
                    settings={settings}
                />
            )}

            {(acceptancePendaftar || (bulkAcceptanceList && bulkAcceptanceList.length > 0)) && (
                <PsbAcceptanceModal
                    isOpen={!!acceptancePendaftar || !!(bulkAcceptanceList && bulkAcceptanceList.length > 0)}
                    onClose={() => {
                        setAcceptancePendaftar(null);
                        setBulkAcceptanceList(null);
                        setBulkStatusTarget('');
                    }}
                    pendaftar={acceptancePendaftar}
                    pendaftarList={bulkAcceptanceList || undefined}
                    settings={settings}
                    onConfirmed={handleAcceptConfirmed}
                />
            )}

            {decisionModalState && (
                <PsbStatusDecisionModal
                    isOpen={!!decisionModalState}
                    status={decisionModalState.status}
                    items={decisionModalState.items}
                    isBulk={decisionModalState.isBulk}
                    settings={settings}
                    onClose={() => {
                        setDecisionModalState(null);
                        setBulkStatusTarget('');
                    }}
                    onConfirmed={handleDecisionStatusConfirmed}
                />
            )}

            <PsbAcceptanceWaModal
                queue={acceptanceWaQueue}
                onClose={() => {
                    setAcceptanceWaQueue(null);
                    setAcceptanceWaMeta(null);
                }}
                onToast={showToast}
                title={acceptanceWaMeta?.title}
                subtitle={acceptanceWaMeta?.subtitle}
                tone={acceptanceWaMeta?.tone}
            />

            {(printFormPendaftar || (bulkPrintFormList && bulkPrintFormList.length > 0)) && (
                <PsbPrintFormModal
                    isOpen={!!printFormPendaftar || !!(bulkPrintFormList && bulkPrintFormList.length > 0)}
                    onClose={() => {
                        setPrintFormPendaftar(null);
                        setBulkPrintFormList(null);
                    }}
                    pendaftar={printFormPendaftar}
                    pendaftarList={bulkPrintFormList || undefined}
                    settings={settings}
                />
            )}

            {isGasModalOpen && (
                <PsbGasConfigModal
                    isOpen={isGasModalOpen}
                    onClose={() => setIsGasModalOpen(false)}
                    settings={settings}
                    onSyncNow={handleGoogleSync}
                />
            )}

            <Suspense fallback={<LoadingFallback />}>
                {isPendaftarModalOpen && (
                    <PendaftarModal 
                        isOpen={isPendaftarModalOpen}
                        onClose={() => setIsPendaftarModalOpen(false)}
                        onSave={handleSavePendaftar}
                        onUpdate={handleUpdatePendaftar}
                        pendaftarData={editingPendaftar}
                        settings={settings}
                    />
                )}

                {isBulkEditorOpen && (
                    <BulkPendaftarEditor
                        isOpen={isBulkEditorOpen}
                        onClose={() => setIsBulkEditorOpen(false)}
                        onSave={handleBulkSave}
                    />
                )}
            </Suspense>

            {/* Modal Pengumuman Hasil Seleksi PSB (PDF) */}
            {isAnnouncementModalOpen && (
                <PsbAnnouncementModal
                    isOpen={isAnnouncementModalOpen}
                    onClose={() => setIsAnnouncementModalOpen(false)}
                    pendaftarList={pendaftarList}
                    settings={settings}
                    config={settings.psbConfig}
                    initialGelombangFilter={filterGelombang || 'all'}
                    onSaveConfig={onSaveConfig}
                />
            )}

            {/* Modal Laporan Rekapitulasi Data & Statistik PSB (PDF) */}
            {isReportModalOpen && (
                <PsbDashboardReportModal
                    isOpen={isReportModalOpen}
                    onClose={() => setIsReportModalOpen(false)}
                    pendaftarList={pendaftarList}
                    initialGelombangFilter={filterGelombang || 'all'}
                    settings={settings}
                    config={settings.psbConfig}
                    onSaveConfig={onSaveConfig}
                />
            )}

            {/* Modal Riwayat & Arsip Dokumen PSB */}
            {isArchiveModalOpen && (
                <PsbArchiveHistoryModal
                    isOpen={isArchiveModalOpen}
                    onClose={() => setIsArchiveModalOpen(false)}
                    settings={settings}
                    config={settings.psbConfig}
                    onSaveConfig={onSaveConfig}
                />
            )}

            {/* Modal Cetak Daftar Pendaftar & Rekap Keuangan PSB */}
            {isListPrintModalOpen && (
                <PsbPendaftarListPrintModal
                    isOpen={isListPrintModalOpen}
                    onClose={() => setIsListPrintModalOpen(false)}
                    allPendaftarList={yearScopedData}
                    filteredPendaftarList={filteredData}
                    selectedPendaftarList={selectedPendaftarObjects}
                    initialScopeMode={listPrintInitialScope}
                    initialGelombangFilter={filterGelombang}
                    activeTahunAjaranLabel={filterTahunAjaran === '__all__' ? 'Semua Tahun Ajaran' : (filterTahunAjaran || activePsbTa)}
                    settings={settings}
                    config={settings.psbConfig}
                    onSaveConfig={onSaveConfig}
                />
            )}

            {/* Modal Tarik Lampiran Offline Massal */}
            {canManageBerkas && isBulkBerkasModalOpen && (
                <div className="fixed inset-0 bg-black/60 z-[95] flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden border border-slate-200">
                        <div className="p-4 bg-sky-800 text-white flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <i className="bi bi-hdd-stack-fill text-lg"></i>
                                <div>
                                    <h3 className="text-sm font-bold">
                                        Simpan Lampiran ke Perangkat ({selectedPendaftarObjects.length} Pendaftar)
                                    </h3>
                                    <p className="text-[11px] text-sky-100">
                                        Mengunduh lampiran pendaftar terpilih agar tersedia secara offline.
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                disabled={isPullingBulkBerkas}
                                onClick={() => setIsBulkBerkasModalOpen(false)}
                                className="p-1 rounded-lg hover:bg-sky-700 text-sky-100 disabled:opacity-50"
                            >
                                <i className="bi bi-x-lg"></i>
                            </button>
                        </div>

                        <div className="p-5 space-y-4 text-xs">
                            {!berkasBackendSupport.supported && (
                                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2">
                                    <i className="bi bi-exclamation-triangle-fill text-amber-600 mt-0.5 shrink-0"></i>
                                    <div>
                                        <div className="font-bold">Status: {BERKAS_UNSUPPORTED_BACKEND_LABEL}</div>
                                        <p className="mt-0.5">{berkasBackendSupport.reason}</p>
                                    </div>
                                </div>
                            )}

                            <label className="flex items-center gap-2 text-slate-700 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={bulkBerkasRaw}
                                    onChange={e => setBulkBerkasRaw(e.target.checked)}
                                    disabled={isPullingBulkBerkas || !berkasBackendSupport.supported}
                                    className="w-4 h-4 rounded text-sky-600 border-gray-300"
                                />
                                <span>Simpan gambar asli tanpa kompresi (default: resize maks 1600px JPEG kualitas 0,8)</span>
                            </label>

                            {isPullingBulkBerkas && bulkBerkasProgress && (
                                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 space-y-1.5">
                                    <div className="flex justify-between font-bold text-sky-900">
                                        <span>Memproses: {bulkBerkasProgress.currentLabel}</span>
                                        <span>{bulkBerkasProgress.completed} / {bulkBerkasProgress.total}</span>
                                    </div>
                                    <div className="w-full h-2 bg-sky-200 rounded-full overflow-hidden">
                                        <div
                                            className="h-2 bg-sky-600 transition-all"
                                            style={{
                                                width: `${bulkBerkasProgress.total > 0 ? Math.round((bulkBerkasProgress.completed / bulkBerkasProgress.total) * 100) : 0}%`,
                                            }}
                                        />
                                    </div>
                                </div>
                            )}

                            {bulkBerkasSummary && !isPullingBulkBerkas && (
                                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                                    <div className="font-bold text-slate-800">Ringkasan Penarikan Lampiran</div>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                        <div className="p-2 bg-white rounded-lg border">Total terdeteksi: <strong>{bulkBerkasSummary.totalAttachments}</strong></div>
                                        <div className="p-2 bg-emerald-50 text-emerald-900 rounded-lg border border-emerald-200">Berhasil: <strong>{bulkBerkasSummary.saved}</strong></div>
                                        <div className="p-2 bg-slate-100 text-slate-700 rounded-lg border">Dilewati: <strong>{bulkBerkasSummary.skipped}</strong></div>
                                        <div className="p-2 bg-red-50 text-red-900 rounded-lg border border-red-200">Gagal: <strong>{bulkBerkasSummary.failed}</strong></div>
                                        {bulkBerkasSummary.lockedWaitingUnlock > 0 && (
                                            <div className="p-2 bg-amber-50 text-amber-900 rounded-lg border border-amber-200">Terkunci E2EE: <strong>{bulkBerkasSummary.lockedWaitingUnlock}</strong></div>
                                        )}
                                        {bulkBerkasSummary.unsupported > 0 && (
                                            <div className="p-2 bg-amber-50 text-amber-900 rounded-lg border border-amber-200">Tak didukung: <strong>{bulkBerkasSummary.unsupported}</strong></div>
                                        )}
                                    </div>
                                    {bulkBerkasSummary.errors.length > 0 && (
                                        <div className="max-h-28 overflow-y-auto bg-white border border-red-200 rounded-lg p-2 space-y-1 text-[11px] text-red-700">
                                            {bulkBerkasSummary.errors.slice(0, 10).map((err, i) => (
                                                <div key={`${err.pendaftarId}-${err.fieldId}-${i}`}>
                                                    • #{err.pendaftarId} ({err.fieldLabel}): {err.message}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {bulkCloudDeleteSummary && !isDeletingBulkCloud && (
                                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
                                    <div className="font-bold text-amber-950">Ringkasan Hapus Salinan Cloud</div>
                                    <div className="text-[11px] text-amber-900 flex flex-wrap gap-3">
                                        <span>Terhapus: <strong>{bulkCloudDeleteSummary.deleted}</strong></span>
                                        <span>Belum offline (dilewati): <strong>{bulkCloudDeleteSummary.skippedNotSavedLocally}</strong></span>
                                        <span>Sudah terhapus: <strong>{bulkCloudDeleteSummary.skippedAlreadyDeleted}</strong></span>
                                        {bulkCloudDeleteSummary.failed > 0 && (
                                            <span className="text-red-700">Gagal: <strong>{bulkCloudDeleteSummary.failed}</strong></span>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="p-4 border-t bg-slate-50 flex flex-wrap justify-end gap-2">
                            <button
                                type="button"
                                disabled={isPullingBulkBerkas || isDeletingBulkCloud}
                                onClick={() => setIsBulkBerkasModalOpen(false)}
                                className="px-4 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                            >
                                Tutup
                            </button>
                            {berkasBackendSupport.supported && selectedPendaftarObjects.length > 0 && (
                                <button
                                    type="button"
                                    disabled={isPullingBulkBerkas || isDeletingBulkCloud}
                                    onClick={handleBulkDeleteCloudCopies}
                                    className="px-4 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                                >
                                    <i className={`bi ${isDeletingBulkCloud ? 'bi-arrow-repeat animate-spin' : 'bi-cloud-slash-fill'}`}></i>
                                    Hapus Salinan Cloud
                                </button>
                            )}
                            {bulkBerkasSummary && (bulkBerkasSummary.failed > 0 || bulkBerkasSummary.lockedWaitingUnlock > 0) && berkasBackendSupport.supported && (
                                <button
                                    type="button"
                                    disabled={isPullingBulkBerkas || isDeletingBulkCloud}
                                    onClick={() => handleBulkPullBerkas(true)}
                                    className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                                >
                                    <i className="bi bi-arrow-clockwise"></i>
                                    Ulangi Gagal / Cloud
                                </button>
                            )}
                            <button
                                type="button"
                                disabled={isPullingBulkBerkas || isDeletingBulkCloud || !berkasBackendSupport.supported || selectedPendaftarObjects.length === 0}
                                onClick={() => handleBulkPullBerkas(false)}
                                className="px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                            >
                                {isPullingBulkBerkas ? (
                                    <>
                                        <i className="bi bi-arrow-repeat animate-spin"></i>
                                        Mengunduh...
                                    </>
                                ) : (
                                    <>
                                        <i className="bi bi-cloud-arrow-down-fill"></i>
                                        Mulai Tarik Lampiran
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Opsi Ekspor Arsip ZIP Dokumen PSB */}
            {canManageBerkas && isZipArchiveModalOpen && (() => {
                const exportCount = selectedPendaftarObjects.length > 0
                    ? selectedPendaftarObjects.length
                    : (filteredData.length > 0 ? filteredData.length : yearScopedData.length);
                return (
                    <div className="fixed inset-0 bg-black/60 z-[95] flex items-center justify-center p-4">
                        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-slate-200">
                            <div className="p-4 bg-amber-700 text-white flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <i className="bi bi-file-earmark-zip-fill text-lg"></i>
                                    <div>
                                        <h3 className="text-sm font-bold">Ekspor Arsip Dokumen PSB (ZIP)</h3>
                                        <p className="text-[11px] text-amber-100">
                                            {selectedPendaftarObjects.length > 0
                                                ? `${selectedPendaftarObjects.length} pendaftar terpilih`
                                                : `${exportCount} pendaftar sesuai filter aktif`}
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    disabled={isArchiving}
                                    onClick={() => setIsZipArchiveModalOpen(false)}
                                    className="p-1 rounded-lg hover:bg-amber-600 text-amber-100 disabled:opacity-50"
                                >
                                    <i className="bi bi-x-lg"></i>
                                </button>
                            </div>
                            <div className="p-5 space-y-3.5 text-xs">
                                <p className="text-slate-600 leading-relaxed">
                                    Arsip memprioritaskan berkas offline yang sudah tersimpan di perangkat (didekripsi otomatis bila E2EE aktif &amp; terbuka), dan mengambil berkas cloud yang tersisa melalui adapter aman. Ekstensi file ditentukan dari tipe MIME asli.
                                </p>

                                {exportCount > 25 && (
                                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 flex items-start gap-2">
                                        <i className="bi bi-exclamation-triangle-fill text-amber-600 mt-0.5 shrink-0"></i>
                                        <span>
                                            <strong>Perhatian Ukuran Arsip:</strong> Anda mengekspor {exportCount} pendaftar sekaligus. Pembuatan ZIP besar dapat memakan memori peramban cukup tinggi—saring terlebih dahulu bila diperlukan.
                                        </span>
                                    </div>
                                )}

                                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer select-none">
                                    <input
                                        type="checkbox"
                                        checked={zipFriendlyName}
                                        onChange={e => setZipFriendlyName(e.target.checked)}
                                        disabled={isArchiving}
                                        className="mt-0.5 w-4 h-4 rounded text-amber-600 border-gray-300"
                                    />
                                    <div>
                                        <span className="font-bold text-slate-800 block">Gunakan nama ramah-arsip</span>
                                        <span className="text-[11px] text-slate-600 block mt-0.5">
                                            Default: <code>NoRegistrasi_Inisial/jenis.ext</code>. Jika dicentang: <code>Nama Santri - Jenis.ext</code> (nama lengkap hanya dipakai di file ZIP lokal ini).
                                        </span>
                                    </div>
                                </label>

                                {isArchiving && zipProgress && (
                                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
                                        <div className="flex justify-between font-bold text-amber-900">
                                            <span className="truncate">{zipProgress.currentName}</span>
                                            <span>{zipProgress.processedPendaftar}/{zipProgress.totalPendaftar} ({zipProgress.fileCount} file)</span>
                                        </div>
                                        <div className="w-full h-2 bg-amber-200 rounded-full overflow-hidden">
                                            <div
                                                className="h-2 bg-amber-600 transition-all"
                                                style={{
                                                    width: `${zipProgress.totalPendaftar > 0 ? Math.round((zipProgress.processedPendaftar / zipProgress.totalPendaftar) * 100) : 0}%`,
                                                }}
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>
                            <div className="p-4 border-t bg-slate-50 flex justify-end gap-2">
                                <button
                                    type="button"
                                    disabled={isArchiving}
                                    onClick={() => setIsZipArchiveModalOpen(false)}
                                    className="px-4 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                                >
                                    Batal
                                </button>
                                <button
                                    type="button"
                                    disabled={isArchiving}
                                    onClick={handleDownloadArchive}
                                    className="px-4 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                                >
                                    {isArchiving ? (
                                        <>
                                            <i className="bi bi-arrow-repeat animate-spin"></i>
                                            Membuat ZIP...
                                        </>
                                    ) : (
                                        <>
                                            <i className="bi bi-download"></i>
                                            Unduh Arsip ZIP
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
};
