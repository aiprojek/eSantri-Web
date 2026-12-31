import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { PondokSettings, PsbWrittenTestTemplate } from '../../../types';
import { printToPdfNative } from '../../../utils/pdfGenerator';
import { getKopContactItems, getKopIdentityLines } from '../../common/PrintHeader';
import {
    buildWrittenTestPrintableModel,
    containsArabicText,
    getAutoTextDir,
    WrittenTestNumberingMode,
    WrittenTestPrintMode,
} from '../utils/psbWrittenTestUtils';
import { FormattedQuestionText, getFirstLineDir, sanitizeQuestionImageUrl } from '../utils/psbQuestionFormat';

interface PsbWrittenTestPrintModalProps {
    isOpen: boolean;
    onClose: () => void;
    template: PsbWrittenTestTemplate;
    settings: PondokSettings;
    currentYear: string;
}

const ARABIC_FONT_HREF = 'https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&display=swap';
const ARABIC_PRINT_CLASS = "wt-print-arabic font-['Amiri','Traditional_Arabic','Scheherazade_New',serif] leading-loose";

export const PsbWrittenTestPrintModal: React.FC<PsbWrittenTestPrintModalProps> = ({
    isOpen,
    onClose,
    template,
    settings,
    currentYear,
}) => {
    const [printMode, setPrintMode] = useState<WrittenTestPrintMode>('participant');
    const [numberingMode, setNumberingMode] = useState<WrittenTestNumberingMode>('auto');
    const [paperSize, setPaperSize] = useState<'A4' | 'F4'>('A4');
    const [mobileView, setMobileView] = useState<'config' | 'preview'>('preview');
    const [showKop, setShowKop] = useState<boolean>(true);
    const [showIdentityBox, setShowIdentityBox] = useState<boolean>(true);
    const [showInstructions, setShowInstructions] = useState<boolean>(true);
    const [showPoints, setShowPoints] = useState<boolean>(true);
    const [showExaminerSign, setShowExaminerSign] = useState<boolean>(true);
    const [essayLines, setEssayLines] = useState<number>(5);
    const [optionsColumns, setOptionsColumns] = useState<'auto' | 1 | 2>(template.optionsColumns || 'auto');
    const [shuffleQuestions, setShuffleQuestions] = useState<boolean>(Boolean(template.shuffleQuestions));
    const [shuffleOptions, setShuffleOptions] = useState<boolean>(Boolean(template.shuffleOptions));
    const [seed, setSeed] = useState<number>(() => {
        const hash = (template.id || 'psb').split('').reduce((acc, ch) => acc + ch.charCodeAt(0) * 17, 137);
        return (hash % 8999) + 1000;
    });
    const [customSubtitle, setCustomSubtitle] = useState<string>('');

    useEffect(() => {
        if (!isOpen) return;
        setShuffleQuestions(Boolean(template.shuffleQuestions));
        setShuffleOptions(Boolean(template.shuffleOptions));
        setOptionsColumns(template.optionsColumns || 'auto');
        const hash = (template.id || 'psb').split('').reduce((acc, ch) => acc + ch.charCodeAt(0) * 17, 137);
        setSeed((hash % 8999) + 1000);
        setPrintMode('participant');
    }, [isOpen, template.id]);

    const model = useMemo(
        () =>
            buildWrittenTestPrintableModel(template, {
                mode: printMode,
                numberingMode,
                seed,
                shuffleQuestions,
                shuffleOptions,
            }),
        [template, printMode, numberingMode, seed, shuffleQuestions, shuffleOptions]
    );

    if (!isOpen) return null;

    const kopIdentityItems = getKopIdentityLines(settings);
    const kopContactItems = getKopContactItems(settings);
    const jenjangName = template.targetJenjangId
        ? settings.jenjang.find((j) => j.id === template.targetJenjangId)?.nama || ''
        : 'Semua Jenjang';
    const yearLabel = template.tahunAjaranAktif || currentYear || '';
    const isAnswerKey = printMode === 'answer_key';
    const paperMaxWidthClass = paperSize === 'F4' ? 'max-w-[21.5cm]' : 'max-w-[21cm]';
    const instructionsText = (template.instructions || '').trim();
    const instructionsHasArabic = containsArabicText(instructionsText);
    const instructionsDir = getAutoTextDir(instructionsText);

    const handleReshuffleSeed = () => {
        const nextSeed = Math.floor(Math.random() * 8999) + 1000;
        setSeed(nextSeed === seed ? nextSeed + 1 : nextSeed);
    };

    const handlePrint = () => {
        const safeName = (template.name || 'Tes_Tertulis_PSB').replace(/[/\\?%*:|"<>]/g, '_');
        const modeTag = isAnswerKey ? 'Kunci_Jawaban' : 'Lembar_Soal';
        printToPdfNative(
            'psb-written-test-print-sheet',
            `${modeTag}_${safeName}_${model.packetCode}`,
            {
                paperSize,
                orientation: 'portrait',
                margin: { top: 1.2, right: 1.2, bottom: 1.2, left: 1.2 },
            }
        );
    };

    return createPortal(
        <div className="fixed inset-0 z-[120] bg-slate-900/75 backdrop-blur-sm flex flex-col overflow-hidden">
            {model.hasAnyArabic && <link rel="stylesheet" href={ARABIC_FONT_HREF} />}

            {/* Top Bar */}
            <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0 border-b border-slate-800">
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-teal-600/90 flex items-center justify-center shrink-0">
                        <i className="bi bi-printer-fill text-white text-sm"></i>
                    </div>
                    <div className="min-w-0">
                        <div className="font-bold text-sm truncate">Cetak Lembar Tes Luring — {template.name}</div>
                        <div className="text-[11px] text-slate-300 truncate">
                            {isAnswerKey ? 'Mode: Kunci Jawaban (Khusus Penguji)' : 'Mode: Lembar Soal Peserta (Kunci Tersembunyi)'} · {paperSize} · {model.packetCode}
                        </div>
                    </div>
                </div>

                <div className="flex items-center gap-2">
                    <div className="flex lg:hidden bg-slate-800 rounded-lg p-0.5 text-[11px] font-bold">
                        <button
                            type="button"
                            onClick={() => setMobileView('config')}
                            className={`px-2.5 py-1 rounded-md ${mobileView === 'config' ? 'bg-teal-600 text-white' : 'text-slate-300'}`}
                        >
                            Opsi
                        </button>
                        <button
                            type="button"
                            onClick={() => setMobileView('preview')}
                            className={`px-2.5 py-1 rounded-md ${mobileView === 'preview' ? 'bg-teal-600 text-white' : 'text-slate-300'}`}
                        >
                            Pratinjau
                        </button>
                    </div>
                    <button
                        type="button"
                        onClick={handlePrint}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
                    >
                        <i className="bi bi-printer-fill"></i> Cetak / Simpan PDF
                    </button>
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold"
                    >
                        Tutup
                    </button>
                </div>
            </div>

            {/* Body */}
            <div className="flex-1 flex min-h-0 overflow-hidden">
                {/* Sidebar Config */}
                <aside
                    className={`${
                        mobileView === 'config' ? 'flex' : 'hidden'
                    } lg:flex flex-col w-full lg:w-80 shrink-0 bg-white border-r border-slate-200 overflow-y-auto p-4 space-y-4`}
                >
                    {/* Print Mode */}
                    <div className="space-y-2">
                        <label className="block text-xs font-bold text-slate-700 uppercase tracking-wide">
                            Jenis Cetakan
                        </label>
                        <div className="grid grid-cols-1 gap-2">
                            <button
                                type="button"
                                onClick={() => setPrintMode('participant')}
                                className={`p-2.5 rounded-xl border text-left transition flex items-start gap-2.5 ${
                                    !isAnswerKey
                                        ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-500'
                                        : 'border-slate-200 hover:bg-slate-50'
                                }`}
                            >
                                <i className={`bi bi-file-earmark-text-fill text-base mt-0.5 ${!isAnswerKey ? 'text-teal-700' : 'text-slate-400'}`}></i>
                                <div>
                                    <div className="text-xs font-bold text-slate-900">Lembar Soal Peserta</div>
                                    <div className="text-[10px] text-slate-500 leading-snug">
                                        Aman dibagikan. Tanpa kunci benar &amp; tanpa catatan rubrik isian.
                                    </div>
                                </div>
                            </button>
                            <button
                                type="button"
                                onClick={() => setPrintMode('answer_key')}
                                className={`p-2.5 rounded-xl border text-left transition flex items-start gap-2.5 ${
                                    isAnswerKey
                                        ? 'border-amber-600 bg-amber-50 ring-1 ring-amber-500'
                                        : 'border-slate-200 hover:bg-slate-50'
                                }`}
                            >
                                <i className={`bi bi-key-fill text-base mt-0.5 ${isAnswerKey ? 'text-amber-700' : 'text-slate-400'}`}></i>
                                <div>
                                    <div className="text-xs font-bold text-slate-900">Kunci Jawaban (Penguji)</div>
                                    <div className="text-[10px] text-slate-500 leading-snug">
                                        Menampilkan kunci PG, pasangan menjodohkan &amp; rubrik isian sesuai kode paket.
                                    </div>
                                </div>
                            </button>
                        </div>
                    </div>

                    {/* Paper & Essay Lines */}
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="block text-[11px] font-bold text-slate-600 mb-1">Ukuran Kertas</label>
                            <select
                                value={paperSize}
                                onChange={(e) => setPaperSize(e.target.value as 'A4' | 'F4')}
                                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-semibold bg-white"
                            >
                                <option value="A4">A4 (21 × 29,7 cm)</option>
                                <option value="F4">F4 (21,5 × 33 cm)</option>
                            </select>
                        </div>
                        <div>
                            <label className="block text-[11px] font-bold text-slate-600 mb-1">Baris Jawab Isian</label>
                            <select
                                value={essayLines}
                                onChange={(e) => setEssayLines(Number(e.target.value) || 5)}
                                className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-semibold bg-white"
                            >
                                <option value={3}>3 baris</option>
                                <option value={5}>5 baris</option>
                                <option value={7}>7 baris</option>
                                <option value={9}>9 baris</option>
                            </select>
                        </div>
                    </div>

                    <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">Kolom Pilihan Ganda</label>
                        <select
                            value={String(optionsColumns)}
                            onChange={(e) => {
                                const v = e.target.value;
                                setOptionsColumns(v === '1' ? 1 : v === '2' ? 2 : 'auto');
                            }}
                            className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-semibold bg-white"
                        >
                            <option value="auto">Otomatis (2 kolom bila jawaban singkat)</option>
                            <option value="1">1 Kolom (memanjang ke bawah)</option>
                            <option value="2">2 Kolom (hemat kertas)</option>
                        </select>
                    </div>

                    <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">Subjudul / Keterangan Tambahan (Opsional)</label>
                        <input
                            type="text"
                            value={customSubtitle}
                            onChange={(e) => setCustomSubtitle(e.target.value)}
                            placeholder="Contoh: Gelombang 1 · Ruang Aula Utama"
                            className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
                        />
                    </div>

                    {/* Display Toggles */}
                    <div className="space-y-2 border-t border-slate-100 pt-3">
                        <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">Tampilan Lembar</div>
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input type="checkbox" checked={showKop} onChange={(e) => setShowKop(e.target.checked)} className="rounded accent-teal-600" />
                            Tampilkan kop resmi pesantren
                        </label>
                        {!isAnswerKey && (
                            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                                <input type="checkbox" checked={showIdentityBox} onChange={(e) => setShowIdentityBox(e.target.checked)} className="rounded accent-teal-600" />
                                Kolom identitas tulis tangan
                            </label>
                        )}
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input type="checkbox" checked={showInstructions} onChange={(e) => setShowInstructions(e.target.checked)} className="rounded accent-teal-600" />
                            Petunjuk pengerjaan &amp; durasi
                        </label>
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input type="checkbox" checked={showPoints} onChange={(e) => setShowPoints(e.target.checked)} className="rounded accent-teal-600" />
                            Tampilkan bobot poin per soal
                        </label>
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input type="checkbox" checked={showExaminerSign} onChange={(e) => setShowExaminerSign(e.target.checked)} className="rounded accent-teal-600" />
                            Kolom paraf pengawas / korektor
                        </label>
                    </div>

                    {/* Shuffle & Packet Code */}
                    <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-700">Pengacakan Paket</span>
                            <span className="px-2 py-0.5 rounded bg-white border border-slate-300 font-mono text-[10px] font-bold text-slate-800">
                                {model.packetCode}
                            </span>
                        </div>
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={shuffleQuestions}
                                onChange={(e) => setShuffleQuestions(e.target.checked)}
                                className="rounded accent-teal-600"
                            />
                            Acak urutan soal
                        </label>
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={shuffleOptions}
                                onChange={(e) => setShuffleOptions(e.target.checked)}
                                className="rounded accent-teal-600"
                            />
                            Acak urutan pilihan ganda
                        </label>
                        <button
                            type="button"
                            onClick={handleReshuffleSeed}
                            className="w-full py-1.5 px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5"
                        >
                            <i className="bi bi-shuffle"></i> Acak Ulang Kode Paket
                        </button>
                        <p className="text-[10px] text-slate-500 leading-relaxed">
                            Sisi kanan soal <em>Menjodohkan</em> selalu diacak otomatis. Pastikan mencetak <strong>Kunci Jawaban</strong> dengan kode paket yang sama agar huruf jawaban persis cocok.
                        </p>
                    </div>

                    {model.hasAnyArabic && (
                        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 space-y-2">
                            <div className="flex items-start gap-2">
                                <i className="bi bi-translate text-emerald-700 mt-0.5"></i>
                                <span>
                                    Teks Arab terdeteksi. Arah RTL dan font serif Arab (<em>Amiri</em>) aktif otomatis saat pratinjau &amp; cetak.
                                </span>
                            </div>
                            <div>
                                <label className="block text-[10px] font-bold uppercase tracking-wide text-emerald-800 mb-1">
                                    Penomoran Soal &amp; Pilihan
                                </label>
                                <select
                                    value={numberingMode}
                                    onChange={(e) => setNumberingMode(e.target.value as WrittenTestNumberingMode)}
                                    className="w-full border border-emerald-300 rounded-lg px-2 py-1.5 text-[11px] font-semibold bg-white text-slate-800"
                                >
                                    <option value="auto">Otomatis (Ikuti Bahasa Soal)</option>
                                    <option value="arabic">Arab (١، ٢ · أ، ب، ج، د)</option>
                                    <option value="latin">Latin (1, 2 · A, B, C, D)</option>
                                </select>
                            </div>
                        </div>
                    )}
                </aside>

                {/* Preview Canvas */}
                <main
                    className={`${
                        mobileView === 'preview' ? 'flex' : 'hidden'
                    } lg:flex flex-1 bg-slate-200/80 overflow-y-auto p-3 sm:p-6 justify-center items-start`}
                >
                    <div
                        id="psb-written-test-print-sheet"
                        className={`w-full ${paperMaxWidthClass} bg-white text-black shadow-lg rounded-sm p-6 sm:p-8 print:shadow-none print:p-0`}
                        style={{ color: '#000000' }}
                    >
                        {/* Official Header / Kop */}
                        {showKop && (
                            <div className="mb-3">
                                <div className="flex items-center justify-between gap-3">
                                    <div className="w-14 h-14 flex items-center justify-center shrink-0">
                                        {settings.logoYayasanUrl && (
                                            <img
                                                src={settings.logoYayasanUrl}
                                                alt="Logo Yayasan"
                                                className="max-h-full max-w-full object-contain"
                                                referrerPolicy="no-referrer"
                                            />
                                        )}
                                    </div>
                                    <div className="text-center flex-1">
                                        {settings.namaYayasan && (
                                            <div className="text-[10px] font-bold uppercase tracking-wide leading-tight">
                                                {settings.namaYayasan}
                                            </div>
                                        )}
                                        <div className="text-lg font-extrabold leading-tight">
                                            {settings.namaPonpes || 'Pondok Pesantren'}
                                        </div>
                                        {kopIdentityItems.length > 0 && (
                                            <div className="text-[10px] font-semibold leading-snug">
                                                {kopIdentityItems.join(' | ')}
                                            </div>
                                        )}
                                        {settings.alamat && (
                                            <div className="text-[10px] leading-snug">{settings.alamat}</div>
                                        )}
                                        {kopContactItems.length > 0 && (
                                            <div className="text-[10px] leading-snug">{kopContactItems.join(' | ')}</div>
                                        )}
                                    </div>
                                    <div className="w-14 h-14 flex items-center justify-center shrink-0">
                                        {settings.logoPonpesUrl && (
                                            <img
                                                src={settings.logoPonpesUrl}
                                                alt="Logo Ponpes"
                                                className="max-h-full max-w-full object-contain"
                                                referrerPolicy="no-referrer"
                                            />
                                        )}
                                    </div>
                                </div>
                                <div className="border-t-2 border-black mt-2 pt-0.5 border-b border-black"></div>
                            </div>
                        )}

                        {/* Document Title */}
                        <div className="text-center mb-3 space-y-0.5">
                            {isAnswerKey && (
                                <div className="inline-block px-2.5 py-0.5 border border-black text-[10px] font-black uppercase tracking-widest mb-1">
                                    KUNCI JAWABAN &amp; RUBRIK — KHUSUS PENGUJI
                                </div>
                            )}
                            <h1 className="text-base font-black uppercase tracking-wide leading-snug">
                                {isAnswerKey ? `KUNCI: ${template.name}` : template.name}
                            </h1>
                            <div className="text-[11px] font-semibold text-black flex flex-wrap justify-center gap-x-2 gap-y-0.5">
                                <span>Jenjang: {jenjangName}</span>
                                {template.gelombang && template.gelombang >= 1 && <span>· Gelombang {Math.floor(template.gelombang)}</span>}
                                {yearLabel && <span>· Tahun Ajaran: {yearLabel}</span>}
                                <span>· Kode: {model.packetCode}</span>
                            </div>
                            {customSubtitle.trim() && (
                                <div className="text-[11px] font-medium">{customSubtitle.trim()}</div>
                            )}
                        </div>

                        {/* Participant Identity Box (Only on participant sheet) */}
                        {!isAnswerKey && showIdentityBox && (
                            <table className="w-full border-collapse border border-black text-[11px] mb-3">
                                <tbody>
                                    <tr>
                                        <td className="border border-black px-2 py-1.5 font-semibold w-[22%]">No. Registrasi PSB</td>
                                        <td className="border border-black px-2 py-1.5 w-[44%]">:</td>
                                        <td className="border border-black px-2 py-1.5 font-semibold w-[14%]">Ruang / Meja</td>
                                        <td className="border border-black px-2 py-1.5 w-[20%]">:</td>
                                    </tr>
                                    <tr>
                                        <td className="border border-black px-2 py-1.5 font-semibold">Nama Lengkap</td>
                                        <td className="border border-black px-2 py-1.5">:</td>
                                        <td className="border border-black px-2 py-1.5 font-semibold" rowSpan={2} style={{ verticalAlign: 'top' }}>
                                            Skor / Nilai
                                        </td>
                                        <td className="border border-black px-2 py-1.5 text-center font-bold" rowSpan={2} style={{ verticalAlign: 'bottom' }}>
                                            <span className="text-[9px] font-normal">........ / {model.totalPoints}</span>
                                        </td>
                                    </tr>
                                    <tr>
                                        <td className="border border-black px-2 py-1.5 font-semibold">Tanggal Lahir / No. WA</td>
                                        <td className="border border-black px-2 py-1.5 text-[10px]">
                                            : ____ / ____ / ________ &nbsp;·&nbsp; WA:
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        )}

                        {/* Instructions & Summary */}
                        {showInstructions && (
                            <div className="border border-black px-3 py-2 text-[10.5px] mb-4 space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-2 font-bold border-b border-black/30 pb-1">
                                    <span>PETUNJUK PENGERJAAN</span>
                                    <span>
                                        Jumlah: {model.questions.length} soal · Total: {model.totalPoints} poin
                                        {template.durationMinutes && template.durationMinutes > 0
                                            ? ` · Waktu: ${template.durationMinutes} menit`
                                            : ''}
                                    </span>
                                </div>
                                {instructionsText ? (
                                    <FormattedQuestionText
                                        text={instructionsText}
                                        dir={instructionsDir}
                                        className={`leading-relaxed ${
                                            instructionsHasArabic ? `${ARABIC_PRINT_CLASS} text-[13px]` : ''
                                        } ${instructionsDir === 'rtl' ? 'text-right' : ''}`}
                                    />
                                ) : (
                                    <p className="leading-relaxed">
                                        Berdoalah sebelum mengerjakan. Jawablah seluruh pertanyaan dengan jelas dan jujur.
                                    </p>
                                )}
                            </div>
                        )}

                        {/* Answer Key Summary Strip (Only in Answer Key Mode) */}
                        {isAnswerKey && model.questions.some((q) => q.type === 'multiple_choice' || q.type === 'multiple_select' || q.type === 'true_false') && (
                            <div className="border border-black px-3 py-2 mb-4 text-[11px]">
                                <div className="font-bold uppercase text-[10px] mb-1.5 tracking-wide">
                                    Ringkasan Kunci PG / PG Kompleks / Benar-Salah ({model.packetCode})
                                </div>
                                <div dir={model.useArabicNumbers ? 'rtl' : 'ltr'} className="flex flex-wrap gap-2">
                                    {model.questions
                                        .filter((q) => q.type === 'multiple_choice' || q.type === 'multiple_select' || q.type === 'true_false')
                                        .map((q) => (
                                            <span
                                                key={q.id}
                                                className={`inline-flex items-center gap-1 border border-black px-2 py-0.5 text-[10.5px] ${
                                                    model.useArabicNumbers || q.useArabicOptions ? ARABIC_PRINT_CLASS : 'font-mono'
                                                }`}
                                            >
                                                <strong dir="ltr">{q.numberLabel}.</strong> {q.correctDisplayLetter || '-'}
                                            </span>
                                        ))}
                                </div>
                            </div>
                        )}

                        {/* Questions List */}
                        <div className="space-y-4">
                            {(() => {
                                let lastSection = '';
                                return model.questions.map((q) => {
                                    const sectionLabel = q.section || '';
                                    const showSectionBanner = Boolean(sectionLabel && sectionLabel !== lastSection);
                                    if (sectionLabel) lastSection = sectionLabel;
                                    const headerDir = numberingMode === 'arabic' ? 'rtl' : numberingMode === 'latin' ? 'ltr' : getFirstLineDir(q.prompt);
                                    const isMultiSelect = q.type === 'multiple_select';
                                    const opts = q.options || [];
                                    const useTwoCol =
                                        optionsColumns === 2 ||
                                        (optionsColumns === 'auto' &&
                                            opts.length >= 4 &&
                                            opts.every((o) => (o.text || '').length <= 36 && !(o.text || '').includes('\n')));

                                    return (
                                    <React.Fragment key={q.id}>
                                        {showSectionBanner && (
                                            <div
                                                dir={getAutoTextDir(sectionLabel)}
                                                className={`pt-2 pb-1 border-b-2 border-black text-[12px] font-black uppercase tracking-wide ${
                                                    containsArabicText(sectionLabel) ? `${ARABIC_PRINT_CLASS} text-[14.5px]` : ''
                                                } ${getAutoTextDir(sectionLabel) === 'rtl' ? 'text-right' : 'text-left'}`}
                                            >
                                                <FormattedQuestionText text={sectionLabel} inline dir={getAutoTextDir(sectionLabel)} />
                                            </div>
                                        )}
                                        <section
                                            className="wt-print-question border-b border-dashed border-black/35 pb-3.5 last:border-b-0"
                                        >
                                            <div
                                                dir={headerDir}
                                                className="flex items-start gap-2 mb-1.5"
                                            >
                                                <span
                                                    dir={model.useArabicNumbers ? 'rtl' : 'ltr'}
                                                    style={{ unicodeBidi: 'isolate' }}
                                                    className={`font-bold min-w-[22px] shrink-0 ${
                                                        model.useArabicNumbers ? `${ARABIC_PRINT_CLASS} text-[15px] leading-relaxed text-right` : 'text-[12px] pt-0.5'
                                                    }`}
                                                >
                                                    <span dir="ltr">{q.numberLabel}</span>.
                                                </span>
                                                <div className="flex-1 min-w-0">
                                                    {q.stimulus && (
                                                        <div className="mb-1.5 border border-black/60 bg-slate-50/70 px-2.5 py-1.5 text-[11px] leading-relaxed">
                                                            <FormattedQuestionText text={q.stimulus} />
                                                        </div>
                                                    )}
                                                    {(() => {
                                                        const safeImg = sanitizeQuestionImageUrl(q.imageDataUrl);
                                                        if (!safeImg) return null;
                                                        return (
                                                            <figure className="my-1.5 text-center">
                                                                <img
                                                                    src={safeImg}
                                                                    alt={`Gambar soal ${q.number}`}
                                                                    className="max-h-56 mx-auto border border-black/30 object-contain"
                                                                    referrerPolicy="no-referrer"
                                                                />
                                                                {q.imageCaption && (
                                                                    <figcaption className="text-[9.5px] italic mt-0.5">{q.imageCaption}</figcaption>
                                                                )}
                                                            </figure>
                                                        );
                                                    })()}
                                                    <div className="flex items-start justify-between gap-2">
                                                        <div
                                                            className={`flex-1 font-semibold leading-relaxed ${
                                                                q.promptHasArabic ? 'text-[13.5px]' : 'text-[12px]'
                                                            }`}
                                                        >
                                                            {q.prompt ? <FormattedQuestionText text={q.prompt} /> : '(Pertanyaan belum diisi)'}
                                                        </div>
                                                        {showPoints && (
                                                            <span
                                                                dir="ltr"
                                                                className="text-[10px] font-semibold border border-black/50 px-1.5 py-0.5 rounded-sm shrink-0 whitespace-nowrap"
                                                            >
                                                                {q.points} poin
                                                            </span>
                                                        )}
                                                    </div>

                                                    {/* Multiple Choice & Multiple Select */}
                                                    {(q.type === 'multiple_choice' || isMultiSelect) && q.options && (
                                                        <div className="mt-2">
                                                            {isMultiSelect && (
                                                                <div dir="ltr" className="text-[9.5px] italic mb-1">
                                                                    (PG Kompleks: centang lebih dari satu jawaban yang benar)
                                                                </div>
                                                            )}
                                                            <div
                                                                dir={q.useArabicOptions ? 'rtl' : 'ltr'}
                                                                className={`${useTwoCol ? 'grid grid-cols-2 gap-x-4 gap-y-1.5' : 'space-y-1.5'} ${q.useArabicOptions ? 'pr-0.5' : 'pl-0.5'}`}
                                                            >
                                                                {q.options.map((opt) => {
                                                                    const markedCorrect = isAnswerKey && opt.isCorrect;
                                                                    return (
                                                                        <div
                                                                            key={opt.letter}
                                                                            dir={q.useArabicOptions ? 'rtl' : 'ltr'}
                                                                            className={`flex items-start gap-2 px-1.5 py-0.5 rounded-sm ${
                                                                                markedCorrect ? 'border border-black font-bold bg-slate-100' : ''
                                                                            }`}
                                                                        >
                                                                            <span
                                                                                className={`inline-flex items-center justify-center border border-black font-bold shrink-0 ${
                                                                                    isMultiSelect ? 'rounded-sm' : 'rounded-full'
                                                                                } ${
                                                                                    q.useArabicOptions
                                                                                        ? `${ARABIC_PRINT_CLASS} w-6 h-6 text-[13px] leading-none mt-1`
                                                                                        : 'w-5 h-5 text-[10px] mt-0.5'
                                                                                }`}
                                                                            >
                                                                                {opt.displayLetter}
                                                                            </span>
                                                                            <span
                                                                                dir={opt.dir}
                                                                                className={`flex-1 leading-relaxed ${
                                                                                    opt.hasArabic ? `${ARABIC_PRINT_CLASS} text-[14px]` : 'text-[11.5px]'
                                                                                } ${opt.dir === 'rtl' ? 'text-right' : 'text-left'}`}
                                                                            >
                                                                                {opt.text ? <FormattedQuestionText text={opt.text} inline dir={opt.dir} /> : '-'}
                                                                            </span>
                                                                            {markedCorrect && (
                                                                                <span
                                                                                    dir="ltr"
                                                                                    className="text-[9.5px] font-black uppercase tracking-wide shrink-0 pt-0.5"
                                                                                >
                                                                                    ✓ BENAR
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    )}

                                                    {/* True / False */}
                                                    {q.type === 'true_false' && (
                                                        <div className="mt-2 flex flex-wrap gap-3">
                                                            {[
                                                                { val: true, label: q.useArabicOptions ? 'صحيح (Benar)' : 'Benar' },
                                                                { val: false, label: q.useArabicOptions ? 'خطأ (Salah)' : 'Salah' },
                                                            ].map((choice) => {
                                                                const markedCorrect = isAnswerKey && q.trueFalseAnswer === choice.val;
                                                                return (
                                                                    <span
                                                                        key={String(choice.val)}
                                                                        className={`inline-flex items-center gap-2 border border-black px-3.5 py-1 text-[11px] ${
                                                                            markedCorrect ? 'font-black bg-slate-100 border-2' : ''
                                                                        }`}
                                                                    >
                                                                        <span className="inline-block w-3.5 h-3.5 border border-black rounded-full"></span>
                                                                        <span>{choice.label}</span>
                                                                        {markedCorrect && <span className="text-[9.5px] font-black">✓ KUNCI</span>}
                                                                    </span>
                                                                );
                                                            })}
                                                        </div>
                                                    )}

                                            {/* Matching */}
                                            {q.type === 'matching' && q.matchingLeft && q.matchingRight && (
                                                <div dir="ltr" className="mt-2">
                                                    {!isAnswerKey && (
                                                        <div className="text-[10px] italic mb-1">
                                                            Tuliskan huruf pasangan yang sesuai dari kolom kanan ke dalam kotak [ &nbsp; ].
                                                        </div>
                                                    )}
                                                    <table
                                                        dir={q.useArabicOptions ? 'rtl' : 'ltr'}
                                                        className="w-full border-collapse border border-black text-[11px]"
                                                    >
                                                        <thead>
                                                            <tr>
                                                                <th className={`border border-black px-2 py-1 w-[43%] ${q.useArabicOptions ? 'text-right' : 'text-left'}`}>
                                                                    {q.useArabicOptions ? 'العبارة' : 'Pernyataan (Kiri)'}
                                                                </th>
                                                                <th className="border border-black px-1 py-1 text-center w-[12%]">
                                                                    {isAnswerKey ? 'Kunci' : 'Jawab'}
                                                                </th>
                                                                <th className={`border border-black px-2 py-1 w-[45%] ${q.useArabicOptions ? 'text-right' : 'text-left'}`}>
                                                                    {q.useArabicOptions ? 'الاختيارات' : 'Pilihan Pasangan (Kanan)'}
                                                                </th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {Array.from({
                                                                length: Math.max(q.matchingLeft.length, q.matchingRight.length),
                                                            }).map((_, rowIdx) => {
                                                                const left = q.matchingLeft?.[rowIdx];
                                                                const right = q.matchingRight?.[rowIdx];
                                                                return (
                                                                    <tr key={rowIdx}>
                                                                        <td className="border border-black px-2 py-1.5 align-top">
                                                                            {left ? (
                                                                                <div dir={q.useArabicOptions ? 'rtl' : 'ltr'} className="flex items-start gap-1.5">
                                                                                    <span className={`font-bold shrink-0 ${q.useArabicOptions ? `${ARABIC_PRINT_CLASS} text-[13.5px]` : ''}`}>
                                                                                        {left.indexLabel}.
                                                                                    </span>
                                                                                    <span
                                                                                        dir={left.dir}
                                                                                        className={`flex-1 ${
                                                                                            left.hasArabic ? `${ARABIC_PRINT_CLASS} text-[13.5px]` : ''
                                                                                        } ${left.dir === 'rtl' ? 'text-right' : 'text-left'}`}
                                                                                    >
                                                                                        {left.text ? <FormattedQuestionText text={left.text} inline dir={left.dir} /> : '-'}
                                                                                    </span>
                                                                                </div>
                                                                            ) : null}
                                                                        </td>
                                                                        <td className="border border-black px-1 py-1.5 text-center align-middle font-bold">
                                                                            {left ? (
                                                                                isAnswerKey ? (
                                                                                    <span
                                                                                        className={`inline-block border border-black px-2 py-0.5 ${
                                                                                            q.useArabicOptions ? `${ARABIC_PRINT_CLASS} text-[13px]` : 'text-[11px]'
                                                                                        }`}
                                                                                    >
                                                                                        {left.correctDisplayLetter || '-'}
                                                                                    </span>
                                                                                ) : (
                                                                                    <span className="inline-block w-7 h-6 border border-black align-middle"></span>
                                                                                )
                                                                            ) : null}
                                                                        </td>
                                                                        <td className="border border-black px-2 py-1.5 align-top">
                                                                            {right ? (
                                                                                <div dir={q.useArabicOptions ? 'rtl' : 'ltr'} className="flex items-start gap-1.5">
                                                                                    <span className={`font-bold shrink-0 ${q.useArabicOptions ? `${ARABIC_PRINT_CLASS} text-[13.5px]` : ''}`}>
                                                                                        {right.displayLetter}.
                                                                                    </span>
                                                                                    <span
                                                                                        dir={right.dir}
                                                                                        className={`flex-1 ${
                                                                                            right.hasArabic ? `${ARABIC_PRINT_CLASS} text-[13.5px]` : ''
                                                                                        } ${right.dir === 'rtl' ? 'text-right' : 'text-left'}`}
                                                                                    >
                                                                                        {right.text ? <FormattedQuestionText text={right.text} inline dir={right.dir} /> : '-'}
                                                                                    </span>
                                                                                </div>
                                                                            ) : null}
                                                                        </td>
                                                                    </tr>
                                                                );
                                                            })}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )}

                                            {/* Essay */}
                                            {q.type === 'essay' && (
                                                <div className="mt-2">
                                                    {isAnswerKey ? (
                                                        <div className="border border-black px-2.5 py-2 text-[11px] bg-slate-50">
                                                            <div className="font-bold text-[10px] uppercase tracking-wide mb-0.5">
                                                                Panduan / Rubrik Koreksi (Maks. {q.points} poin):
                                                            </div>
                                                            <div
                                                                dir={getAutoTextDir(q.essayKeyNote || '')}
                                                                className={`leading-relaxed ${
                                                                    containsArabicText(q.essayKeyNote) ? `${ARABIC_PRINT_CLASS} text-[13.5px]` : ''
                                                                } ${getAutoTextDir(q.essayKeyNote || '') === 'rtl' ? 'text-right' : ''}`}
                                                            >
                                                                {q.essayKeyNote?.trim() ? (
                                                                    <FormattedQuestionText text={q.essayKeyNote} dir={getAutoTextDir(q.essayKeyNote)} />
                                                                ) : (
                                                                    '(Belum ada catatan rubrik koreksi untuk soal ini)'
                                                                )}
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <div className="space-y-1.5 mt-1.5">
                                                            <div className="text-[10px] font-semibold">Jawaban:</div>
                                                            {Array.from({ length: Math.max(2, q.essayLines || essayLines) }).map((_, lineIdx) => (
                                                                <div
                                                                    key={lineIdx}
                                                                    className="border-b border-dotted border-black/75 h-5"
                                                                ></div>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </section>
                                    </React.Fragment>
                                    );
                                });
                            })()}
                        </div>

                        {/* Examiner Signature Footer */}
                        {showExaminerSign && (
                            <div className="mt-6 pt-3 border-t border-black/40 flex flex-wrap justify-between gap-6 text-[10.5px] wt-print-question">
                                <div className="w-44 text-center">
                                    <div>Pengawas Ruang,</div>
                                    <div className="h-12"></div>
                                    <div className="border-b border-black">( ________________________ )</div>
                                </div>
                                <div className="w-44 text-center">
                                    <div>{isAnswerKey ? 'Panitia Seleksi / Penyusun,' : 'Korektor / Penguji,'}</div>
                                    <div className="h-12"></div>
                                    <div className="border-b border-black">( ________________________ )</div>
                                </div>
                            </div>
                        )}

                        {/* App Credit Footer */}
                        <div className="mt-5 pt-2 border-t border-black/20 flex items-center justify-between text-[9px] text-slate-600">
                            <span>dibuat dengan aplikasi eSantri Web by AI Projek | aiprojek01.my.id</span>
                            <span>
                                {isAnswerKey ? 'Kunci Jawaban' : 'Lembar Soal Peserta'} · {model.packetCode}
                            </span>
                        </div>
                    </div>
                </main>
            </div>
        </div>,
        document.body
    );
};
