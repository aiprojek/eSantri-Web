
import React, { Suspense, lazy, useState, useMemo, useRef, useEffect } from 'react';
import { ReportType, Santri } from '../types';
import { useAppContext } from '../AppContext';
import { useSantriExtendedData } from '../contexts/SantriContext';
import { useFinanceData } from '../contexts/FinanceContext';
import { useReportGenerator } from '../hooks/useReportGenerator';
import { useReportConfig } from '../hooks/useReportConfig';
import { PageHeader } from './common/PageHeader';
import { formatAcademicYearDisplay, getAcademicYearOptions, getDefaultAcademicYear } from '../utils/academicYear';
import { isSantriPutra, isSantriPutri } from '../utils/formatters';
import { canAccessReport, hasModulePermission } from '../utils/reportPermissions';
const ReportSelectionHome = lazy(() =>
  import('./reports/ReportSelectionHome').then((module) => ({ default: module.ReportSelectionHome }))
);
const ReportFilterPanel = lazy(() =>
  import('./reports/ReportFilterPanel').then((module) => ({ default: module.ReportFilterPanel }))
);
const ReportPreviewPanel = lazy(() =>
  import('./reports/ReportPreviewPanel').then((module) => ({ default: module.ReportPreviewPanel }))
);

const ReportsPanelFallback = () => (
  <div className="bg-white rounded-xl shadow-sm border border-gray-200 flex items-center justify-center h-64">
    <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-teal-600"></div>
  </div>
);

const Reports: React.FC = () => {
  const { settings, showToast, currentUser } = useAppContext();
  const { santriList, pendaftarList, absensiList, jurnalMengajarList, tahfizhList, kesehatanRecords, bkSessions } = useSantriExtendedData();
  const { tagihanList, pembayaranList, transaksiSaldoList, transaksiKasList } = useFinanceData();
  
  // -- Nav & UI State --
  const [currentView, setCurrentView] = useState<'home' | 'detail'>('home');
  const [activeReportType, setActiveReportType] = useState<ReportType | null>(null);
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);

  // -- Filter State (Lifted Up) --
  const [filters, setFilters] = useState({
      jenjangId: '',
      kelasId: '',
      rombelId: '',
      tahunAjaran: '',
      status: '',
      gender: '',
      jenisSantri: '',
      searchQuery: '',
      gedungId: '',
      provinsi: '',
      kabupaten: '',
      kecamatan: '',
      sortBy: 'namaLengkap',
      sortOrder: 'asc'
  });

  // -- Data Derived from Filters --
  const availableKelas = useMemo(() => {
    if (!filters.jenjangId) return settings.kelas;
    return settings.kelas.filter(k => k.jenjangId === parseInt(filters.jenjangId));
  }, [filters.jenjangId, settings.kelas]);

  const availableRombel = useMemo(() => {
    if (!filters.kelasId) return settings.rombel.filter(r => availableKelas.map(k => k.id).includes(r.kelasId));
    return settings.rombel.filter(r => r.kelasId === parseInt(filters.kelasId));
  }, [filters.kelasId, settings.rombel, availableKelas]);

  const filteredSantri = useMemo(() => {
    // Determine if the current report type naturally shows all statuses
    // For DashboardSummary, we need all to calculate statistics (Lulus, Keluar, etc.)
    // For LaporanMutasi, we specifically need to see mutated students.
    const showAllStatusesReports = [ReportType.DashboardSummary, ReportType.LaporanMutasi, ReportType.CohortSantri, ReportType.KepatuhanAdministrasi];
    const isShowingAllStatusReport = activeReportType && showAllStatusesReports.includes(activeReportType);

    const result = santriList.filter(s => {
      // By default, for general academic/administrative reports (Absensi, Rombel, etc.), 
      // do not include Lulus or Keluar/Pindah UNLESS the user explicitly sets the status filter.
      const isLulusAtauKeluar = s.status === 'Lulus' || s.status === 'Keluar/Pindah';
      const hideInactive = (!filters.status && isLulusAtauKeluar && !isShowingAllStatusReport);

      if (hideInactive) return false;

      // Search query check (NIS, NISN, Nama Lengkap)
      if (filters.searchQuery?.trim()) {
        const q = filters.searchQuery.toLowerCase().trim();
        const matchNama = s.namaLengkap.toLowerCase().includes(q);
        const matchNis = s.nis?.toLowerCase().includes(q);
        const matchNisn = s.nisn?.toLowerCase().includes(q);
        if (!matchNama && !matchNis && !matchNisn) return false;
      }

      return (
        (!filters.jenjangId || Number(s.jenjangId) === parseInt(filters.jenjangId, 10)) &&
        (!filters.kelasId || Number(s.kelasId) === parseInt(filters.kelasId, 10)) &&
        (!filters.rombelId || Number(s.rombelId) === parseInt(filters.rombelId, 10)) &&
        (!filters.status || s.status === filters.status) &&
        (!filters.gender || (filters.gender === 'Laki-laki' ? isSantriPutra(s) : isSantriPutri(s))) &&
        (!filters.jenisSantri || (
          filters.jenisSantri === 'Mondok' || filters.jenisSantri === 'Mukim'
            ? (s.jenisSantri?.toLowerCase().includes('mondok') || s.jenisSantri?.toLowerCase().includes('mukim'))
            : filters.jenisSantri === 'Laju' || filters.jenisSantri === 'Non-Mukim'
            ? (s.jenisSantri?.toLowerCase().includes('laju') || s.jenisSantri?.toLowerCase().includes('non'))
            : s.jenisSantri === filters.jenisSantri
        )) &&
        (!filters.provinsi || s.alamat.provinsi?.toLowerCase().includes(filters.provinsi.toLowerCase()))
      );
    });

    return result.sort((a, b) => {
        const valA = (a[filters.sortBy as keyof typeof a] || '').toString().toLowerCase();
        const valB = (b[filters.sortBy as keyof typeof b] || '').toString().toLowerCase();
        if (valA < valB) return filters.sortOrder === 'asc' ? -1 : 1;
        if (valA > valB) return filters.sortOrder === 'asc' ? 1 : -1;
        return 0;
    });
  }, [santriList, filters, activeReportType]);

  const filteredGedung = useMemo(() => {
    if (!filters.gedungId) return settings.gedungAsrama;
    return settings.gedungAsrama.filter(g => g.id === parseInt(filters.gedungId));
  }, [settings.gedungAsrama, filters.gedungId]);

  const defaultAcademicYear = useMemo(() => getDefaultAcademicYear(settings), [settings]);
  const availableAcademicYears = useMemo(() => getAcademicYearOptions(settings), [settings]);

  // -- Hooks for Logic --
  const reportConfig = useReportConfig(filteredSantri, santriList, defaultAcademicYear, settings);
  const { generateReport, paperDimensions, marginValues, resetGuidanceFlag } = useReportGenerator(settings);

  useEffect(() => {
      setFilters((prev) => ({
          ...prev,
          tahunAjaran: prev.tahunAjaran || defaultAcademicYear,
      }));
  }, [defaultAcademicYear]);

  useEffect(() => {
      if (filters.tahunAjaran && reportConfig.options.tahunAjaran !== filters.tahunAjaran) {
          reportConfig.options.setTahunAjaran(filters.tahunAjaran);
      }
  }, [filters.tahunAjaran, reportConfig.options]);

  // -- Preview State --
  const [previewContent, setPreviewContent] = useState<React.ReactNode | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [isGenerating, setIsGenerating] = useState(false);
  const [printedSantriList, setPrintedSantriList] = useState<Santri[] | null>(null);

  // -- Specific Data for Export --
  const [exportData, setExportData] = useState<any>({});

  // -- Handlers --
  const handleSelectReport = (type: ReportType) => {
      if (!canAccessReport(currentUser, type)) {
          showToast('Anda tidak memiliki izin akses untuk membuka laporan ini.', 'error');
          return;
      }
      setActiveReportType(type);
      reportConfig.setActiveReport(type);
      setFilters(f => ({ ...f, jenjangId: '', kelasId: '', rombelId: '', status: '', gedungId: '' })); 
      setPreviewContent(null);
      setPrintedSantriList(null);
      setPageCount(0);
      setCurrentView('detail');
      reportConfig.resetReportSpecificState();
      reportConfig.options.setTahunAjaran(filters.tahunAjaran || defaultAcademicYear);
  };

  const handleBackToHome = () => {
      setCurrentView('home');
      setActiveReportType(null);
      setPreviewContent(null);
      setPrintedSantriList(null);
  };

  const handleFilterChange = (key: string, value: string) => {
      setFilters(prev => {
          const next = { ...prev, [key]: value };
          // Cascading reset
          if (key === 'jenjangId') { next.kelasId = ''; next.rombelId = ''; }
          if (key === 'kelasId') { next.rombelId = ''; }
          return next;
      });
      setPreviewContent(null); 
  };

  const handleGenerate = () => {
      if (!activeReportType) return;
      if (!canAccessReport(currentUser, activeReportType)) {
          showToast('Anda tidak memiliki izin akses untuk mencetak laporan ini.', 'error');
          return;
      }
      setIsGenerating(true);
      resetGuidanceFlag();

      const canReadKeuangan = hasModulePermission(currentUser, 'keuangan', 'read');
      const canReadBukuKas = hasModulePermission(currentUser, 'bukukas', 'read');
      const canReadKesehatan = hasModulePermission(currentUser, 'kesehatan', 'read');
      const canReadPsb = hasModulePermission(currentUser, 'psb', 'read');
      const canReadAbsensi = hasModulePermission(currentUser, 'absensi', 'read');
      const canReadAkademik = hasModulePermission(currentUser, 'akademik', 'read');
      const canReadTahfizh = hasModulePermission(currentUser, 'tahfizh', 'read');
      const canReadBk = hasModulePermission(currentUser, 'bk', 'read');
      const canWriteBk = hasModulePermission(currentUser, 'bk', 'write');

      // Artificial timeout to allow UI to render spinner
      setTimeout(() => {
          const safeTagihanList = canReadKeuangan ? tagihanList : [];
          const safePembayaranList = canReadKeuangan ? pembayaranList : [];
          const safeSaldoList = canReadKeuangan ? transaksiSaldoList : [];
          const safeKasList = canReadBukuKas ? transaksiKasList : [];
          const safeKesehatanRecords = canReadKesehatan ? kesehatanRecords : [];
          const safePendaftarList = canReadPsb ? pendaftarList : [];
          const safeAbsensiList = canReadAbsensi ? absensiList : [];
          const safeJurnalList = (canReadAkademik || canReadAbsensi) ? jurnalMengajarList : [];
          const safeTahfizhList = canReadTahfizh ? tahfizhList : [];
          const safeBkSessions = !canReadBk
              ? []
              : canWriteBk
                  ? bkSessions
                  : bkSessions.map((session) =>
                        session.privasi === 'Rahasia' || session.privasi === 'Sangat Rahasia'
                            ? {
                                  ...session,
                                  keluhan: '[Dirahasiakan - Khusus Konselor BK]',
                                  penanganan: '[Dirahasiakan]',
                                  hasil: session.hasil ? '[Dirahasiakan]' : undefined,
                                  komitmenSantri: session.komitmenSantri ? '[Dirahasiakan]' : undefined,
                                  followUpLogs: [],
                              }
                            : session
                    );

          // Prepare filtered data for export usage
          const filteredKasData = activeReportType === ReportType.LaporanArusKas && canReadBukuKas ? safeKasList.filter(t => {
              const d = new Date(t.tanggal);
              const s = new Date(reportConfig.options.kasStartDate);
              const e = new Date(reportConfig.options.kasEndDate + 'T23:59:59');
              return d >= s && d <= e;
          }) : [];

          // Save to state for Export button to access
          setExportData({
              transaksiKas: filteredKasData,
              tagihanList: safeTagihanList,
          });

          const options: any = { 
              ...reportConfig.options, 
              paperSize: reportConfig.paperSize, 
              margin: reportConfig.margin,
              filteredGedung,
              // Inject heavy data only when needed AND authorized
              tagihanList: [ReportType.FinanceSummary, ReportType.RekeningKoranSantri, ReportType.EarlyWarningSantri, ReportType.KelasAsramaBermasalah].includes(activeReportType) ? safeTagihanList : [],
              pembayaranList: activeReportType === ReportType.FinanceSummary || activeReportType === ReportType.RekeningKoranSantri ? safePembayaranList : [],
              transaksiSaldoList: activeReportType === ReportType.RekeningKoranSantri ? safeSaldoList : [],
              filteredKas: filteredKasData,
              allKas: [ReportType.LaporanArusKas, ReportType.OperasionalHarian].includes(activeReportType) ? safeKasList : [],
              jurnalMengajarList: [ReportType.JurnalMengajar, ReportType.KinerjaPengajar, ReportType.OperasionalHarian].includes(activeReportType) ? safeJurnalList : [],
              absensiList: [ReportType.OperasionalHarian, ReportType.EarlyWarningSantri, ReportType.KelasAsramaBermasalah].includes(activeReportType) ? safeAbsensiList : [],
              tahfizhList: activeReportType === ReportType.TahfizhProgress ? safeTahfizhList : [],
              pendaftarList: [ReportType.OperasionalHarian, ReportType.EfektivitasPSB].includes(activeReportType) ? safePendaftarList : [],
              kesehatanRecords: [ReportType.RekapKesehatan, ReportType.OperasionalHarian, ReportType.EarlyWarningSantri, ReportType.KelasAsramaBermasalah].includes(activeReportType) ? safeKesehatanRecords : [],
              bkSessions: [ReportType.RekapKonseling, ReportType.OperasionalHarian, ReportType.EarlyWarningSantri, ReportType.KelasAsramaBermasalah].includes(activeReportType) ? safeBkSessions : []
          };

          // Logic for generating preview content
          // Determine list to use based on report type
          let listToUse = filteredSantri;
          
          // Special handling for selection-based reports
          if (activeReportType === ReportType.Biodata && reportConfig.options.biodataPrintMode === 'selected') {
              const selectedSet = new Set((reportConfig.options.selectedBiodataSantriIds || []).map(String));
              listToUse = santriList.filter(s => selectedSet.has(String(s.id)));
          } else if (activeReportType === ReportType.KartuSantri && reportConfig.options.cardPrintMode === 'selected') {
              const selectedSet = new Set((reportConfig.options.selectedCardSantriIds || []).map(String));
              listToUse = santriList.filter(s => selectedSet.has(String(s.id)));
          } else if (activeReportType === ReportType.LabelSantri && reportConfig.options.labelPrintMode === 'selected') {
              const selectedSet = new Set((reportConfig.options.selectedLabelSantriIds || []).map(String));
              listToUse = santriList.filter(s => selectedSet.has(String(s.id)));
          } else if (activeReportType === ReportType.LembarPembinaan && reportConfig.options.pembinaanPrintMode === 'selected') {
              const selectedSet = new Set((reportConfig.options.selectedPembinaanSantriIds || []).map(String));
              listToUse = santriList.filter(s => selectedSet.has(String(s.id)));
          } else if (activeReportType === ReportType.FormulirIzin && reportConfig.options.izinPrintMode === 'selected') {
              const selectedSet = new Set((reportConfig.options.selectedIzinSantriIds || []).map(String));
              listToUse = santriList.filter(s => selectedSet.has(String(s.id)));
          } else if (activeReportType === ReportType.RekeningKoranSantri && reportConfig.options.rekeningKoranPrintMode === 'selected') {
              const selectedSet = new Set((reportConfig.options.selectedRekeningKoranSantriIds || []).map(String));
              listToUse = santriList.filter(s => selectedSet.has(String(s.id)));
          }

          setPrintedSantriList(listToUse);

          // Special logic for Rombel grouping (Flattened in hook, but handled here)
          const perRombelReports = [ReportType.DaftarRombel, ReportType.LembarKedatangan, ReportType.LembarNilai, ReportType.LembarAbsensi, ReportType.LembarRapor, ReportType.RaporLengkap, ReportType.JurnalMengajar];
          let generatedPages: any[] = [];

          if (perRombelReports.includes(activeReportType)) {
               const santriByRombel = listToUse.reduce<Record<number, Santri[]>>((acc, s) => {
                  if (!acc[s.rombelId]) acc[s.rombelId] = [];
                  acc[s.rombelId].push(s);
                  return acc;
              }, {});
              Object.values(santriByRombel).forEach((rombelSantri: Santri[]) => {
                  generatedPages.push(...generateReport(activeReportType, rombelSantri, options));
              });
          } else {
              generatedPages = generateReport(activeReportType, listToUse, options);
          }

          // Update Style for Printing
          const styleEl = document.getElementById('print-style-sheet');
          if (styleEl) {
              const dims = paperDimensions[reportConfig.paperSize as keyof typeof paperDimensions];
              const marg = marginValues[reportConfig.margin as keyof typeof marginValues];
              styleEl.innerHTML = `@page portrait { size: ${dims.width}cm ${dims.height}cm; margin: ${marg}cm; } @page landscape { size: ${dims.height}cm ${dims.width}cm; margin: ${marg}cm; }`;
          }

          // Render
          const currentPaper = paperDimensions[reportConfig.paperSize as keyof typeof paperDimensions];
          const currentMarginCm = marginValues[reportConfig.margin as keyof typeof marginValues];
          
          setPreviewContent(
              <>
                  {generatedPages.map((p, i) => (
                      <div key={i} className={`bg-white shadow-lg mx-auto ${i < generatedPages.length - 1 ? 'page-break-after' : ''} flex flex-col ${p.orientation === 'landscape' ? 'print-landscape' : 'print-portrait'} ${i < generatedPages.length - 1 ? 'mb-8' : 'mb-2'} relative overflow-hidden`}
                          style={{ 
                              width: p.isFullPage ? 'auto' : `${p.orientation === 'landscape' ? currentPaper.height : currentPaper.width}cm`,
                              minHeight: p.isFullPage ? '0' : `${p.orientation === 'landscape' ? currentPaper.width : currentPaper.height}cm`,
                              position: 'relative'
                          }}>
                          {/* Official Security Watermark */}
                          {options.showWatermark && options.watermarkText && (
                              <div 
                                  className="pointer-events-none select-none absolute inset-0 flex items-center justify-center overflow-hidden z-0 print:flex"
                                  style={{ 
                                      opacity: options.watermarkOpacity ?? 0.12,
                                      zIndex: 0
                                  }}
                              >
                                  <div 
                                      className="font-black tracking-widest uppercase text-center border-4 md:border-8 border-dashed px-6 md:px-12 py-3 md:py-6 rounded-2xl md:rounded-3xl transform -rotate-30 select-none pointer-events-none"
                                      style={{ 
                                          fontSize: options.watermarkFontSize ? `${options.watermarkFontSize}pt` : '44pt',
                                          color: options.watermarkColor || '#4b5563',
                                          borderColor: options.watermarkColor || '#4b5563',
                                          lineHeight: 1.1,
                                          letterSpacing: '0.15em',
                                          maxWidth: '85%',
                                          wordBreak: 'break-word'
                                      }}
                                  >
                                      {options.watermarkText}
                                  </div>
                              </div>
                          )}
                          <div style={{ padding: p.isFullPage ? '0' : `${currentMarginCm}cm ${currentMarginCm}cm ${Math.max(currentMarginCm, 1)}cm`, flex: 1, display: 'flex', flexDirection: 'column', minHeight: '100%', boxSizing: 'border-box', position: 'relative', zIndex: 1 }}>
                              {p.content}
                          </div>
                      </div>
                  ))}
              </>
          );
          setPageCount(generatedPages.length);
          setIsGenerating(false);
      }, 100);
  };

  const getReportTitle = () => {
      // Simple lookup, could use the list from ReportSelectionHome if exported
      return activeReportType ? activeReportType.replace(/([A-Z])/g, ' $1').trim() : 'Laporan';
  };

  return (
    <div className="flex h-[calc(100vh-100px)] flex-col space-y-4">
      <PageHeader
          eyebrow="Administrasi"
          title="Laporan & Cetak Dokumen"
          description={`Pusat pencetakan dokumen resmi pesantren dengan preview, filter, dan kontrol laporan yang lebih seragam.\nPeriode aktif: ${formatAcademicYearDisplay(settings, filters.tahunAjaran || defaultAcademicYear)}`}
          actions={<div className="flex gap-2">
              {currentView === 'detail' && (
                  <>
                      <button 
                          onClick={() => setIsFilterDrawerOpen(true)} 
                          className="app-button-secondary px-4 py-2.5 text-sm"
                      >
                          <i className="bi bi-funnel-fill"></i> <span className="hidden sm:inline">Filter & Opsi</span>
                      </button>
                      <button onClick={handleBackToHome} className="app-button-secondary px-4 py-2.5 text-sm">
                          <i className="bi bi-arrow-left"></i> <span className="hidden sm:inline">Kembali</span>
                      </button>
                  </>
              )}
          </div>}
      />

      {/* Content Area */}
      <div className="flex-grow relative overflow-hidden">
          {currentView === 'home' ? (
              <div className="h-full overflow-y-auto pr-2 custom-scrollbar">
                  <Suspense fallback={<ReportsPanelFallback />}>
                      <ReportSelectionHome onSelectReport={handleSelectReport} />
                  </Suspense>
              </div>
          ) : (
              <div className="flex h-full relative">
                  {/* Overlay for Drawer */}
                  {isFilterDrawerOpen && (
                      <div 
                          className="fixed inset-0 bg-black/50 z-[60] no-print"
                          onClick={() => setIsFilterDrawerOpen(false)}
                      ></div>
                  )}

                  {/* Left: Configuration Panel (Drawer Mode) */}
                  <div className={`fixed top-0 right-0 h-full w-80 bg-white z-[70] shadow-2xl transition-transform duration-300 no-print ${isFilterDrawerOpen ? 'translate-x-0' : 'translate-x-full'} flex flex-col`}>
                      <div className="p-4 border-b flex justify-between items-center bg-gray-50">
                          <h3 className="font-bold text-gray-800 flex items-center gap-2">
                              <i className="bi bi-funnel text-teal-600"></i> Kontrol Laporan
                          </h3>
                          <button onClick={() => setIsFilterDrawerOpen(false)} className="text-gray-400 hover:text-gray-600">
                              <i className="bi bi-x-lg"></i>
                          </button>
                      </div>

                      <div className="flex-1 overflow-y-auto p-4 space-y-4">
                          <div className="bg-teal-50 border border-teal-200 p-3 rounded-lg flex items-center gap-3">
                              <div className="w-10 h-10 bg-teal-100 rounded-full flex items-center justify-center text-teal-600 shrink-0">
                                  <i className="bi bi-file-text-fill text-xl"></i>
                              </div>
                              <div>
                                  <div className="text-xs text-teal-600 font-bold uppercase tracking-wider">Laporan Aktif</div>
                                  <div className="font-bold text-gray-800 leading-tight">{getReportTitle()}</div>
                              </div>
                          </div>
                   
                          <Suspense fallback={<ReportsPanelFallback />}>
                              <ReportFilterPanel 
                                  activeReport={activeReportType!}
                                  settings={settings}
                                  filters={filters}
                                  onFilterChange={handleFilterChange}
                                  reportConfig={reportConfig}
                                  filteredSantri={filteredSantri}
                                  availableKelas={availableKelas}
                                  availableRombel={availableRombel}
                                  availableAcademicYears={availableAcademicYears}
                                  onGenerate={() => { handleGenerate(); setIsFilterDrawerOpen(false); }}
                                  isGenerating={isGenerating}
                                  canGenerate={reportConfig.canGenerate}
                              />
                          </Suspense>
                      </div>
                  </div>

                  {/* Main: Preview Panel (Full width now) */}
                  <div className="w-full h-full bg-gray-100 rounded-xl overflow-hidden border border-gray-300">
                      <Suspense fallback={<ReportsPanelFallback />}>
                          <ReportPreviewPanel 
                              previewContent={previewContent}
                              activeReport={activeReportType!}
                              pageCount={pageCount}
                              isLoading={isGenerating}
                              paperSize={reportConfig.paperSize}
                              onToast={showToast}
                              filteredSantri={printedSantriList !== null ? printedSantriList : filteredSantri}
                              settings={settings}
                              filters={{
                                  jenjangId: filters.jenjangId,
                                  kelasId: filters.kelasId,
                                  rombelId: filters.rombelId,
                                  tahunAjaran: filters.tahunAjaran
                              }}
                              excelData={exportData} // Pass the specific data needed for export
                          />
                      </Suspense>
                  </div>
              </div>
          )}
      </div>
    </div>
  );
};

export default Reports;
