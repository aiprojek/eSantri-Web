
import React, { useState } from 'react';
import { PondokSettings, PsbDesignStyle, PsbConfig, PsbPosterTemplate } from '../../types';
import { useAppContext } from '../../AppContext';
import { generatePosterImage, generatePosterPrompt } from '../../services/aiService';
import { triggerBlobDownload } from '../../utils/blobDownload';

interface PsbPosterMakerProps {
    config: PsbConfig;
    settings: PondokSettings;
    onSave?: (config: PsbConfig) => Promise<void> | void;
}

export const PsbPosterMaker: React.FC<PsbPosterMakerProps> = ({ config, settings, onSave }) => {
    const { showToast, showConfirmation } = useAppContext();
    const [style, setStyle] = useState<PsbDesignStyle>('modern');
    const [ratio, setRatio] = useState<string>('9:16');
    const [details, setDetails] = useState<string>('');
    const [customInfo, setCustomInfo] = useState<string>('');
    const [generatedPrompt, setGeneratedPrompt] = useState<string>('');
    const [generatedImageUrl, setGeneratedImageUrl] = useState<string>('');
    const [imageSource, setImageSource] = useState<'openai' | 'pollinations' | null>(null);
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [isGeneratingImage, setIsGeneratingImage] = useState<boolean>(false);

    // Template State
    const [templateName, setTemplateName] = useState('');
    const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
    const [mobileTab, setMobileTab] = useState<'config' | 'preview'>('config');

    const handleGenerate = async () => {
        setIsLoading(true);
        try {
            const infoString = customInfo.trim() || `Nama Pondok: ${settings.namaPonpes}`;
            const prompt = await generatePosterPrompt(style, ratio, details, infoString);
            setGeneratedPrompt(prompt);
            setGeneratedImageUrl('');
            setImageSource(null);
            setMobileTab('preview');
            showToast("Prompt berhasil dibuat! Silakan salin.", "success");
        } catch (error) {
            showToast("Gagal membuat prompt. Pastikan koneksi internet lancar.", "error");
        } finally {
            setIsLoading(false);
        }
    };

    const copyToClipboard = async () => {
        if (!generatedPrompt) return;
        try {
            await navigator.clipboard.writeText(generatedPrompt);
            showToast("Prompt disalin ke clipboard!", "success");
        } catch {
            try {
                const ta = document.createElement('textarea');
                ta.value = generatedPrompt;
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                ta.remove();
                showToast(
                    ok ? "Prompt disalin ke clipboard!" : "Gagal menyalin prompt. Silakan salin manual.",
                    ok ? "success" : "error"
                );
            } catch {
                showToast("Gagal menyalin prompt. Silakan salin manual.", "error");
            }
        }
    };

    const handleGenerateImage = async () => {
        let prompt = generatedPrompt;
        if (!prompt) {
            setIsLoading(true);
            try {
                const infoString = customInfo.trim() || `Nama Pondok: ${settings.namaPonpes}`;
                prompt = await generatePosterPrompt(style, ratio, details, infoString);
                setGeneratedPrompt(prompt);
            } catch (error) {
                showToast("Gagal membuat prompt poster.", "error");
                setIsLoading(false);
                return;
            } finally {
                setIsLoading(false);
            }
        }

        setIsGeneratingImage(true);
        try {
            const result = await generatePosterImage(prompt, ratio);
            setGeneratedImageUrl(result.imageUrl);
            setImageSource(result.source);
            setMobileTab('preview');
            showToast(
                result.source === 'openai'
                    ? 'Desain poster dibuat via OpenAI.'
                    : 'Desain poster dibuat via fallback generator.',
                'success'
            );
        } catch (error) {
            showToast('Gagal membuat desain poster otomatis.', 'error');
        } finally {
            setIsGeneratingImage(false);
        }
    };

    const handleDownloadImage = async () => {
        if (!generatedImageUrl) return;
        try {
            const res = await fetch(generatedImageUrl);
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
            }
            const blob = await res.blob();
            triggerBlobDownload(blob, `poster-psb-${Date.now()}.png`);
        } catch {
            showToast('Gagal mengunduh gambar poster.', 'error');
        }
    };

    const handleSaveTemplate = async () => {
        if (!onSave) {
            showToast('Anda tidak memiliki akses untuk menyimpan template.', 'error');
            return;
        }
        if (!templateName.trim()) {
            showToast('Nama template tidak boleh kosong.', 'error');
            return;
        }

        const isNew = !activeTemplateId;
        const newTemplate: PsbPosterTemplate = {
            id: activeTemplateId || 'pst_' + Date.now(),
            name: templateName.trim(),
            style,
            ratio,
            customInfo,
            details,
            generatedPrompt
        };

        const updatedTemplates = isNew
            ? [...(config.posterTemplates || []), newTemplate]
            : (config.posterTemplates || []).map(t => t.id === activeTemplateId ? newTemplate : t);

        const newConfig = { ...config, posterTemplates: updatedTemplates };
        try {
            await onSave(newConfig);
            if (isNew) {
                setActiveTemplateId(newTemplate.id);
            }
            showToast(isNew ? 'Template poster disimpan.' : 'Perubahan template disimpan.', 'success');
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan template poster.', 'error');
        }
    };

    const handleLoadTemplate = (templateId: string) => {
        const tpl = config.posterTemplates?.find(t => t.id === templateId);
        if (tpl) {
            setTemplateName(tpl.name);
            setStyle(tpl.style);
            setRatio(tpl.ratio);
            setCustomInfo(tpl.customInfo);
            setDetails(tpl.details);
            setGeneratedPrompt(tpl.generatedPrompt || '');
            setGeneratedImageUrl('');
            setImageSource(null);
            setActiveTemplateId(tpl.id);
            showToast(`Template "${tpl.name}" dimuat.`, 'success');
        }
    };

    const handleDeleteTemplate = (templateId: string) => {
        if (!onSave) return;
        const tplName = config.posterTemplates?.find(t => t.id === templateId)?.name;
        showConfirmation('Hapus Template Poster?', `Hapus arsip "${tplName}"?`, async () => {
            const updatedTemplates = (config.posterTemplates || []).filter(t => t.id !== templateId);
            const newConfig = { ...config, posterTemplates: updatedTemplates };
            try {
                await onSave(newConfig);
                if (activeTemplateId === templateId) {
                    setActiveTemplateId(null);
                    setTemplateName('');
                }
                showToast('Template dihapus.', 'success');
            } catch (err: any) {
                showToast(err?.message || 'Gagal menghapus template poster.', 'error');
            }
        }, { confirmColor: 'red' });
    };

    const handleReset = () => {
        setTemplateName('');
        setActiveTemplateId(null);
        setStyle('modern');
        setRatio('9:16');
        setDetails('');
        setCustomInfo('');
        setGeneratedPrompt('');
        setGeneratedImageUrl('');
        setImageSource(null);
    };

    const ratioOptions = [
        { val: '9:16', label: 'Story/TikTok', icon: 'bi-phone' },
        { val: '1:1', label: 'Square/IG', icon: 'bi-square' },
        { val: '16:9', label: 'Landscape', icon: 'bi-display' },
        { val: 'A4 Portrait', label: 'Cetak A4', icon: 'bi-file-earmark' },
        { val: 'A3 Portrait', label: 'Cetak A3', icon: 'bi-file-earmark-text' },
        { val: 'F4/Folio Portrait', label: 'Cetak F4', icon: 'bi-file-earmark-richtext' }
    ];

    return (
        <div className="flex flex-col gap-4">
            {/* Mobile View Toggle Segmented Control */}
            <div className="lg:hidden flex items-center p-1.5 bg-slate-100/90 rounded-2xl border border-slate-200 shadow-2xs gap-1.5">
                <button
                    type="button"
                    onClick={() => setMobileTab('config')}
                    className={`flex-1 min-w-0 py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                        mobileTab === 'config'
                            ? 'bg-purple-700 text-white shadow-xs ring-1 ring-purple-600/30'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                    }`}
                >
                    <i className="bi bi-sliders text-sm shrink-0"></i>
                    <span className="truncate">1. Form Desain</span>
                </button>
                <button
                    type="button"
                    onClick={() => setMobileTab('preview')}
                    className={`flex-1 min-w-0 py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                        mobileTab === 'preview'
                            ? 'bg-purple-700 text-white shadow-xs ring-1 ring-purple-600/30'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                    }`}
                >
                    <i className="bi bi-image-fill text-sm shrink-0"></i>
                    <span className="truncate">2. Pratinjau AI</span>
                    {generatedPrompt && (
                        <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 ring-2 ring-purple-700" title="Prompt Sudah Dibuat"></span>
                    )}
                </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 min-h-0 lg:h-[calc(100vh-200px)]">
                <div className={`bg-white p-4 sm:p-6 rounded-xl shadow-md overflow-y-auto space-y-6 ${mobileTab === 'config' ? 'block' : 'hidden lg:block'} h-auto lg:h-full`}>
                    <div className="flex items-center gap-3 border-b pb-4">
                        <div className="w-10 h-10 rounded-full bg-purple-100 flex items-center justify-center text-purple-600">
                            <i className="bi bi-stars text-xl"></i>
                        </div>
                        <div>
                            <h2 className="text-xl font-bold text-gray-800">Poster Prompt Maker</h2>
                            <p className="text-xs text-gray-500">Buat prompt untuk AI Image Generator (Midjourney/DALL-E).</p>
                        </div>
                    </div>

                {/* Template Manager */}
                <div className="bg-purple-50 p-4 rounded-lg border border-purple-100">
                    <div className="flex justify-between items-center mb-3">
                        <h3 className="font-bold text-purple-800 text-sm flex items-center gap-2"><i className="bi bi-folder-fill"></i> Manajemen Template</h3>
                        {activeTemplateId && <button onClick={handleReset} className="text-xs text-gray-500 hover:text-gray-700 underline">Reset / Buat Baru</button>}
                    </div>
                    <div className="space-y-3">
                        <div className="flex gap-2">
                            <input type="text" value={templateName} onChange={e => setTemplateName(e.target.value)} placeholder="Nama Template (mis: Kajian Rutin)" className="flex-grow border rounded p-1.5 text-xs focus:ring-purple-500 focus:border-purple-500"/>
                            {onSave && (
                                <button onClick={handleSaveTemplate} className="bg-purple-600 text-white px-3 rounded text-xs shrink-0 hover:bg-purple-700">
                                    {activeTemplateId ? 'Update' : 'Simpan'}
                                </button>
                            )}
                        </div>
                        {config.posterTemplates && config.posterTemplates.length > 0 && (
                            <div className="space-y-1 max-h-24 overflow-y-auto border bg-white rounded p-1 custom-scrollbar">
                                {config.posterTemplates.map(tpl => (
                                    <div key={tpl.id} className={`flex justify-between items-center p-1.5 hover:bg-purple-50 rounded transition-colors text-xs ${activeTemplateId === tpl.id ? 'bg-purple-100 ring-1 ring-purple-300' : ''}`}>
                                        <div className="flex items-center gap-2 overflow-hidden">
                                            <span className="w-2 h-2 rounded-full bg-purple-400 shrink-0"></span>
                                            <span className="font-medium truncate max-w-[150px]">{tpl.name}</span>
                                        </div>
                                        <div className="flex gap-1 shrink-0">
                                            <button onClick={() => handleLoadTemplate(tpl.id)} className="text-blue-600 hover:bg-white p-1 rounded" title="Muat"><i className="bi bi-box-arrow-in-down"></i></button>
                                            {onSave && <button onClick={() => handleDeleteTemplate(tpl.id)} className="text-red-500 hover:bg-white p-1 rounded" title="Hapus"><i className="bi bi-trash"></i></button>}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                <div className="space-y-5">
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">Gaya Desain Poster</label>
                        <select 
                            value={style} 
                            onChange={(e) => setStyle(e.target.value as PsbDesignStyle)} 
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-purple-500 focus:border-purple-500"
                        >
                            <option value="classic">Klasik Tradisional (Islami & Elegan)</option>
                            <option value="modern">Modern Tech (Minimalis & Bersih)</option>
                            <option value="bold">Bold (Tegas & Kontras Tinggi)</option>
                            <option value="dark">Premium Dark (Eksklusif & Sinematik)</option>
                            <option value="ceria">Ceria (Warna-warni untuk TPQ/Anak)</option>
                        </select>
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">Rasio Ukuran</label>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
                            {ratioOptions.map(opt => (
                                <button
                                    key={opt.val}
                                    type="button"
                                    onClick={() => setRatio(opt.val)}
                                    className={`flex flex-col items-center justify-center p-2.5 sm:p-3 rounded-xl border transition-all text-center min-w-0 ${ratio === opt.val ? 'bg-purple-50 border-purple-500 text-purple-700 ring-1 ring-purple-500 font-bold' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                                >
                                    <i className={`bi ${opt.icon} text-base sm:text-lg mb-0.5`}></i>
                                    <span className="text-[11px] sm:text-xs truncate w-full">{opt.label}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">Informasi Utama (Teks pada Poster)</label>
                        <textarea 
                            value={customInfo}
                            onChange={(e) => setCustomInfo(e.target.value)}
                            rows={3}
                            placeholder="Contoh: Penerimaan Santri Baru 2025/2026, Pondok Pesantren Al-Hikmah. Program Unggulan: Tahfidz & Bahasa Arab. Segera Daftar, Kuota Terbatas!"
                            className="w-full border border-gray-300 rounded-lg p-3 text-sm focus:ring-purple-500 focus:border-purple-500 bg-purple-50/20"
                        ></textarea>
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">Detail Visual (Opsional)</label>
                        <textarea 
                            value={details}
                            onChange={(e) => setDetails(e.target.value)}
                            rows={2}
                            placeholder="Contoh: Suasana santri sedang mengaji di taman, latar belakang masjid megah, cahaya matahari sore yang hangat..."
                            className="w-full border border-gray-300 rounded-lg p-3 text-sm focus:ring-purple-500 focus:border-purple-500"
                        ></textarea>
                    </div>

                    <button 
                        onClick={handleGenerate}
                        disabled={isLoading}
                        className="w-full py-3 bg-gradient-to-r from-purple-600 to-blue-600 text-white font-bold rounded-lg hover:from-purple-700 hover:to-blue-700 transition-all flex items-center justify-center gap-2 shadow-md disabled:opacity-70"
                    >
                        {isLoading ? <span className="animate-spin h-5 w-5 border-2 border-white border-t-transparent rounded-full"></span> : <i className="bi bi-magic"></i>}
                        Generate Prompt
                    </button>
                </div>
            </div>

            <div className={`bg-gray-800 p-4 sm:p-6 rounded-xl shadow-md flex flex-col ${mobileTab === 'preview' ? 'block' : 'hidden lg:block'} h-auto lg:h-full text-white relative overflow-hidden`}>
                {/* Decoration */}
                <div className="absolute top-0 right-0 w-64 h-64 bg-purple-500 rounded-full blur-[100px] opacity-20 -mr-20 -mt-20 pointer-events-none"></div>
                
                <h3 className="text-lg font-bold mb-4 flex items-center gap-2 relative z-10">
                    <i className="bi bi-terminal"></i> Hasil Prompt
                </h3>
                
                <div className="flex-grow bg-gray-900 rounded-lg p-4 font-mono text-sm text-gray-300 border border-gray-700 relative overflow-y-auto custom-scrollbar min-h-[140px]">
                    {generatedPrompt ? (
                        <p className="whitespace-pre-wrap leading-relaxed">{generatedPrompt}</p>
                    ) : (
                        <div className="h-full flex flex-col items-center justify-center text-gray-600 opacity-50 py-8">
                            <i className="bi bi-image text-4xl mb-2"></i>
                            <p>Prompt akan muncul di sini...</p>
                        </div>
                    )}
                </div>

                <div className="mt-4 flex justify-end gap-3 relative z-10">
                    <button 
                        onClick={() => {
                            setGeneratedPrompt('');
                            setGeneratedImageUrl('');
                            setImageSource(null);
                        }}
                        className="px-4 py-2 text-sm text-gray-400 hover:text-white transition-colors"
                        disabled={!generatedPrompt}
                    >
                        Bersihkan
                    </button>
                    <button 
                        onClick={copyToClipboard}
                        disabled={!generatedPrompt}
                        className="flex-1 sm:flex-initial justify-center px-4 sm:px-6 py-2 bg-white text-gray-900 font-semibold rounded-lg hover:bg-gray-100 transition-colors flex items-center gap-2 disabled:bg-gray-600 disabled:text-gray-400 text-xs sm:text-sm whitespace-nowrap"
                    >
                        <i className="bi bi-clipboard"></i> Salin Prompt
                    </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                    <button
                        onClick={handleGenerateImage}
                        disabled={isGeneratingImage || isLoading}
                        className="flex-1 sm:flex-initial justify-center px-3 sm:px-4 py-2 bg-teal-600 text-white text-xs sm:text-sm font-semibold rounded-lg hover:bg-teal-700 disabled:opacity-60 flex items-center gap-1.5 whitespace-nowrap"
                    >
                        <i className="bi bi-stars"></i>
                        <span>{isGeneratingImage ? 'Membuat Desain...' : 'Generate Desain Poster'}</span>
                    </button>
                    <button
                        onClick={handleDownloadImage}
                        disabled={!generatedImageUrl}
                        className="flex-1 sm:flex-initial justify-center px-3 sm:px-4 py-2 bg-white text-gray-900 text-xs sm:text-sm font-semibold rounded-lg hover:bg-gray-100 disabled:opacity-60 flex items-center gap-1.5 whitespace-nowrap"
                    >
                        <i className="bi bi-download"></i>
                        <span>Unduh PNG</span>
                    </button>
                </div>

                <div className="mt-3 rounded-lg border border-gray-700 bg-gray-900 p-3">
                    {generatedImageUrl ? (
                        <>
                            <img src={generatedImageUrl} alt="Preview Poster AI" className="mx-auto max-h-72 w-auto rounded-md border border-gray-700 object-contain" />
                            <p className="mt-2 text-center text-[11px] text-gray-400">
                                Sumber gambar: {imageSource === 'openai' ? 'OpenAI BYOK' : 'Fallback Generator'}
                            </p>
                        </>
                    ) : (
                        <p className="text-center text-xs text-gray-500">
                            Preview desain poster akan muncul di sini setelah klik "Generate Desain Poster".
                        </p>
                    )}
                </div>
                
                <div className="mt-4 p-3 bg-gray-700/50 rounded text-xs text-gray-400 border border-gray-600">
                    <p><i className="bi bi-info-circle mr-1"></i> Tips: Salin prompt ini dan tempelkan ke <strong>Midjourney</strong> (/imagine), <strong>Bing Image Creator</strong> (DALL-E 3), atau <strong>Stable Diffusion</strong> untuk membuat gambar.</p>
                </div>
            </div>
        </div>
        </div>
    );
};
