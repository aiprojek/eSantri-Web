import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Pendaftar,
    PendaftarStatus,
    PondokSettings,
    PsbConfig,
    PsbNilaiUjianScoreKey,
    PsbWrittenTestConfig,
    PsbWrittenTestSubmission,
    PsbWrittenTestTemplate,
    PsbWrittenTestWaSettings,
} from '../../types';
import { db } from '../../db';
import { useAppContext } from '../../AppContext';
import {
    decryptPsbCloudRowsWithReport,
    fetchPsbFromCloudWithMeta,
    getPsbCloudProviderMeta,
} from '../../services/psbCloudService';
import { logActivity } from '../../services/logService';
import { DateInput } from '../common/DateInput';
import { PsbWrittenTestDesigner } from './PsbWrittenTestDesigner';
import { PsbWrittenTestWaSender } from './PsbWrittenTestWaSender';
import { PsbWrittenTestSubmissionPrintModal } from './modals/PsbWrittenTestSubmissionPrintModal';
import {
    containsArabicText,
    createDefaultWrittenTestTemplate,
    deriveWrittenTestSubmissionId,
    getAutoTextDir,
    getNormalizedMultipleSelectKeys,
    gradeWrittenTestSubmission,
    hasValidMultipleChoiceKey,
    hasValidMultipleSelectKey,
    hasValidTrueFalseKey,
    isWrittenTestSubmissionRow,
    matchWrittenTestToPendaftar,
    parseMultipleSelectAnswerIndices,
    parseWrittenTestAnswers,
    parseWrittenTestWaBackup,
} from './utils/psbWrittenTestUtils';
import {
    FormattedQuestionText,
    sanitizeQuestionImageUrl,
} from './utils/psbQuestionFormat';
import {
    matchesPsbTahunAjaran,
    parsePsbGelombangNumber,
    resolvePendaftarGelombang,
} from './utils/psbUtils';

interface PsbWrittenTestProps {
    pendaftarList: Pendaftar[];
    config: PsbConfig;
    settings: PondokSettings;
    currentYear: string;
    onSaveConfig: (nextConfig: PsbConfig) => Promise<void>;
}

const SCORE_SLOT_LABELS: Record<PsbNilaiUjianScoreKey, string> = {
    akademik: 'Akademik',
    bacaQuran: "Tes Qur'an",
    tahfizh: 'Tahfidz',
    wawancara: 'Wawancara',
    none: 'Tidak Diisi',
};

export const PsbWrittenTest: React.FC<PsbWrittenTestProps> = ({
    pendaftarList,
    config,
    settings,
    currentYear,
    onSaveConfig,
}) => {
    const { showToast, showConfirmation, currentUser } = useAppContext();
    const [subTab, setSubTab] = useState<'rekap' | 'designer' | 'wa_sender'>('rekap');
    const [isSyncing, setIsSyncing] = useState(false);

    // Ensure at least 1 template exists cleanly
    const writtenConfig: PsbWrittenTestConfig = useMemo(() => {
        const existing = config.writtenTestConfig;
        if (existing && Array.isArray(existing.templates) && existing.templates.length > 0) {
            return {
                activeTestId: existing.activeTestId || existing.templates[0].id,
                passingScoreDefault: existing.passingScoreDefault ?? 70,
                templates: existing.templates,
                submissions: Array.isArray(existing.submissions) ? existing.submissions : [],
                waSettings: existing.waSettings,
            };
        }
        const def = createDefaultWrittenTestTemplate(currentYear, config.targetJenjangId);
        def.id = 'test_default_psb';
        return {
            activeTestId: def.id,
            passingScoreDefault: 70,
            templates: [def],
            submissions: existing?.submissions || [],
            waSettings: existing?.waSettings,
        };
    }, [config.writtenTestConfig, config.targetJenjangId, currentYear]);

    const [activeTemplateId, setActiveTemplateId] = useState<string>(
        writtenConfig.activeTestId || writtenConfig.templates[0]?.id || ''
    );
    const writtenConfigRef = useRef<PsbWrittenTestConfig>(writtenConfig);
    writtenConfigRef.current = writtenConfig;

    useEffect(() => {
        if (writtenConfig.templates.length === 0) return;
        if (!activeTemplateId || !writtenConfig.templates.some((t) => t.id === activeTemplateId)) {
            setActiveTemplateId(writtenConfig.activeTestId || writtenConfig.templates[0].id);
        }
    }, [writtenConfig.templates, writtenConfig.activeTestId, activeTemplateId]);
    const [filterTestId, setFilterTestId] = useState<string>('all');
    const [filterGelombang, setFilterGelombang] = useState<string>('all');
    const [filterGrading, setFilterGrading] = useState<'all' | 'menunggu_koreksi' | 'selesai'>('all');
    const [filterPass, setFilterPass] = useState<'all' | 'lulus' | 'tidak_lulus' | 'belum'>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [kkmInput, setKkmInput] = useState<number>(writtenConfig.passingScoreDefault ?? 70);

    const yearPendaftarList = useMemo(
        () => pendaftarList.filter((p) => matchesPsbTahunAjaran(p, currentYear, currentYear)),
        [pendaftarList, currentYear]
    );

    const yearSubmissions = useMemo(
        () =>
            writtenConfig.submissions.filter(
                (sub) =>
                    !currentYear ||
                    !sub.tahunAjaran ||
                    matchesPsbTahunAjaran({ tahunAjaran: sub.tahunAjaran }, currentYear, currentYear)
            ),
        [writtenConfig.submissions, currentYear]
    );

    const gelombangOptions = useMemo(() => {
        const set = new Set<number>([1, 2]);
        if (config.activeGelombang) {
            set.add(parsePsbGelombangNumber(config.activeGelombang, 1));
        }
        (config.templates || []).forEach((t) => {
            if (t.gelombang) set.add(parsePsbGelombangNumber(t.gelombang, 1));
        });
        (writtenConfig.templates || []).forEach((t) => {
            if (t.gelombang) set.add(parsePsbGelombangNumber(t.gelombang, 1));
        });
        yearPendaftarList.forEach((p) => {
            set.add(resolvePendaftarGelombang(p, config.activeGelombang || 1));
        });
        return Array.from(set).sort((a, b) => a - b);
    }, [config.activeGelombang, config.templates, writtenConfig.templates, yearPendaftarList]);

    useEffect(() => {
        if (filterTestId === 'all') {
            setKkmInput(writtenConfig.passingScoreDefault ?? 70);
        } else {
            const tpl = writtenConfig.templates.find((t) => t.id === filterTestId);
            setKkmInput(tpl?.passingScore ?? writtenConfig.passingScoreDefault ?? 70);
        }
    }, [filterTestId, writtenConfig.passingScoreDefault, writtenConfig.templates]);

    // Modals
    const [gradingSub, setGradingSub] = useState<PsbWrittenTestSubmission | null>(null);
    const [gradingEssayScores, setGradingEssayScores] = useState<Record<string, string>>({});
    const [gradingOverride, setGradingOverride] = useState<string>('');
    const [gradingNote, setGradingNote] = useState<string>('');

    const [isManualModalOpen, setIsManualModalOpen] = useState(false);
    const [manualForm, setManualForm] = useState({
        pendaftarId: '',
        testId: writtenConfig.templates[0]?.id || '',
        namaLengkap: '',
        nomorRegistrasi: '',
        tanggalLahir: '',
        noHp: '',
        score: '',
        catatan: '',
    });

    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [importText, setImportText] = useState('');

    // Explicit confirmation modal before applying to Pendaftar
    const [applyTarget, setApplyTarget] = useState<{
        submissions: PsbWrittenTestSubmission[];
        scoreField: PsbNilaiUjianScoreKey;
        updateStatus: 'keep' | 'auto' | 'Diterima' | 'Cadangan' | 'Ditolak' | 'Ujian Masuk';
    } | null>(null);
    const [selectedSubIds, setSelectedSubIds] = useState<string[]>([]);
    const [isApplying, setIsApplying] = useState(false);
    const [printSubs, setPrintSubs] = useState<PsbWrittenTestSubmission[] | null>(null);

    useEffect(() => {
        setSelectedSubIds([]);
    }, [filterTestId, filterGelombang, filterGrading, filterPass, searchQuery, currentYear]);

    const providerMeta = getPsbCloudProviderMeta(config.backendProvider);
    const cloudEndpoint = (config.googleScriptUrl || '').trim();

    const saveWrittenConfig = async (next: PsbWrittenTestConfig) => {
        const prev = writtenConfigRef.current;
        writtenConfigRef.current = next;
        try {
            await onSaveConfig({ ...config, writtenTestConfig: next });
        } catch (err) {
            writtenConfigRef.current = prev;
            throw err;
        }
    };

    const handleSaveTemplates = async (templates: PsbWrittenTestTemplate[], activeId: string) => {
        const latest = writtenConfigRef.current;
        await saveWrittenConfig({
            ...latest,
            activeTestId: activeId,
            templates,
        });
        setActiveTemplateId(activeId);
    };

    const handleSaveWaSettings = async (nextWaSettings: PsbWrittenTestWaSettings) => {
        const latest = writtenConfigRef.current;
        await saveWrittenConfig({
            ...latest,
            waSettings: nextWaSettings,
        });
    };

    const getTemplateForSubmission = (sub: PsbWrittenTestSubmission): PsbWrittenTestTemplate | undefined =>
        writtenConfig.templates.find((t) => t.id === sub.testId);

    const getPassingScore = (sub: PsbWrittenTestSubmission): number => {
        const tpl = getTemplateForSubmission(sub);
        return tpl?.passingScore ?? writtenConfig.passingScoreDefault ?? 70;
    };

    const handleApplyKkm = async () => {
        const kkm = Math.max(0, Math.min(100, Number(kkmInput) || 0));
        setKkmInput(kkm);
        const latest = writtenConfigRef.current;
        const updatedSubs = latest.submissions.map((sub) => {
            if (
                currentYear &&
                sub.tahunAjaran &&
                !matchesPsbTahunAjaran({ tahunAjaran: sub.tahunAjaran }, currentYear, currentYear)
            ) {
                return sub;
            }
            if (filterTestId !== 'all' && sub.testId !== filterTestId) {
                return sub;
            }
            if (sub.gradingStatus === 'menunggu_koreksi') {
                return { ...sub, passStatus: 'belum' as const };
            }
            const nextPass = sub.finalScore >= kkm ? ('lulus' as const) : ('tidak_lulus' as const);
            const changedAppliedPass = Boolean(sub.appliedToPendaftarAt) && sub.passStatus !== nextPass;
            return {
                ...sub,
                passStatus: nextPass,
                ...(changedAppliedPass ? { needsReapply: true } : {}),
            };
        });
        const updatedTemplates = latest.templates.map((t) =>
            filterTestId === 'all' || t.id === filterTestId ? { ...t, passingScore: kkm } : t
        );
        try {
            await saveWrittenConfig({
                ...latest,
                ...(filterTestId === 'all' ? { passingScoreDefault: kkm } : {}),
                templates: updatedTemplates,
                submissions: updatedSubs,
            });
            showToast(`Nilai minimal (KKM) diatur ke ${kkm} dan status kelulusan diperbarui.`, 'success');
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan pengaturan KKM.', 'error');
        }
    };

    const ingestIncomingRows = async (rows: Record<string, any>[], source: 'cloud' | 'wa_import') => {
        const existingMap = new Map<string, PsbWrittenTestSubmission>();
        for (const s of writtenConfig.submissions) {
            existingMap.set(s.id, s);
        }

        let added = 0;
        let updated = 0;
        let missingYearTemplateCount = 0;
        const missingYearTemplateYears = new Set<string>();
        let missingYearCurrentCount = 0;
        for (const row of rows) {
            if (!row || typeof row !== 'object') continue;
            const subId = deriveWrittenTestSubmissionId(row);
            const prev = existingMap.get(subId);
            const parsedMainAnswers = parseWrittenTestAnswers(row.answers);
            const answers = Object.keys(parsedMainAnswers).length > 0
                ? parsedMainAnswers
                : parseWrittenTestAnswers(row.answersJson);
            const testId = String(row.testId || writtenConfig.templates[0]?.id || 'test');
            const template = writtenConfig.templates.find((t) => t.id === testId);
            const passingScore = template?.passingScore ?? writtenConfig.passingScoreDefault ?? 70;
            const preservedEssayScores = prev?.essayScores || {};
            const grade = gradeWrittenTestSubmission(
                template,
                answers,
                preservedEssayScores,
                passingScore,
                prev?.manualOverrideScore
            );

            const rawRowYear = String(row.tahunAjaran || row.tahunAjaranAktif || '').trim();
            if (!rawRowYear && !prev?.tahunAjaran) {
                if (template?.tahunAjaranAktif) {
                    missingYearTemplateCount++;
                    missingYearTemplateYears.add(template.tahunAjaranAktif);
                } else {
                    missingYearCurrentCount++;
                }
            }
            const resolvedSubYear = rawRowYear || prev?.tahunAjaran || template?.tahunAjaranAktif || currentYear;
            const scoreUnchanged = prev !== undefined && prev.finalScore === grade.finalScore;
            const resolvedPassStatus =
                prev &&
                prev.gradingStatus === 'selesai' &&
                grade.gradingStatus === 'selesai' &&
                scoreUnchanged &&
                prev.passStatus !== 'belum'
                    ? prev.passStatus
                    : grade.passStatus;
            const changedAppliedResult = Boolean(
                prev?.appliedToPendaftarAt &&
                (prev.finalScore !== grade.finalScore || prev.passStatus !== resolvedPassStatus)
            );
            const baseSub: PsbWrittenTestSubmission = {
                id: subId,
                testId,
                testName: String(row.testName || template?.name || 'Tes Tertulis PSB'),
                tahunAjaran: String(resolvedSubYear),
                submittedAt: String(row.submittedAt || row.tanggalDaftar || row.Timestamp || new Date().toISOString()),
                source: prev?.source || source,
                nomorRegistrasi: String(row.nomorRegistrasi || '').trim(),
                namaLengkap: String(row.namaLengkap || 'Peserta Tanpa Nama').trim(),
                tanggalLahir: String(row.tanggalLahir || '').trim().slice(0, 10),
                noHp: String(row.noHp || row.telepon || '').trim(),
                answers,
                essayScores: preservedEssayScores,
                autoScoreEarned: grade.autoScoreEarned,
                autoScoreMax: grade.autoScoreMax,
                essayScoreEarned: grade.essayScoreEarned,
                essayScoreMax: grade.essayScoreMax,
                totalEarned: grade.totalEarned,
                totalMax: grade.totalMax,
                finalScore: grade.finalScore,
                gradingStatus: grade.gradingStatus,
                passStatus: resolvedPassStatus,
                manualOverrideScore: prev?.manualOverrideScore,
                catatanPenguji: prev?.catatanPenguji || '',
                submitReason: (['manual', 'timeout', 'schedule_end', 'tab_leave', 'page_close'] as const).includes(row.submitReason)
                    ? row.submitReason
                    : prev?.submitReason,
                leaveWarningCount: Number.isFinite(Number(row.leaveWarningCount))
                    ? Math.max(0, Math.floor(Number(row.leaveWarningCount)))
                    : prev?.leaveWarningCount,
                appliedToPendaftarAt: prev?.appliedToPendaftarAt,
                appliedPendaftarId: prev?.appliedPendaftarId,
                needsReapply: changedAppliedResult ? true : prev?.needsReapply,
            };

            const matched = matchWrittenTestToPendaftar(baseSub, yearPendaftarList, currentYear);
            baseSub.matchedPendaftarId = prev?.matchedPendaftarId || matched.pendaftar?.id;

            if (prev) updated++;
            else added++;
            existingMap.set(subId, baseSub);
        }

        const nextSubs = Array.from(existingMap.values()).sort((a, b) =>
            String(b.submittedAt).localeCompare(String(a.submittedAt))
        );
        const latestAfter = writtenConfigRef.current;
        await saveWrittenConfig({
            ...latestAfter,
            submissions: nextSubs,
        });
        const fallbackNotes: string[] = [];
        if (missingYearTemplateCount > 0) {
            fallbackNotes.push(
                `${missingYearTemplateCount} data memakai tahun template (${Array.from(missingYearTemplateYears).join(', ')})`
            );
        }
        if (missingYearCurrentCount > 0) {
            fallbackNotes.push(`${missingYearCurrentCount} data memakai tahun aktif (${currentYear})`);
        }
        if (fallbackNotes.length > 0) {
            showToast(`Data tes tanpa tahun ajaran: ${fallbackNotes.join('; ')}. Periksa kesesuaian tahun.`, 'info');
        }
        return { added, updated };
    };

    const handlePullCloud = async () => {
        if (!cloudEndpoint) {
            showToast('URL Cloud PSB belum dikonfigurasi di Desain Formulir.', 'error');
            return;
        }
        setIsSyncing(true);
        try {
            const fetched = await fetchPsbFromCloudWithMeta({
                backendProvider: config.backendProvider || 'gas',
                endpointUrl: cloudEndpoint,
                apiKey: config.cloudApiKey,
                publicKey: config.cloudPublicKey,
                adminKey: config.cloudAdminKey,
            });
            const requirePsbE2ee = Boolean(settings.e2eeConfig?.enabled && settings.e2eeConfig?.modules?.psb);
            const rawTestRows = fetched.rows.filter(isWrittenTestSubmissionRow);
            if (rawTestRows.length === 0) {
                showToast(`Belum ada jawaban Tes Tertulis di ${providerMeta.name}.`, 'info');
                return;
            }
            const decrypted = await decryptPsbCloudRowsWithReport(
                rawTestRows,
                settings.e2eeConfig?.enabled ? settings.e2eeConfig.keyId : undefined,
                { requireEncrypted: requirePsbE2ee }
            );
            if (decrypted.rejectedPlaintextCount > 0) {
                showToast(`${decrypted.rejectedPlaintextCount} jawaban plaintext ditolak karena E2EE PSB aktif.`, 'error');
            }
            if (decrypted.failedCount > 0) {
                showToast(`${decrypted.failedCount} jawaban dengan kunci E2EE berbeda/rusak dilewati.`, 'info');
            }
            const testRows = decrypted.rows.filter(isWrittenTestSubmissionRow);
            if (testRows.length === 0) {
                if (decrypted.rejectedPlaintextCount === 0 && decrypted.failedCount === 0) {
                    showToast(`Belum ada jawaban Tes Tertulis yang dapat diproses dari ${providerMeta.name}.`, 'info');
                }
                return;
            }
            const { added, updated } = await ingestIncomingRows(testRows, 'cloud');
            showToast(`Tarik ${providerMeta.name} selesai: ${added} baru, ${updated} diperbarui (dikoreksi otomatis).`, 'success');
        } catch (err: any) {
            showToast(err?.message || 'Gagal menarik hasil tes dari Cloud.', 'error');
        } finally {
            setIsSyncing(false);
        }
    };

    const handleImportWaText = async () => {
        const parsed = parseWrittenTestWaBackup(importText);
        if (!parsed) {
            showToast('Format cadangan tidak valid. Pastikan memuat PSB_TEST_START ... PSB_TEST_END.', 'error');
            return;
        }
        try {
            const { added, updated } = await ingestIncomingRows([parsed], 'wa_import');
            setImportText('');
            setIsImportModalOpen(false);
            showToast(`Import selesai: ${added} baru, ${updated} diperbarui.`, 'success');
        } catch (err: any) {
            showToast(err?.message || 'Gagal mengimpor jawaban Tes Tertulis.', 'error');
        }
    };

    const handleOpenGrading = (sub: PsbWrittenTestSubmission) => {
        const scores: Record<string, string> = {};
        for (const [k, v] of Object.entries(sub.essayScores || {})) {
            scores[k] = String(v);
        }
        setGradingSub(sub);
        setGradingEssayScores(scores);
        setGradingOverride(sub.manualOverrideScore !== undefined ? String(sub.manualOverrideScore) : '');
        setGradingNote(sub.catatanPenguji || '');
    };

    const handleSaveGrading = async () => {
        if (!gradingSub) return;
        const template = getTemplateForSubmission(gradingSub);
        const passingScore = getPassingScore(gradingSub);
        const parsedEssay: Record<string, number> = {};
        for (const [qid, raw] of Object.entries(gradingEssayScores)) {
            if (raw !== '' && Number.isFinite(Number(raw))) {
                const qObj = template?.questions.find((q) => q.id === qid);
                const maxPts = qObj ? Math.max(0, Number(qObj.points) || 0) : 100;
                parsedEssay[qid] = Math.max(0, Math.min(maxPts, Number(raw)));
            }
        }
        const overrideVal =
            gradingOverride.trim() !== '' && Number.isFinite(Number(gradingOverride))
                ? Math.max(0, Math.min(100, Number(gradingOverride)))
                : undefined;

        const grade = gradeWrittenTestSubmission(
            template,
            gradingSub.answers,
            parsedEssay,
            passingScore,
            overrideVal
        );

        const hadAppliedChange = Boolean(
            gradingSub.appliedToPendaftarAt &&
            (
                gradingSub.finalScore !== grade.finalScore ||
                gradingSub.passStatus !== grade.passStatus ||
                (gradingSub.catatanPenguji || '') !== gradingNote ||
                gradingSub.manualOverrideScore !== overrideVal
            )
        );

        const latestBeforeGrade = writtenConfigRef.current;
        const nextSubs = latestBeforeGrade.submissions.map((s) =>
            s.id === gradingSub.id
                ? {
                      ...s,
                      essayScores: parsedEssay,
                      manualOverrideScore: overrideVal,
                      catatanPenguji: gradingNote,
                      autoScoreEarned: grade.autoScoreEarned,
                      autoScoreMax: grade.autoScoreMax,
                      essayScoreEarned: grade.essayScoreEarned,
                      essayScoreMax: grade.essayScoreMax,
                      totalEarned: grade.totalEarned,
                      totalMax: grade.totalMax,
                      finalScore: grade.finalScore,
                      gradingStatus: grade.gradingStatus,
                      passStatus: grade.passStatus,
                      ...(hadAppliedChange ? { needsReapply: true } : {}),
                  }
                : s
        );

        try {
            await saveWrittenConfig({ ...latestBeforeGrade, submissions: nextSubs });
            setGradingSub(null);
            showToast(
                hadAppliedChange
                    ? 'Koreksi disimpan. Klik "Terapkan Ulang" untuk memperbarui nilai di Data Pendaftar.'
                    : 'Koreksi & nilai peserta berhasil disimpan.',
                hadAppliedChange ? 'info' : 'success'
            );
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan koreksi nilai peserta.', 'error');
        }
    };

    const handleTogglePassStatus = async (sub: PsbWrittenTestSubmission, nextStatus: 'lulus' | 'tidak_lulus') => {
        const latest = writtenConfigRef.current;
        const changedApplied = Boolean(sub.appliedToPendaftarAt) && sub.passStatus !== nextStatus;
        const nextSubs = latest.submissions.map((s) =>
            s.id === sub.id
                ? { ...s, passStatus: nextStatus, ...(changedApplied ? { needsReapply: true } : {}) }
                : s
        );
        try {
            await saveWrittenConfig({ ...latest, submissions: nextSubs });
            showToast(
                changedApplied
                    ? `Status ${sub.namaLengkap} diubah menjadi ${nextStatus === 'lulus' ? 'Lulus' : 'Tidak Lulus'}. Klik "Terapkan Ulang" untuk sinkron ke Pendaftar.`
                    : `Status ${sub.namaLengkap} diubah menjadi ${nextStatus === 'lulus' ? 'Lulus' : 'Tidak Lulus'}.`,
                changedApplied ? 'info' : 'success'
            );
        } catch (err: any) {
            showToast(err?.message || 'Gagal mengubah status kelulusan peserta.', 'error');
        }
    };

    const handleDeleteSubmission = (sub: PsbWrittenTestSubmission) => {
        const executeDelete = async () => {
            try {
                const latest = writtenConfigRef.current;
                await saveWrittenConfig({
                    ...latest,
                    submissions: latest.submissions.filter((s) => s.id !== sub.id),
                });
                setSelectedSubIds((prev) => prev.filter((id) => id !== sub.id));
                showToast('Data hasil tes dihapus.', 'success');
            } catch (err: any) {
                showToast(err?.message || 'Gagal menghapus data hasil tes.', 'error');
            }
        };
        if (showConfirmation) {
            showConfirmation(
                'Hapus Hasil Tes Tertulis?',
                `Hasil tes milik "${sub.namaLengkap}" (${sub.testName}) akan dihapus permanen. Lanjutkan?`,
                () => {
                    void executeDelete();
                },
                { confirmText: 'Ya, Hapus', confirmColor: 'red' }
            );
            return;
        }
        void executeDelete();
    };

    const handleSaveManualEntry = async () => {
        const numericScore = Number(manualForm.score);
        if (!manualForm.namaLengkap.trim()) {
            showToast('Nama lengkap peserta wajib diisi.', 'error');
            return;
        }
        if (manualForm.score.trim() === '' || !Number.isFinite(numericScore) || numericScore < 0 || numericScore > 100) {
            showToast('Nilai manual harus berupa angka 0–100.', 'error');
            return;
        }
        const tpl = writtenConfig.templates.find((t) => t.id === manualForm.testId) || writtenConfig.templates[0];
        const kkm = tpl?.passingScore ?? writtenConfig.passingScoreDefault ?? 70;
        const clamped = Math.round(numericScore * 10) / 10;
        const subId = `wt_manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const entry: PsbWrittenTestSubmission = {
            id: subId,
            testId: tpl?.id || 'manual',
            testName: tpl?.name || 'Tes Tertulis PSB',
            tahunAjaran: currentYear,
            submittedAt: new Date().toISOString(),
            source: 'manual',
            nomorRegistrasi: manualForm.nomorRegistrasi.trim(),
            namaLengkap: manualForm.namaLengkap.trim(),
            tanggalLahir: manualForm.tanggalLahir.trim(),
            noHp: manualForm.noHp.trim(),
            matchedPendaftarId: manualForm.pendaftarId ? Number(manualForm.pendaftarId) : undefined,
            answers: {},
            essayScores: {},
            autoScoreEarned: 0,
            autoScoreMax: 0,
            essayScoreEarned: clamped,
            essayScoreMax: 100,
            totalEarned: clamped,
            totalMax: 100,
            finalScore: clamped,
            gradingStatus: 'selesai',
            passStatus: clamped >= kkm ? 'lulus' : 'tidak_lulus',
            manualOverrideScore: clamped,
            catatanPenguji: manualForm.catatan.trim(),
        };
        if (!entry.matchedPendaftarId) {
            const m = matchWrittenTestToPendaftar(entry, yearPendaftarList, currentYear);
            entry.matchedPendaftarId = m.pendaftar?.id;
        }
        try {
            const latest = writtenConfigRef.current;
            await saveWrittenConfig({
                ...latest,
                submissions: [entry, ...latest.submissions],
            });
            setIsManualModalOpen(false);
            setManualForm({
                pendaftarId: '',
                testId: writtenConfig.templates[0]?.id || '',
                namaLengkap: '',
                nomorRegistrasi: '',
                tanggalLahir: '',
                noHp: '',
                score: '',
                catatan: '',
            });
            showToast('Nilai manual berhasil ditambahkan.', 'success');
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan nilai manual peserta.', 'error');
        }
    };

    const handleConfirmApply = async () => {
        if (!applyTarget) return;
        setIsApplying(true);
        let appliedCount = 0;
        let unmatchedCount = 0;
        let protectedAcceptedCount = 0;
        const appliedIds = new Map<string, number>();

        try {
            const nowMs = Date.now();
            const nowIso = new Date(nowMs).toISOString();
            for (const sub of applyTarget.submissions) {
                const matchedCandidate =
                    (sub.matchedPendaftarId
                        ? yearPendaftarList.find((p) => p.id === sub.matchedPendaftarId)
                        : null) || matchWrittenTestToPendaftar(sub, yearPendaftarList, currentYear).pendaftar;

                if (!matchedCandidate) {
                    unmatchedCount++;
                    continue;
                }

                const freshMatch = await db.pendaftar.get(matchedCandidate.id);
                if (!freshMatch || freshMatch.deleted) {
                    unmatchedCount++;
                    continue;
                }
                const match = freshMatch;

                const nextNilai = { ...(match.nilaiUjian || {}) };
                if (applyTarget.scoreField !== 'none') {
                    nextNilai[applyTarget.scoreField] = Math.round(sub.finalScore);
                }
                const scoreParts = [nextNilai.bacaQuran, nextNilai.tahfizh, nextNilai.akademik, nextNilai.wawancara].filter(
                    (v): v is number => typeof v === 'number' && Number.isFinite(v)
                );
                if (scoreParts.length > 0) {
                    nextNilai.totalSkor = Math.round((scoreParts.reduce((a, b) => a + b, 0) / scoreParts.length) * 10) / 10;
                }
                if (sub.passStatus === 'lulus') nextNilai.rekomendasi = 'Direkomendasikan';
                else if (sub.passStatus === 'tidak_lulus') nextNilai.rekomendasi = 'Tidak Direkomendasikan';
                if (sub.catatanPenguji) {
                    nextNilai.catatanUjian = sub.catatanPenguji;
                }

                let desiredStatus: PendaftarStatus = match.status;
                if (applyTarget.updateStatus === 'auto') {
                    if (sub.passStatus === 'lulus') desiredStatus = 'Diterima';
                    else if (sub.passStatus === 'tidak_lulus') desiredStatus = 'Ditolak';
                } else if (applyTarget.updateStatus !== 'keep') {
                    desiredStatus = applyTarget.updateStatus;
                }

                let nextStatus: PendaftarStatus = desiredStatus;
                if (match.status === 'Diterima' && desiredStatus !== 'Diterima') {
                    nextStatus = 'Diterima';
                    protectedAcceptedCount++;
                }

                await db.pendaftar.update(match.id, {
                    nilaiUjian: nextNilai,
                    status: nextStatus,
                    ...(nextStatus !== match.status ? { tanggalStatus: nowIso } : {}),
                    lastModified: nowMs,
                });
                void logActivity(
                    'UPDATE',
                    'pendaftar',
                    match.id,
                    { status: match.status },
                    { status: nextStatus, nilaiTesTertulis: sub.finalScore, slot: applyTarget.scoreField },
                    currentUser?.username || 'Admin'
                );
                appliedIds.set(sub.id, match.id);
                appliedCount++;
            }

            if (appliedIds.size > 0) {
                const latest = writtenConfigRef.current;
                const nextSubs = latest.submissions.map((s) =>
                    appliedIds.has(s.id)
                        ? { ...s, appliedToPendaftarAt: nowIso, appliedPendaftarId: appliedIds.get(s.id), matchedPendaftarId: appliedIds.get(s.id), needsReapply: false }
                        : s
                );
                await saveWrittenConfig({ ...latest, submissions: nextSubs });
            }

            setApplyTarget(null);
            setSelectedSubIds([]);
            const extraNotes: string[] = [];
            if (unmatchedCount > 0) extraNotes.push(`${unmatchedCount} peserta belum cocok dan dilewati`);
            if (protectedAcceptedCount > 0) extraNotes.push(`${protectedAcceptedCount} status "Diterima" dipertahankan`);
            if (extraNotes.length > 0) {
                showToast(`${appliedCount} nilai diterapkan ke Pendaftar (${extraNotes.join('; ')}).`, 'info');
            } else {
                showToast(`${appliedCount} hasil tes berhasil diterapkan ke Data Pendaftar.`, 'success');
            }
        } catch (err: any) {
            showToast(err?.message || 'Gagal menerapkan hasil tes ke Data Pendaftar.', 'error');
        } finally {
            setIsApplying(false);
        }
    };

    const filteredSubmissions = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return yearSubmissions.filter((sub) => {
            if (filterTestId !== 'all' && sub.testId !== filterTestId) return false;
            if (filterGrading !== 'all' && sub.gradingStatus !== filterGrading) return false;
            if (filterPass !== 'all' && sub.passStatus !== filterPass) return false;
            if (filterGelombang !== 'all') {
                const match =
                    (sub.matchedPendaftarId
                        ? yearPendaftarList.find((p) => p.id === sub.matchedPendaftarId)
                        : null) || matchWrittenTestToPendaftar(sub, yearPendaftarList, currentYear).pendaftar;
                if (!match) return false;
                const wave = resolvePendaftarGelombang(match, config.activeGelombang || 1);
                if (String(wave) !== filterGelombang) return false;
            }
            if (q) {
                const hay = `${sub.namaLengkap} ${sub.nomorRegistrasi || ''} ${sub.noHp || ''} ${sub.testName}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }, [yearSubmissions, filterTestId, filterGelombang, filterGrading, filterPass, searchQuery, yearPendaftarList, currentYear, config.activeGelombang]);

    const stats = useMemo(() => {
        const total = filteredSubmissions.length;
        const pending = filteredSubmissions.filter((s) => s.gradingStatus === 'menunggu_koreksi').length;
        const passed = filteredSubmissions.filter((s) => s.passStatus === 'lulus').length;
        const failed = filteredSubmissions.filter((s) => s.passStatus === 'tidak_lulus').length;
        const graded = filteredSubmissions.filter((s) => s.gradingStatus === 'selesai');
        const avg = graded.length > 0
            ? Math.round((graded.reduce((a, b) => a + b.finalScore, 0) / graded.length) * 10) / 10
            : 0;
        return { total, pending, passed, failed, avg };
    }, [filteredSubmissions]);

    const openApplySingle = (sub: PsbWrittenTestSubmission) => {
        const tpl = getTemplateForSubmission(sub);
        setApplyTarget({
            submissions: [sub],
            scoreField: tpl?.targetScoreField || 'akademik',
            updateStatus: 'keep',
        });
    };

    const openApplySelected = () => {
        const chosen = filteredSubmissions.filter((s) => selectedSubIds.includes(s.id));
        if (chosen.length === 0) return;
        const tpl = getTemplateForSubmission(chosen[0]);
        setApplyTarget({
            submissions: chosen,
            scoreField: tpl?.targetScoreField || 'akademik',
            updateStatus: 'keep',
        });
    };

    return (
        <div className="space-y-5">
            {/* 3 Sub-Tabs */}
            <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1 border border-slate-200 gap-1">
                <button
                    type="button"
                    onClick={() => setSubTab('rekap')}
                    className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition ${
                        subTab === 'rekap'
                            ? 'bg-white text-teal-800 shadow-2xs border border-teal-200'
                            : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                    <i className="bi bi-clipboard-data-fill"></i>
                    Rekap &amp; Penilaian ({yearSubmissions.length})
                </button>
                <button
                    type="button"
                    onClick={() => setSubTab('designer')}
                    className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition ${
                        subTab === 'designer'
                            ? 'bg-white text-teal-800 shadow-2xs border border-teal-200'
                            : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                    <i className="bi bi-ui-radios"></i>
                    Desainer Tes ({writtenConfig.templates.length})
                </button>
                <button
                    type="button"
                    onClick={() => setSubTab('wa_sender')}
                    className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition ${
                        subTab === 'wa_sender'
                            ? 'bg-white text-emerald-800 shadow-2xs border border-emerald-200'
                            : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                    <i className="bi bi-whatsapp text-emerald-600"></i>
                    Kirim Undangan WA ({yearPendaftarList.filter((p) => p.status !== 'Ditolak').length})
                </button>
            </div>

            {subTab === 'designer' ? (
                <PsbWrittenTestDesigner
                    templates={writtenConfig.templates}
                    activeTemplateId={activeTemplateId}
                    config={config}
                    settings={settings}
                    currentYear={currentYear}
                    onSelectTemplate={setActiveTemplateId}
                    onSaveTemplates={handleSaveTemplates}
                    showToast={showToast}
                    showConfirmation={showConfirmation}
                />
            ) : subTab === 'wa_sender' ? (
                <PsbWrittenTestWaSender
                    pendaftarList={yearPendaftarList}
                    currentYear={currentYear}
                    templates={writtenConfig.templates}
                    activeTemplateId={activeTemplateId}
                    settings={settings}
                    waSettings={writtenConfig.waSettings}
                    onSaveWaSettings={handleSaveWaSettings}
                    showToast={showToast}
                />
            ) : (
                <div className="space-y-4">
                    {/* Toolbar */}
                    <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => void handlePullCloud()}
                                disabled={isSyncing}
                                className="px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs disabled:opacity-60"
                            >
                                <i className={`bi ${isSyncing ? 'bi-arrow-repeat animate-spin' : 'bi-cloud-arrow-down-fill'}`}></i>
                                {isSyncing ? 'Menarik...' : `Tarik Cloud (${providerMeta.shortName})`}
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setManualForm((prev) => ({
                                        ...prev,
                                        testId:
                                            prev.testId && writtenConfig.templates.some((t) => t.id === prev.testId)
                                                ? prev.testId
                                                : activeTemplateId || writtenConfig.templates[0]?.id || '',
                                    }));
                                    setIsManualModalOpen(true);
                                }}
                                className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5"
                            >
                                <i className="bi bi-pencil-square"></i> Input Nilai Manual
                            </button>
                            <button
                                type="button"
                                onClick={() => setIsImportModalOpen(true)}
                                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold flex items-center gap-1.5"
                            >
                                <i className="bi bi-whatsapp text-emerald-600"></i> Import WA / .txt
                            </button>
                            {selectedSubIds.length > 0 && (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const chosen = filteredSubmissions.filter((s) => selectedSubIds.includes(s.id));
                                            if (chosen.length > 0) setPrintSubs(chosen);
                                        }}
                                        className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5"
                                    >
                                        <i className="bi bi-printer-fill"></i> Cetak Jawaban ({selectedSubIds.length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={openApplySelected}
                                        className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5"
                                    >
                                        <i className="bi bi-check2-all"></i> Terapkan Terpilih ({selectedSubIds.length})
                                    </button>
                                </>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <label className="flex items-center gap-1.5 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-1.5 text-xs">
                                <span className="font-bold text-amber-900">KKM:</span>
                                <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    value={kkmInput}
                                    onChange={(e) => setKkmInput(Number(e.target.value))}
                                    className="w-14 bg-white border border-amber-300 rounded-lg px-2 py-0.5 text-center font-bold text-slate-900"
                                />
                            </label>
                            <button
                                type="button"
                                onClick={() => void handleApplyKkm()}
                                className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold"
                            >
                                Terapkan KKM
                            </button>
                        </div>
                    </div>

                    {/* Stats */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        <div className="bg-white rounded-xl border border-slate-200 p-3">
                            <div className="text-[11px] font-semibold text-slate-500">Total Peserta</div>
                            <div className="text-xl font-black text-slate-900">{stats.total}</div>
                        </div>
                        <div className="bg-amber-50 rounded-xl border border-amber-200 p-3">
                            <div className="text-[11px] font-semibold text-amber-700">Menunggu Koreksi</div>
                            <div className="text-xl font-black text-amber-900">{stats.pending}</div>
                        </div>
                        <div className="bg-emerald-50 rounded-xl border border-emerald-200 p-3">
                            <div className="text-[11px] font-semibold text-emerald-700">Lulus</div>
                            <div className="text-xl font-black text-emerald-900">{stats.passed}</div>
                        </div>
                        <div className="bg-rose-50 rounded-xl border border-rose-200 p-3">
                            <div className="text-[11px] font-semibold text-rose-700">Tidak Lulus</div>
                            <div className="text-xl font-black text-rose-900">{stats.failed}</div>
                        </div>
                        <div className="bg-indigo-50 rounded-xl border border-indigo-200 p-3">
                            <div className="text-[11px] font-semibold text-indigo-700">Rata-rata</div>
                            <div className="text-xl font-black text-indigo-900">{stats.avg}</div>
                        </div>
                    </div>

                    {/* Filters */}
                    <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-wrap items-center gap-2">
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Cari nama, no. reg, atau WA..."
                            className="flex-1 min-w-[180px] border border-slate-300 rounded-xl px-3 py-1.5 text-xs"
                        />
                        <select
                            value={filterTestId}
                            onChange={(e) => setFilterTestId(e.target.value)}
                            className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs bg-white"
                        >
                            <option value="all">Semua Tes</option>
                            {writtenConfig.templates.map((t) => (
                                <option key={t.id} value={t.id}>
                                    {t.name}{t.gelombang ? ` [Gel. ${t.gelombang}]` : ''}
                                </option>
                            ))}
                        </select>
                        <select
                            value={filterGelombang}
                            onChange={(e) => setFilterGelombang(e.target.value)}
                            className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs bg-white"
                            title="Filter hasil tes berdasarkan gelombang pendaftar"
                        >
                            <option value="all">Semua Gelombang</option>
                            {gelombangOptions.map((w) => (
                                <option key={w} value={String(w)}>Gelombang {w}</option>
                            ))}
                        </select>
                        <select
                            value={filterGrading}
                            onChange={(e) => setFilterGrading(e.target.value as any)}
                            className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs bg-white"
                        >
                            <option value="all">Semua Koreksi</option>
                            <option value="menunggu_koreksi">Menunggu Koreksi</option>
                            <option value="selesai">Selesai Dikoreksi</option>
                        </select>
                        <select
                            value={filterPass}
                            onChange={(e) => setFilterPass(e.target.value as any)}
                            className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs bg-white"
                        >
                            <option value="all">Semua Kelulusan</option>
                            <option value="lulus">Lulus</option>
                            <option value="tidak_lulus">Tidak Lulus</option>
                            <option value="belum">Belum Ditetapkan</option>
                        </select>
                    </div>

                    {/* Table */}
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-x-auto">
                        {filteredSubmissions.length === 0 ? (
                            <div className="p-10 text-center space-y-2">
                                <i className="bi bi-inbox text-4xl text-slate-300"></i>
                                <div className="text-sm font-bold text-slate-700">Belum Ada Data Hasil Tes</div>
                                <p className="text-xs text-slate-500">
                                    Susun soal di sub-tab <strong>Desainer Tes</strong>, lalu tarik jawaban peserta dari Cloud atau masukkan nilai manual.
                                </p>
                            </div>
                        ) : (
                            <table className="w-full text-xs text-left">
                                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
                                    <tr>
                                        <th className="p-3 w-8">
                                            <input
                                                type="checkbox"
                                                checked={filteredSubmissions.length > 0 && filteredSubmissions.every((s) => selectedSubIds.includes(s.id))}
                                                onChange={(e) => {
                                                    if (e.target.checked) {
                                                        setSelectedSubIds(filteredSubmissions.map((s) => s.id));
                                                    } else {
                                                        setSelectedSubIds([]);
                                                    }
                                                }}
                                            />
                                        </th>
                                        <th className="p-3">Peserta &amp; Pencocokan</th>
                                        <th className="p-3">Tes</th>
                                        <th className="p-3 text-center">PG / Jodohkan</th>
                                        <th className="p-3 text-center">Isian</th>
                                        <th className="p-3 text-center">Nilai Akhir</th>
                                        <th className="p-3 text-center">Kelulusan</th>
                                        <th className="p-3 text-right">Aksi</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredSubmissions.map((sub) => {
                                        const match =
                                            (sub.matchedPendaftarId
                                                ? yearPendaftarList.find((p) => p.id === sub.matchedPendaftarId)
                                                : null) || matchWrittenTestToPendaftar(sub, yearPendaftarList, currentYear).pendaftar;

                                        return (
                                            <tr key={sub.id} className="hover:bg-slate-50/70">
                                                <td className="p-3">
                                                    <input
                                                        type="checkbox"
                                                        checked={selectedSubIds.includes(sub.id)}
                                                        onChange={(e) => {
                                                            setSelectedSubIds((prev) =>
                                                                e.target.checked ? [...prev, sub.id] : prev.filter((id) => id !== sub.id)
                                                            );
                                                        }}
                                                    />
                                                </td>
                                                <td className="p-3">
                                                    <div className="font-bold text-slate-900">{sub.namaLengkap}</div>
                                                    <div className="text-[11px] text-slate-500">
                                                        {sub.nomorRegistrasi || 'Tanpa No. Reg'} {sub.noHp ? `• ${sub.noHp}` : ''}
                                                    </div>
                                                    {match ? (
                                                        <div className="flex flex-wrap items-center gap-1 mt-1">
                                                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                                                <i className="bi bi-link-45deg"></i> Cocok: {match.namaLengkap}
                                                            </span>
                                                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-semibold">
                                                                Gel. {resolvePendaftarGelombang(match, config.activeGelombang || 1)}
                                                            </span>
                                                        </div>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                                                            Belum cocok pendaftar
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="p-3">
                                                    <div className="font-semibold text-slate-800">{sub.testName}</div>
                                                    <div className="text-[10px] text-slate-500 capitalize flex flex-wrap items-center gap-1 mt-0.5">
                                                        <span>{sub.source.replace('_', ' ')}</span>
                                                        {sub.submitReason && sub.submitReason !== 'manual' && (
                                                            <span
                                                                className={`px-1.5 py-0.5 rounded font-bold normal-case border ${
                                                                    sub.submitReason === 'tab_leave' || sub.submitReason === 'page_close'
                                                                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                                                }`}
                                                                title={sub.leaveWarningCount ? `Terdeteksi meninggalkan halaman ${sub.leaveWarningCount}×` : undefined}
                                                            >
                                                                {sub.submitReason === 'timeout'
                                                                    ? 'Auto: Waktu Habis'
                                                                    : sub.submitReason === 'schedule_end'
                                                                    ? 'Auto: Jam Tutup'
                                                                    : sub.submitReason === 'page_close'
                                                                    ? `Auto: Tutup Soal${sub.leaveWarningCount ? ` (${sub.leaveWarningCount}×)` : ''}`
                                                                    : `Auto: Pindah Tab${sub.leaveWarningCount ? ` (${sub.leaveWarningCount}×)` : ''}`}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="p-3 text-center font-mono">
                                                    {sub.autoScoreMax > 0 ? `${sub.autoScoreEarned}/${sub.autoScoreMax}` : '-'}
                                                </td>
                                                <td className="p-3 text-center font-mono">
                                                    {sub.essayScoreMax > 0 ? (
                                                        <span className={sub.gradingStatus === 'menunggu_koreksi' ? 'text-amber-700 font-bold' : ''}>
                                                            {sub.essayScoreEarned}/{sub.essayScoreMax}
                                                            {sub.gradingStatus === 'menunggu_koreksi' ? ' *' : ''}
                                                        </span>
                                                    ) : (
                                                        '-'
                                                    )}
                                                </td>
                                                <td className="p-3 text-center">
                                                    <span className="text-sm font-black text-slate-900">{sub.finalScore}</span>
                                                    {sub.gradingStatus === 'menunggu_koreksi' && (
                                                        <div className="text-[10px] text-amber-700 font-semibold">Menunggu koreksi</div>
                                                    )}
                                                </td>
                                                <td className="p-3 text-center">
                                                    <div className="inline-flex items-center gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => void handleTogglePassStatus(sub, 'lulus')}
                                                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${
                                                                sub.passStatus === 'lulus'
                                                                    ? 'bg-emerald-600 text-white border-emerald-700'
                                                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50'
                                                            }`}
                                                        >
                                                            Lulus
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => void handleTogglePassStatus(sub, 'tidak_lulus')}
                                                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${
                                                                sub.passStatus === 'tidak_lulus'
                                                                    ? 'bg-rose-600 text-white border-rose-700'
                                                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-rose-50'
                                                            }`}
                                                        >
                                                            Tidak
                                                        </button>
                                                    </div>
                                                </td>
                                                <td className="p-3 text-right">
                                                    <div className="inline-flex items-center gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenGrading(sub)}
                                                            className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-bold text-[11px]"
                                                            title="Koreksi jawaban & nilai isian"
                                                        >
                                                            Koreksi
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setPrintSubs([sub])}
                                                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-teal-50 text-slate-700 hover:text-teal-800 border border-slate-200"
                                                            title="Cetak lembar jawaban untuk koreksi manual"
                                                        >
                                                            <i className="bi bi-printer-fill text-[11px]"></i>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => openApplySingle(sub)}
                                                            className={`px-2 py-1 rounded-lg font-bold text-[11px] border ${
                                                                sub.appliedToPendaftarAt && sub.needsReapply
                                                                    ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border-amber-400'
                                                                    : sub.appliedToPendaftarAt
                                                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                                      : 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-700'
                                                            }`}
                                                            title={
                                                                sub.appliedToPendaftarAt && sub.needsReapply
                                                                    ? 'Nilai berubah sejak terakhir diterapkan — klik untuk menerapkan ulang ke Data Pendaftar'
                                                                    : 'Konfirmasi terapkan nilai/status ke Data Pendaftar'
                                                            }
                                                        >
                                                            {sub.appliedToPendaftarAt && sub.needsReapply
                                                                ? 'Terapkan Ulang'
                                                                : sub.appliedToPendaftarAt
                                                                  ? 'Diterapkan'
                                                                  : 'Terapkan'}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteSubmission(sub)}
                                                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50"
                                                            title="Hapus"
                                                        >
                                                            <i className="bi bi-trash"></i>
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        )}
                    </div>
                </div>
            )}

            {/* Modal Koreksi & Detail Jawaban */}
            {gradingSub && (() => {
                const tpl = getTemplateForSubmission(gradingSub);
                const liveEssay: Record<string, number> = {};
                Object.entries(gradingEssayScores).forEach(([k, v]) => {
                    if (v !== '' && Number.isFinite(Number(v))) {
                        const qObj = tpl?.questions.find((q) => q.id === k);
                        const maxPts = qObj ? Math.max(0, Number(qObj.points) || 0) : 100;
                        liveEssay[k] = Math.max(0, Math.min(maxPts, Number(v)));
                    }
                });
                const liveOverride = gradingOverride.trim() !== '' && Number.isFinite(Number(gradingOverride)) ? Math.max(0, Math.min(100, Number(gradingOverride))) : undefined;
                const liveGrade = gradeWrittenTestSubmission(tpl, gradingSub.answers, liveEssay, getPassingScore(gradingSub), liveOverride);
                return (
                    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3">
                        <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
                            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
                                <div>
                                    <h3 className="font-bold text-sm">Koreksi Jawaban: {gradingSub.namaLengkap}</h3>
                                    <p className="text-[11px] text-slate-300">{gradingSub.testName} • Skor Akhir Saat Ini: <strong className="text-amber-300">{liveGrade.finalScore}</strong></p>
                                </div>
                                <button type="button" onClick={() => setGradingSub(null)} className="text-slate-300 hover:text-white">
                                    <i className="bi bi-x-lg"></i>
                                </button>
                            </div>
                            <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
                                {!tpl ? (
                                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                                        <strong>Template soal asli tidak ditemukan</strong> (kemungkinan telah dihapus). Anda tetap dapat mengisi <em>Override Nilai Akhir</em> dan <em>Catatan Penguji</em> secara manual di bawah.
                                    </div>
                                ) : tpl.questions.length === 0 ? (
                                    <p className="text-slate-500">Data manual / tidak memiliki daftar soal.</p>
                                ) : (
                                    tpl.questions.map((q, idx) => {
                                        const bd = liveGrade.breakdown.find((b) => b.questionId === q.id);
                                        const ans = gradingSub.answers[q.id];
                                        const safeImg = sanitizeQuestionImageUrl(q.imageDataUrl);
                                        return (
                                            <div key={q.id} className="p-3.5 rounded-xl border border-slate-200 space-y-2 bg-slate-50/50">
                                                {q.section?.trim() && (
                                                    <div className="text-[10.5px] font-extrabold uppercase tracking-wide text-teal-800 border-b border-teal-100 pb-1">
                                                        {q.section.trim()}
                                                    </div>
                                                )}
                                                {q.stimulus?.trim() && (
                                                    <div className="p-2 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-700">
                                                        <FormattedQuestionText text={q.stimulus} />
                                                    </div>
                                                )}
                                                {safeImg && (
                                                    <figure className="text-center">
                                                        <img src={safeImg} alt={`Gambar soal ${idx + 1}`} className="max-h-48 mx-auto rounded border border-slate-200 object-contain" referrerPolicy="no-referrer" />
                                                        {q.imageCaption?.trim() && <figcaption className="text-[10px] text-slate-500 italic mt-0.5">{q.imageCaption.trim()}</figcaption>}
                                                    </figure>
                                                )}
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="min-w-0 flex-1">
                                                        <span className="font-bold text-slate-800">Soal {idx + 1}:</span>{' '}
                                                        <FormattedQuestionText
                                                            text={q.prompt}
                                                            className={`font-bold text-slate-800 mt-0.5 ${containsArabicText(q.prompt) ? 'text-[14px]' : ''}`}
                                                        />
                                                    </div>
                                                    <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-bold shrink-0">
                                                        {bd ? `${bd.earned}/${bd.max}` : `${q.points} poin`}
                                                    </span>
                                                </div>
                                                {q.type === 'multiple_select' && (() => {
                                                    const picked = parseMultipleSelectAnswerIndices(ans);
                                                    const opts = q.options || [];
                                                    const hasKey = hasValidMultipleSelectKey(q);
                                                    const keys = getNormalizedMultipleSelectKeys(q);
                                                    const pickedLabels = picked.map((i) => opts[i] ?? `#${i + 1}`);
                                                    const keyLabels = keys.map((i) => opts[i] ?? `#${i + 1}`);
                                                    return (
                                                        <div className="space-y-1.5">
                                                            <div>
                                                                Jawaban peserta (PG Kompleks):{' '}
                                                                <strong>{pickedLabels.length > 0 ? pickedLabels.join(' · ') : '(Kosong)'}</strong>
                                                            </div>
                                                            {!hasKey ? (
                                                                <>
                                                                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-semibold">
                                                                        Tanpa kunci jawaban — silakan beri nilai manual.
                                                                    </div>
                                                                    <label className="flex items-center gap-2 font-bold text-slate-700">
                                                                        Nilai Soal (0–{q.points}):
                                                                        <input
                                                                            type="number"
                                                                            min={0}
                                                                            max={q.points}
                                                                            value={gradingEssayScores[q.id] ?? ''}
                                                                            onChange={(e) => setGradingEssayScores((prev) => ({ ...prev, [q.id]: e.target.value }))}
                                                                            className="w-20 border border-amber-400 rounded-lg px-2 py-1 text-center font-bold bg-white"
                                                                        />
                                                                    </label>
                                                                </>
                                                            ) : (
                                                                <div className={bd?.isCorrect ? 'text-emerald-700 font-bold' : 'text-amber-800 font-bold'}>
                                                                    {bd?.isCorrect ? '✓ Semua tepat' : `Sebagian / Kurang tepat — Kunci: ${keyLabels.join(' · ')}`}
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })()}
                                                {q.type === 'true_false' && (() => {
                                                    const norm = typeof ans === 'string' ? ans.trim().toLowerCase() : '';
                                                    const pickedLabel =
                                                        norm === 'true' || norm === 'benar' || norm === '1' || norm === 'صحيح'
                                                            ? 'Benar'
                                                            : norm === 'false' || norm === 'salah' || norm === '0' || norm === 'خطأ'
                                                            ? 'Salah'
                                                            : '(Kosong)';
                                                    const hasKey = hasValidTrueFalseKey(q);
                                                    return (
                                                        <div className="space-y-1.5">
                                                            <div>
                                                                Jawaban peserta: <strong>{pickedLabel}</strong>
                                                            </div>
                                                            {!hasKey ? (
                                                                <>
                                                                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-semibold">
                                                                        Tanpa kunci jawaban — silakan beri nilai manual.
                                                                    </div>
                                                                    <label className="flex items-center gap-2 font-bold text-slate-700">
                                                                        Nilai Soal (0–{q.points}):
                                                                        <input
                                                                            type="number"
                                                                            min={0}
                                                                            max={q.points}
                                                                            value={gradingEssayScores[q.id] ?? ''}
                                                                            onChange={(e) => setGradingEssayScores((prev) => ({ ...prev, [q.id]: e.target.value }))}
                                                                            className="w-20 border border-amber-400 rounded-lg px-2 py-1 text-center font-bold bg-white"
                                                                        />
                                                                    </label>
                                                                </>
                                                            ) : (
                                                                <div className={bd?.isCorrect ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                                                                    {bd?.isCorrect ? '✓ Benar' : `✗ Salah — Kunci: ${q.trueFalseAnswer ? 'Benar' : 'Salah'}`}
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })()}
                                                {q.type === 'multiple_choice' && (() => {
                                                    const chosenLabel = typeof ans === 'string' && ans !== '' && q.options?.[Number(ans)] !== undefined ? q.options[Number(ans)] : '(Kosong)';
                                                    const hasKey = hasValidMultipleChoiceKey(q);
                                                    if (!hasKey) {
                                                        return (
                                                            <div className="space-y-2">
                                                                <div>
                                                                    Jawaban peserta:{' '}
                                                                    <strong dir="auto" className={containsArabicText(chosenLabel) ? 'font-serif text-[15px]' : ''}>
                                                                        <FormattedQuestionText text={chosenLabel} inline dir={getAutoTextDir(chosenLabel)} />
                                                                    </strong>
                                                                </div>
                                                                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-semibold">
                                                                    Tanpa kunci jawaban — silakan beri nilai manual.
                                                                </div>
                                                                <label className="flex items-center gap-2 font-bold text-slate-700">
                                                                    Nilai Soal (0–{q.points}):
                                                                    <input
                                                                        type="number"
                                                                        min={0}
                                                                        max={q.points}
                                                                        value={gradingEssayScores[q.id] ?? ''}
                                                                        onChange={(e) => setGradingEssayScores((prev) => ({ ...prev, [q.id]: e.target.value }))}
                                                                        className="w-20 border border-amber-400 rounded-lg px-2 py-1 text-center font-bold bg-white"
                                                                    />
                                                                </label>
                                                            </div>
                                                        );
                                                    }
                                                    const keyLabel = q.options?.[q.correctOptionIndex as number] || '-';
                                                    return (
                                                        <div className="space-y-1">
                                                            <div>
                                                                Jawaban peserta:{' '}
                                                                <strong dir="auto" className={containsArabicText(chosenLabel) ? 'font-serif text-[15px]' : ''}>
                                                                    <FormattedQuestionText text={chosenLabel} inline dir={getAutoTextDir(chosenLabel)} />
                                                                </strong>
                                                            </div>
                                                            <div className={bd?.isCorrect ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                                                                {bd?.isCorrect ? '✓ Benar' : (
                                                                    <>
                                                                        ✗ Salah — Kunci:{' '}
                                                                        <span dir="auto" className={containsArabicText(keyLabel) ? 'font-serif text-[15px]' : ''}>
                                                                            <FormattedQuestionText text={keyLabel} inline dir={getAutoTextDir(keyLabel)} />
                                                                        </span>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </div>
                                                    );
                                                })()}
                                                {q.type === 'matching' && (() => {
                                                    const validPairs = (q.matchingPairs || []).filter((p) => p.left.trim() && p.right.trim());
                                                    if (validPairs.length === 0) {
                                                        return (
                                                            <div className="space-y-2">
                                                                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-semibold">
                                                                    Pasangan kunci belum lengkap — silakan beri nilai manual.
                                                                </div>
                                                                <label className="flex items-center gap-2 font-bold text-slate-700">
                                                                    Nilai Soal (0–{q.points}):
                                                                    <input
                                                                        type="number"
                                                                        min={0}
                                                                        max={q.points}
                                                                        value={gradingEssayScores[q.id] ?? ''}
                                                                        onChange={(e) => setGradingEssayScores((prev) => ({ ...prev, [q.id]: e.target.value }))}
                                                                        className="w-20 border border-amber-400 rounded-lg px-2 py-1 text-center font-bold bg-white"
                                                                    />
                                                                </label>
                                                            </div>
                                                        );
                                                    }
                                                    return (
                                                        <div className="space-y-1">
                                                            {(q.matchingPairs || []).map((p) => {
                                                                const chosen = ans && typeof ans === 'object' ? (ans as Record<string, string>)[p.id] || '' : '';
                                                                const ok = chosen.trim().toLowerCase() === p.right.trim().toLowerCase();
                                                                return (
                                                                    <div key={p.id} className="flex flex-wrap items-center gap-2">
                                                                        <span dir="auto" className={`font-semibold ${containsArabicText(p.left) ? 'font-serif text-[15px]' : ''}`}>
                                                                            <FormattedQuestionText text={p.left} inline dir={getAutoTextDir(p.left)} />
                                                                        </span> →
                                                                        <span className={ok ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                                                                            <span dir="auto" className={containsArabicText(chosen) ? 'font-serif text-[15px]' : ''}>
                                                                                {chosen ? <FormattedQuestionText text={chosen} inline dir={getAutoTextDir(chosen)} /> : '(Kosong)'}
                                                                            </span>{' '}
                                                                            {ok ? '✓' : (
                                                                                <>
                                                                                    (Kunci: <span dir="auto" className={containsArabicText(p.right) ? 'font-serif text-[15px]' : ''}><FormattedQuestionText text={p.right} inline dir={getAutoTextDir(p.right)} /></span>)
                                                                                </>
                                                                            )}
                                                                        </span>
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    );
                                                })()}
                                                {q.type === 'essay' && (
                                                    <div className="space-y-2">
                                                        <div
                                                            dir={getAutoTextDir(typeof ans === 'string' ? ans : '')}
                                                            className={`p-2.5 bg-white border border-slate-200 rounded-lg whitespace-pre-wrap ${
                                                                containsArabicText(typeof ans === 'string' ? ans : '') ? 'font-serif text-[15px] leading-loose' : ''
                                                            } ${getAutoTextDir(typeof ans === 'string' ? ans : '') === 'rtl' ? 'text-right' : ''}`}
                                                        >
                                                            {typeof ans === 'string' && ans.trim() ? ans : '(Tidak dijawab)'}
                                                        </div>
                                                        {q.essayKeyNote && (
                                                            <div
                                                                dir={getAutoTextDir(q.essayKeyNote)}
                                                                className={`text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 ${
                                                                    containsArabicText(q.essayKeyNote) ? 'font-serif text-sm leading-loose' : ''
                                                                } ${getAutoTextDir(q.essayKeyNote) === 'rtl' ? 'text-right' : ''}`}
                                                            >
                                                                <strong dir="ltr" className="font-sans text-[11px]">Rubrik / Kunci:</strong>{' '}
                                                                <FormattedQuestionText text={q.essayKeyNote} dir={getAutoTextDir(q.essayKeyNote)} />
                                                            </div>
                                                        )}
                                                        <label className="flex items-center gap-2 font-bold text-slate-700">
                                                            Nilai Isian (0–{q.points}):
                                                            <input
                                                                type="number"
                                                                min={0}
                                                                max={q.points}
                                                                value={gradingEssayScores[q.id] ?? ''}
                                                                onChange={(e) => setGradingEssayScores((prev) => ({ ...prev, [q.id]: e.target.value }))}
                                                                className="w-20 border border-amber-400 rounded-lg px-2 py-1 text-center font-bold bg-white"
                                                            />
                                                        </label>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })
                                )}

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200">
                                    <div>
                                        <label className="block font-bold text-slate-700 mb-1">Override Nilai Akhir (Opsional, 0–100)</label>
                                        <input
                                            type="number"
                                            min={0}
                                            max={100}
                                            value={gradingOverride}
                                            onChange={(e) => setGradingOverride(e.target.value)}
                                            placeholder="Kosongkan untuk hitung otomatis"
                                            className="w-full border border-slate-300 rounded-xl px-3 py-2"
                                        />
                                    </div>
                                    <div>
                                        <label className="block font-bold text-slate-700 mb-1">Catatan Penguji</label>
                                        <input
                                            type="text"
                                            value={gradingNote}
                                            onChange={(e) => setGradingNote(e.target.value)}
                                            placeholder="Catatan singkat..."
                                            className="w-full border border-slate-300 rounded-xl px-3 py-2"
                                        />
                                    </div>
                                </div>
                            </div>
                            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                                <button
                                    type="button"
                                    onClick={() => setPrintSubs([gradingSub])}
                                    className="px-3.5 py-2 rounded-xl border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-900 text-xs font-bold flex items-center gap-1.5"
                                >
                                    <i className="bi bi-printer-fill"></i> Cetak Lembar Jawaban
                                </button>
                                <div className="flex items-center gap-2">
                                    <button type="button" onClick={() => setGradingSub(null)} className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700">Batal</button>
                                    <button type="button" onClick={() => void handleSaveGrading()} className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold">Simpan Koreksi</button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Modal Input Nilai Manual */}
            {isManualModalOpen && (
                <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3">
                    <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
                        <div className="px-5 py-3.5 bg-blue-700 text-white flex items-center justify-between">
                            <h3 className="font-bold text-sm">Input Nilai Tes Tertulis Manual</h3>
                            <button type="button" onClick={() => setIsManualModalOpen(false)} className="text-blue-100 hover:text-white"><i className="bi bi-x-lg"></i></button>
                        </div>
                        <div className="p-5 space-y-3 text-xs">
                            <div>
                                <label className="block font-bold text-slate-700 mb-1">Pilih dari Pendaftar (Opsional)</label>
                                <select
                                    value={manualForm.pendaftarId}
                                    onChange={(e) => {
                                        const pid = e.target.value;
                                        const p = yearPendaftarList.find((item) => String(item.id) === pid);
                                        setManualForm((prev) => ({
                                            ...prev,
                                            pendaftarId: pid,
                                            namaLengkap: p?.namaLengkap || prev.namaLengkap,
                                            nomorRegistrasi: p?.nomorRegistrasi || prev.nomorRegistrasi,
                                            tanggalLahir: p?.tanggalLahir ? String(p.tanggalLahir).slice(0, 10) : prev.tanggalLahir,
                                            noHp: p?.telepon || p?.nomorHpWali || prev.noHp,
                                        }));
                                    }}
                                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white"
                                >
                                    <option value="">-- Pilih Pendaftar TA {currentYear} atau Isi Manual --</option>
                                    {yearPendaftarList.map((p) => (
                                        <option key={p.id} value={p.id}>{p.namaLengkap} ({p.nomorRegistrasi || 'Tanpa No. Reg'} • Gel. {resolvePendaftarGelombang(p, config.activeGelombang || 1)})</option>
                                    ))}
                                </select>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block font-bold text-slate-700 mb-1">Nama Lengkap *</label>
                                    <input type="text" value={manualForm.namaLengkap} onChange={(e) => setManualForm((p) => ({ ...p, namaLengkap: e.target.value }))} className="w-full border border-slate-300 rounded-xl px-3 py-2" />
                                </div>
                                <div>
                                    <label className="block font-bold text-slate-700 mb-1">No. Registrasi</label>
                                    <input type="text" value={manualForm.nomorRegistrasi} onChange={(e) => setManualForm((p) => ({ ...p, nomorRegistrasi: e.target.value }))} className="w-full border border-slate-300 rounded-xl px-3 py-2" />
                                </div>
                                <div>
                                    <label className="block font-bold text-slate-700 mb-1">Tanggal Lahir</label>
                                    <DateInput value={manualForm.tanggalLahir} onChange={(e) => setManualForm((p) => ({ ...p, tanggalLahir: e.target.value }))} className="w-full border border-slate-300 rounded-xl px-3 py-2" />
                                </div>
                                <div>
                                    <label className="block font-bold text-slate-700 mb-1">Nilai Akhir (0–100) *</label>
                                    <input type="number" min={0} max={100} value={manualForm.score} onChange={(e) => setManualForm((p) => ({ ...p, score: e.target.value }))} className="w-full border border-blue-400 rounded-xl px-3 py-2 font-bold" />
                                </div>
                            </div>
                            <div>
                                <label className="block font-bold text-slate-700 mb-1">Template Tes</label>
                                <select value={manualForm.testId} onChange={(e) => setManualForm((p) => ({ ...p, testId: e.target.value }))} className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white">
                                    {writtenConfig.templates.map((t) => (
                                        <option key={t.id} value={t.id}>
                                            {t.name}{t.gelombang ? ` [Gel. ${t.gelombang}]` : ''}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className="block font-bold text-slate-700 mb-1">Catatan</label>
                                <input type="text" value={manualForm.catatan} onChange={(e) => setManualForm((p) => ({ ...p, catatan: e.target.value }))} className="w-full border border-slate-300 rounded-xl px-3 py-2" placeholder="Opsional..." />
                            </div>
                        </div>
                        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
                            <button type="button" onClick={() => setIsManualModalOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold">Batal</button>
                            <button type="button" onClick={() => void handleSaveManualEntry()} className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold">Simpan Nilai</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Import WA / .txt */}
            {isImportModalOpen && (
                <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3">
                    <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
                        <div className="px-5 py-3.5 bg-emerald-700 text-white flex items-center justify-between">
                            <h3 className="font-bold text-sm">Import Jawaban Tes dari WA / File .txt</h3>
                            <button type="button" onClick={() => setIsImportModalOpen(false)} className="text-emerald-100 hover:text-white"><i className="bi bi-x-lg"></i></button>
                        </div>
                        <div className="p-5 space-y-3 text-xs">
                            <p className="text-slate-600">Tempel isi pesan WhatsApp atau isi file cadangan <code>.txt</code> yang memuat blok <code>PSB_TEST_START ... PSB_TEST_END</code>.</p>
                            <textarea rows={6} value={importText} onChange={(e) => setImportText(e.target.value)} className="w-full border border-slate-300 rounded-xl p-3 font-mono text-[11px]" placeholder="PSB_TEST_START ..." />
                        </div>
                        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
                            <button type="button" onClick={() => setIsImportModalOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold">Batal</button>
                            <button type="button" onClick={() => void handleImportWaText()} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Proses Import</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Confirmation Modal: Terapkan ke Data Pendaftar */}
            {applyTarget && (
                <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3">
                    <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
                        <div className="px-5 py-3.5 bg-indigo-700 text-white flex items-center justify-between">
                            <h3 className="font-bold text-sm">Konfirmasi Terapkan ke Data Pendaftar</h3>
                            <button type="button" onClick={() => setApplyTarget(null)} className="text-indigo-100 hover:text-white"><i className="bi bi-x-lg"></i></button>
                        </div>
                        <div className="p-5 space-y-3 text-xs">
                            <p className="text-slate-700">
                                Akan memperbarui <strong>{applyTarget.submissions.length} peserta</strong> ke Data Pendaftar PSB berdasarkan pencocokan No. Registrasi / fallback Nama + Tanggal Lahir / WA.
                            </p>
                            {(() => {
                                const pendingCount = applyTarget.submissions.filter((s) => s.gradingStatus === 'menunggu_koreksi').length;
                                const matchedAcceptedCount = applyTarget.submissions.filter((s) => {
                                    const m = (s.matchedPendaftarId ? yearPendaftarList.find((p) => p.id === s.matchedPendaftarId) : null)
                                        || matchWrittenTestToPendaftar(s, yearPendaftarList, currentYear).pendaftar;
                                    return m?.status === 'Diterima';
                                }).length;
                                const unmatchedCount = applyTarget.submissions.filter((s) => {
                                    const m = (s.matchedPendaftarId ? yearPendaftarList.find((p) => p.id === s.matchedPendaftarId) : null)
                                        || matchWrittenTestToPendaftar(s, yearPendaftarList, currentYear).pendaftar;
                                    return !m;
                                }).length;
                                return (pendingCount > 0 || unmatchedCount > 0 || matchedAcceptedCount > 0) ? (
                                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1 text-[11px]">
                                        {pendingCount > 0 && (
                                            <div><i className="bi bi-exclamation-triangle-fill mr-1 text-amber-600"></i><strong>{pendingCount} peserta</strong> masih memiliki soal isian yang belum dikoreksi (nilai sementara hanya dari PG/Menjodohkan).</div>
                                        )}
                                        {unmatchedCount > 0 && (
                                            <div><i className="bi bi-person-x-fill mr-1 text-rose-600"></i><strong>{unmatchedCount} peserta</strong> belum cocok dengan data pendaftar TA {currentYear} dan akan dilewati.</div>
                                        )}
                                        {matchedAcceptedCount > 0 && applyTarget.updateStatus !== 'keep' && applyTarget.updateStatus !== 'Diterima' && (
                                            <div><i className="bi bi-shield-lock-fill mr-1 text-emerald-700"></i><strong>{matchedAcceptedCount} peserta</strong> sudah berstatus <strong>Diterima</strong>; nilainya tetap diperbarui, namun statusnya akan dipertahankan.</div>
                                        )}
                                    </div>
                                ) : null;
                            })()}
                            <div>
                                <label className="block font-bold text-slate-700 mb-1">Masukkan Nilai Akhir ke Kolom</label>
                                <select
                                    value={applyTarget.scoreField}
                                    onChange={(e) => setApplyTarget((prev) => prev ? { ...prev, scoreField: e.target.value as PsbNilaiUjianScoreKey } : null)}
                                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white"
                                >
                                    {Object.entries(SCORE_SLOT_LABELS).map(([k, lbl]) => (
                                        <option key={k} value={k}>{lbl}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className="block font-bold text-slate-700 mb-1">Perbarui Status Pendaftar</label>
                                <select
                                    value={applyTarget.updateStatus}
                                    onChange={(e) => setApplyTarget((prev) => prev ? { ...prev, updateStatus: e.target.value as any } : null)}
                                    className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white"
                                >
                                    <option value="keep">Biarkan Status Saat Ini</option>
                                    <option value="auto">Otomatis (Lulus → Diterima, Tidak → Ditolak)</option>
                                    <option value="Diterima">Set ke Diterima</option>
                                    <option value="Cadangan">Set ke Cadangan</option>
                                    <option value="Ditolak">Set ke Ditolak</option>
                                    <option value="Ujian Masuk">Set ke Ujian Masuk</option>
                                </select>
                            </div>
                        </div>
                        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
                            <button type="button" onClick={() => setApplyTarget(null)} className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold">Batal</button>
                            <button type="button" onClick={() => void handleConfirmApply()} disabled={isApplying} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-60">
                                {isApplying ? 'Menerapkan...' : 'Ya, Terapkan Sekarang'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {printSubs && printSubs.length > 0 && (
                <PsbWrittenTestSubmissionPrintModal
                    isOpen={true}
                    onClose={() => setPrintSubs(null)}
                    submissions={printSubs}
                    templates={writtenConfig.templates}
                    settings={settings}
                    currentYear={currentYear}
                    passingScoreDefault={writtenConfig.passingScoreDefault ?? 70}
                />
            )}
        </div>
    );
};
