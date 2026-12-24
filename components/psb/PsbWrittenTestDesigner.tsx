import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    PondokSettings,
    PsbConfig,
    PsbDesignStyle,
    PsbNilaiUjianScoreKey,
    PsbSubmissionMethod,
    PsbWrittenTestMatchingPair,
    PsbWrittenTestQuestion,
    PsbWrittenTestQuestionType,
    PsbWrittenTestTemplate,
} from '../../types';
import { getPsbCloudProviderMeta } from '../../services/psbCloudService';
import { triggerBlobDownload } from '../../utils/blobDownload';
import { DateInput } from '../common/DateInput';
import {
    buildWrittenTestStandaloneHtml,
    containsArabicText,
    createDefaultWrittenTestTemplate,
    getAutoTextDir,
    hasValidMultipleChoiceKey,
} from './utils/psbWrittenTestUtils';
import { PsbWrittenTestPrintModal } from './modals/PsbWrittenTestPrintModal';
import { PsbWrittenTestPointsModal } from './modals/PsbWrittenTestPointsModal';
import { PsbSmartInputModal } from './modals/PsbSmartInputModal';

const DESIGN_STYLES: { id: PsbDesignStyle; label: string; swatch: string; desc: string }[] = [
    { id: 'classic', label: 'Classic', swatch: 'bg-[#1B4D3E] border-[#D4AF37]', desc: 'Klasik islami hijau-emas' },
    { id: 'modern', label: 'Modern', swatch: 'bg-blue-600 border-indigo-400', desc: 'Bersih modern biru' },
    { id: 'bold', label: 'Bold', swatch: 'bg-zinc-900 border-red-600', desc: 'Tegas kontras merah-hitam' },
    { id: 'dark', label: 'Dark', swatch: 'bg-slate-900 border-amber-400', desc: 'Mode gelap elegan' },
    { id: 'ceria', label: 'Ceria', swatch: 'bg-orange-400 border-amber-200', desc: 'Ramah ceria oranye' },
];

const SCORE_TARGET_OPTIONS: { value: PsbNilaiUjianScoreKey; label: string }[] = [
    { value: 'akademik', label: 'Akademik' },
    { value: 'bacaQuran', label: "Tes Qur'an" },
    { value: 'tahfizh', label: 'Tahfidz' },
    { value: 'wawancara', label: 'Wawancara' },
];

interface PsbWrittenTestDesignerProps {
    templates: PsbWrittenTestTemplate[];
    activeTemplateId: string;
    config: PsbConfig;
    settings: PondokSettings;
    currentYear: string;
    onSelectTemplate: (id: string) => void;
    onSaveTemplates: (templates: PsbWrittenTestTemplate[], activeId: string) => Promise<void>;
    showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const PsbWrittenTestDesigner: React.FC<PsbWrittenTestDesignerProps> = ({
    templates,
    activeTemplateId,
    config,
    settings,
    currentYear,
    onSelectTemplate,
    onSaveTemplates,
    showToast,
}) => {
    const [draftTemplates, setDraftTemplates] = useState<PsbWrittenTestTemplate[]>(templates);
    const draftRef = useRef<PsbWrittenTestTemplate[]>(templates);
    const activeIdRef = useRef(activeTemplateId);
    const onSaveRef = useRef(onSaveTemplates);
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isDirtyRef = useRef(false);

    activeIdRef.current = activeTemplateId;
    onSaveRef.current = onSaveTemplates;

    useEffect(() => {
        if (!isDirtyRef.current) {
            setDraftTemplates(templates);
            draftRef.current = templates;
        }
    }, [templates]);

    useEffect(() => {
        return () => {
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
            }
            if (isDirtyRef.current) {
                isDirtyRef.current = false;
                void onSaveRef.current(draftRef.current, activeIdRef.current);
            }
        };
    }, []);

    const activeTemplate = useMemo(
        () => draftTemplates.find((t) => t.id === activeTemplateId) || draftTemplates[0],
        [draftTemplates, activeTemplateId]
    );
    const [previewHtml, setPreviewHtml] = useState<string | null>(null);
    const [isPrintOpen, setIsPrintOpen] = useState(false);
    const [isPointsModalOpen, setIsPointsModalOpen] = useState(false);
    const [isSmartInputOpen, setIsSmartInputOpen] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    const providerMeta = getPsbCloudProviderMeta(config.backendProvider);
    const cloudConnected = Boolean((config.googleScriptUrl || '').trim());

    const commitTemplates = async (next: PsbWrittenTestTemplate[], activeId: string) => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
        draftRef.current = next;
        setDraftTemplates(next);
        isDirtyRef.current = false;
        await onSaveTemplates(next, activeId);
    };

    const scheduleSave = (next: PsbWrittenTestTemplate[], activeId: string) => {
        draftRef.current = next;
        setDraftTemplates(next);
        isDirtyRef.current = true;
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
        }
        saveTimerRef.current = setTimeout(() => {
            saveTimerRef.current = null;
            isDirtyRef.current = false;
            void onSaveTemplates(draftRef.current, activeId);
        }, 400);
    };

    const updateActive = (patch: Partial<PsbWrittenTestTemplate>, immediate = false) => {
        if (!activeTemplate) return;
        const next = draftRef.current.map((t) => (t.id === activeTemplate.id ? { ...t, ...patch } : t));
        if (immediate) {
            void commitTemplates(next, activeTemplate.id);
        } else {
            scheduleSave(next, activeTemplate.id);
        }
    };

    const handleSaveNow = async () => {
        if (!activeTemplate) return;
        setIsSaving(true);
        try {
            await commitTemplates(draftRef.current, activeTemplate.id);
            showToast('Desain Tes Tertulis berhasil disimpan.', 'success');
        } finally {
            setIsSaving(false);
        }
    };

    const handleAddTemplate = () => {
        const created = createDefaultWrittenTestTemplate(currentYear, config.targetJenjangId);
        created.name = `Tes Tertulis ${draftRef.current.length + 1}`;
        void commitTemplates([...draftRef.current, created], created.id);
        onSelectTemplate(created.id);
        showToast('Template tes baru dibuat.', 'success');
    };

    const handleDuplicateTemplate = () => {
        if (!activeTemplate) return;
        const copy: PsbWrittenTestTemplate = {
            ...activeTemplate,
            id: `test_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: `${activeTemplate.name} (Salinan)`,
            questions: activeTemplate.questions.map((q) => ({
                ...q,
                id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                options: q.options ? [...q.options] : undefined,
                matchingPairs: q.matchingPairs
                    ? q.matchingPairs.map((p) => ({ ...p, id: `p_${Math.random().toString(36).slice(2, 7)}` }))
                    : undefined,
            })),
        };
        void commitTemplates([...draftRef.current, copy], copy.id);
        onSelectTemplate(copy.id);
        showToast('Template tes diduplikasi.', 'success');
    };

    const handleDeleteTemplate = () => {
        if (!activeTemplate) return;
        if (draftRef.current.length <= 1) {
            showToast('Minimal harus ada 1 template tes.', 'info');
            return;
        }
        const remaining = draftRef.current.filter((t) => t.id !== activeTemplate.id);
        void commitTemplates(remaining, remaining[0].id);
        onSelectTemplate(remaining[0].id);
        showToast('Template tes dihapus.', 'success');
    };

    const addQuestion = (type: PsbWrittenTestQuestionType) => {
        if (!activeTemplate) return;
        const baseId = `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        let q: PsbWrittenTestQuestion;
        if (type === 'multiple_choice') {
            q = {
                id: baseId,
                type: 'multiple_choice',
                prompt: '',
                points: 10,
                options: ['', '', '', ''],
                correctOptionIndex: 0,
            };
        } else if (type === 'matching') {
            q = {
                id: baseId,
                type: 'matching',
                prompt: 'Jodohkan pernyataan di sebelah kiri dengan pasangan yang tepat di sebelah kanan:',
                points: 20,
                matchingPairs: [
                    { id: `p_${Date.now()}_1`, left: '', right: '' },
                    { id: `p_${Date.now()}_2`, left: '', right: '' },
                ],
            };
        } else {
            q = {
                id: baseId,
                type: 'essay',
                prompt: '',
                points: 20,
                essayKeyNote: '',
            };
        }
        updateActive({ questions: [...activeTemplate.questions, q] });
    };

    const updateQuestion = (qid: string, patch: Partial<PsbWrittenTestQuestion>) => {
        if (!activeTemplate) return;
        updateActive({
            questions: activeTemplate.questions.map((q) => (q.id === qid ? { ...q, ...patch } : q)),
        });
    };

    const moveQuestion = (index: number, dir: -1 | 1) => {
        if (!activeTemplate) return;
        const nextIndex = index + dir;
        if (nextIndex < 0 || nextIndex >= activeTemplate.questions.length) return;
        const arr = [...activeTemplate.questions];
        const [item] = arr.splice(index, 1);
        arr.splice(nextIndex, 0, item);
        updateActive({ questions: arr });
    };

    const deleteQuestion = (qid: string) => {
        if (!activeTemplate) return;
        updateActive({ questions: activeTemplate.questions.filter((q) => q.id !== qid) });
    };

    const handleDownloadHtml = () => {
        if (!activeTemplate) return;
        if (activeTemplate.questions.length === 0) {
            showToast('Tambahkan minimal 1 soal terlebih dahulu sebelum mengunduh HTML tes.', 'error');
            return;
        }
        if ((activeTemplate.submissionMethod || 'google_sheet') !== 'whatsapp' && !cloudConnected) {
            showToast('URL Cloud PSB belum diatur di Desain Formulir. Atur terlebih dahulu atau pilih metode WhatsApp.', 'error');
            return;
        }
        const html = buildWrittenTestStandaloneHtml({ template: activeTemplate, config, settings });
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        const cleanName = (activeTemplate.name || 'Tes_Tertulis_PSB').replace(/[/\\?%*:|"<>]/g, '_');
        triggerBlobDownload(blob, `${cleanName}.html`);
        showToast('File HTML Tes Tertulis berhasil diunduh.', 'success');
    };

    const handleOpenPreview = () => {
        if (!activeTemplate) return;
        const html = buildWrittenTestStandaloneHtml({ template: activeTemplate, config, settings });
        setPreviewHtml(html);
    };

    const handleOpenPrint = () => {
        if (!activeTemplate) return;
        if (activeTemplate.questions.length === 0) {
            showToast('Tambahkan minimal 1 soal terlebih dahulu sebelum mencetak lembar tes.', 'error');
            return;
        }
        setIsPrintOpen(true);
    };

    if (!activeTemplate) return null;

    const totalPoints = activeTemplate.questions.reduce((acc, q) => acc + Math.max(0, Number(q.points) || 0), 0);
    const autoCount = activeTemplate.questions.filter((q) => q.type !== 'essay').length;
    const essayCount = activeTemplate.questions.filter((q) => q.type === 'essay').length;

    return (
        <div className="space-y-5">
            {/* Template Switcher & Actions */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <select
                        value={activeTemplate.id}
                        onChange={(e) => {
                            if (isDirtyRef.current) {
                                void commitTemplates(draftRef.current, e.target.value);
                            }
                            onSelectTemplate(e.target.value);
                        }}
                        className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold text-slate-800 bg-slate-50 min-w-[210px]"
                    >
                        {draftTemplates.map((t) => (
                            <option key={t.id} value={t.id}>
                                {t.name} ({t.questions.length} soal)
                            </option>
                        ))}
                    </select>
                    <button
                        type="button"
                        onClick={handleAddTemplate}
                        className="px-3 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-xs font-bold flex items-center gap-1.5"
                    >
                        <i className="bi bi-plus-lg"></i> Tes Baru
                    </button>
                    <button
                        type="button"
                        onClick={handleDuplicateTemplate}
                        className="px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5"
                    >
                        <i className="bi bi-copy"></i> Duplikat
                    </button>
                    <button
                        type="button"
                        onClick={handleDeleteTemplate}
                        className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold flex items-center gap-1.5"
                    >
                        <i className="bi bi-trash"></i> Hapus
                    </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={handleOpenPreview}
                        className="px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold flex items-center gap-1.5"
                    >
                        <i className="bi bi-eye-fill"></i> Pratinjau HTML
                    </button>
                    <button
                        type="button"
                        onClick={handleOpenPrint}
                        className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs"
                    >
                        <i className="bi bi-printer-fill"></i> Cetak Soal
                    </button>
                    <button
                        type="button"
                        onClick={handleDownloadHtml}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs"
                    >
                        <i className="bi bi-download"></i> Unduh HTML Tes
                    </button>
                    <button
                        type="button"
                        onClick={() => void handleSaveNow()}
                        disabled={isSaving}
                        className="px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
                    >
                        <i className="bi bi-save-fill"></i> {isSaving ? 'Menyimpan...' : 'Simpan'}
                    </button>
                </div>
            </div>

            {/* Inherited Cloud Info */}
            <div className={`p-3.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${cloudConnected ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
                <div className="flex items-center gap-2">
                    <i className={`bi ${cloudConnected ? 'bi-cloud-check-fill text-emerald-600' : 'bi-cloud-slash-fill text-amber-600'} text-base`}></i>
                    <span>
                        <strong>Database Terpadu:</strong> Menggunakan koneksi <strong>{providerMeta.name}</strong> yang sama dengan Desain Formulir (sheet/label terpisah: <code className="px-1.5 py-0.5 bg-white/80 rounded border border-current/15 font-mono">Hasil Tes PSB</code>).
                    </span>
                </div>
                <span className="font-semibold">
                    {cloudConnected ? 'Terhubung' : 'Belum diatur di Desain Formulir'}
                </span>
            </div>

            {/* Settings Grid */}
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
                {/* Left Config */}
                <div className="xl:col-span-1 space-y-4 bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs h-fit">
                    <h3 className="font-bold text-slate-800 text-sm border-b border-slate-100 pb-2 flex items-center gap-2">
                        <i className="bi bi-sliders text-teal-600"></i> Konfigurasi Tes
                    </h3>

                    <div>
                        <label className="block text-xs font-bold text-slate-600 mb-1">Nama Tes Tertulis</label>
                        <input
                            type="text"
                            value={activeTemplate.name}
                            onChange={(e) => updateActive({ name: e.target.value })}
                            className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1">Jenjang Target</label>
                            <select
                                value={activeTemplate.targetJenjangId || 0}
                                onChange={(e) => updateActive({ targetJenjangId: Number(e.target.value) || undefined })}
                                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white"
                            >
                                <option value={0}>Semua Jenjang</option>
                                {settings.jenjang.map((j) => (
                                    <option key={j.id} value={j.id}>{j.nama}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1">Nilai Minimal (KKM)</label>
                            <input
                                type="number"
                                min={0}
                                max={100}
                                value={activeTemplate.passingScore ?? config.writtenTestConfig?.passingScoreDefault ?? 70}
                                onChange={(e) => updateActive({ passingScore: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
                                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1">Slot Nilai Pendaftar</label>
                            <select
                                value={activeTemplate.targetScoreField || 'akademik'}
                                onChange={(e) => updateActive({ targetScoreField: e.target.value as PsbNilaiUjianScoreKey })}
                                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white"
                            >
                                {SCORE_TARGET_OPTIONS.map((o) => (
                                    <option key={o.value} value={o.value}>{o.label}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1">Metode Kirim</label>
                            <select
                                value={activeTemplate.submissionMethod || 'google_sheet'}
                                onChange={(e) => updateActive({ submissionMethod: e.target.value as PsbSubmissionMethod })}
                                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white"
                            >
                                <option value="google_sheet">Cloud (Otomatis)</option>
                                <option value="hybrid">Hybrid (Cloud + WA)</option>
                                <option value="whatsapp">WhatsApp / .txt</option>
                            </select>
                        </div>
                    </div>

                    <div>
                        <label className="block text-xs font-bold text-slate-600 mb-1">Petunjuk Pengerjaan</label>
                        <textarea
                            rows={3}
                            value={activeTemplate.instructions || ''}
                            onChange={(e) => updateActive({ instructions: e.target.value })}
                            className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
                        />
                    </div>

                    {/* Optional Timer & Shuffle */}
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                        <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                            <i className="bi bi-stopwatch text-teal-600"></i> Timer &amp; Pengacakan (Opsional)
                        </div>
                        <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Durasi Timer (Menit) — isi 0 untuk tanpa timer
                            </label>
                            <input
                                type="number"
                                min={0}
                                max={360}
                                value={activeTemplate.durationMinutes ?? 0}
                                onChange={(e) => updateActive({ durationMinutes: Math.max(0, Number(e.target.value) || 0) })}
                                className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-xs bg-white font-semibold"
                            />
                        </div>
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={Boolean(activeTemplate.shuffleQuestions)}
                                onChange={(e) => updateActive({ shuffleQuestions: e.target.checked })}
                                className="rounded accent-teal-600"
                            />
                            Acak urutan soal untuk setiap peserta
                        </label>
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={Boolean(activeTemplate.shuffleOptions)}
                                onChange={(e) => updateActive({ shuffleOptions: e.target.checked })}
                                className="rounded accent-teal-600"
                            />
                            Acak urutan pilihan ganda / pasangan kiri
                        </label>
                    </div>

                    {/* Optional Online Schedule Window & Anti-Leave */}
                    <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200 space-y-3">
                        <div className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                            <i className="bi bi-shield-lock text-amber-700"></i> Jadwal &amp; Anti-Curang (Khusus Online)
                        </div>
                        <label className="flex items-start gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={Boolean(activeTemplate.activeWindowEnabled)}
                                onChange={(e) =>
                                    updateActive({
                                        activeWindowEnabled: e.target.checked,
                                        activeStartTime: activeTemplate.activeStartTime || '09:00',
                                        activeEndTime: activeTemplate.activeEndTime || '13:00',
                                    })
                                }
                                className="mt-0.5 rounded accent-amber-600"
                            />
                            <span>Batasi tanggal &amp; jam aktif soal HTML</span>
                        </label>
                        {activeTemplate.activeWindowEnabled && (
                            <div className="space-y-2 pl-1">
                                <div className="grid grid-cols-[1fr_92px] gap-2 items-end">
                                    <div>
                                        <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">Tanggal Mulai</label>
                                        <DateInput
                                            value={activeTemplate.activeStartDate || ''}
                                            onChange={(e) => updateActive({ activeStartDate: e.target.value })}
                                            className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">Jam Mulai</label>
                                        <input
                                            type="time"
                                            value={activeTemplate.activeStartTime || '09:00'}
                                            onChange={(e) => updateActive({ activeStartTime: e.target.value })}
                                            className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white font-semibold"
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-[1fr_92px] gap-2 items-end">
                                    <div>
                                        <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">Tanggal Selesai</label>
                                        <DateInput
                                            value={activeTemplate.activeEndDate || ''}
                                            onChange={(e) => updateActive({ activeEndDate: e.target.value })}
                                            className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">Jam Selesai</label>
                                        <input
                                            type="time"
                                            value={activeTemplate.activeEndTime || '13:00'}
                                            onChange={(e) => updateActive({ activeEndTime: e.target.value })}
                                            className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white font-semibold"
                                        />
                                    </div>
                                </div>
                                {activeTemplate.activeStartDate && activeTemplate.activeEndDate &&
                                    `${activeTemplate.activeEndDate}T${activeTemplate.activeEndTime || '13:00'}` <=
                                        `${activeTemplate.activeStartDate}T${activeTemplate.activeStartTime || '09:00'}` && (
                                        <p className="text-[10.5px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1 font-semibold">
                                            Waktu selesai harus lebih akhir daripada waktu mulai.
                                        </p>
                                    )}
                                <p className="text-[10px] text-slate-600 leading-snug">
                                    Di luar jadwal ini, HTML menampilkan layar <em>Belum Dimulai</em> (dengan hitung mundur) atau <em>Kedaluwarsa</em>.
                                </p>
                            </div>
                        )}

                        <div className="border-t border-amber-200/80 pt-2.5 space-y-2">
                            <label className="flex items-start gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={Boolean(activeTemplate.antiLeaveEnabled)}
                                    onChange={(e) =>
                                        updateActive({
                                            antiLeaveEnabled: e.target.checked,
                                            antiLeaveMaxWarnings: activeTemplate.antiLeaveMaxWarnings ?? 1,
                                        })
                                    }
                                    className="mt-0.5 rounded accent-rose-600"
                                />
                                <span>Detektor pindah tab / tutup soal (kirim otomatis)</span>
                            </label>
                            {activeTemplate.antiLeaveEnabled && (
                                <div className="space-y-1 pl-1">
                                    <label className="block text-[10.5px] font-bold text-slate-600">
                                        Batas Toleransi Peringatan
                                    </label>
                                    <select
                                        value={activeTemplate.antiLeaveMaxWarnings ?? 1}
                                        onChange={(e) =>
                                            updateActive({ antiLeaveMaxWarnings: Math.max(0, Number(e.target.value) || 0) })
                                        }
                                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white font-semibold"
                                    >
                                        <option value={0}>0 — Langsung kirim saat pertama kali</option>
                                        <option value={1}>1× peringatan (pelanggaran ke-2 kirim otomatis)</option>
                                        <option value={2}>2× peringatan (pelanggaran ke-3 kirim otomatis)</option>
                                        <option value={3}>3× peringatan (pelanggaran ke-4 kirim otomatis)</option>
                                    </select>
                                    <p className="text-[10px] text-slate-600 leading-snug">
                                        Aturan online ini otomatis masuk ke <em>Tata Tertib</em> di file HTML dan tidak ditampilkan pada cetakan luring.
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* 5 Design Styles */}
                    <div>
                        <label className="block text-xs font-bold text-slate-600 mb-2">Gaya Desain Lembar Tes (5 Tema)</label>
                        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-2">
                            {DESIGN_STYLES.map((s) => {
                                const selected = (activeTemplate.designStyle || 'modern') === s.id;
                                return (
                                    <button
                                        key={s.id}
                                        type="button"
                                        onClick={() => updateActive({ designStyle: s.id })}
                                        className={`p-2 rounded-xl border text-left transition flex items-center gap-2 ${
                                            selected
                                                ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-500'
                                                : 'border-slate-200 bg-white hover:bg-slate-50'
                                        }`}
                                    >
                                        <span className={`w-5 h-5 rounded-full border-2 shrink-0 ${s.swatch}`}></span>
                                        <div className="min-w-0">
                                            <div className="text-xs font-bold text-slate-800">{s.label}</div>
                                            <div className="text-[10px] text-slate-500 truncate">{s.desc}</div>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-[11px] text-blue-900 leading-relaxed">
                        <i className="bi bi-shield-lock-fill mr-1"></i>
                        <strong>Kunci jawaban aman:</strong> Kunci jawaban &amp; rubrik isian disimpan hanya di aplikasi ini dan <strong>tidak pernah</strong> disertakan di file HTML peserta.
                    </div>
                </div>

                {/* Right Question Builder */}
                <div className="xl:col-span-2 space-y-4">
                    <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-slate-800">Daftar Soal ({activeTemplate.questions.length})</span>
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                                Auto-koreksi: {autoCount}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold">
                                Isian manual: {essayCount}
                            </span>
                            <span
                                className={`px-2 py-0.5 rounded-full border font-bold ${
                                    activeTemplate.questions.length > 0 && totalPoints === 100
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : activeTemplate.questions.length > 0
                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                        : 'bg-slate-100 text-slate-700 border-slate-200'
                                }`}
                            >
                                Total: {totalPoints} poin
                            </span>
                            {activeTemplate.questions.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => setIsPointsModalOpen(true)}
                                    className="px-2.5 py-0.5 rounded-full bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 font-bold flex items-center gap-1 transition"
                                    title="Hitung dan sarankan pembagian poin otomatis ke total 100"
                                >
                                    <i className="bi bi-calculator"></i> Atur Bobot ke 100
                                </button>
                            )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                onClick={() => setIsSmartInputOpen(true)}
                                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 shadow-2xs"
                                title="Tempel soal dari Word atau teks biasa dan deteksi jenis soal otomatis"
                            >
                                <i className="bi bi-magic"></i> Smart Input
                            </button>
                            <button
                                type="button"
                                onClick={() => addQuestion('multiple_choice')}
                                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1"
                            >
                                <i className="bi bi-plus-circle"></i> Pilihan Ganda
                            </button>
                            <button
                                type="button"
                                onClick={() => addQuestion('matching')}
                                className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-1"
                            >
                                <i className="bi bi-plus-circle"></i> Menjodohkan
                            </button>
                            <button
                                type="button"
                                onClick={() => addQuestion('essay')}
                                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1"
                            >
                                <i className="bi bi-plus-circle"></i> Isian
                            </button>
                        </div>
                    </div>

                    {activeTemplate.questions.length === 0 ? (
                        <div className="bg-white rounded-2xl border-2 border-dashed border-slate-200 p-10 text-center space-y-2">
                            <i className="bi bi-journal-plus text-4xl text-slate-300"></i>
                            <div className="font-bold text-slate-700 text-sm">Belum Ada Soal</div>
                            <p className="text-xs text-slate-500">Klik tombol <strong>Pilihan Ganda</strong>, <strong>Menjodohkan</strong>, atau <strong>Isian</strong> di atas untuk mulai menyusun soal.</p>
                        </div>
                    ) : (
                        activeTemplate.questions.map((q, idx) => (
                            <div key={q.id} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                                    <div className="flex items-center gap-2">
                                        <span className="w-7 h-7 rounded-lg bg-slate-800 text-white text-xs font-bold flex items-center justify-center">
                                            {idx + 1}
                                        </span>
                                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                            q.type === 'multiple_choice'
                                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                                : q.type === 'matching'
                                                ? 'bg-purple-50 text-purple-700 border border-purple-200'
                                                : 'bg-amber-50 text-amber-700 border border-amber-200'
                                        }`}>
                                            {q.type === 'multiple_choice' ? 'Pilihan Ganda (Auto)' : q.type === 'matching' ? 'Menjodohkan (Auto)' : 'Isian (Manual)'}
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <label className="flex items-center gap-1 text-xs font-semibold text-slate-600">
                                            Poin:
                                            <input
                                                type="number"
                                                min={1}
                                                value={q.points}
                                                onChange={(e) => updateQuestion(q.id, { points: Math.max(1, Number(e.target.value) || 1) })}
                                                className="w-16 border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold text-center"
                                            />
                                        </label>
                                        <button type="button" onClick={() => moveQuestion(idx, -1)} disabled={idx === 0} className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-30" title="Naik">
                                            <i className="bi bi-arrow-up text-xs"></i>
                                        </button>
                                        <button type="button" onClick={() => moveQuestion(idx, 1)} disabled={idx === activeTemplate.questions.length - 1} className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-30" title="Turun">
                                            <i className="bi bi-arrow-down text-xs"></i>
                                        </button>
                                        <button type="button" onClick={() => deleteQuestion(q.id)} className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50" title="Hapus soal">
                                            <i className="bi bi-trash text-xs"></i>
                                        </button>
                                    </div>
                                </div>

                                <div>
                                    <label className="block text-[11px] font-bold text-slate-500 mb-1">Pertanyaan (otomatis RTL bila berisi huruf Arab)</label>
                                    <textarea
                                        rows={2}
                                        dir="auto"
                                        value={q.prompt}
                                        onChange={(e) => updateQuestion(q.id, { prompt: e.target.value })}
                                        placeholder="Tulis pertanyaan di sini..."
                                        className={`w-full border border-slate-300 rounded-xl px-3 py-2 text-sm ${
                                            containsArabicText(q.prompt) ? 'font-serif text-base leading-loose' : ''
                                        } ${getAutoTextDir(q.prompt) === 'rtl' ? 'text-right' : ''}`}
                                    />
                                </div>

                                {q.type === 'multiple_choice' && (() => {
                                    const hasMcKey = hasValidMultipleChoiceKey(q);
                                    return (
                                    <div className="space-y-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="text-[11px] font-bold text-slate-500">
                                                Pilihan Jawaban (pilih tombol bulat untuk Kunci Benar):
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    updateQuestion(q.id, {
                                                        correctOptionIndex: hasMcKey ? -1 : 0,
                                                    })
                                                }
                                                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition flex items-center gap-1 ${
                                                    !hasMcKey
                                                        ? 'bg-amber-100 border-amber-400 text-amber-900'
                                                        : 'bg-white border-slate-300 text-slate-600 hover:border-amber-400 hover:text-amber-800'
                                                }`}
                                                title="Kosongkan kunci agar soal PG ini dikoreksi manual"
                                            >
                                                <i className={`bi ${!hasMcKey ? 'bi-check-square-fill' : 'bi-square'}`}></i>
                                                Tanpa Kunci (Manual)
                                            </button>
                                        </div>
                                        {!hasMcKey && (
                                            <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                                                <i className="bi bi-pencil-square mr-1"></i>
                                                Koreksi otomatis dimatikan untuk soal ini — nilai diisi manual saat koreksi.
                                            </div>
                                        )}
                                        {(q.options || []).map((opt, optIdx) => {
                                            const isKeyOpt = hasMcKey && q.correctOptionIndex === optIdx;
                                            return (
                                            <div key={optIdx} className="flex items-center gap-2">
                                                <input
                                                    type="radio"
                                                    name={`key_${q.id}`}
                                                    checked={isKeyOpt}
                                                    onChange={() => updateQuestion(q.id, { correctOptionIndex: optIdx })}
                                                    className="accent-emerald-600 w-4 h-4 shrink-0"
                                                    title="Tandai sebagai jawaban benar"
                                                />
                                                <input
                                                    type="text"
                                                    dir="auto"
                                                    value={opt}
                                                    onChange={(e) => {
                                                        const nextOpts = [...(q.options || [])];
                                                        nextOpts[optIdx] = e.target.value;
                                                        updateQuestion(q.id, { options: nextOpts });
                                                    }}
                                                    placeholder={`Pilihan ${String.fromCharCode(65 + optIdx)}`}
                                                    className={`flex-1 border rounded-lg px-3 py-1.5 ${
                                                        containsArabicText(opt) ? 'font-serif text-sm leading-loose' : 'text-xs'
                                                    } ${getAutoTextDir(opt) === 'rtl' ? 'text-right' : ''} ${
                                                        isKeyOpt
                                                            ? 'border-emerald-400 bg-emerald-50/50 font-semibold'
                                                            : 'border-slate-300'
                                                    }`}
                                                />
                                                <button
                                                    type="button"
                                                    disabled={(q.options || []).length <= 2}
                                                    onClick={() => {
                                                        const nextOpts = (q.options || []).filter((_, i) => i !== optIdx);
                                                        const curKey = hasMcKey ? (q.correctOptionIndex as number) : -1;
                                                        const nextKey = curKey < 0 ? -1 : curKey === optIdx ? -1 : curKey > optIdx ? curKey - 1 : curKey;
                                                        updateQuestion(q.id, { options: nextOpts, correctOptionIndex: nextKey });
                                                    }}
                                                    className="p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30"
                                                >
                                                    <i className="bi bi-x-lg text-xs"></i>
                                                </button>
                                            </div>
                                            );
                                        })}
                                        <button
                                            type="button"
                                            onClick={() => updateQuestion(q.id, { options: [...(q.options || []), ''] })}
                                            className="text-xs font-bold text-blue-600 hover:underline flex items-center gap-1"
                                        >
                                            <i className="bi bi-plus"></i> Tambah Pilihan
                                        </button>
                                    </div>
                                    );
                                })()}

                                {q.type === 'matching' && (
                                    <div className="space-y-2">
                                        <div className="text-[11px] font-bold text-slate-500">Pasangan Benar (Kiri ↔ Kanan — sisi kanan otomatis diacak di HTML peserta):</div>
                                        {(q.matchingPairs || []).map((pair: PsbWrittenTestMatchingPair, pIdx: number) => (
                                            <div key={pair.id} className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto] gap-2 items-center">
                                                <input
                                                    type="text"
                                                    dir="auto"
                                                    value={pair.left}
                                                    onChange={(e) => {
                                                        const nextPairs = [...(q.matchingPairs || [])];
                                                        nextPairs[pIdx] = { ...pair, left: e.target.value };
                                                        updateQuestion(q.id, { matchingPairs: nextPairs });
                                                    }}
                                                    placeholder="Item Kiri"
                                                    className={`border border-slate-300 rounded-lg px-3 py-1.5 ${
                                                        containsArabicText(pair.left) ? 'font-serif text-sm leading-loose' : 'text-xs'
                                                    } ${getAutoTextDir(pair.left) === 'rtl' ? 'text-right' : ''}`}
                                                />
                                                <i className="bi bi-arrow-left-right text-purple-500 hidden sm:inline"></i>
                                                <input
                                                    type="text"
                                                    dir="auto"
                                                    value={pair.right}
                                                    onChange={(e) => {
                                                        const nextPairs = [...(q.matchingPairs || [])];
                                                        nextPairs[pIdx] = { ...pair, right: e.target.value };
                                                        updateQuestion(q.id, { matchingPairs: nextPairs });
                                                    }}
                                                    placeholder="Pasangan Benar"
                                                    className={`border border-emerald-300 bg-emerald-50/40 rounded-lg px-3 py-1.5 ${
                                                        containsArabicText(pair.right) ? 'font-serif text-sm leading-loose' : 'text-xs'
                                                    } ${getAutoTextDir(pair.right) === 'rtl' ? 'text-right' : ''}`}
                                                />
                                                <button
                                                    type="button"
                                                    disabled={(q.matchingPairs || []).length <= 2}
                                                    onClick={() => {
                                                        updateQuestion(q.id, {
                                                            matchingPairs: (q.matchingPairs || []).filter((_, i) => i !== pIdx),
                                                        });
                                                    }}
                                                    className="p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30"
                                                >
                                                    <i className="bi bi-x-lg text-xs"></i>
                                                </button>
                                            </div>
                                        ))}
                                        <button
                                            type="button"
                                            onClick={() => updateQuestion(q.id, {
                                                matchingPairs: [
                                                    ...(q.matchingPairs || []),
                                                    { id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, left: '', right: '' },
                                                ],
                                            })}
                                            className="text-xs font-bold text-purple-600 hover:underline flex items-center gap-1"
                                        >
                                            <i className="bi bi-plus"></i> Tambah Pasangan
                                        </button>
                                    </div>
                                )}

                                {q.type === 'essay' && (
                                    <div>
                                        <label className="block text-[11px] font-bold text-amber-700 mb-1">
                                            Panduan / Kunci Koreksi Isian (Khusus Admin)
                                        </label>
                                        <textarea
                                            rows={2}
                                            dir="auto"
                                            value={q.essayKeyNote || ''}
                                            onChange={(e) => updateQuestion(q.id, { essayKeyNote: e.target.value })}
                                            placeholder="Catatan jawaban ideal atau pedoman penilaian untuk memudahkan koreksi manual..."
                                            className={`w-full border border-amber-300 bg-amber-50/40 rounded-xl px-3 py-2 ${
                                                containsArabicText(q.essayKeyNote) ? 'font-serif text-sm leading-loose' : 'text-xs'
                                            } ${getAutoTextDir(q.essayKeyNote) === 'rtl' ? 'text-right' : ''}`}
                                        />
                                    </div>
                                )}
                            </div>
                        ))
                    )}
                </div>
            </div>

            {/* HTML Preview Modal */}
            {previewHtml !== null && (
                <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
                    <div className="bg-white rounded-2xl w-full max-w-4xl h-[90vh] flex flex-col overflow-hidden shadow-2xl">
                        <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-3">
                            <div className="font-bold text-sm flex items-center gap-2">
                                <i className="bi bi-eye-fill text-amber-400"></i>
                                Pratinjau Lembar Tes: {activeTemplate.name}
                            </div>
                            <button
                                type="button"
                                onClick={() => setPreviewHtml(null)}
                                className="px-3 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold"
                            >
                                Tutup
                            </button>
                        </div>
                        <iframe
                            title="Pratinjau Tes Tertulis PSB"
                            srcDoc={previewHtml}
                            className="flex-1 w-full bg-slate-100 border-0"
                            sandbox="allow-scripts allow-forms allow-modals"
                        />
                    </div>
                </div>
            )}

            <PsbWrittenTestPrintModal
                isOpen={isPrintOpen}
                onClose={() => setIsPrintOpen(false)}
                template={activeTemplate}
                settings={settings}
                currentYear={currentYear}
            />

            <PsbWrittenTestPointsModal
                isOpen={isPointsModalOpen}
                onClose={() => setIsPointsModalOpen(false)}
                questions={activeTemplate.questions}
                onApply={(updatedQuestions, actualTotal) => {
                    updateActive({ questions: updatedQuestions }, true);
                    showToast(`Poin soal berhasil diatur ke total ${actualTotal} poin. Anda tetap bisa mengubah tiap soal secara manual.`, 'success');
                }}
            />

            <PsbSmartInputModal
                isOpen={isSmartInputOpen}
                onClose={() => setIsSmartInputOpen(false)}
                existingCount={activeTemplate.questions.length}
                onApply={(incoming, mode) => {
                    const nextQuestions = mode === 'replace'
                        ? incoming
                        : [...activeTemplate.questions, ...incoming];
                    updateActive({ questions: nextQuestions }, true);
                    showToast(
                        mode === 'replace'
                            ? `${incoming.length} soal berhasil diterapkan menggantikan daftar lama.`
                            : `${incoming.length} soal berhasil ditambahkan ke daftar.`,
                        'success'
                    );
                }}
            />
        </div>
    );
};
