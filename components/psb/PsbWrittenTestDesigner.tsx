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
    getNormalizedMultipleSelectKeys,
    hasValidMultipleChoiceKey,
    hasValidMultipleSelectKey,
    hasValidTrueFalseKey,
} from './utils/psbWrittenTestUtils';
import { parsePsbGelombangNumber } from './utils/psbUtils';
import { PsbWrittenTestPrintModal } from './modals/PsbWrittenTestPrintModal';
import { PsbWrittenTestPointsModal } from './modals/PsbWrittenTestPointsModal';
import { PsbSmartInputModal } from './modals/PsbSmartInputModal';
import { InlineQuestionTextEditor, QuestionTextEditor } from './common/QuestionTextEditor';
import { FormattedQuestionText, getFirstLineDir, sanitizeQuestionImageUrl } from './utils/psbQuestionFormat';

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
    showConfirmation?: (
        title: string,
        message: string,
        onConfirm: () => void,
        options?: { confirmText?: string; confirmColor?: 'red' | 'green' | 'blue' | 'teal' }
    ) => void;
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
    showConfirmation,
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
    const [showLivePreview, setShowLivePreview] = useState(false);
    const [expandedMetaIds, setExpandedMetaIds] = useState<Record<string, boolean>>({});
    const [isSaving, setIsSaving] = useState(false);
    const [numberDrafts, setNumberDrafts] = useState<Record<string, string>>({});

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
        try {
            await onSaveTemplates(next, activeId);
        } catch (err: any) {
            isDirtyRef.current = true;
            showToast(err?.message || 'Gagal menyimpan perubahan soal tes tertulis.', 'error');
        }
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
            void onSaveTemplates(draftRef.current, activeId).catch((err: any) => {
                isDirtyRef.current = true;
                showToast(err?.message || 'Gagal menyimpan perubahan soal tes tertulis.', 'error');
            });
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
        const targetId = activeTemplate.id;
        const targetName = activeTemplate.name;
        const questionCount = activeTemplate.questions?.length || 0;
        const executeDelete = () => {
            const remaining = draftRef.current.filter((t) => t.id !== targetId);
            if (remaining.length === 0) return;
            void commitTemplates(remaining, remaining[0].id);
            onSelectTemplate(remaining[0].id);
            showToast('Template tes dihapus.', 'success');
        };
        if (showConfirmation) {
            showConfirmation(
                'Hapus Template Tes Tertulis?',
                `Template "${targetName}" beserta ${questionCount} soal di dalamnya akan dihapus permanen. Lanjutkan?`,
                executeDelete,
                { confirmText: 'Ya, Hapus', confirmColor: 'red' }
            );
            return;
        }
        executeDelete();
    };

    const addQuestion = (type: PsbWrittenTestQuestionType, insertAfterIndex?: number) => {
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
        } else if (type === 'multiple_select') {
            q = {
                id: baseId,
                type: 'multiple_select',
                prompt: '',
                points: 15,
                options: ['', '', '', ''],
                correctOptionIndices: [0, 1],
            };
        } else if (type === 'true_false') {
            q = {
                id: baseId,
                type: 'true_false',
                prompt: '',
                points: 5,
                trueFalseAnswer: true,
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
                essayLines: 4,
            };
        }
        const nextQuestions = [...activeTemplate.questions];
        const insertAt =
            typeof insertAfterIndex === 'number' && insertAfterIndex >= -1 && insertAfterIndex < nextQuestions.length
                ? insertAfterIndex + 1
                : nextQuestions.length;
        nextQuestions.splice(insertAt, 0, q);
        updateActive({ questions: nextQuestions });
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                const card = document.getElementById(`wt-q-card-${baseId}`);
                if (card) {
                    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
                const editor = document.querySelector<HTMLElement>(`[data-editor-id="prompt_${baseId}"]`);
                if (editor) {
                    editor.focus();
                }
            });
        });
    };

    const renderAddQuestionBar = (insertAfterIndex: number, isLast: boolean) => {
        if (isLast) {
            return (
                <div className="bg-slate-50/90 rounded-2xl border-2 border-dashed border-slate-300 hover:border-teal-400 transition p-3.5 flex flex-wrap items-center justify-between gap-2.5">
                    <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                        <i className="bi bi-plus-circle-dotted text-teal-600 text-sm"></i>
                        Tambah Soal Berikutnya:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                        <button
                            type="button"
                            onClick={() => addQuestion('multiple_choice', insertAfterIndex)}
                            className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1"
                        >
                            <i className="bi bi-plus-circle"></i> PG
                        </button>
                        <button
                            type="button"
                            onClick={() => addQuestion('multiple_select', insertAfterIndex)}
                            className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1"
                        >
                            <i className="bi bi-ui-checks"></i> PG Kompleks
                        </button>
                        <button
                            type="button"
                            onClick={() => addQuestion('true_false', insertAfterIndex)}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1"
                        >
                            <i className="bi bi-toggle-on"></i> B / S
                        </button>
                        <button
                            type="button"
                            onClick={() => addQuestion('matching', insertAfterIndex)}
                            className="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-1"
                        >
                            <i className="bi bi-plus-circle"></i> Jodoh
                        </button>
                        <button
                            type="button"
                            onClick={() => addQuestion('essay', insertAfterIndex)}
                            className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1"
                        >
                            <i className="bi bi-plus-circle"></i> Isian
                        </button>
                        <button
                            type="button"
                            onClick={() => setIsSmartInputOpen(true)}
                            className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1"
                            title="Tempel soal dari Word atau teks biasa dan deteksi jenis soal otomatis"
                        >
                            <i className="bi bi-magic"></i> Smart Input
                        </button>
                    </div>
                </div>
            );
        }

        return (
            <div className="flex flex-wrap items-center gap-1.5 px-2 py-1 opacity-75 hover:opacity-100 focus-within:opacity-100 transition">
                <span className="h-px flex-1 bg-slate-200 min-w-[16px]" aria-hidden="true"></span>
                <span className="text-[10.5px] font-bold text-slate-400 mr-0.5">+ Sisipkan:</span>
                <button
                    type="button"
                    onClick={() => addQuestion('multiple_choice', insertAfterIndex)}
                    className="px-2 py-0.5 rounded-md border border-blue-200 bg-white hover:bg-blue-50 text-blue-700 text-[10.5px] font-bold transition"
                >
                    PG
                </button>
                <button
                    type="button"
                    onClick={() => addQuestion('multiple_select', insertAfterIndex)}
                    className="px-2 py-0.5 rounded-md border border-sky-200 bg-white hover:bg-sky-50 text-sky-700 text-[10.5px] font-bold transition"
                >
                    PG Kompleks
                </button>
                <button
                    type="button"
                    onClick={() => addQuestion('true_false', insertAfterIndex)}
                    className="px-2 py-0.5 rounded-md border border-emerald-200 bg-white hover:bg-emerald-50 text-emerald-700 text-[10.5px] font-bold transition"
                >
                    B / S
                </button>
                <button
                    type="button"
                    onClick={() => addQuestion('matching', insertAfterIndex)}
                    className="px-2 py-0.5 rounded-md border border-purple-200 bg-white hover:bg-purple-50 text-purple-700 text-[10.5px] font-bold transition"
                >
                    Jodoh
                </button>
                <button
                    type="button"
                    onClick={() => addQuestion('essay', insertAfterIndex)}
                    className="px-2 py-0.5 rounded-md border border-amber-200 bg-white hover:bg-amber-50 text-amber-700 text-[10.5px] font-bold transition"
                >
                    Isian
                </button>
                <span className="h-px flex-1 bg-slate-200 min-w-[16px]" aria-hidden="true"></span>
            </div>
        );
    };

    const duplicateQuestion = (index: number) => {
        if (!activeTemplate) return;
        const src = activeTemplate.questions[index];
        if (!src) return;
        const copy: PsbWrittenTestQuestion = {
            ...src,
            id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            options: src.options ? [...src.options] : undefined,
            correctOptionIndices: src.correctOptionIndices ? [...src.correctOptionIndices] : undefined,
            matchingPairs: src.matchingPairs
                ? src.matchingPairs.map((p) => ({ ...p, id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }))
                : undefined,
        };
        const arr = [...activeTemplate.questions];
        arr.splice(index + 1, 0, copy);
        updateActive({ questions: arr });
        showToast('Soal diduplikasi.', 'success');
    };

    const handleUploadQuestionImage = (qid: string, file?: File | null) => {
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            showToast('Pilih file gambar (PNG, JPG, atau WebP).', 'error');
            return;
        }
        const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
        if (file.size > MAX_IMAGE_BYTES) {
            showToast('Ukuran gambar terlalu besar (maksimal 10 MB sebelum dikompres).', 'error');
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const maxW = 960;
                const scale = img.width > maxW ? maxW / img.width : 1;
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(img.width * scale));
                canvas.height = Math.max(1, Math.round(img.height * scale));
                const ctx = canvas.getContext('2d');
                if (!ctx) return;
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
                updateQuestion(qid, { imageDataUrl: dataUrl });
                showToast('Gambar soal berhasil ditambahkan & dikompres otomatis.', 'success');
            };
            img.onerror = () => showToast('Gagal membaca file gambar.', 'error');
            img.src = String(reader.result || '');
        };
        reader.readAsDataURL(file);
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
    const gelombangOptions = (() => {
        const set = new Set<number>([1, 2, 3]);
        if (config.activeGelombang) {
            set.add(parsePsbGelombangNumber(config.activeGelombang, 1));
        }
        (config.templates || []).forEach((ft) => {
            if (ft.gelombang) set.add(parsePsbGelombangNumber(ft.gelombang, 1));
        });
        draftTemplates.forEach((wt) => {
            if (wt.gelombang) set.add(parsePsbGelombangNumber(wt.gelombang, 1));
        });
        return Array.from(set).sort((a, b) => a - b);
    })();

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
                                {t.name}{t.gelombang ? ` [Gel. ${t.gelombang}]` : ''} ({t.questions.length} soal)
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
                                value={numberDrafts[`kkm_${activeTemplate.id}`] ?? String(activeTemplate.passingScore ?? config.writtenTestConfig?.passingScoreDefault ?? 70)}
                                onChange={(e) => {
                                    const raw = e.target.value;
                                    const key = `kkm_${activeTemplate.id}`;
                                    setNumberDrafts((prev) => ({ ...prev, [key]: raw }));
                                    if (raw.trim() !== '' && Number.isFinite(Number(raw))) {
                                        updateActive({ passingScore: Math.max(0, Math.min(100, Number(raw))) });
                                    }
                                }}
                                onBlur={() => {
                                    const key = `kkm_${activeTemplate.id}`;
                                    const raw = numberDrafts[key];
                                    if (raw !== undefined) {
                                        const num = raw.trim() === '' || !Number.isFinite(Number(raw)) ? 70 : Math.max(0, Math.min(100, Number(raw)));
                                        updateActive({ passingScore: num });
                                        setNumberDrafts((prev) => {
                                            const next = { ...prev };
                                            delete next[key];
                                            return next;
                                        });
                                    }
                                }}
                                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1">Gelombang Target</label>
                            <select
                                value={activeTemplate.gelombang || 0}
                                onChange={(e) => {
                                    const nextWave = Number(e.target.value);
                                    updateActive({ gelombang: nextWave >= 1 ? Math.floor(nextWave) : undefined });
                                }}
                                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs bg-white"
                                title="Ikat paket soal ini ke gelombang pendaftaran tertentu atau semua gelombang"
                            >
                                <option value={0}>Semua Gelombang</option>
                                {gelombangOptions.map((w) => (
                                    <option key={w} value={w}>Gelombang {w}</option>
                                ))}
                            </select>
                        </div>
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

                    <QuestionTextEditor
                        key={`instr_${activeTemplate.id}`}
                        label="Petunjuk Pengerjaan"
                        labelClassName="text-xs font-bold text-slate-600"
                        rows={3}
                        value={activeTemplate.instructions || ''}
                        onChange={(next) => updateActive({ instructions: next })}
                        placeholder="Tuliskan petunjuk pengerjaan untuk peserta..."
                    />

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
                                value={numberDrafts[`dur_${activeTemplate.id}`] ?? String(activeTemplate.durationMinutes ?? 0)}
                                onChange={(e) => {
                                    const raw = e.target.value;
                                    const key = `dur_${activeTemplate.id}`;
                                    setNumberDrafts((prev) => ({ ...prev, [key]: raw }));
                                    if (raw.trim() !== '' && Number.isFinite(Number(raw))) {
                                        updateActive({ durationMinutes: Math.max(0, Math.min(360, Number(raw))) });
                                    }
                                }}
                                onBlur={() => {
                                    const key = `dur_${activeTemplate.id}`;
                                    const raw = numberDrafts[key];
                                    if (raw !== undefined) {
                                        const num = raw.trim() === '' || !Number.isFinite(Number(raw)) ? 0 : Math.max(0, Math.min(360, Number(raw)));
                                        updateActive({ durationMinutes: num });
                                        setNumberDrafts((prev) => {
                                            const next = { ...prev };
                                            delete next[key];
                                            return next;
                                        });
                                    }
                                }}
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
                        <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Tata Letak Kolom Pilihan Ganda
                            </label>
                            <select
                                value={String(activeTemplate.optionsColumns || 'auto')}
                                onChange={(e) => {
                                    const v = e.target.value;
                                    updateActive({ optionsColumns: v === '1' ? 1 : v === '2' ? 2 : 'auto' });
                                }}
                                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white font-semibold"
                            >
                                <option value="auto">Otomatis (2 kolom bila jawaban singkat)</option>
                                <option value="1">1 Kolom (Ke bawah)</option>
                                <option value="2">2 Kolom (Hemat kertas)</option>
                            </select>
                        </div>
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
                        <div className="flex flex-wrap gap-1.5">
                            <button
                                type="button"
                                onClick={() => setShowLivePreview((p) => !p)}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 border transition ${
                                    showLivePreview
                                        ? 'bg-teal-700 border-teal-700 text-white shadow-2xs'
                                        : 'bg-teal-50 border-teal-200 text-teal-800 hover:bg-teal-100'
                                }`}
                                title="Tampilkan pratinjau langsung seluruh soal (seperti hasil cetak & rumus)"
                            >
                                <i className={`bi ${showLivePreview ? 'bi-layout-split' : 'bi-eye-fill'}`}></i>
                                {showLivePreview ? 'Mode Edit' : 'Live Preview'}
                            </button>
                            <button
                                type="button"
                                onClick={() => setIsSmartInputOpen(true)}
                                className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 shadow-2xs"
                                title="Tempel soal dari Word atau teks biasa dan deteksi jenis soal otomatis"
                            >
                                <i className="bi bi-magic"></i> Smart Input
                            </button>
                            <button
                                type="button"
                                onClick={() => addQuestion('multiple_choice')}
                                className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1"
                            >
                                <i className="bi bi-plus-circle"></i> PG
                            </button>
                            <button
                                type="button"
                                onClick={() => addQuestion('multiple_select')}
                                className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1"
                                title="Pilihan Ganda Kompleks (lebih dari satu jawaban benar)"
                            >
                                <i className="bi bi-ui-checks"></i> PG Kompleks
                            </button>
                            <button
                                type="button"
                                onClick={() => addQuestion('true_false')}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1"
                            >
                                <i className="bi bi-toggle-on"></i> B / S
                            </button>
                            <button
                                type="button"
                                onClick={() => addQuestion('matching')}
                                className="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-1"
                            >
                                <i className="bi bi-plus-circle"></i> Jodoh
                            </button>
                            <button
                                type="button"
                                onClick={() => addQuestion('essay')}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1"
                            >
                                <i className="bi bi-plus-circle"></i> Isian
                            </button>
                        </div>
                    </div>

                    {showLivePreview && activeTemplate.questions.length > 0 && (
                        <div className="bg-white rounded-2xl border-2 border-teal-200 p-5 shadow-sm space-y-4">
                            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                                <div className="text-xs font-extrabold uppercase tracking-wide text-teal-800 flex items-center gap-1.5">
                                    <i className="bi bi-file-earmark-richtext"></i>
                                    Pratinjau Langsung Soal ({activeTemplate.questions.length} Soal · {totalPoints} Poin)
                                </div>
                                <span className="text-[10.5px] text-slate-500">Arab RTL · Rumus KaTeX · Stimulus · Gambar</span>
                            </div>
                            {(() => {
                                let lastSec = '';
                                return activeTemplate.questions.map((q, i) => {
                                    const sec = q.section?.trim() || '';
                                    const showSec = Boolean(sec && sec !== lastSec);
                                    if (sec) lastSec = sec;
                                    const safeImg = sanitizeQuestionImageUrl(q.imageDataUrl);
                                    const opts = q.options || [];
                                    const twoCol =
                                        activeTemplate.optionsColumns === 2 ||
                                        ((activeTemplate.optionsColumns || 'auto') === 'auto' &&
                                            opts.length >= 4 &&
                                            opts.every((o) => o.length <= 36 && !o.includes('\n')));
                                    return (
                                        <React.Fragment key={`pv_${q.id}`}>
                                            {showSec && (
                                                <div
                                                    dir={getAutoTextDir(sec)}
                                                    className={`pt-2 pb-1 border-b-2 border-slate-800 text-xs font-black uppercase text-slate-900 ${
                                                        containsArabicText(sec) ? 'font-serif text-sm' : ''
                                                    } ${getAutoTextDir(sec) === 'rtl' ? 'text-right' : 'text-left'}`}
                                                >
                                                    <FormattedQuestionText text={sec} inline dir={getAutoTextDir(sec)} />
                                                </div>
                                            )}
                                            <div className="border-b border-dashed border-slate-200 pb-3 last:border-b-0 space-y-2 text-xs text-slate-900">
                                                <div dir={getFirstLineDir(q.prompt)} className="flex items-start gap-2">
                                                    <span className="font-extrabold shrink-0">{i + 1}.</span>
                                                    <div className="flex-1 min-w-0 space-y-1.5">
                                                        {q.stimulus?.trim() && (
                                                            <div className="p-2 rounded-lg border border-slate-300 bg-slate-50 text-[11px]">
                                                                <FormattedQuestionText text={q.stimulus} />
                                                            </div>
                                                        )}
                                                        {safeImg && (
                                                            <figure className="text-center">
                                                                <img src={safeImg} alt={`Gambar ${i + 1}`} className="max-h-48 mx-auto rounded border border-slate-200 object-contain" referrerPolicy="no-referrer" />
                                                                {q.imageCaption?.trim() && <figcaption className="text-[10px] text-slate-500 italic">{q.imageCaption.trim()}</figcaption>}
                                                            </figure>
                                                        )}
                                                        <FormattedQuestionText text={q.prompt || '(Pertanyaan belum diisi)'} className="font-semibold text-[13px]" />
                                                    </div>
                                                    <span dir="ltr" className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 shrink-0">
                                                        {q.points} poin
                                                    </span>
                                                </div>
                                                {(q.type === 'multiple_choice' || q.type === 'multiple_select') && (
                                                    <div className={`pl-5 ${twoCol ? 'grid grid-cols-1 sm:grid-cols-2 gap-1.5' : 'space-y-1'}`}>
                                                        {opts.map((opt, oi) => {
                                                            const isKey =
                                                                q.type === 'multiple_choice'
                                                                    ? hasValidMultipleChoiceKey(q) && q.correctOptionIndex === oi
                                                                    : getNormalizedMultipleSelectKeys(q).includes(oi);
                                                            return (
                                                                <div key={oi} className={`flex items-start gap-1.5 px-2 py-0.5 rounded ${isKey ? 'bg-emerald-50 border border-emerald-300 font-semibold' : ''}`}>
                                                                    <span className={`font-bold shrink-0 ${q.type === 'multiple_select' ? 'text-[10px] border border-slate-600 px-1 rounded-sm' : ''}`}>
                                                                        {String.fromCharCode(65 + oi)}.
                                                                    </span>
                                                                    <FormattedQuestionText text={opt || '-'} inline dir={getAutoTextDir(opt)} />
                                                                    {isKey && <i className="bi bi-check-lg text-emerald-700 ml-auto shrink-0"></i>}
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                                {q.type === 'true_false' && (
                                                    <div className="pl-5 flex gap-2">
                                                        {[true, false].map((v) => {
                                                            const isKey = hasValidTrueFalseKey(q) && q.trueFalseAnswer === v;
                                                            return (
                                                                <span key={String(v)} className={`px-3 py-0.5 rounded-full border text-[11px] font-bold ${isKey ? 'bg-emerald-50 border-emerald-400 text-emerald-800' : 'border-slate-300 text-slate-500'}`}>
                                                                    {v ? 'Benar' : 'Salah'} {isKey && '✓'}
                                                                </span>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                                {q.type === 'matching' && (
                                                    <div className="pl-5 space-y-1">
                                                        {(q.matchingPairs || []).map((p) => (
                                                            <div key={p.id} className="flex items-center gap-2 text-[11px]">
                                                                <FormattedQuestionText text={p.left || '-'} inline />
                                                                <i className="bi bi-arrow-left-right text-purple-500"></i>
                                                                <FormattedQuestionText text={p.right || '-'} inline className="font-semibold text-emerald-800" />
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                                {q.type === 'essay' && (
                                                    <div className="pl-5 space-y-1.5">
                                                        {Array.from({ length: Math.min(4, Math.max(2, q.essayLines || 3)) }).map((_, li) => (
                                                            <div key={li} className="border-b border-dotted border-slate-300 h-3"></div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        </React.Fragment>
                                    );
                                });
                            })()}
                        </div>
                    )}

                    {activeTemplate.questions.length === 0 ? (
                        <div className="bg-white rounded-2xl border-2 border-dashed border-slate-200 p-10 text-center space-y-2">
                            <i className="bi bi-journal-plus text-4xl text-slate-300"></i>
                            <div className="font-bold text-slate-700 text-sm">Belum Ada Soal</div>
                            <p className="text-xs text-slate-500">Klik tombol <strong>PG</strong>, <strong>PG Kompleks</strong>, <strong>B / S</strong>, <strong>Jodoh</strong>, atau <strong>Isian</strong> di atas untuk mulai menyusun soal.</p>
                        </div>
                    ) : !showLivePreview ? (
                        activeTemplate.questions.map((q, idx) => {
                            const hasExtraData = Boolean(q.section?.trim() || q.stimulus?.trim() || q.imageDataUrl);
                            const isMetaOpen = Boolean(expandedMetaIds[q.id] ?? hasExtraData);
                            const safeImg = sanitizeQuestionImageUrl(q.imageDataUrl);
                            const isLastQuestion = idx === activeTemplate.questions.length - 1;
                            return (
                            <React.Fragment key={q.id}>
                            <div id={`wt-q-card-${q.id}`} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3 scroll-mt-24">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                                    <div className="flex items-center gap-2">
                                        <span className="w-7 h-7 rounded-lg bg-slate-800 text-white text-xs font-bold flex items-center justify-center">
                                            {idx + 1}
                                        </span>
                                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                            q.type === 'multiple_choice'
                                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                                : q.type === 'multiple_select'
                                                ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                                : q.type === 'true_false'
                                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                : q.type === 'matching'
                                                ? 'bg-purple-50 text-purple-700 border border-purple-200'
                                                : 'bg-amber-50 text-amber-700 border border-amber-200'
                                        }`}>
                                            {q.type === 'multiple_choice'
                                                ? 'Pilihan Ganda (Auto)'
                                                : q.type === 'multiple_select'
                                                ? 'PG Kompleks (Auto)'
                                                : q.type === 'true_false'
                                                ? 'Benar / Salah (Auto)'
                                                : q.type === 'matching'
                                                ? 'Menjodohkan (Auto)'
                                                : 'Isian (Manual)'}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setExpandedMetaIds((prev) => ({
                                                    ...prev,
                                                    [q.id]: !isMetaOpen,
                                                }))
                                            }
                                            className={`px-2 py-0.5 rounded-lg border text-[10.5px] font-bold flex items-center gap-1 transition ${
                                                isMetaOpen || hasExtraData
                                                    ? 'bg-teal-50 border-teal-300 text-teal-800'
                                                    : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800'
                                            }`}
                                            title="Tambah Bagian, Teks Bacaan (Stimulus), atau Gambar Soal"
                                        >
                                            <i className="bi bi-card-image"></i>
                                            Bagian / Bacaan / Gambar
                                        </button>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <label className="flex items-center gap-1 text-xs font-semibold text-slate-600">
                                            Poin:
                                            <input
                                                type="number"
                                                min={1}
                                                step="any"
                                                value={numberDrafts[`pts_${q.id}`] ?? String(q.points)}
                                                onChange={(e) => {
                                                    const raw = e.target.value;
                                                    const key = `pts_${q.id}`;
                                                    setNumberDrafts((prev) => ({ ...prev, [key]: raw }));
                                                    const num = Number(raw);
                                                    if (raw.trim() !== '' && Number.isFinite(num) && num >= 0.1) {
                                                        updateQuestion(q.id, { points: num });
                                                    }
                                                }}
                                                onBlur={() => {
                                                    const key = `pts_${q.id}`;
                                                    const raw = numberDrafts[key];
                                                    if (raw !== undefined) {
                                                        const num = Number(raw);
                                                        const valid = raw.trim() !== '' && Number.isFinite(num) && num >= 0.1 ? num : 1;
                                                        updateQuestion(q.id, { points: valid });
                                                        setNumberDrafts((prev) => {
                                                            const next = { ...prev };
                                                            delete next[key];
                                                            return next;
                                                        });
                                                    }
                                                }}
                                                className="w-16 border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold text-center"
                                            />
                                        </label>
                                        <button type="button" onClick={() => duplicateQuestion(idx)} className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50" title="Duplikat soal">
                                            <i className="bi bi-copy text-xs"></i>
                                        </button>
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

                                {isMetaOpen && (
                                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                                        <div>
                                            <label className="block text-[10.5px] font-bold text-slate-600 mb-1">
                                                Bagian / Judul Kelompok Soal (Opsional)
                                            </label>
                                            <input
                                                type="text"
                                                dir="auto"
                                                value={q.section || ''}
                                                onChange={(e) => updateQuestion(q.id, { section: e.target.value })}
                                                placeholder="Contoh: Bagian A: Pilihan Ganda atau ثانياً: النواسخ"
                                                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                                            />
                                        </div>
                                        <QuestionTextEditor
                                            label="Teks Bacaan / Stimulus / Ayat Pengantar (Opsional)"
                                            rows={2}
                                            variant="teal"
                                            value={q.stimulus || ''}
                                            onChange={(next) => updateQuestion(q.id, { stimulus: next })}
                                            placeholder="Tempel teks bacaan, kutipan kitab, ayat, atau pengantar soal..."
                                        />
                                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr] gap-2">
                                            <div>
                                                <label className="block text-[10.5px] font-bold text-slate-600 mb-1">
                                                    Gambar Soal (Upload Otomatis Kompres / URL HTTPS)
                                                </label>
                                                <div className="flex items-center gap-1.5">
                                                    <label className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer shrink-0 flex items-center gap-1">
                                                        <i className="bi bi-upload"></i> Pilih File
                                                        <input
                                                            type="file"
                                                            accept="image/*"
                                                            className="hidden"
                                                            onChange={(e) => {
                                                                handleUploadQuestionImage(q.id, e.target.files?.[0]);
                                                                e.target.value = '';
                                                            }}
                                                        />
                                                    </label>
                                                    <input
                                                        type="text"
                                                        value={q.imageDataUrl?.startsWith('data:') ? '' : q.imageDataUrl || ''}
                                                        onChange={(e) => updateQuestion(q.id, { imageDataUrl: e.target.value })}
                                                        placeholder="atau tempel https://..."
                                                        className="flex-1 min-w-0 border border-slate-300 rounded-lg px-2 py-1.5 text-[11px] bg-white"
                                                    />
                                                    {q.imageDataUrl && (
                                                        <button
                                                            type="button"
                                                            onClick={() => updateQuestion(q.id, { imageDataUrl: '', imageCaption: '' })}
                                                            className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                                                            title="Hapus gambar"
                                                        >
                                                            <i className="bi bi-x-lg text-[10px]"></i>
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                            <div>
                                                <label className="block text-[10.5px] font-bold text-slate-600 mb-1">
                                                    Keterangan Gambar (Opsional)
                                                </label>
                                                <input
                                                    type="text"
                                                    value={q.imageCaption || ''}
                                                    onChange={(e) => updateQuestion(q.id, { imageCaption: e.target.value })}
                                                    placeholder="Contoh: Gambar 1. Diagram segitiga"
                                                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-[11px] bg-white"
                                                />
                                            </div>
                                        </div>
                                        {safeImg && (
                                            <div className="pt-1">
                                                <img src={safeImg} alt="Pratinjau gambar soal" className="max-h-32 rounded-lg border border-slate-200 object-contain bg-white" referrerPolicy="no-referrer" />
                                            </div>
                                        )}
                                    </div>
                                )}

                                <QuestionTextEditor
                                    label="Pertanyaan (otomatis RTL per baris & dukung rumus LaTeX $...$)"
                                    rows={2}
                                    value={q.prompt}
                                    onChange={(next) => updateQuestion(q.id, { prompt: next })}
                                    placeholder="Tulis pertanyaan di sini..."
                                    editorId={`prompt_${q.id}`}
                                    showHint
                                />

                                {q.type === 'multiple_select' && (() => {
                                    const keys = getNormalizedMultipleSelectKeys(q);
                                    const hasKey = hasValidMultipleSelectKey(q);
                                    return (
                                        <div className="space-y-2">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="text-[11px] font-bold text-slate-500">
                                                    Pilihan PG Kompleks (centang semua jawaban benar · klik isian untuk toolbar B / I / U / Rumus):
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => updateQuestion(q.id, { correctOptionIndices: hasKey ? [] : [0] })}
                                                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition flex items-center gap-1 ${
                                                        !hasKey
                                                            ? 'bg-amber-100 border-amber-400 text-amber-900'
                                                            : 'bg-white border-slate-300 text-slate-600 hover:border-amber-400 hover:text-amber-800'
                                                    }`}
                                                >
                                                    <i className={`bi ${!hasKey ? 'bi-check-square-fill' : 'bi-square'}`}></i>
                                                    Tanpa Kunci (Manual)
                                                </button>
                                            </div>
                                            {(q.options || []).map((opt, optIdx) => {
                                                const isKeyOpt = keys.includes(optIdx);
                                                return (
                                                    <div key={optIdx} className="flex items-center gap-2">
                                                        <input
                                                            type="checkbox"
                                                            checked={isKeyOpt}
                                                            onChange={(e) => {
                                                                const nextSet = new Set(keys);
                                                                if (e.target.checked) nextSet.add(optIdx);
                                                                else nextSet.delete(optIdx);
                                                                updateQuestion(q.id, { correctOptionIndices: Array.from(nextSet).sort((a, b) => a - b) });
                                                            }}
                                                            className="accent-emerald-600 w-4 h-4 shrink-0"
                                                            title="Tandai sebagai salah satu jawaban benar"
                                                        />
                                                        <InlineQuestionTextEditor
                                                            value={opt}
                                                            onChange={(nextVal) => {
                                                                const nextOpts = [...(q.options || [])];
                                                                nextOpts[optIdx] = nextVal;
                                                                updateQuestion(q.id, { options: nextOpts });
                                                            }}
                                                            placeholder={`Pilihan ${String.fromCharCode(65 + optIdx)}`}
                                                            className={
                                                                isKeyOpt
                                                                    ? 'border-emerald-400 bg-emerald-50/50 font-semibold'
                                                                    : 'border-slate-300 bg-white'
                                                            }
                                                        />
                                                        <button
                                                            type="button"
                                                            disabled={(q.options || []).length <= 2}
                                                            onClick={() => {
                                                                const nextOpts = (q.options || []).filter((_, i) => i !== optIdx);
                                                                const nextKeys = keys
                                                                    .filter((k) => k !== optIdx)
                                                                    .map((k) => (k > optIdx ? k - 1 : k));
                                                                updateQuestion(q.id, { options: nextOpts, correctOptionIndices: nextKeys });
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
                                                className="text-xs font-bold text-sky-600 hover:underline flex items-center gap-1"
                                            >
                                                <i className="bi bi-plus"></i> Tambah Pilihan
                                            </button>
                                        </div>
                                    );
                                })()}

                                {q.type === 'true_false' && (() => {
                                    const hasKey = hasValidTrueFalseKey(q);
                                    return (
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="text-[11px] font-bold text-slate-500 mr-1">Kunci Jawaban:</span>
                                            <button
                                                type="button"
                                                onClick={() => updateQuestion(q.id, { trueFalseAnswer: true })}
                                                className={`px-3 py-1.5 rounded-lg border text-xs font-bold ${
                                                    hasKey && q.trueFalseAnswer === true
                                                        ? 'bg-emerald-600 text-white border-emerald-600'
                                                        : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'
                                                }`}
                                            >
                                                ✓ Benar (صحيح)
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => updateQuestion(q.id, { trueFalseAnswer: false })}
                                                className={`px-3 py-1.5 rounded-lg border text-xs font-bold ${
                                                    hasKey && q.trueFalseAnswer === false
                                                        ? 'bg-rose-600 text-white border-rose-600'
                                                        : 'bg-white text-slate-700 border-slate-300 hover:bg-rose-50'
                                                }`}
                                            >
                                                ✗ Salah (خطأ)
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => updateQuestion(q.id, { trueFalseAnswer: undefined })}
                                                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold ${
                                                    !hasKey
                                                        ? 'bg-amber-100 border-amber-400 text-amber-900'
                                                        : 'bg-white border-slate-300 text-slate-600 hover:bg-amber-50'
                                                }`}
                                            >
                                                Tanpa Kunci (Manual)
                                            </button>
                                        </div>
                                    );
                                })()}

                                {q.type === 'multiple_choice' && (() => {
                                    const hasMcKey = hasValidMultipleChoiceKey(q);
                                    return (
                                    <div className="space-y-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="text-[11px] font-bold text-slate-500">
                                                Pilihan Jawaban (pilih tombol bulat untuk Kunci Benar · klik isian untuk toolbar B / I / U / Rumus):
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
                                                <InlineQuestionTextEditor
                                                    value={opt}
                                                    onChange={(nextVal) => {
                                                        const nextOpts = [...(q.options || [])];
                                                        nextOpts[optIdx] = nextVal;
                                                        updateQuestion(q.id, { options: nextOpts });
                                                    }}
                                                    placeholder={`Pilihan ${String.fromCharCode(65 + optIdx)}`}
                                                    className={
                                                        isKeyOpt
                                                            ? 'border-emerald-400 bg-emerald-50/50 font-semibold'
                                                            : 'border-slate-300 bg-white'
                                                    }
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
                                                <InlineQuestionTextEditor
                                                    value={pair.left}
                                                    onChange={(nextVal) => {
                                                        const nextPairs = [...(q.matchingPairs || [])];
                                                        nextPairs[pIdx] = { ...pair, left: nextVal };
                                                        updateQuestion(q.id, { matchingPairs: nextPairs });
                                                    }}
                                                    placeholder="Item Kiri"
                                                    className="border-slate-300 bg-white"
                                                />
                                                <i className="bi bi-arrow-left-right text-purple-500 hidden sm:inline"></i>
                                                <InlineQuestionTextEditor
                                                    value={pair.right}
                                                    onChange={(nextVal) => {
                                                        const nextPairs = [...(q.matchingPairs || [])];
                                                        nextPairs[pIdx] = { ...pair, right: nextVal };
                                                        updateQuestion(q.id, { matchingPairs: nextPairs });
                                                    }}
                                                    placeholder="Pasangan Benar"
                                                    className="border-emerald-300 bg-emerald-50/40"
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
                                    <div className="space-y-2">
                                        <QuestionTextEditor
                                            label="Panduan / Kunci Koreksi Isian (Khusus Admin)"
                                            rows={2}
                                            variant="amber"
                                            value={q.essayKeyNote || ''}
                                            onChange={(next) => updateQuestion(q.id, { essayKeyNote: next })}
                                            placeholder="Catatan jawaban ideal atau pedoman penilaian untuk memudahkan koreksi manual..."
                                        />
                                        <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-slate-600">
                                            Baris jawab cetak khusus soal ini:
                                            <input
                                                type="number"
                                                min={2}
                                                max={15}
                                                value={q.essayLines ?? ''}
                                                placeholder="Default"
                                                onChange={(e) => {
                                                    const raw = e.target.value.trim();
                                                    updateQuestion(q.id, {
                                                        essayLines: raw ? Math.min(15, Math.max(2, Number(raw) || 4)) : undefined,
                                                    });
                                                }}
                                                className="w-20 border border-slate-300 rounded-lg px-2 py-1 text-center text-[11px]"
                                            />
                                        </label>
                                    </div>
                                )}
                            </div>
                            {renderAddQuestionBar(idx, isLastQuestion)}
                            </React.Fragment>
                            );
                        })
                    ) : null}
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
