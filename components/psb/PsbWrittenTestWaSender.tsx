import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Pendaftar,
    PondokSettings,
    PsbWrittenTestTemplate,
    PsbWrittenTestWaMode,
    PsbWrittenTestWaSettings,
} from '../../types';
import { DateInput } from '../common/DateInput';
import {
    getPsbRegistrationNumber,
    matchesPsbTahunAjaran,
    openWhatsappChat,
    resolvePendaftarGelombang,
} from './utils/psbUtils';
import {
    DEFAULT_PSB_TEST_WA_OFFLINE_TEMPLATE,
    DEFAULT_PSB_TEST_WA_ONLINE_TEMPLATE,
    PSB_TEST_WA_PLACEHOLDERS,
    buildWrittenTestWaVars,
    formatIsoDateToDmy,
    getPendaftarDisplayPhone,
    getPendaftarWaPhone,
    getWrittenTestOnlineLink,
    getWrittenTestWaLogKey,
    getWrittenTestWaMissingWarnings,
    getWrittenTestWaSentLog,
    renderWrittenTestWaMessage,
    resolveWrittenTestTemplateForPendaftar,
} from './utils/psbWrittenTestUtils';

interface PsbWrittenTestWaSenderProps {
    pendaftarList: Pendaftar[];
    currentYear?: string;
    templates: PsbWrittenTestTemplate[];
    activeTemplateId: string;
    settings: PondokSettings;
    waSettings?: PsbWrittenTestWaSettings;
    onSaveWaSettings: (next: PsbWrittenTestWaSettings) => Promise<void>;
    showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

function formatSentAtShort(iso?: string): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

export const PsbWrittenTestWaSender: React.FC<PsbWrittenTestWaSenderProps> = ({
    pendaftarList,
    currentYear,
    templates,
    activeTemplateId,
    settings,
    waSettings,
    onSaveWaSettings,
    showToast,
}) => {
    const initialMode: PsbWrittenTestWaMode = waSettings?.mode === 'offline' ? 'offline' : 'online';
    const [mode, setMode] = useState<PsbWrittenTestWaMode>(initialMode);
    const [autoMatchByJenjang, setAutoMatchByJenjang] = useState<boolean>(
        waSettings?.autoMatchByJenjang !== false
    );
    const [selectedTestId, setSelectedTestId] = useState<string>(
        waSettings?.selectedTestId || activeTemplateId || templates[0]?.id || ''
    );
    const [onlineLinksByTestId, setOnlineLinksByTestId] = useState<Record<string, string>>(() => {
        const existingMap = waSettings?.onlineLinksByTestId;
        if (existingMap && Object.keys(existingMap).length > 0) {
            return { ...existingMap };
        }
        // Migrate legacy single link cleanly into its original selectedTestId (or active template)
        const legacy = (waSettings?.onlineLink || '').trim();
        if (legacy) {
            const targetId = waSettings?.selectedTestId || activeTemplateId || templates[0]?.id;
            if (targetId) return { [targetId]: legacy };
        }
        return {};
    });
    const [onlineTemplate, setOnlineTemplate] = useState<string>(
        waSettings?.onlineMessageTemplate?.trim()
            ? waSettings.onlineMessageTemplate
            : DEFAULT_PSB_TEST_WA_ONLINE_TEMPLATE
    );
    const [offlineDate, setOfflineDate] = useState<string>(waSettings?.offlineDate || '');
    const [offlineTime, setOfflineTime] = useState<string>(waSettings?.offlineTime || '08:00');
    const [offlineLocation, setOfflineLocation] = useState<string>(waSettings?.offlineLocation || '');
    const [offlineNotes, setOfflineNotes] = useState<string>(waSettings?.offlineNotes || '');
    const [offlineTemplate, setOfflineTemplate] = useState<string>(
        waSettings?.offlineMessageTemplate?.trim()
            ? waSettings.offlineMessageTemplate
            : DEFAULT_PSB_TEST_WA_OFFLINE_TEMPLATE
    );
    const [sentLogs, setSentLogs] = useState<NonNullable<PsbWrittenTestWaSettings['sentLogs']>>(
        waSettings?.sentLogs || {}
    );
    const sentLogsRef = useRef<NonNullable<PsbWrittenTestWaSettings['sentLogs']>>(waSettings?.sentLogs || {});
    const waSettingsRef = useRef<PsbWrittenTestWaSettings | undefined>(waSettings);
    const pendingLogOpsRef = useRef(0);
    const logSaveChainRef = useRef<Promise<void>>(Promise.resolve());
    const [isSaving, setIsSaving] = useState(false);
    const [isTemplateOpen, setIsTemplateOpen] = useState(true);

    // Sync refs & sentLogs gracefully when parent config updates (without clobbering in-flight local updates)
    useEffect(() => {
        waSettingsRef.current = waSettings;
    }, [waSettings]);

    useEffect(() => {
        if (waSettings?.sentLogs && pendingLogOpsRef.current === 0) {
            sentLogsRef.current = waSettings.sentLogs;
            setSentLogs(waSettings.sentLogs);
        }
    }, [waSettings?.sentLogs]);

    useEffect(() => {
        if (!selectedTestId && templates.length > 0) {
            setSelectedTestId(activeTemplateId || templates[0].id);
        } else if (selectedTestId && templates.length > 0 && !templates.some((t) => t.id === selectedTestId)) {
            setSelectedTestId(activeTemplateId || templates[0].id);
        }
    }, [templates, activeTemplateId, selectedTestId]);

    // Filters
    const [searchQuery, setSearchQuery] = useState('');
    const [filterJenjangId, setFilterJenjangId] = useState<string>('all');
    const [filterGelombang, setFilterGelombang] = useState<string>('all');
    const [filterSendStatus, setFilterSendStatus] = useState<'all' | 'unsent' | 'sent'>('all');
    const [filterApplicantStatus, setFilterApplicantStatus] = useState<'active' | 'ujian' | 'all'>('active');

    // Preview/Edit Modal per participant
    const [previewPendaftarId, setPreviewPendaftarId] = useState<number | null>(null);
    const [previewTestIdOverride, setPreviewTestIdOverride] = useState<string>('');
    const [previewText, setPreviewText] = useState<string>('');
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);

    const normalizedLinksMap = useMemo(() => {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(onlineLinksByTestId)) {
            clean[k] = String(v || '').trim();
        }
        return clean;
    }, [onlineLinksByTestId]);

    const draftWaSettings: PsbWrittenTestWaSettings = useMemo(
        () => ({
            mode,
            autoMatchByJenjang,
            selectedTestId,
            onlineLink: normalizedLinksMap[selectedTestId] || '',
            onlineLinksByTestId: normalizedLinksMap,
            onlineMessageTemplate: onlineTemplate,
            offlineDate,
            offlineTime,
            offlineLocation,
            offlineNotes,
            offlineMessageTemplate: offlineTemplate,
            sentLogs,
        }),
        [
            mode,
            autoMatchByJenjang,
            selectedTestId,
            normalizedLinksMap,
            onlineTemplate,
            offlineDate,
            offlineTime,
            offlineLocation,
            offlineNotes,
            offlineTemplate,
            sentLogs,
        ]
    );

    const activeMessageTemplate = mode === 'online' ? onlineTemplate : offlineTemplate;
    const setActiveMessageTemplate = (val: string) => {
        if (mode === 'online') setOnlineTemplate(val);
        else setOfflineTemplate(val);
    };

    const getJenjangName = (id?: number) =>
        id != null ? settings.jenjang.find((j) => j.id === id)?.nama || '-' : 'Semua Jenjang';

    const scopedPendaftarList = useMemo(() => {
        if (!currentYear) return pendaftarList;
        return pendaftarList.filter((p) => matchesPsbTahunAjaran(p, currentYear, currentYear));
    }, [pendaftarList, currentYear]);

    const availableGelombang = useMemo(() => {
        const set = new Set<number>();
        templates.forEach((t) => {
            if (t.gelombang && t.gelombang >= 1) set.add(Math.floor(t.gelombang));
        });
        scopedPendaftarList.forEach((p) => {
            set.add(resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1));
        });
        return Array.from(set).sort((a, b) => a - b);
    }, [scopedPendaftarList, templates, settings.psbConfig?.activeGelombang]);

    const resolvedRows = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const activeWave = settings.psbConfig?.activeGelombang || 1;
        return scopedPendaftarList
            .map((p) => {
                const matchInfo = resolveWrittenTestTemplateForPendaftar(p, templates, draftWaSettings, undefined, activeWave);
                const log = getWrittenTestWaSentLog(sentLogs, p.id, matchInfo.template?.id);
                const warnings = getWrittenTestWaMissingWarnings(p, mode, draftWaSettings, matchInfo);
                return { p, matchInfo, log, warnings };
            })
            .filter(({ p, log }) => {
                if (filterApplicantStatus === 'active' && p.status === 'Ditolak') return false;
                if (filterApplicantStatus === 'ujian' && p.status !== 'Ujian Masuk') return false;
                if (filterJenjangId !== 'all' && String(p.jenjangId) !== filterJenjangId) return false;
                if (filterGelombang !== 'all') {
                    const pWave = resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1);
                    if (String(pWave) !== filterGelombang) return false;
                }
                if (filterSendStatus === 'sent' && !log) return false;
                if (filterSendStatus === 'unsent' && Boolean(log)) return false;
                if (q) {
                    const jenjangName = settings.jenjang.find((j) => j.id === p.jenjangId)?.nama || '';
                    const noReg = p.nomorRegistrasi || getPsbRegistrationNumber(p, jenjangName);
                    const phone = getPendaftarDisplayPhone(p);
                    const hay = `${p.namaLengkap || ''} ${noReg} ${phone} ${jenjangName}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                }
                return true;
            })
            .sort((a, b) =>
                (a.p.namaLengkap || '').toLowerCase().localeCompare((b.p.namaLengkap || '').toLowerCase(), 'id')
            );
    }, [
        scopedPendaftarList,
        templates,
        draftWaSettings,
        sentLogs,
        mode,
        filterApplicantStatus,
        filterJenjangId,
        filterGelombang,
        filterSendStatus,
        searchQuery,
        settings.jenjang,
        settings.psbConfig?.activeGelombang,
    ]);

    const stats = useMemo(() => {
        let sent = 0;
        let incomplete = 0;
        for (const row of resolvedRows) {
            if (row.log) sent++;
            if (row.warnings.length > 0) incomplete++;
        }
        return {
            total: resolvedRows.length,
            sent,
            unsent: resolvedRows.length - sent,
            incomplete,
        };
    }, [resolvedRows]);

    const filledLinksCount = useMemo(
        () => templates.filter((t) => Boolean(getWrittenTestOnlineLink(draftWaSettings, t.id))).length,
        [templates, draftWaSettings]
    );

    const buildMessageFor = (p: Pendaftar, overrideTestId?: string): string => {
        const matchInfo = resolveWrittenTestTemplateForPendaftar(
            p,
            templates,
            draftWaSettings,
            overrideTestId,
            settings.psbConfig?.activeGelombang || 1
        );
        const vars = buildWrittenTestWaVars(p, settings, matchInfo.template, draftWaSettings);
        return renderWrittenTestWaMessage(activeMessageTemplate, vars);
    };

    const persistSettings = async (
        overrideLogs?: NonNullable<PsbWrittenTestWaSettings['sentLogs']>,
        silent?: boolean
    ) => {
        const next: PsbWrittenTestWaSettings = {
            ...draftWaSettings,
            sentLogs: overrideLogs ?? sentLogsRef.current,
        };
        setIsSaving(true);
        try {
            await onSaveWaSettings(next);
            if (!silent) showToast('Pengaturan, link per paket, dan template WA berhasil disimpan.', 'success');
        } catch (err) {
            console.error(err);
            showToast('Gagal menyimpan pengaturan undangan WA.', 'error');
        } finally {
            setIsSaving(false);
        }
    };

    const persistSentLogsOnly = async () => {
        pendingLogOpsRef.current += 1;
        const run = logSaveChainRef.current.then(async () => {
            const latestSettings = waSettingsRef.current;
            const base: PsbWrittenTestWaSettings = latestSettings
                ? { ...latestSettings }
                : {
                      mode: initialMode,
                      autoMatchByJenjang: true,
                      selectedTestId: activeTemplateId || templates[0]?.id || '',
                      onlineLink: '',
                      onlineLinksByTestId: {},
                      onlineMessageTemplate: DEFAULT_PSB_TEST_WA_ONLINE_TEMPLATE,
                      offlineDate: '',
                      offlineTime: '08:00',
                      offlineLocation: '',
                      offlineNotes: '',
                      offlineMessageTemplate: DEFAULT_PSB_TEST_WA_OFFLINE_TEMPLATE,
                  };
            try {
                await onSaveWaSettings({
                    ...base,
                    sentLogs: { ...sentLogsRef.current },
                });
            } catch (err) {
                console.error(err);
                showToast('Gagal menyimpan riwayat status kirim WA.', 'error');
            } finally {
                pendingLogOpsRef.current = Math.max(0, pendingLogOpsRef.current - 1);
            }
        });
        logSaveChainRef.current = run;
        await run;
    };

    const handleSetTemplateLink = (testId: string, value: string) => {
        setOnlineLinksByTestId((prev) => ({
            ...prev,
            [testId]: value,
        }));
    };

    const handleResetTemplate = () => {
        if (mode === 'online') {
            setOnlineTemplate(DEFAULT_PSB_TEST_WA_ONLINE_TEMPLATE);
            showToast('Template Online dikembalikan ke bawaan. Klik Simpan Default untuk menyimpan permanen.', 'info');
        } else {
            setOfflineTemplate(DEFAULT_PSB_TEST_WA_OFFLINE_TEMPLATE);
            showToast('Template Luring dikembalikan ke bawaan. Klik Simpan Default untuk menyimpan permanen.', 'info');
        }
    };

    const handleInsertPlaceholder = (key: string) => {
        const token = `{${key}}`;
        const el = textareaRef.current;
        const current = activeMessageTemplate;
        if (!el) {
            setActiveMessageTemplate(current + token);
            return;
        }
        const start = el.selectionStart ?? current.length;
        const end = el.selectionEnd ?? current.length;
        const nextVal = current.slice(0, start) + token + current.slice(end);
        setActiveMessageTemplate(nextVal);
        setTimeout(() => {
            el.focus();
            el.setSelectionRange(start + token.length, start + token.length);
        }, 0);
    };

    const handleCopyText = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            showToast('Pesan undangan disalin ke clipboard.', 'success');
        } catch {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            showToast(ok ? 'Pesan undangan disalin ke clipboard.' : 'Gagal menyalin pesan.', ok ? 'success' : 'error');
        }
    };

    const markSent = async (p: Pendaftar, cleanedPhone: string, testId?: string) => {
        const logKey = getWrittenTestWaLogKey(p.id, testId);
        const nextLogs: NonNullable<PsbWrittenTestWaSettings['sentLogs']> = {
            ...sentLogsRef.current,
            [logKey]: {
                mode,
                sentAt: new Date().toISOString(),
                testId,
                phone: cleanedPhone,
            },
        };
        sentLogsRef.current = nextLogs;
        setSentLogs(nextLogs);
        await persistSentLogsOnly();
    };

    const handleClearSentMark = async (p: Pendaftar, testId?: string) => {
        const nextLogs = { ...sentLogsRef.current };
        delete nextLogs[getWrittenTestWaLogKey(p.id, testId)];
        // Also clear legacy key if it matched this testId (or had no testId)
        const legacy = nextLogs[String(p.id)];
        if (legacy && (!testId || !legacy.testId || legacy.testId === testId)) {
            delete nextLogs[String(p.id)];
        }
        sentLogsRef.current = nextLogs;
        setSentLogs(nextLogs);
        await persistSentLogsOnly();
        showToast(`Status kirim WA ${p.namaLengkap} direset.`, 'info');
    };

    const openPreviewModal = (p: Pendaftar) => {
        const matchInfo = resolveWrittenTestTemplateForPendaftar(
            p,
            templates,
            draftWaSettings,
            undefined,
            settings.psbConfig?.activeGelombang || 1
        );
        const initialTestId = matchInfo.template?.id || '';
        setPreviewPendaftarId(p.id);
        setPreviewTestIdOverride(initialTestId);
        setPreviewText(buildMessageFor(p, initialTestId || undefined));
    };

    const handleChangePreviewTest = (p: Pendaftar, nextTestId: string) => {
        setPreviewTestIdOverride(nextTestId);
        setPreviewText(buildMessageFor(p, nextTestId || undefined));
    };

    const sendToPendaftar = async (
        p: Pendaftar,
        message: string,
        testId?: string,
        advanceNext?: boolean
    ) => {
        const cleanedPhone = getPendaftarWaPhone(p);
        if (!cleanedPhone) {
            showToast(`No. WA wali untuk ${p.namaLengkap} kosong atau tidak valid.`, 'error');
            return;
        }
        const resolvedLink = getWrittenTestOnlineLink(draftWaSettings, testId);
        if (mode === 'online' && !resolvedLink) {
            const tplName = templates.find((t) => t.id === testId)?.name || 'paket soal ini';
            showToast(`Link tes online untuk "${tplName}" belum diisi.`, 'error');
            return;
        }
        const ok = openWhatsappChat(cleanedPhone, message);
        if (!ok) {
            showToast('Gagal membuka tautan WhatsApp.', 'error');
            return;
        }
        await markSent(p, cleanedPhone, testId);
        showToast(`WhatsApp dibuka untuk ${p.namaLengkap}. Status ditandai Sudah Dikirim.`, 'success');

        if (advanceNext) {
            const currentIdx = resolvedRows.findIndex((r) => r.p.id === p.id);
            const nextUnsent = resolvedRows
                .slice(currentIdx + 1)
                .find((r) => r.p.id !== p.id && !r.log);
            const fallbackNext = resolvedRows.find((r) => r.p.id !== p.id && !r.log);
            const target = nextUnsent || fallbackNext;
            if (target) {
                const nextTplId = target.matchInfo.template?.id || '';
                setPreviewPendaftarId(target.p.id);
                setPreviewTestIdOverride(nextTplId);
                setPreviewText(buildMessageFor(target.p, nextTplId || undefined));
            } else {
                setPreviewPendaftarId(null);
                showToast('Semua peserta pada daftar filter sudah ditandai terkirim.', 'info');
            }
        }
    };

    const previewPendaftar = useMemo(
        () => (previewPendaftarId != null ? pendaftarList.find((p) => p.id === previewPendaftarId) || null : null),
        [previewPendaftarId, pendaftarList]
    );

    const previewMatchInfo = useMemo(
        () =>
            previewPendaftar
                ? resolveWrittenTestTemplateForPendaftar(
                      previewPendaftar,
                      templates,
                      draftWaSettings,
                      previewTestIdOverride || undefined,
                      settings.psbConfig?.activeGelombang || 1
                  )
                : undefined,
        [previewPendaftar, templates, draftWaSettings, previewTestIdOverride, settings.psbConfig?.activeGelombang]
    );

    const previewWarnings = useMemo(
        () =>
            previewPendaftar
                ? getWrittenTestWaMissingWarnings(previewPendaftar, mode, draftWaSettings, previewMatchInfo)
                : [],
        [previewPendaftar, mode, draftWaSettings, previewMatchInfo]
    );

    return (
        <div className="space-y-4">
            {/* Configuration Card */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                        <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                            <i className="bi bi-whatsapp text-emerald-600 text-base"></i>
                            Pengaturan Pesan Undangan Tes PSB
                        </h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                            Otomatis isi biodata peserta &amp; cocokkan link tes per jenjang/gelombang.
                        </p>
                    </div>
                    <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200 self-start sm:self-auto">
                        <button
                            type="button"
                            onClick={() => setMode('online')}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                                mode === 'online'
                                    ? 'bg-emerald-600 text-white shadow-2xs'
                                    : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                            <i className="bi bi-globe2"></i> Tes Online (Link)
                        </button>
                        <button
                            type="button"
                            onClick={() => setMode('offline')}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                                mode === 'offline'
                                    ? 'bg-teal-700 text-white shadow-2xs'
                                    : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                            <i className="bi bi-building-check"></i> Tes Luring (Datang)
                        </button>
                    </div>
                </div>

                {/* Mode-specific fields */}
                {mode === 'online' ? (
                    <div className="space-y-3 bg-emerald-50/60 border border-emerald-200 rounded-xl p-3.5">
                        {/* Matching mode & fallback selector */}
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-emerald-200/80">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-bold text-emerald-950 uppercase tracking-wide">
                                    Pemilihan Paket:
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setAutoMatchByJenjang(true)}
                                    className={`px-3 py-1 rounded-lg text-[11px] font-bold border transition ${
                                        autoMatchByJenjang
                                            ? 'bg-emerald-600 text-white border-emerald-600'
                                            : 'bg-white text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                                    }`}
                                >
                                    <i className="bi bi-magic mr-1"></i> Otomatis sesuai Jenjang &amp; Gelombang
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setAutoMatchByJenjang(false)}
                                    className={`px-3 py-1 rounded-lg text-[11px] font-bold border transition ${
                                        !autoMatchByJenjang
                                            ? 'bg-amber-600 text-white border-amber-600'
                                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                                    }`}
                                >
                                    <i className="bi bi-pin-angle mr-1"></i> Paksa 1 Paket Soal
                                </button>
                            </div>
                            <div className="flex items-center gap-2">
                                <label className="text-[11px] font-semibold text-emerald-950 whitespace-nowrap">
                                    {autoMatchByJenjang ? 'Paket Cadangan:' : 'Paket Aktif:'}
                                </label>
                                <select
                                    value={selectedTestId}
                                    onChange={(e) => setSelectedTestId(e.target.value)}
                                    className="bg-white border border-emerald-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                                >
                                    {templates.map((t) => (
                                        <option key={t.id} value={t.id}>
                                            {t.name} ({getJenjangName(t.targetJenjangId)}{t.gelombang ? ` • Gel. ${t.gelombang}` : ''})
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {/* Per-template online links */}
                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="text-[11px] font-bold text-emerald-950 uppercase tracking-wide">
                                    Link Tes Online per Paket Soal ({filledLinksCount}/{templates.length} terisi)
                                </span>
                                <span className="text-[10px] text-emerald-800">
                                    Tiap jenjang memakai linknya sendiri — anti salah kirim.
                                </span>
                            </div>
                            <div className="grid grid-cols-1 gap-2">
                                {templates.map((t) => {
                                    const val = getWrittenTestOnlineLink(draftWaSettings, t.id);
                                    const hasWindow = Boolean(
                                        t.activeWindowEnabled &&
                                            /^\d{4}-\d{2}-\d{2}$/.test(String(t.activeStartDate || '').trim()) &&
                                            /^\d{4}-\d{2}-\d{2}$/.test(String(t.activeEndDate || '').trim())
                                    );
                                    return (
                                        <div
                                            key={t.id}
                                            className="bg-white border border-emerald-200 rounded-xl p-2.5 flex flex-col lg:flex-row lg:items-center gap-2.5"
                                        >
                                            <div className="lg:w-72 shrink-0 space-y-1">
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    <span className="text-xs font-bold text-slate-900">{t.name}</span>
                                                    <span className="px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-800 text-[10px] font-bold">
                                                        {getJenjangName(t.targetJenjangId)}
                                                    </span>
                                                    {t.gelombang && t.gelombang >= 1 && (
                                                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-bold">
                                                            Gel. {Math.floor(t.gelombang)}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex flex-wrap gap-1 text-[10px]">
                                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                                                        {(t.durationMinutes || 0) > 0
                                                            ? `${t.durationMinutes} mnt`
                                                            : 'Tanpa timer'}
                                                    </span>
                                                    {hasWindow && (
                                                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                                                            {formatIsoDateToDmy(t.activeStartDate)} {t.activeStartTime || '09:00'}–{t.activeEndTime || '13:00'}
                                                        </span>
                                                    )}
                                                    {t.antiLeaveEnabled && (
                                                        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                                                            Toleransi {t.antiLeaveMaxWarnings ?? 1}×
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="flex-1 flex items-center gap-1.5">
                                                <span
                                                    className={`w-2 h-2 rounded-full shrink-0 ${
                                                        val ? 'bg-emerald-500' : 'bg-amber-400'
                                                    }`}
                                                    title={val ? 'Link sudah diisi' : 'Link belum diisi'}
                                                ></span>
                                                <input
                                                    type="url"
                                                    value={onlineLinksByTestId[t.id] ?? val}
                                                    onChange={(e) => handleSetTemplateLink(t.id, e.target.value)}
                                                    placeholder={`Tempel link tes online untuk ${t.name}...`}
                                                    className="flex-1 bg-slate-50 border border-slate-300 focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 outline-none"
                                                />
                                                {val && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleSetTemplateLink(t.id, '')}
                                                        className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-rose-600 text-xs"
                                                        title="Kosongkan link paket ini"
                                                    >
                                                        <i className="bi bi-x-lg"></i>
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 bg-teal-50/60 border border-teal-200 rounded-xl p-3.5">
                        <div className="lg:col-span-3 space-y-1">
                            <label className="block text-[11px] font-bold text-teal-950 uppercase tracking-wide">
                                Tanggal Tes Luring
                            </label>
                            <DateInput
                                value={offlineDate}
                                onChange={(e) => setOfflineDate(e.target.value)}
                                className="w-full bg-white border border-teal-300 rounded-lg px-3 py-2 text-xs text-slate-900"
                            />
                        </div>
                        <div className="lg:col-span-2 space-y-1">
                            <label className="block text-[11px] font-bold text-teal-950 uppercase tracking-wide">
                                Jam Mulai
                            </label>
                            <input
                                type="time"
                                value={offlineTime}
                                onChange={(e) => setOfflineTime(e.target.value)}
                                className="w-full bg-white border border-teal-300 rounded-lg px-3 py-2 text-xs text-slate-900 focus:ring-2 focus:ring-teal-500 outline-none"
                            />
                        </div>
                        <div className="lg:col-span-3 space-y-1">
                            <label className="block text-[11px] font-bold text-teal-950 uppercase tracking-wide">
                                Ruang / Lokasi
                            </label>
                            <input
                                type="text"
                                value={offlineLocation}
                                onChange={(e) => setOfflineLocation(e.target.value)}
                                placeholder="Mis. Aula Gedung A / Ruang 1"
                                className="w-full bg-white border border-teal-300 rounded-lg px-3 py-2 text-xs text-slate-900 focus:ring-2 focus:ring-teal-500 outline-none"
                            />
                        </div>
                        <div className="lg:col-span-4 space-y-1">
                            <label className="block text-[11px] font-bold text-teal-950 uppercase tracking-wide">
                                Catatan / Perlengkapan
                            </label>
                            <input
                                type="text"
                                value={offlineNotes}
                                onChange={(e) => setOfflineNotes(e.target.value)}
                                placeholder="Mis. Bawa alat tulis, Kartu Peserta & Al-Qur'an"
                                className="w-full bg-white border border-teal-300 rounded-lg px-3 py-2 text-xs text-slate-900 focus:ring-2 focus:ring-teal-500 outline-none"
                            />
                        </div>
                    </div>
                )}

                {/* Collapsible Template Editor */}
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <button
                        type="button"
                        onClick={() => setIsTemplateOpen((v) => !v)}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 transition"
                    >
                        <span className="flex items-center gap-2">
                            <i className="bi bi-pencil-square text-teal-700"></i>
                            Editor Template Pesan ({mode === 'online' ? 'Online' : 'Luring'})
                        </span>
                        <i className={`bi ${isTemplateOpen ? 'bi-chevron-up' : 'bi-chevron-down'} text-slate-500`}></i>
                    </button>
                    {isTemplateOpen && (
                        <div className="p-3.5 space-y-2.5 bg-white">
                            <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-bold text-slate-500 uppercase mr-1">Sisipkan Tag:</span>
                                {PSB_TEST_WA_PLACEHOLDERS.map((ph) => (
                                    <button
                                        key={ph.key}
                                        type="button"
                                        onClick={() => handleInsertPlaceholder(ph.key)}
                                        className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-teal-50 hover:border-teal-300 text-[10px] font-mono text-slate-700 transition"
                                        title={`Sisipkan {${ph.key}}`}
                                    >
                                        {`{${ph.key}}`}
                                    </button>
                                ))}
                            </div>
                            <textarea
                                ref={textareaRef}
                                value={activeMessageTemplate}
                                onChange={(e) => setActiveMessageTemplate(e.target.value)}
                                rows={10}
                                className="w-full border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-mono leading-relaxed text-slate-800 focus:ring-2 focus:ring-teal-500 outline-none"
                            />
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                <span className="text-[11px] text-slate-500">
                                    Catatan: pengiriman via <code className="bg-slate-100 px-1 rounded">wa.me</code> dibuka 1 klik per wali (aman dari risiko blokir WA).
                                </span>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={handleResetTemplate}
                                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                                    >
                                        Reset Bawaan
                                    </button>
                                    <button
                                        type="button"
                                        disabled={isSaving}
                                        onClick={() => persistSettings()}
                                        className="px-4 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
                                    >
                                        <i className="bi bi-floppy-fill"></i>
                                        {isSaving ? 'Menyimpan...' : 'Simpan Default'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Filter & Summary Bar */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
                    <div className="lg:col-span-4 relative">
                        <i className="bi bi-search absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Cari nama, no. reg, atau no. WA..."
                            className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-teal-500 outline-none"
                        />
                    </div>
                    <select
                        value={filterJenjangId}
                        onChange={(e) => setFilterJenjangId(e.target.value)}
                        className="lg:col-span-2 border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white outline-none"
                    >
                        <option value="all">Semua Jenjang</option>
                        {settings.jenjang.map((j) => (
                            <option key={j.id} value={String(j.id)}>
                                {j.nama}
                            </option>
                        ))}
                    </select>
                    <select
                        value={filterGelombang}
                        onChange={(e) => setFilterGelombang(e.target.value)}
                        className="lg:col-span-2 border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white outline-none"
                    >
                        <option value="all">Semua Gelombang</option>
                        {availableGelombang.map((g) => (
                            <option key={g} value={String(g)}>
                                Gelombang {g}
                            </option>
                        ))}
                    </select>
                    <select
                        value={filterApplicantStatus}
                        onChange={(e) => setFilterApplicantStatus(e.target.value as 'active' | 'ujian' | 'all')}
                        className="lg:col-span-2 border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white outline-none"
                    >
                        <option value="active">Aktif (tanpa Ditolak)</option>
                        <option value="ujian">Status Ujian Masuk</option>
                        <option value="all">Semua Status</option>
                    </select>
                    <select
                        value={filterSendStatus}
                        onChange={(e) => setFilterSendStatus(e.target.value as 'all' | 'unsent' | 'sent')}
                        className="lg:col-span-2 border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white outline-none"
                    >
                        <option value="all">Semua Status WA</option>
                        <option value="unsent">Belum Dikirim</option>
                        <option value="sent">Sudah Dikirim</option>
                    </select>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700">
                        Total Tampil: <strong>{stats.total}</strong>
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
                        Belum Dikirim: <strong>{stats.unsent}</strong>
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">
                        Sudah Dikirim: <strong>{stats.sent}</strong>
                    </span>
                    {stats.incomplete > 0 && (
                        <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">
                            <i className="bi bi-exclamation-circle-fill mr-1"></i>
                            Perlu Dicek: <strong>{stats.incomplete}</strong>
                        </span>
                    )}
                </div>
            </div>

            {/* Table */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                        <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-600">
                            <tr>
                                <th className="px-4 py-3 font-bold">Calon Santri</th>
                                <th className="px-4 py-3 font-bold">Data Form Tes &amp; Paket</th>
                                <th className="px-4 py-3 font-bold">Status Undangan WA</th>
                                <th className="px-4 py-3 font-bold text-right">Aksi</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {resolvedRows.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                                        Tidak ada pendaftar sesuai filter.
                                    </td>
                                </tr>
                            ) : (
                                resolvedRows.map(({ p, matchInfo, log, warnings }) => {
                                    const jenjangName = settings.jenjang.find((j) => j.id === p.jenjangId)?.nama || '-';
                                    const noReg = p.nomorRegistrasi || getPsbRegistrationNumber(p, jenjangName);
                                    const tglDmy = formatIsoDateToDmy(p.tanggalLahir);
                                    const displayPhone = getPendaftarDisplayPhone(p);
                                    const resolvedTplId = matchInfo.template?.id;
                                    const resolvedLink = getWrittenTestOnlineLink(draftWaSettings, resolvedTplId);
                                    const canDirectSend =
                                        Boolean(getPendaftarWaPhone(p)) &&
                                        (mode === 'offline' || Boolean(resolvedLink));

                                    return (
                                        <tr key={p.id} className="hover:bg-slate-50/80 transition">
                                            <td className="px-4 py-3 align-top">
                                                <div className="font-bold text-slate-900">{p.namaLengkap}</div>
                                                <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                                                    <span className="font-mono text-slate-700">{noReg}</span>
                                                    <span>•</span>
                                                    <span>{jenjangName}</span>
                                                    <span>• Gel. {resolvePendaftarGelombang(p, settings.psbConfig?.activeGelombang || 1)}</span>
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 align-top space-y-1">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <span
                                                        className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                                                            matchInfo.isMismatch || matchInfo.isGelombangMismatch
                                                                ? 'bg-rose-50 border-rose-200 text-rose-800'
                                                                : matchInfo.matchType === 'fallback'
                                                                ? 'bg-amber-50 border-amber-200 text-amber-800'
                                                                : 'bg-teal-50 border-teal-200 text-teal-800'
                                                        }`}
                                                    >
                                                        <i className="bi bi-file-earmark-text mr-1"></i>
                                                        {matchInfo.template?.name || 'Belum ada paket'}
                                                    </span>
                                                </div>
                                                <div className="text-[11px] text-slate-700">
                                                    <span className="text-slate-500">Tgl Lahir:</span>{' '}
                                                    <strong className="font-mono">{tglDmy || '-'}</strong>
                                                    <span className="mx-1.5 text-slate-300">|</span>
                                                    <span className="text-slate-500">WA:</span>{' '}
                                                    <strong className="font-mono">{displayPhone || '-'}</strong>
                                                </div>
                                                {warnings.length > 0 && (
                                                    <div className="flex flex-wrap gap-1 pt-0.5">
                                                        {warnings.map((w) => (
                                                            <span
                                                                key={w}
                                                                className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold"
                                                            >
                                                                {w}
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 align-top">
                                                {log ? (
                                                    <div className="space-y-1">
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[10px]">
                                                            <i className="bi bi-check2-all"></i>
                                                            Terkirim ({log.mode === 'online' ? 'Online' : 'Luring'})
                                                        </span>
                                                        <div className="text-[10px] text-slate-500 font-mono">
                                                            {formatSentAtShort(log.sentAt)}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-semibold text-[10px]">
                                                        Belum Dikirim
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                                                <div className="inline-flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => openPreviewModal(p)}
                                                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-[11px]"
                                                        title="Lihat, ganti paket, atau edit pesan khusus peserta ini"
                                                    >
                                                        <i className="bi bi-pencil mr-1"></i>Edit
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleCopyText(buildMessageFor(p))}
                                                        className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px]"
                                                        title="Salin pesan"
                                                    >
                                                        <i className="bi bi-clipboard"></i>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={!canDirectSend}
                                                        onClick={() => sendToPendaftar(p, buildMessageFor(p), resolvedTplId)}
                                                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                                                        title="Kirim via WhatsApp"
                                                    >
                                                        <i className="bi bi-whatsapp"></i> Kirim
                                                    </button>
                                                    {log && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleClearSentMark(p, resolvedTplId)}
                                                            className="px-2 py-1.5 rounded-lg text-slate-400 hover:text-rose-600 text-[11px]"
                                                            title="Reset status terkirim untuk paket ini"
                                                        >
                                                            <i className="bi bi-arrow-counterclockwise"></i>
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Preview & Edit Single Participant Modal */}
            {previewPendaftar && (
                <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
                        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                            <div>
                                <h4 className="text-sm font-extrabold text-slate-900">
                                    Pratinjau &amp; Edit Pesan — {previewPendaftar.namaLengkap}
                                </h4>
                                <p className="text-[11px] text-slate-500">
                                    Jenjang: {getJenjangName(previewPendaftar.jenjangId)} • Gel. {resolvePendaftarGelombang(previewPendaftar, settings.psbConfig?.activeGelombang || 1)} • Perubahan hanya berlaku untuk peserta ini.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setPreviewPendaftarId(null)}
                                className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500"
                            >
                                <i className="bi bi-x-lg"></i>
                            </button>
                        </div>

                        <div className="p-5 space-y-3 overflow-y-auto flex-1">
                            {previewWarnings.length > 0 && (
                                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                                    <i className="bi bi-exclamation-triangle-fill text-amber-600 mt-0.5"></i>
                                    <div>
                                        <strong>Data perlu dicek:</strong> {previewWarnings.join(' • ')}
                                    </div>
                                </div>
                            )}
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-600">
                                <span>
                                    Tujuan WA:{' '}
                                    <strong className="font-mono text-slate-900">
                                        {getPendaftarDisplayPhone(previewPendaftar) || '-'}
                                    </strong>
                                </span>
                                <div className="flex items-center gap-2">
                                    <label className="text-[11px] font-semibold text-slate-600">Paket Soal:</label>
                                    <select
                                        value={previewTestIdOverride}
                                        onChange={(e) => handleChangePreviewTest(previewPendaftar, e.target.value)}
                                        className="bg-white border border-slate-300 rounded-lg px-2 py-1 text-[11px] text-slate-800 outline-none"
                                    >
                                        {templates.map((t) => (
                                            <option key={t.id} value={t.id}>
                                                {t.name} ({getJenjangName(t.targetJenjangId)}{t.gelombang ? ` • Gel. ${t.gelombang}` : ''})
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </div>
                            <textarea
                                value={previewText}
                                onChange={(e) => setPreviewText(e.target.value)}
                                rows={14}
                                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono leading-relaxed text-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                            />
                        </div>

                        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                            <button
                                type="button"
                                onClick={() => handleCopyText(previewText)}
                                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center gap-1.5"
                            >
                                <i className="bi bi-clipboard"></i> Salin Pesan
                            </button>
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setPreviewPendaftarId(null)}
                                    className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-100"
                                >
                                    Tutup
                                </button>
                                <button
                                    type="button"
                                    disabled={
                                        !getPendaftarWaPhone(previewPendaftar) ||
                                        (mode === 'online' &&
                                            !getWrittenTestOnlineLink(draftWaSettings, previewTestIdOverride))
                                    }
                                    onClick={() =>
                                        sendToPendaftar(previewPendaftar, previewText, previewTestIdOverride, false)
                                    }
                                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40"
                                >
                                    <i className="bi bi-whatsapp"></i> Kirim WA
                                </button>
                                <button
                                    type="button"
                                    disabled={
                                        !getPendaftarWaPhone(previewPendaftar) ||
                                        (mode === 'online' &&
                                            !getWrittenTestOnlineLink(draftWaSettings, previewTestIdOverride))
                                    }
                                    onClick={() =>
                                        sendToPendaftar(previewPendaftar, previewText, previewTestIdOverride, true)
                                    }
                                    className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40"
                                >
                                    <i className="bi bi-send-check-fill"></i> Kirim &amp; Lanjut
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
