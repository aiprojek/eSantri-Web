
import React, { Suspense, lazy } from 'react';
import { PondokSettings, ReportType, Santri, Jenjang, Kelas, Rombel } from '../../types';
import { formatAcademicYearDisplay } from '../../utils/academicYear';
import { DateInput } from '../common/DateInput';

const ReportOptions = lazy(() =>
    import('./ReportOptions').then((module) => ({ default: module.ReportOptions }))
);

const ReportOptionsFallback = () => (
    <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 flex items-center justify-center">
        <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-teal-600"></div>
    </div>
);

interface ReportFilterPanelProps {
    activeReport: ReportType;
    settings: PondokSettings;
    filters: {
        jenjangId: string;
        kelasId: string;
        rombelId: string;
        tahunAjaran: string;
        status: string;
        gender: string;
        jenisSantri?: string;
        searchQuery?: string;
        gedungId: string;
        provinsi: string;
        kabupaten: string;
        kecamatan: string;
        sortBy: string;
        sortOrder: string;
    };
    onFilterChange: (key: string, value: string) => void;
    reportConfig: any; // Hook result
    filteredSantri: Santri[];
    availableKelas: Kelas[];
    availableRombel: Rombel[];
    availableAcademicYears: string[];
    onGenerate: () => void;
    isGenerating: boolean;
    canGenerate: boolean;
}

export const ReportFilterPanel: React.FC<ReportFilterPanelProps> = ({
    activeReport, settings, filters, onFilterChange, reportConfig, filteredSantri, availableKelas, availableRombel, availableAcademicYears, onGenerate, isGenerating, canGenerate
}) => {
    
    const isSummaryReport = [
        ReportType.DashboardSummary,
        ReportType.OperasionalHarian,
        ReportType.FinanceSummary,
        ReportType.KinerjaPengajar,
        ReportType.EfektivitasPSB,
        ReportType.DaftarWaliKelas
    ].includes(activeReport);
    const isFinancialReport = activeReport === ReportType.LaporanArusKas || activeReport === ReportType.RekeningKoranSantri;
    const isAsramaReport = activeReport === ReportType.LaporanAsrama;
    const isEmisReport = activeReport === ReportType.LaporanEMIS;

    return (
        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-200 flex-1 min-h-0 flex flex-col">
            <div className="flex-grow overflow-y-auto space-y-6 custom-scrollbar pr-2">
                
                {/* --- KHUSUS EMIS --- */}
                {isEmisReport && (
                    <div className="bg-green-50 p-3 rounded-lg border border-green-200 text-sm text-green-900">
                        <h4 className="font-bold flex items-center gap-2 mb-2"><i className="bi bi-cloud-upload-fill"></i> Ekspor Format EMIS</h4>
                        <p className="mb-2 text-xs">
                            Fitur ini akan menghasilkan file Excel berisi data pokok seluruh santri yang sesuai filter. 
                            Kolom data disesuaikan untuk memudahkan Copy-Paste ke template upload EMIS Kemenag.
                        </p>
                        <p className="text-xs italic">
                            *Pastikan data NIK, Nama Ibu Kandung, dan Tempat/Tgl Lahir sudah lengkap di database santri.
                        </p>
                    </div>
                )}

                {/* --- SEKSI 1: FILTER DATA UTAMA --- */}
                {!isSummaryReport && !isFinancialReport && (
                    <div className="space-y-4">
                        <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b pb-2">Filter Data Santri</h4>
                        
                        {isAsramaReport ? (
                            <div>
                                <label className="block mb-1 text-xs font-medium text-gray-700">Gedung Asrama</label>
                                <select value={filters.gedungId} onChange={e => onFilterChange('gedungId', e.target.value)} className="w-full bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg p-2.5">
                                    <option value="">Semua Gedung</option>
                                    {settings.gedungAsrama.map(g => <option key={g.id} value={g.id}>{g.nama}</option>)}
                                </select>
                            </div>
                        ) : (
                            <>
                                <div className="grid grid-cols-1 gap-3">
                                    {/* Search Query */}
                                    <div>
                                        <label className="block mb-1 text-xs font-medium text-gray-700">Cari Santri (Nama / NIS)</label>
                                        <div className="relative">
                                            <input
                                                type="text"
                                                value={filters.searchQuery || ''}
                                                onChange={e => onFilterChange('searchQuery', e.target.value)}
                                                placeholder="Ketik nama atau NIS..."
                                                className="w-full bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg pl-8 pr-8 p-2"
                                            />
                                            <i className="bi bi-search absolute left-2.5 top-2.5 text-gray-400 text-xs"></i>
                                            {filters.searchQuery && (
                                                <button
                                                    type="button"
                                                    onClick={() => onFilterChange('searchQuery', '')}
                                                    className="absolute right-2.5 top-2 text-gray-400 hover:text-gray-600 text-sm"
                                                    title="Hapus pencarian"
                                                >
                                                    <i className="bi bi-x-circle-fill"></i>
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    <div>
                                        <label className="block mb-1 text-xs font-medium text-gray-700">Jenjang</label>
                                        <select value={filters.jenjangId} onChange={e => onFilterChange('jenjangId', e.target.value)} className="w-full bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg p-2.5">
                                            <option value="">Semua Jenjang</option>
                                            {settings.jenjang.map(j => <option key={j.id} value={j.id}>{j.nama}</option>)}
                                        </select>
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className="block mb-1 text-xs font-medium text-gray-700">Kelas</label>
                                            <select value={filters.kelasId} onChange={e => onFilterChange('kelasId', e.target.value)} disabled={!filters.jenjangId} className="w-full bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg p-2.5 disabled:bg-gray-200">
                                                <option value="">Semua Kelas</option>
                                                {availableKelas.map(k => <option key={k.id} value={k.id}>{k.nama}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="block mb-1 text-xs font-medium text-gray-700">Rombel</label>
                                            <select value={filters.rombelId} onChange={e => onFilterChange('rombelId', e.target.value)} disabled={!filters.kelasId} className="w-full bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg p-2.5 disabled:bg-gray-200">
                                                <option value="">Semua Rombel</option>
                                                {availableRombel.map(r => <option key={r.id} value={r.id}>{r.nama}</option>)}
                                            </select>
                                        </div>
                                    </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="col-span-2">
                                        <label className="block mb-1 text-xs font-medium text-gray-700">Tahun Ajaran</label>
                                        <select value={filters.tahunAjaran} onChange={e => onFilterChange('tahunAjaran', e.target.value)} className="w-full bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg p-2.5">
                                            {availableAcademicYears.map((year) => <option key={year} value={year}>{formatAcademicYearDisplay(settings, year)}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block mb-1 text-xs font-medium text-gray-700">Status</label>
                                            <select value={filters.status} onChange={e => onFilterChange('status', e.target.value)} className="w-full bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg p-2.5">
                                                <option value="">Semua</option><option value="Aktif">Aktif</option><option value="Hiatus">Hiatus</option><option value="Lulus">Lulus</option><option value="Keluar/Pindah">Keluar</option>
                                            </select>
                                        </div>
                                        <div>
                                            <label className="block mb-1 text-xs font-medium text-gray-700">Gender</label>
                                            <select value={filters.gender} onChange={e => onFilterChange('gender', e.target.value)} className="w-full bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg p-2.5">
                                                <option value="">Semua</option><option value="Laki-laki">Laki-laki</option><option value="Perempuan">Perempuan</option>
                                            </select>
                                        </div>
                                        <div className="col-span-2">
                                            <label className="block mb-1 text-xs font-medium text-gray-700">Jenis Santri</label>
                                            <select value={filters.jenisSantri || ''} onChange={e => onFilterChange('jenisSantri', e.target.value)} className="w-full bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg p-2.5">
                                                <option value="">Semua Jenis Santri</option>
                                                <optgroup label="Kategori Utama">
                                                    <option value="Mondok">Semua Mondok (Berasrama)</option>
                                                    <option value="Laju">Semua Laju (Pulang-Pergi / Non-Mukim)</option>
                                                </optgroup>
                                                <optgroup label="Opsi Spesifik (Data Santri)">
                                                    <option value="Mondok - Baru">Mondok - Baru</option>
                                                    <option value="Mondok - Pindahan">Mondok - Pindahan</option>
                                                    <option value="Laju - Baru">Laju - Baru</option>
                                                    <option value="Laju - Pindahan">Laju - Pindahan</option>
                                                </optgroup>
                                            </select>
                                        </div>
                                    </div>
                                    {/* Sorting */}
                                    <div className="pt-2 border-t mt-2">
                                        <label className="block mb-1 text-xs font-medium text-gray-700">Urutkan Data</label>
                                        <div className="flex gap-2">
                                            <select value={filters.sortBy} onChange={e => onFilterChange('sortBy', e.target.value)} className="w-2/3 bg-white border border-gray-300 text-xs rounded-lg p-2">
                                                <option value="namaLengkap">Nama Lengkap</option>
                                                <option value="nis">NIS</option>
                                                <option value="nisn">NISN</option>
                                                <option value="tanggalMasuk">Tanggal Masuk</option>
                                            </select>
                                            <select value={filters.sortOrder} onChange={e => onFilterChange('sortOrder', e.target.value)} className="w-1/3 bg-white border border-gray-300 text-xs rounded-lg p-2">
                                                <option value="asc">A-Z / Lama-Baru</option>
                                                <option value="desc">Z-A / Baru-Lama</option>
                                            </select>
                                        </div>
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                )}

                {/* --- SEKSI 2: FILTER TANGGAL (MUTASI) --- */}
                {activeReport === ReportType.LaporanMutasi && (
                    <div className="space-y-3">
                        <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b pb-2">Periode Mutasi</h4>
                        <div className="grid grid-cols-2 gap-3">
                            <div><label className="block mb-1 text-xs">Dari</label><DateInput value={reportConfig.options.mutasiStartDate} onChange={e => reportConfig.options.setMutasiStartDate(e.target.value)} className="w-full border rounded p-2 text-sm"/></div>
                            <div><label className="block mb-1 text-xs">Sampai</label><DateInput value={reportConfig.options.mutasiEndDate} onChange={e => reportConfig.options.setMutasiEndDate(e.target.value)} className="w-full border rounded p-2 text-sm"/></div>
                        </div>
                    </div>
                )}

                {/* --- SEKSI 3: KONFIGURASI LAPORAN SPESIFIK --- */}
                {!isEmisReport && (
                <div className="space-y-3">
                    <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b pb-2">Opsi Laporan</h4>
                    
                    {/* Paper & Security Settings */}
                    <div className="space-y-2 mb-4 bg-gray-50 p-3 rounded-lg border border-gray-200">
                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <label className="block mb-1 text-xs font-medium text-gray-700">Kertas</label>
                                <select value={reportConfig.paperSize} onChange={e => reportConfig.setPaperSize(e.target.value)} className="w-full border border-gray-300 rounded p-2 text-xs bg-white">
                                    <option value="A4">A4</option><option value="F4">F4</option><option value="Legal">Legal</option><option value="Letter">Letter</option>
                                </select>
                            </div>
                            <div>
                                <label className="block mb-1 text-xs font-medium text-gray-700">Margin</label>
                                <select value={reportConfig.margin} onChange={e => reportConfig.setMargin(e.target.value)} className="w-full border border-gray-300 rounded p-2 text-xs bg-white">
                                    <option value="narrow">Tipis</option><option value="normal">Normal</option><option value="wide">Lebar</option>
                                </select>
                            </div>
                        </div>

                        {/* Watermark Security Toggle */}
                        <div className="pt-2 border-t border-gray-200">
                            <label className="flex items-center justify-between text-xs font-medium text-gray-700 cursor-pointer">
                                <span className="flex items-center gap-1.5">
                                    <i className="bi bi-shield-check text-teal-600"></i> Watermark Dokumen
                                </span>
                                <input 
                                    type="checkbox" 
                                    checked={reportConfig.options.showWatermark} 
                                    onChange={e => reportConfig.options.setShowWatermark(e.target.checked)} 
                                    className="rounded text-teal-600 focus:ring-teal-500 h-4 w-4"
                                />
                            </label>
                            
                            {reportConfig.options.showWatermark && (
                                <div className="mt-2 space-y-2 pl-1">
                                    <div>
                                        <label className="block text-[11px] text-gray-600 mb-0.5">Teks Watermark</label>
                                        <input 
                                            type="text" 
                                            value={reportConfig.options.watermarkText} 
                                            onChange={e => reportConfig.options.setWatermarkText(e.target.value)} 
                                            placeholder="Contoh: ASLI, DRAFT, SALINAN" 
                                            className="w-full border border-gray-300 rounded p-1.5 text-xs bg-white uppercase font-bold"
                                        />
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        <div>
                                            <label className="block text-[11px] text-gray-600 mb-0.5">Preset Cepat</label>
                                            <select 
                                                value={reportConfig.options.watermarkText} 
                                                onChange={e => reportConfig.options.setWatermarkText(e.target.value)} 
                                                className="w-full border border-gray-300 rounded p-1.5 text-xs bg-white"
                                            >
                                                <option value="ASLI">ASLI</option>
                                                <option value="DRAFT">DRAFT</option>
                                                <option value="SALINAN">SALINAN</option>
                                                <option value="RAHASIA">RAHASIA</option>
                                                <option value="ARSIP">ARSIP</option>
                                                <option value="LEGALISIR">LEGALISIR</option>
                                            </select>
                                        </div>
                                        <div>
                                            <label className="block text-[11px] text-gray-600 mb-0.5">Kepekatan (Transparansi)</label>
                                            <select 
                                                value={reportConfig.options.watermarkOpacity} 
                                                onChange={e => reportConfig.options.setWatermarkOpacity(parseFloat(e.target.value))} 
                                                className="w-full border border-gray-300 rounded p-1.5 text-xs bg-white"
                                            >
                                                <option value={0.07}>Sangat Halus (7%)</option>
                                                <option value={0.12}>Normal (12%)</option>
                                                <option value={0.20}>Jelas (20%)</option>
                                                <option value={0.30}>Tegas (30%)</option>
                                            </select>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    <Suspense fallback={<ReportOptionsFallback />}>
                        <ReportOptions config={reportConfig} filteredSantri={filteredSantri} settings={settings} selectedJenjangId={filters.jenjangId} />
                    </Suspense>
                </div>
                )}

            </div>

            {/* --- FOOTER: ACTION BUTTON --- */}
            <div className="pt-4 mt-auto border-t shrink-0">
                <button 
                    onClick={onGenerate} 
                    disabled={!canGenerate || isGenerating} 
                    className={`w-full text-white py-3 rounded-lg disabled:bg-gray-300 disabled:cursor-not-allowed font-bold text-sm flex items-center justify-center gap-2 shadow-md transition-all hover:-translate-y-0.5 ${isEmisReport ? 'bg-green-600 hover:bg-green-700' : 'bg-teal-600 hover:bg-teal-700'}`}
                >
                    {isGenerating ? (
                        <>
                            <svg className="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                            <span>Memproses...</span>
                        </>
                    ) : (
                        <>
                            <i className={`bi ${isEmisReport ? 'bi-file-earmark-spreadsheet-fill' : 'bi-eye-fill'}`}></i> {isEmisReport ? 'Siapkan Data Ekspor' : 'Tampilkan Preview'}
                        </>
                    )}
                </button>
            </div>
        </div>
    );
};
