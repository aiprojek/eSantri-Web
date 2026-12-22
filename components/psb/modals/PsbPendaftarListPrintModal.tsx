import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Pendaftar, PondokSettings, PsbConfig, Tagihan } from '../../../types';
import { db } from '../../../db';
import { useAppContext } from '../../../AppContext';
import { formatRupiah } from '../../../utils/formatters';
import { printToPdfNative } from '../../../utils/pdfGenerator';
import { loadXLSX } from '../../../utils/lazyClientLibs';
import { buildStandardExportFileName } from '../../../utils/exportFileName';
import { getKopContactItems, getKopIdentityLines } from '../../common/PrintHeader';
import { getPsbRegistrationNumber, getTodayIsoDateLocal } from '../utils/psbUtils';
import {
    CURRENCY_SUMMARY_COLUMNS,
    DEFAULT_PSB_PRINT_COLUMNS,
    PSB_COLUMN_PRESETS,
    PSB_KOTA_EMPTY_KEY,
    PSB_PRINT_COLUMNS,
    PsbCustomFeeItem,
    PsbFinanceConfig,
    PsbPendaftarFinanceSummary,
    PsbPrintColumnCategory,
    PsbPrintGroupingMode,
    buildPsbExcelRows,
    computePendaftarFinanceSummary,
    getDefaultEnrollmentBiayaIds,
    getPendaftarColumnValue,
    getPendaftarKotaKey,
    getPendaftarKotaLabel,
    getPsbColumnWeight,
    getPsbCustomPrintColumns,
    getPsbFormChecklistCatalog,
    getPsbTableDensityStyle,
    groupPendaftarList,
} from '../utils/psbPendaftarPrintUtils';

export type PsbPrintScopeMode = 'filtered' | 'accepted' | 'selected' | 'all_year';

interface PsbPendaftarListPrintModalProps {
    isOpen: boolean;
    onClose: () => void;
    allPendaftarList: Pendaftar[];
    filteredPendaftarList: Pendaftar[];
    selectedPendaftarList: Pendaftar[];
    initialScopeMode?: PsbPrintScopeMode;
    activeTahunAjaranLabel: string;
    settings: PondokSettings;
    config: PsbConfig;
    onSaveConfig?: (newConfig: PsbConfig) => void;
}

const STORAGE_CUSTOM_FEES_KEY = 'psb_print_custom_fees_v1';
const STORAGE_VISIBLE_COLS_KEY = 'psb_print_visible_columns_v1';
const STORAGE_CUSTOM_FEE_FIELDS_KEY = 'psb_print_custom_fee_fields_v1';
const STORAGE_SEEN_CUSTOM_COLS_KEY = 'psb_print_seen_custom_cols_v1';

const CATEGORY_TABS: Array<{ id: 'all' | PsbPrintColumnCategory; label: string }> = [
    { id: 'all', label: 'Semua' },
    { id: 'pokok', label: 'Pokok & PSB' },
    { id: 'keuangan', label: 'Keuangan PSB' },
    { id: 'ortu', label: 'Orang Tua' },
    { id: 'wali', label: 'Wali & Kontak' },
    { id: 'alamat', label: 'Alamat & Asal' },
    { id: 'seleksi', label: 'Seleksi & Kustom' },
];

export const PsbPendaftarListPrintModal: React.FC<PsbPendaftarListPrintModalProps> = ({
    isOpen,
    onClose,
    allPendaftarList,
    filteredPendaftarList,
    selectedPendaftarList,
    initialScopeMode = 'filtered',
    activeTahunAjaranLabel,
    settings,
    config,
    onSaveConfig,
}) => {
    const { showToast } = useAppContext();
    const tagihanList = useLiveQuery(() => db.tagihan.filter((t: Tagihan) => !t.deleted).toArray(), []) || [];

    // Sidebar tab & mobile toggle
    const [configTab, setConfigTab] = useState<'kolom' | 'keuangan' | 'pengesahan'>('kolom');
    const [mobileView, setMobileView] = useState<'config' | 'preview'>('config');

    // Data Scope & In-Modal Refinement
    const [scopeMode, setScopeMode] = useState<PsbPrintScopeMode>(initialScopeMode);
    const [modalJenjangFilter, setModalJenjangFilter] = useState<string>('');
    const [modalStatusFilter, setModalStatusFilter] = useState<string>('');
    const [modalKotaFilter, setModalKotaFilter] = useState<string>('');
    const [sortBy, setSortBy] = useState<'default' | 'nama' | 'noReg' | 'jenjang' | 'kota'>('default');

    // Document Layout Config
    const [reportTitle, setReportTitle] = useState<string>('DAFTAR PENDAFTAR SANTRI BARU & REKAP KEUANGAN');
    const [reportSubtitle, setReportSubtitle] = useState<string>('');
    const [groupingMode, setGroupingMode] = useState<PsbPrintGroupingMode>('jenjang');
    const [orientationMode, setOrientationMode] = useState<'auto' | 'portrait' | 'landscape'>('auto');
    const [paperSize, setPaperSize] = useState<'A4' | 'F4'>('A4');
    const [showStatsSummary, setShowStatsSummary] = useState<boolean>(true);
    const [showKotaSummary, setShowKotaSummary] = useState<boolean>(true);
    const [showSignatures, setShowSignatures] = useState<boolean>(true);
    const [zoomLevel, setZoomLevel] = useState<'fit' | '75' | '90' | '100'>('fit');
    const [pageBreakPerTable, setPageBreakPerTable] = useState<boolean>(true);
    const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);

    // Preview viewport & paper natural size measurements for accurate scrolling and fit scaling
    const previewContainerRef = useRef<HTMLDivElement>(null);
    const sheetRef = useRef<HTMLDivElement>(null);
    const [previewViewportWidth, setPreviewViewportWidth] = useState<number>(0);
    const [sheetNaturalSize, setSheetNaturalSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

    // Column Picker State
    const [visibleColumns, setVisibleColumns] = useState<string[]>(() => {
        try {
            const raw = localStorage.getItem(STORAGE_VISIBLE_COLS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) return parsed;
            }
        } catch {
            // ignore
        }
        return DEFAULT_PSB_PRINT_COLUMNS;
    });
    const [colSearch, setColSearch] = useState<string>('');
    const [colCategory, setColCategory] = useState<'all' | PsbPrintColumnCategory>('all');

    // Finance Handover Config State
    const [includeBiayaPendaftaran, setIncludeBiayaPendaftaran] = useState<boolean>(() => Number(config.biayaPendaftaran || 0) > 0);
    const [biayaPendaftaranOverride, setBiayaPendaftaranOverride] = useState<number>(() => Number(config.biayaPendaftaran || 0));
    const [selectedBiayaIds, setSelectedBiayaIds] = useState<number[]>(() => getDefaultEnrollmentBiayaIds(settings.biaya || []));
    const [customFees, setCustomFees] = useState<PsbCustomFeeItem[]>(() => {
        try {
            const raw = localStorage.getItem(STORAGE_CUSTOM_FEES_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) return parsed;
            }
        } catch {
            // ignore
        }
        return [];
    });
    const [newCustomFeeName, setNewCustomFeeName] = useState<string>('');
    const [newCustomFeeNominal, setNewCustomFeeNominal] = useState<string>('');
    const [newCustomFeeJenjangId, setNewCustomFeeJenjangId] = useState<string>('');
    const [catatanKeuangan, setCatatanKeuangan] = useState<string>(() => config.infoRekening || '');
    const [useTemplateBiayaPendaftaran, setUseTemplateBiayaPendaftaran] = useState<boolean>(true);
    const [showAllFormCustomFields, setShowAllFormCustomFields] = useState<boolean>(false);
    const [selectedCustomFeeFieldIds, setSelectedCustomFeeFieldIds] = useState<string[]>(() => {
        try {
            const raw = localStorage.getItem(STORAGE_CUSTOM_FEE_FIELDS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) return parsed;
            }
        } catch {
            // ignore
        }
        return [];
    });
    const [seenCustomColIds, setSeenCustomColIds] = useState<string[]>(() => {
        try {
            const raw = localStorage.getItem(STORAGE_SEEN_CUSTOM_COLS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) return parsed;
            }
        } catch {
            // ignore
        }
        return [];
    });

    // Signatories State
    const [sig1Title, setSig1Title] = useState<string>(config.jabatanAdminPsb || 'Koordinator / Admin PSB');
    const [sig1Name, setSig1Name] = useState<string>(config.namaAdminPsb || '');
    const [sig2Title, setSig2Title] = useState<string>('Bendahara Pesantren');
    const [sig2Name, setSig2Name] = useState<string>(
        settings.namaBendahara || config.namaPimpinanPsb || settings.tenagaPengajar?.find(t => t.id === settings.mudirAamId)?.nama || ''
    );
    const [tempatCetak, setTempatCetak] = useState<string>(
        config.kotaSuratPsb || settings.kabupatenKota || settings.alamat?.split(',')[0] || 'Posko PSB Pesantren'
    );

    const wasOpenRef = useRef(false);
    const defaultSig1Title = config.jabatanAdminPsb || 'Koordinator / Admin PSB';
    const defaultSig1Name = config.namaAdminPsb || '';
    const defaultSig2Name =
        settings.namaBendahara || config.namaPimpinanPsb || settings.tenagaPengajar?.find(t => t.id === settings.mudirAamId)?.nama || '';
    const defaultTempatCetak =
        config.kotaSuratPsb || settings.kabupatenKota || settings.alamat?.split(',')[0] || 'Posko PSB Pesantren';
    const prevDefaultsRef = useRef({
        sig1Title: defaultSig1Title,
        sig1Name: defaultSig1Name,
        sig2Name: defaultSig2Name,
        tempatCetak: defaultTempatCetak,
    });

    // Sync modal open state & print body class
    useEffect(() => {
        if (!isOpen) {
            wasOpenRef.current = false;
            return;
        }
        document.body.classList.add('modal-print-open');
        if (!wasOpenRef.current) {
            wasOpenRef.current = true;
            setScopeMode(initialScopeMode === 'selected' && selectedPendaftarList.length > 0 ? 'selected' : initialScopeMode);
            setBiayaPendaftaranOverride(Number(config.biayaPendaftaran || 0));
            setIncludeBiayaPendaftaran(Number(config.biayaPendaftaran || 0) > 0);
            if (!catatanKeuangan && config.infoRekening) {
                setCatatanKeuangan(config.infoRekening);
            }
            const prev = prevDefaultsRef.current;
            if (defaultSig1Title !== prev.sig1Title) setSig1Title(defaultSig1Title);
            if (defaultSig1Name !== prev.sig1Name) setSig1Name(defaultSig1Name);
            if (defaultSig2Name !== prev.sig2Name) setSig2Name(defaultSig2Name);
            if (defaultTempatCetak !== prev.tempatCetak) setTempatCetak(defaultTempatCetak);
            prevDefaultsRef.current = {
                sig1Title: defaultSig1Title,
                sig1Name: defaultSig1Name,
                sig2Name: defaultSig2Name,
                tempatCetak: defaultTempatCetak,
            };
        }
        return () => {
            document.body.classList.remove('modal-print-open');
        };
    }, [
        isOpen,
        initialScopeMode,
        selectedPendaftarList.length,
        config.biayaPendaftaran,
        config.infoRekening,
        catatanKeuangan,
        defaultSig1Title,
        defaultSig1Name,
        defaultSig2Name,
        defaultTempatCetak,
    ]);

    // Ensure zoom changes start cleanly at the top-left corner so left-edge scrolling is immediate
    useEffect(() => {
        if (!isOpen) return;
        previewContainerRef.current?.scrollTo({ left: 0, top: 0 });
    }, [isOpen, zoomLevel, mobileView]);

    // Persist visible columns & custom fees
    useEffect(() => {
        try {
            localStorage.setItem(STORAGE_VISIBLE_COLS_KEY, JSON.stringify(visibleColumns));
        } catch {
            // ignore
        }
    }, [visibleColumns]);

    useEffect(() => {
        try {
            localStorage.setItem(STORAGE_CUSTOM_FEES_KEY, JSON.stringify(customFees));
        } catch {
            // ignore
        }
    }, [customFees]);

    useEffect(() => {
        try {
            localStorage.setItem(STORAGE_CUSTOM_FEE_FIELDS_KEY, JSON.stringify(selectedCustomFeeFieldIds));
        } catch {
            // ignore
        }
    }, [selectedCustomFeeFieldIds]);

    useEffect(() => {
        try {
            localStorage.setItem(STORAGE_SEEN_CUSTOM_COLS_KEY, JSON.stringify(seenCustomColIds));
        } catch {
            // ignore
        }
    }, [seenCustomColIds]);

    // Discover all custom/standard form fields & template fees
    const formCatalog = useMemo(
        () => getPsbFormChecklistCatalog(settings, allPendaftarList),
        [settings, allPendaftarList]
    );

    // Auto-sync brand-new financial custom fields added to the PSB form
    useEffect(() => {
        if (!isOpen || formCatalog.customFields.length === 0) return;
        const seenSet = new Set(seenCustomColIds);
        const unseen = formCatalog.customFields.filter(cf => !seenSet.has(cf.columnId));
        if (unseen.length === 0) return;

        setSeenCustomColIds(prev => [...new Set([...prev, ...unseen.map(u => u.columnId)])]);

        const autoColsToInsert = unseen
            .filter(cf => cf.isFinancial || cf.canBeFeeNominal)
            .map(cf => cf.columnId);

        if (autoColsToInsert.length > 0) {
            setVisibleColumns(prev => {
                const missing = autoColsToInsert.filter(id => !prev.includes(id));
                if (missing.length === 0) return prev;
                const copy = [...prev];
                const insertIdx = copy.findIndex(id => id === 'totalBiayaMasuk' || id === 'parafKeuangan');
                if (insertIdx !== -1) {
                    copy.splice(insertIdx, 0, ...missing);
                } else {
                    copy.push(...missing);
                }
                return copy;
            });
        }

        const autoFeeIds = unseen
            .filter(cf => cf.canBeFeeNominal && (cf.nonZeroNominalCount > 0 || cf.fieldType === 'number'))
            .map(cf => cf.fieldId);

        if (autoFeeIds.length > 0) {
            setSelectedCustomFeeFieldIds(prev => [...new Set([...prev, ...autoFeeIds])]);
        }
    }, [isOpen, formCatalog.customFields, seenCustomColIds]);

    // Merge standard + dynamic custom fields columns
    const allColumnDefs = useMemo(() => {
        const customCols = getPsbCustomPrintColumns(settings, allPendaftarList);
        return [...PSB_PRINT_COLUMNS, ...customCols];
    }, [settings, allPendaftarList]);

    const columnDefMap = useMemo(() => new Map(allColumnDefs.map(c => [c.id, c])), [allColumnDefs]);

    const activeColumns = useMemo(() => {
        const valid = visibleColumns.filter(id => columnDefMap.has(id));
        return valid.length > 0 ? valid : DEFAULT_PSB_PRINT_COLUMNS;
    }, [visibleColumns, columnDefMap]);

    // Map Tagihan by santriId for instant reconciliation
    const tagihanBySantriId = useMemo(() => {
        const map = new Map<number, Tagihan[]>();
        for (const t of tagihanList) {
            if (!t.santriId || t.deleted) continue;
            const bucket = map.get(t.santriId) || [];
            bucket.push(t);
            map.set(t.santriId, bucket);
        }
        return map;
    }, [tagihanList]);

    const acceptedPendaftarList = useMemo(
        () => allPendaftarList.filter(p => p.status === 'Diterima'),
        [allPendaftarList]
    );

    // Measure preview container width & unscaled sheet dimensions so horizontal scroll & Fit zoom work cleanly on mobile and desktop
    const measurePreviewGeometry = useCallback(() => {
        if (previewContainerRef.current) {
            setPreviewViewportWidth(previewContainerRef.current.clientWidth);
        }
        if (sheetRef.current) {
            setSheetNaturalSize({
                width: sheetRef.current.offsetWidth,
                height: sheetRef.current.offsetHeight,
            });
        }
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        measurePreviewGeometry();
        const raf = requestAnimationFrame(measurePreviewGeometry);

        let ro: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(() => measurePreviewGeometry());
            if (previewContainerRef.current) ro.observe(previewContainerRef.current);
            if (sheetRef.current) ro.observe(sheetRef.current);
        }
        window.addEventListener('resize', measurePreviewGeometry);
        return () => {
            cancelAnimationFrame(raf);
            window.removeEventListener('resize', measurePreviewGeometry);
            ro?.disconnect();
        };
    }, [isOpen, mobileView, orientationMode, paperSize, measurePreviewGeometry]);

    // Determine base rows before kota filter so dropdown counts stay accurate
    const preKotaRows = useMemo(() => {
        let base: Pendaftar[];
        if (scopeMode === 'selected' && selectedPendaftarList.length > 0) {
            base = [...selectedPendaftarList];
        } else if (scopeMode === 'accepted') {
            base = [...acceptedPendaftarList];
        } else if (scopeMode === 'all_year') {
            base = [...allPendaftarList];
        } else {
            base = [...filteredPendaftarList];
        }

        return base.filter(p => {
            if (modalJenjangFilter && String(p.jenjangId || '') !== modalJenjangFilter) return false;
            if (modalStatusFilter && p.status !== modalStatusFilter) return false;
            return true;
        });
    }, [scopeMode, selectedPendaftarList, acceptedPendaftarList, allPendaftarList, filteredPendaftarList, modalJenjangFilter, modalStatusFilter]);

    const kotaOptions = useMemo(() => {
        const map = new Map<string, { key: string; label: string; count: number }>();
        for (const p of preKotaRows) {
            const key = getPendaftarKotaKey(p);
            const rawLabel = getPendaftarKotaLabel(p);
            const displayLabel = rawLabel || 'Belum Diisi';
            const existing = map.get(key);
            if (existing) {
                existing.count += 1;
            } else {
                map.set(key, { key, label: displayLabel, count: 1 });
            }
        }
        return Array.from(map.values()).sort((a, b) => {
            if (a.key === PSB_KOTA_EMPTY_KEY && b.key !== PSB_KOTA_EMPTY_KEY) return 1;
            if (b.key === PSB_KOTA_EMPTY_KEY && a.key !== PSB_KOTA_EMPTY_KEY) return -1;
            if (b.count !== a.count) return b.count - a.count;
            return a.label.localeCompare(b.label, 'id');
        });
    }, [preKotaRows]);

    const activeKotaLabel = useMemo(() => {
        if (!modalKotaFilter) return 'Semua Kota/Kab';
        const match = kotaOptions.find(k => k.key === modalKotaFilter);
        if (match) return match.label;
        return modalKotaFilter === PSB_KOTA_EMPTY_KEY ? 'Belum Diisi' : modalKotaFilter;
    }, [modalKotaFilter, kotaOptions]);

    // Determine source rows
    const scopedRows = useMemo(() => {
        const filtered = modalKotaFilter
            ? preKotaRows.filter(p => getPendaftarKotaKey(p) === modalKotaFilter)
            : [...preKotaRows];

        if (sortBy === 'nama') {
            filtered.sort((a, b) => (a.namaLengkap || '').localeCompare(b.namaLengkap || '', 'id'));
        } else if (sortBy === 'noReg') {
            filtered.sort((a, b) => {
                const ja = settings.jenjang.find(j => j.id === a.jenjangId)?.nama;
                const jb = settings.jenjang.find(j => j.id === b.jenjangId)?.nama;
                return getPsbRegistrationNumber(a, ja).localeCompare(getPsbRegistrationNumber(b, jb), 'id');
            });
        } else if (sortBy === 'jenjang') {
            filtered.sort((a, b) => {
                const ja = settings.jenjang.find(j => j.id === a.jenjangId)?.nama || '';
                const jb = settings.jenjang.find(j => j.id === b.jenjangId)?.nama || '';
                const cmp = ja.localeCompare(jb, 'id');
                return cmp !== 0 ? cmp : (a.namaLengkap || '').localeCompare(b.namaLengkap || '', 'id');
            });
        } else if (sortBy === 'kota') {
            filtered.sort((a, b) => {
                const ka = getPendaftarKotaLabel(a) || 'zzz';
                const kb = getPendaftarKotaLabel(b) || 'zzz';
                const cmp = ka.localeCompare(kb, 'id');
                return cmp !== 0 ? cmp : (a.namaLengkap || '').localeCompare(b.namaLengkap || '', 'id');
            });
        }
        return filtered;
    }, [preKotaRows, modalKotaFilter, sortBy, settings.jenjang]);

    const scopedKotaSummary = useMemo(() => {
        const map = new Map<string, { key: string; label: string; count: number }>();
        for (const p of scopedRows) {
            const key = getPendaftarKotaKey(p);
            const label = getPendaftarKotaLabel(p) || 'Belum Diisi';
            const existing = map.get(key);
            if (existing) existing.count += 1;
            else map.set(key, { key, label, count: 1 });
        }
        return Array.from(map.values()).sort((a, b) => {
            if (a.key === PSB_KOTA_EMPTY_KEY && b.key !== PSB_KOTA_EMPTY_KEY) return 1;
            if (b.key === PSB_KOTA_EMPTY_KEY && a.key !== PSB_KOTA_EMPTY_KEY) return -1;
            if (b.count !== a.count) return b.count - a.count;
            return a.label.localeCompare(b.label, 'id');
        });
    }, [scopedRows]);

    const financeConfig: PsbFinanceConfig = useMemo(
        () => ({
            includeBiayaPendaftaran,
            biayaPendaftaranOverride,
            useTemplateBiayaPendaftaran,
            selectedBiayaIds,
            selectedCustomFeeFieldIds,
            customFees,
            catatanKeuangan,
        }),
        [includeBiayaPendaftaran, biayaPendaftaranOverride, useTemplateBiayaPendaftaran, selectedBiayaIds, selectedCustomFeeFieldIds, customFees, catatanKeuangan]
    );

    // Pre-compute finance summary per pendaftar ID
    const financeSummaryById = useMemo(() => {
        const map = new Map<number, PsbPendaftarFinanceSummary>();
        for (const p of scopedRows) {
            map.set(p.id, computePendaftarFinanceSummary(p, settings, financeConfig, tagihanBySantriId));
        }
        return map;
    }, [scopedRows, settings, financeConfig, tagihanBySantriId]);

    // Aggregate Stats & Finance Totals
    const grandStats = useMemo(() => {
        let l = 0;
        let pCount = 0;
        let totalBiayaPendaftaran = 0;
        let totalBiayaMasuk = 0;
        let totalTerbayar = 0;
        let totalSisa = 0;
        let belumTerdaftarCount = 0;

        for (const p of scopedRows) {
            if (p.jenisKelamin === 'Laki-laki') l++;
            else pCount++;
            const fin = financeSummaryById.get(p.id);
            if (fin) {
                totalBiayaPendaftaran += fin.biayaPendaftaran;
                totalBiayaMasuk += fin.totalBiayaMasuk;
                totalTerbayar += fin.nominalTerbayar;
                totalSisa += fin.sisaKewajiban;
                if (!fin.sudahTerdaftarDiApp) belumTerdaftarCount++;
            }
        }
        return {
            total: scopedRows.length,
            l,
            p: pCount,
            totalBiayaPendaftaran,
            totalBiayaMasuk,
            totalTerbayar,
            totalSisa,
            belumTerdaftarCount,
        };
    }, [scopedRows, financeSummaryById]);

    const groups = useMemo(() => groupPendaftarList(scopedRows, groupingMode, settings), [scopedRows, groupingMode, settings]);

    const resolvedOrientation: 'portrait' | 'landscape' = useMemo(() => {
        if (orientationMode === 'portrait') return 'portrait';
        if (orientationMode === 'landscape') return 'landscape';
        return activeColumns.length > 5 ? 'landscape' : 'portrait';
    }, [orientationMode, activeColumns.length]);

    const densityStyle = useMemo(() => getPsbTableDensityStyle(activeColumns.length), [activeColumns.length]);

    const totalWeight = useMemo(
        () => activeColumns.reduce((sum, colId) => sum + getPsbColumnWeight(colId), 0) || 1,
        [activeColumns]
    );
    const getColumnPercent = (colId: string) => ((getPsbColumnWeight(colId) / totalWeight) * 100).toFixed(2);

    const hasAnyCurrencyColumn = useMemo(
        () => activeColumns.some(colId => CURRENCY_SUMMARY_COLUMNS.has(colId)),
        [activeColumns]
    );

    const filteredColumnCatalog = useMemo(() => {
        const q = colSearch.trim().toLowerCase();
        return allColumnDefs.filter(col => {
            if (colCategory !== 'all' && col.category !== colCategory) return false;
            if (q) {
                return col.label.toLowerCase().includes(q) || col.id.toLowerCase().includes(q);
            }
            return true;
        });
    }, [allColumnDefs, colCategory, colSearch]);

    if (!isOpen) return null;

    const handleToggleColumn = (colId: string) => {
        setVisibleColumns(prev => {
            if (prev.includes(colId)) {
                if (prev.length <= 1) {
                    showToast('Minimal 1 kolom harus dipilih.', 'error');
                    return prev;
                }
                return prev.filter(id => id !== colId);
            }
            return [...prev, colId];
        });
    };

    const handleMoveColumn = (colId: string, direction: -1 | 1) => {
        setVisibleColumns(prev => {
            const idx = prev.indexOf(colId);
            if (idx === -1) return prev;
            const targetIdx = idx + direction;
            if (targetIdx < 0 || targetIdx >= prev.length) return prev;
            const copy = [...prev];
            [copy[idx], copy[targetIdx]] = [copy[targetIdx], copy[idx]];
            return copy;
        });
    };

    const handleToggleBiaya = (biayaId: number) => {
        setSelectedBiayaIds(prev => (prev.includes(biayaId) ? prev.filter(id => id !== biayaId) : [...prev, biayaId]));
    };

    const handleToggleCustomFeeField = (fieldId: string) => {
        setSelectedCustomFeeFieldIds(prev => (prev.includes(fieldId) ? prev.filter(id => id !== fieldId) : [...prev, fieldId]));
    };

    const handleApplyFormCustomPreset = () => {
        const activeStandardIds = formCatalog.standardFinanceFields
            .filter(sf => sf.isActiveInForm)
            .map(sf => sf.colId);
        const customIds = formCatalog.customFields.map(cf => cf.columnId);
        const combined = [
            'no',
            'nomorRegistrasi',
            'namaLengkap',
            'lp',
            'jenjang',
            'status',
            ...activeStandardIds,
            ...customIds,
            'rincianBiayaMasuk',
            'totalBiayaMasuk',
            'statusKeuangan',
            'parafKeuangan',
        ];
        setVisibleColumns(Array.from(new Set(combined)));
        showToast('Kolom disinkronkan dengan isian form PSB & rekap keuangan.', 'success');
    };

    const handleAddCustomFee = (e: React.FormEvent) => {
        e.preventDefault();
        const trimmedName = newCustomFeeName.trim();
        const parsedNominal = parseInt(newCustomFeeNominal.replace(/[^0-9]/g, ''), 10) || 0;
        if (!trimmedName) {
            showToast('Nama komponen biaya wajib diisi.', 'error');
            return;
        }
        const item: PsbCustomFeeItem = {
            id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            nama: trimmedName,
            nominal: parsedNominal,
            jenjangId: newCustomFeeJenjangId ? parseInt(newCustomFeeJenjangId, 10) : undefined,
        };
        setCustomFees(prev => [...prev, item]);
        setNewCustomFeeName('');
        setNewCustomFeeNominal('');
    };

    const handleSaveSignatoryDefault = () => {
        if (!onSaveConfig) {
            showToast('Perubahan tanda tangan diterapkan pada cetak sesi ini.', 'info');
            return;
        }
        onSaveConfig({
            ...config,
            namaAdminPsb: sig1Name,
            jabatanAdminPsb: sig1Title,
            kotaSuratPsb: tempatCetak,
        });
        showToast('Pengesahan default PSB diperbarui.', 'success');
    };

    const handlePrint = () => {
        if (scopedRows.length === 0) {
            showToast('Tidak ada data pendaftar yang cocok untuk dicetak.', 'error');
            return;
        }
        const safeTa = (activeTahunAjaranLabel || 'Aktif').replace(/[\/\\:*?"<>|]/g, '-');
        printToPdfNative(
            'psb-pendaftar-list-print-sheet',
            `Daftar_Pendaftar_PSB_${safeTa}_${getTodayIsoDateLocal()}`,
            {
                paperSize,
                orientation: resolvedOrientation,
                margin: { top: 0.8, right: 0.8, bottom: 0.8, left: 0.8 },
            }
        );
    };

    const handleExportExcel = async () => {
        if (scopedRows.length === 0) {
            showToast('Tidak ada data pendaftar untuk diekspor.', 'error');
            return;
        }
        setIsExportingExcel(true);
        try {
            const XLSX = await loadXLSX();
            const wb = XLSX.utils.book_new();

            if (groupingMode !== 'none' && groups.length > 1) {
                for (const grp of groups) {
                    const rows = buildPsbExcelRows(grp.items, activeColumns, allColumnDefs, settings, financeConfig, tagihanBySantriId);
                    const ws = XLSX.utils.json_to_sheet(rows);
                    const safeSheetName = (grp.title || 'Data').replace(/[:\\/?*\[\]]/g, '-').slice(0, 31) || 'Sheet';
                    XLSX.utils.book_append_sheet(wb, ws, safeSheetName);
                }
            } else {
                const rows = buildPsbExcelRows(scopedRows, activeColumns, allColumnDefs, settings, financeConfig, tagihanBySantriId);
                const ws = XLSX.utils.json_to_sheet(rows);
                XLSX.utils.book_append_sheet(wb, ws, 'Daftar Pendaftar PSB');
            }

            const fileName = `${buildStandardExportFileName('psb-daftar-keuangan', [activeTahunAjaranLabel, settings.namaPonpes])}.xlsx`;
            XLSX.writeFile(wb, fileName);
            showToast(`Berhasil mengekspor ${scopedRows.length} data pendaftar ke Excel.`, 'success');
        } catch (err) {
            console.error('Export Excel PSB error:', err);
            showToast('Gagal mengekspor data ke Excel.', 'error');
        } finally {
            setIsExportingExcel(false);
        }
    };

    const todayFormatted = new Date().toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    });

    const sheetWidthCss =
        resolvedOrientation === 'landscape'
            ? paperSize === 'F4'
                ? '330mm'
                : '297mm'
            : paperSize === 'F4'
                ? '215mm'
                : '210mm';

    const zoomScale = useMemo(() => {
        if (zoomLevel === '75') return 0.75;
        if (zoomLevel === '90') return 0.9;
        if (zoomLevel === '100') return 1;
        // Dynamic Fit calculation based on measured preview viewport and paper width
        const naturalWidth = sheetNaturalSize.width || (resolvedOrientation === 'landscape' ? 1123 : 794);
        if (previewViewportWidth > 0) {
            const paddingAllowance = previewViewportWidth < 640 ? 20 : 48;
            const available = Math.max(200, previewViewportWidth - paddingAllowance);
            return Number(Math.min(1, Math.max(0.24, available / naturalWidth)).toFixed(3));
        }
        return resolvedOrientation === 'landscape' ? 0.78 : 0.9;
    }, [zoomLevel, sheetNaturalSize.width, previewViewportWidth, resolvedOrientation]);

    const getCellClass = (colId: string) => {
        const def = columnDefMap.get(colId);
        const isCurrency = def?.isCurrency;
        const isCentered = [
            'no',
            'lp',
            'anakKe',
            'jumlahSaudara',
            'tinggiBadan',
            'beratBadan',
            'gelombang',
            'nomorRegistrasi',
            'nis',
            'nisn',
            'nik',
            'nikAyah',
            'nikIbu',
            'jenjang',
            'jenisSantri',
            'jalurPendaftaran',
            'tahunAjaran',
            'tanggalDaftar',
            'status',
            'statusKeuangan',
            'telepon',
            'teleponAyah',
            'teleponIbu',
            'teleponWali',
            'kodePos',
            'parafKeuangan',
        ].includes(colId);

        const alignClass = isCurrency ? 'text-right font-mono tabular-nums' : isCentered ? 'text-center' : 'text-left';
        const weightClass = colId === 'namaLengkap' || colId === 'totalBiayaMasuk' || colId === 'sisaKewajiban' ? 'font-semibold' : '';
        return `border border-slate-400 ${densityStyle.cellPadding} ${alignClass} ${weightClass}`;
    };

    const computeGroupCurrencyTotals = (items: Pendaftar[]): Record<string, number> => {
        const totals: Record<string, number> = {
            biayaPendaftaran: 0,
            totalBiayaMasuk: 0,
            nominalTerbayar: 0,
            sisaKewajiban: 0,
        };
        for (const p of items) {
            const fin = financeSummaryById.get(p.id);
            if (!fin) continue;
            totals.biayaPendaftaran += fin.biayaPendaftaran;
            totals.totalBiayaMasuk += fin.totalBiayaMasuk;
            totals.nominalTerbayar += fin.nominalTerbayar;
            totals.sisaKewajiban += fin.sisaKewajiban;
        }
        return totals;
    };

    const renderSummaryFooterRow = (items: Pendaftar[], label: string) => {
        if (!hasAnyCurrencyColumn || items.length === 0) return null;
        const totals = computeGroupCurrencyTotals(items);
        const firstCurrencyIdx = activeColumns.findIndex(colId => CURRENCY_SUMMARY_COLUMNS.has(colId));
        if (firstCurrencyIdx === -1) return null;

        return (
            <tfoot>
                <tr className="bg-slate-100 font-bold text-slate-900" style={{ fontSize: densityStyle.fontSize, lineHeight: densityStyle.lineHeight }}>
                    {firstCurrencyIdx > 0 && (
                        <td colSpan={firstCurrencyIdx} className={`border border-slate-500 ${densityStyle.cellPadding} text-right uppercase tracking-wide`}>
                            {label} ({items.length} Pendaftar)
                        </td>
                    )}
                    {activeColumns.slice(firstCurrencyIdx).map(colId => {
                        if (CURRENCY_SUMMARY_COLUMNS.has(colId)) {
                            return (
                                <td key={colId} className={`border border-slate-500 ${densityStyle.cellPadding} text-right font-mono tabular-nums text-teal-900`}>
                                    {formatRupiah(totals[colId] || 0)}
                                </td>
                            );
                        }
                        return <td key={colId} className={`border border-slate-500 ${densityStyle.cellPadding}`}></td>;
                    })}
                </tr>
            </tfoot>
        );
    };

    return createPortal(
        <div className="fixed inset-0 bg-slate-950/75 z-[95] flex items-center justify-center p-0 sm:p-3 lg:p-4 backdrop-blur-xs overflow-hidden">
            <div className="bg-white sm:rounded-2xl shadow-2xl w-full max-w-[1440px] h-[100dvh] sm:h-[94dvh] flex flex-col overflow-hidden border border-slate-200">
                {/* Top Action Bar */}
                <div className="px-3 py-2.5 sm:px-4 sm:py-3 bg-slate-900 text-white shrink-0 no-print border-b border-slate-800 space-y-2 lg:space-y-0 lg:flex lg:items-center lg:justify-between lg:gap-3">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0 flex-1">
                            <h3 className="text-xs sm:text-sm md:text-base font-bold flex items-center gap-2 text-white">
                                <i className="bi bi-table text-teal-400 shrink-0"></i>
                                <span className="truncate">Cetak Daftar Pendaftar &amp; Rekap Keuangan PSB</span>
                            </h3>
                            <div className="text-[10px] sm:text-[11px] text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 tabular-nums">
                                <span>{grandStats.total} pendaftar</span>
                                <span aria-hidden="true">·</span>
                                <span>{activeColumns.length} kolom</span>
                                <span aria-hidden="true">·</span>
                                <span>{paperSize} {resolvedOrientation === 'landscape' ? 'Landscape' : 'Portrait'}</span>
                                <span aria-hidden="true">·</span>
                                <span className="text-teal-300 font-semibold">Total: {formatRupiah(grandStats.totalBiayaMasuk)}</span>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            className="lg:hidden px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center border border-slate-700 shrink-0 cursor-pointer"
                            title="Tutup modal cetak"
                            aria-label="Tutup modal cetak"
                        >
                            <i className="bi bi-x-lg"></i>
                        </button>
                    </div>

                    <div className="w-full lg:w-auto flex flex-col sm:flex-row sm:items-center sm:justify-between lg:justify-end gap-2">
                        {/* Mobile Config / Preview Switcher */}
                        <div className="grid grid-cols-2 lg:hidden bg-slate-800 p-0.5 rounded-lg border border-slate-700 w-full sm:w-auto">
                            <button
                                type="button"
                                onClick={() => setMobileView('config')}
                                className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors text-center whitespace-nowrap cursor-pointer ${
                                    mobileView === 'config' ? 'bg-teal-600 text-white' : 'text-slate-300 hover:text-white'
                                }`}
                            >
                                Atur Kolom
                            </button>
                            <button
                                type="button"
                                onClick={() => setMobileView('preview')}
                                className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors text-center whitespace-nowrap cursor-pointer ${
                                    mobileView === 'preview' ? 'bg-teal-600 text-white' : 'text-slate-300 hover:text-white'
                                }`}
                            >
                                Pratinjau ({grandStats.total})
                            </button>
                        </div>

                        {/* Zoom Controls (Desktop) */}
                        <div className="hidden md:flex items-center bg-slate-800 rounded-lg p-0.5 border border-slate-700 text-xs shrink-0">
                            {(['fit', '75', '90', '100'] as const).map(z => (
                                <button
                                    key={z}
                                    type="button"
                                    onClick={() => setZoomLevel(z)}
                                    className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
                                        zoomLevel === z ? 'bg-slate-600 text-white' : 'text-slate-300 hover:text-white'
                                    }`}
                                >
                                    {z === 'fit' ? 'Fit' : `${z}%`}
                                </button>
                            ))}
                        </div>

                        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
                            <button
                                type="button"
                                onClick={handleExportExcel}
                                disabled={isExportingExcel || scopedRows.length === 0}
                                className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:bg-emerald-900 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                                title="Ekspor daftar pendaftar & kolom keuangan terpilih ke file Excel (.xlsx)"
                            >
                                <i className={`bi ${isExportingExcel ? 'bi-arrow-repeat animate-spin' : 'bi-file-earmark-excel-fill'}`}></i>
                                <span>Ekspor Excel</span>
                            </button>

                            <button
                                type="button"
                                onClick={handlePrint}
                                disabled={scopedRows.length === 0}
                                className="px-3 sm:px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:bg-slate-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors whitespace-nowrap cursor-pointer"
                                title="Cetak dokumen atau simpan sebagai PDF"
                            >
                                <i className="bi bi-printer-fill"></i>
                                <span>Cetak / PDF</span>
                            </button>

                            <button
                                type="button"
                                onClick={onClose}
                                className="hidden lg:flex px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold items-center gap-1 border border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                title="Tutup modal cetak"
                            >
                                <i className="bi bi-x-lg"></i>
                                <span>Tutup</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Main Split Workspace */}
                <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
                    {/* Left Configuration Sidebar */}
                    <aside
                        className={`w-full lg:w-[400px] xl:w-[430px] shrink-0 bg-slate-50 border-r border-slate-200 flex-col min-h-0 overflow-x-hidden no-print ${
                            mobileView === 'config' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex'
                        }`}
                    >
                        {/* Config Sub-Tabs */}
                        <div className="p-2 sm:p-2.5 bg-white border-b border-slate-200 shrink-0">
                            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                                <button
                                    type="button"
                                    onClick={() => setConfigTab('kolom')}
                                    className={`py-1.5 px-1.5 sm:px-2 text-[11px] sm:text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-1 sm:gap-1.5 min-w-0 ${
                                        configTab === 'kolom' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                >
                                    <i className="bi bi-list-check shrink-0"></i>
                                    <span className="truncate">Data &amp; Kolom</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setConfigTab('keuangan')}
                                    className={`py-1.5 px-1.5 sm:px-2 text-[11px] sm:text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-1 sm:gap-1.5 min-w-0 ${
                                        configTab === 'keuangan' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                >
                                    <i className="bi bi-cash-coin shrink-0"></i>
                                    <span className="truncate">Keuangan PSB</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setConfigTab('pengesahan')}
                                    className={`py-1.5 px-1.5 sm:px-2 text-[11px] sm:text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-1 sm:gap-1.5 min-w-0 ${
                                        configTab === 'pengesahan' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                >
                                    <i className="bi bi-pen shrink-0"></i>
                                    <span className="truncate">Pengesahan</span>
                                </button>
                            </div>
                        </div>

                        {/* Scrollable Tab Body */}
                        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-3.5 sm:space-y-4 text-xs">
                            {configTab === 'kolom' && (
                                <>
                                    {/* Judul & Sumber Data */}
                                    <div className="space-y-3 bg-white p-3.5 rounded-xl border border-slate-200">
                                        <div>
                                            <label className="block font-bold text-slate-700 mb-1">Judul Dokumen Laporan</label>
                                            <input
                                                type="text"
                                                value={reportTitle}
                                                onChange={e => setReportTitle(e.target.value)}
                                                placeholder="DAFTAR PENDAFTAR SANTRI BARU"
                                                className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none"
                                            />
                                        </div>

                                        <div>
                                            <label className="block font-bold text-slate-700 mb-1">Keterangan / Subjudul Opsional</label>
                                            <input
                                                type="text"
                                                value={reportSubtitle}
                                                onChange={e => setReportSubtitle(e.target.value)}
                                                placeholder="Contoh: Rekap Serah Terima Bagian Keuangan Gelombang 1"
                                                className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none"
                                            />
                                        </div>

                                        <div>
                                            <label className="block font-bold text-slate-700 mb-1.5">Sumber Data Pendaftar</label>
                                            <div className="grid grid-cols-1 gap-1.5">
                                                <label className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${scopeMode === 'filtered' ? 'bg-teal-50 border-teal-400 text-teal-950 font-semibold' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                                                    <input
                                                        type="radio"
                                                        name="psb-print-scope"
                                                        checked={scopeMode === 'filtered'}
                                                        onChange={() => setScopeMode('filtered')}
                                                        className="text-teal-600 shrink-0"
                                                    />
                                                    <span>Sesuai Filter Halaman PSB ({filteredPendaftarList.length} orang)</span>
                                                </label>
                                                <label className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${scopeMode === 'accepted' ? 'bg-teal-50 border-teal-400 text-teal-950 font-semibold' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                                                    <input
                                                        type="radio"
                                                        name="psb-print-scope"
                                                        checked={scopeMode === 'accepted'}
                                                        onChange={() => {
                                                            setScopeMode('accepted');
                                                            if (modalStatusFilter && modalStatusFilter !== 'Diterima') {
                                                                setModalStatusFilter('');
                                                            }
                                                        }}
                                                        className="text-teal-600 shrink-0"
                                                    />
                                                    <span>Hanya Santri Diterima ({acceptedPendaftarList.length} orang)</span>
                                                </label>
                                                {selectedPendaftarList.length > 0 && (
                                                    <label className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${scopeMode === 'selected' ? 'bg-teal-50 border-teal-400 text-teal-950 font-semibold' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                                                        <input
                                                            type="radio"
                                                            name="psb-print-scope"
                                                            checked={scopeMode === 'selected'}
                                                            onChange={() => setScopeMode('selected')}
                                                            className="text-teal-600 shrink-0"
                                                        />
                                                        <span>Hanya Baris Dicentang ({selectedPendaftarList.length} orang)</span>
                                                    </label>
                                                )}
                                                <label className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${scopeMode === 'all_year' ? 'bg-teal-50 border-teal-400 text-teal-950 font-semibold' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                                                    <input
                                                        type="radio"
                                                        name="psb-print-scope"
                                                        checked={scopeMode === 'all_year'}
                                                        onChange={() => setScopeMode('all_year')}
                                                        className="text-teal-600 shrink-0"
                                                    />
                                                    <span>Semua Pendaftar Tersimpan ({allPendaftarList.length} orang)</span>
                                                </label>
                                            </div>
                                        </div>

                                        {/* Filter Tambahan di Modal */}
                                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                                            <div className="min-w-0">
                                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Jenjang</label>
                                                <select
                                                    value={modalJenjangFilter}
                                                    onChange={e => setModalJenjangFilter(e.target.value)}
                                                    className="w-full min-w-0 bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-[11px] text-slate-800"
                                                >
                                                    <option value="">Semua</option>
                                                    {settings.jenjang.map(j => (
                                                        <option key={j.id} value={j.id}>{j.nama}</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div className="min-w-0">
                                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Status</label>
                                                <select
                                                    value={modalStatusFilter}
                                                    onChange={e => setModalStatusFilter(e.target.value)}
                                                    className="w-full min-w-0 bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-[11px] text-slate-800"
                                                >
                                                    <option value="">{scopeMode === 'accepted' ? 'Diterima (Sumber)' : 'Semua'}</option>
                                                    <option value="Baru">Baru</option>
                                                    <option value="Verifikasi Berkas">Verifikasi</option>
                                                    <option value="Ujian Masuk">Ujian Masuk</option>
                                                    <option value="Cadangan">Cadangan</option>
                                                    <option value="Diterima">Diterima</option>
                                                    <option value="Ditolak">Ditolak</option>
                                                </select>
                                            </div>
                                            <div className="col-span-2 sm:col-span-1 min-w-0">
                                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Urutan</label>
                                                <select
                                                    value={sortBy}
                                                    onChange={e => setSortBy(e.target.value as any)}
                                                    className="w-full min-w-0 bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-[11px] text-slate-800"
                                                >
                                                    <option value="default">Default</option>
                                                    <option value="nama">Nama A-Z</option>
                                                    <option value="noReg">No. Reg</option>
                                                    <option value="jenjang">Jenjang</option>
                                                    <option value="kota">Kota / Kab</option>
                                                </select>
                                            </div>
                                            <div className="col-span-2 sm:col-span-3 min-w-0">
                                                <div className="flex items-center justify-between mb-1">
                                                    <label className="block text-[11px] font-semibold text-slate-600">Kota / Kabupaten</label>
                                                    {modalKotaFilter && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setModalKotaFilter('')}
                                                            className="text-[10px] font-semibold text-teal-700 hover:underline cursor-pointer"
                                                        >
                                                            Reset
                                                        </button>
                                                    )}
                                                </div>
                                                <select
                                                    value={modalKotaFilter}
                                                    onChange={e => setModalKotaFilter(e.target.value)}
                                                    className="w-full min-w-0 bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-[11px] text-slate-800"
                                                >
                                                    <option value="">Semua Kota / Kabupaten ({preKotaRows.length} orang)</option>
                                                    {kotaOptions.map(opt => (
                                                        <option key={opt.key} value={opt.key}>
                                                            {opt.label} ({opt.count} orang)
                                                        </option>
                                                    ))}
                                                    {modalKotaFilter && !kotaOptions.some(o => o.key === modalKotaFilter) && (
                                                        <option value={modalKotaFilter}>{activeKotaLabel} (0 orang)</option>
                                                    )}
                                                </select>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Tata Letak Kertas & Pengelompokan */}
                                    <div className="space-y-3 bg-white p-3.5 rounded-xl border border-slate-200">
                                        <div>
                                            <label className="block font-bold text-slate-700 mb-1">Pengelompokan Tabel (Grouping)</label>
                                            <select
                                                value={groupingMode}
                                                onChange={e => setGroupingMode(e.target.value as PsbPrintGroupingMode)}
                                                className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800"
                                            >
                                                <option value="jenjang">Per Jenjang (Pisah Tabel + Subtotal per Jenjang)</option>
                                                <option value="jenjang_jenisKelamin">Per Jenjang + Jenis Kelamin (2 Tabel: Laki-laki &amp; Perempuan)</option>
                                                <option value="kota">Per Kota / Kabupaten (Rekap &amp; Subtotal per Kota)</option>
                                                <option value="jalur">Per Jalur Pendaftaran</option>
                                                <option value="status">Per Status Seleksi</option>
                                                <option value="jenisKelamin">Per Jenis Kelamin (Putra / Putri)</option>
                                                <option value="none">Tanpa Pengelompokan (1 Tabel Utuh)</option>
                                            </select>
                                        </div>

                                        <div className="pt-1">
                                            <label className="flex items-center gap-2 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={pageBreakPerTable}
                                                    onChange={e => setPageBreakPerTable(e.target.checked)}
                                                    className="w-4 h-4 rounded text-teal-600"
                                                />
                                                <span className="text-xs font-semibold text-slate-800">Pisah Halaman per Tabel (Page Break)</span>
                                            </label>
                                            <p className="text-[10px] text-slate-500 pl-6 mt-0.5">Setiap tabel kelompok (misal MI dan Aliyah) akan otomatis tercetak di halaman baru saat dicetak.</p>
                                        </div>

                                        <div className="grid grid-cols-2 gap-2.5 pt-1">
                                            <div>
                                                <label className="block text-[11px] font-bold text-slate-700 mb-1">Orientasi Kertas</label>
                                                <select
                                                    value={orientationMode}
                                                    onChange={e => setOrientationMode(e.target.value as any)}
                                                    className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-slate-800"
                                                >
                                                    <option value="auto">Otomatis ({activeColumns.length > 5 ? 'Landscape' : 'Portrait'})</option>
                                                    <option value="portrait">Portrait (Tegak)</option>
                                                    <option value="landscape">Landscape (Mendatar)</option>
                                                </select>
                                            </div>
                                            <div>
                                                <label className="block text-[11px] font-bold text-slate-700 mb-1">Ukuran Kertas</label>
                                                <select
                                                    value={paperSize}
                                                    onChange={e => setPaperSize(e.target.value as 'A4' | 'F4')}
                                                    className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-slate-800"
                                                >
                                                    <option value="A4">A4 (210 × 297 mm)</option>
                                                    <option value="F4">F4 / Folio (215 × 330 mm)</option>
                                                </select>
                                            </div>
                                        </div>

                                        <div className="flex flex-col gap-1.5 pt-1">
                                            <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                                                <input
                                                    type="checkbox"
                                                    checked={showStatsSummary}
                                                    onChange={e => setShowStatsSummary(e.target.checked)}
                                                    className="w-4 h-4 rounded text-teal-600"
                                                />
                                                <span>Tampilkan Ringkasan Pendaftar &amp; Total Keuangan</span>
                                            </label>
                                            <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                                                <input
                                                    type="checkbox"
                                                    checked={showKotaSummary}
                                                    onChange={e => setShowKotaSummary(e.target.checked)}
                                                    className="w-4 h-4 rounded text-teal-600"
                                                />
                                                <span>Tampilkan Sebaran Jumlah per Kota / Kabupaten</span>
                                            </label>
                                            <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                                                <input
                                                    type="checkbox"
                                                    checked={showSignatures}
                                                    onChange={e => setShowSignatures(e.target.checked)}
                                                    className="w-4 h-4 rounded text-teal-600"
                                                />
                                                <span>Tampilkan Blok Tanda Tangan Pengesahan</span>
                                            </label>
                                        </div>
                                    </div>

                                    {/* Pilih Kolom & Presets */}
                                    <div className="space-y-2.5 bg-white p-3.5 rounded-xl border border-slate-200">
                                        <div className="flex items-center justify-between">
                                            <h4 className="font-bold text-slate-800">Pilih Kolom Tabel ({activeColumns.length} dipilih)</h4>
                                            <button
                                                type="button"
                                                onClick={() => setVisibleColumns(DEFAULT_PSB_PRINT_COLUMNS)}
                                                className="text-[11px] font-semibold text-teal-700 hover:underline"
                                            >
                                                Reset Default
                                            </button>
                                        </div>

                                        {/* Presets Kolom Cepat */}
                                        <div className="flex flex-wrap gap-1.5">
                                            {PSB_COLUMN_PRESETS.map(preset => (
                                                <button
                                                    key={preset.id}
                                                    type="button"
                                                    onClick={() => {
                                                        setVisibleColumns(preset.columns);
                                                        if (preset.id === 'daftar-kehadiran') {
                                                            setReportTitle('DAFTAR KEHADIRAN CALON SANTRI BARU & WALI');
                                                            setOrientationMode('portrait');
                                                            setGroupingMode('jenjang');
                                                            setShowSignatures(true);
                                                        } else if (preset.id === 'rekap-psb') {
                                                            setReportTitle('DAFTAR REKAPITULASI PENDAFTAR SANTRI BARU');
                                                            setOrientationMode('portrait');
                                                            setGroupingMode('jenjang');
                                                            setShowSignatures(true);
                                                        } else if (preset.id === 'rekap-bendahara') {
                                                            setReportTitle('DAFTAR REKAPITULASI KEUANGAN PSB - BENDAHARA');
                                                            setOrientationMode('landscape');
                                                            setGroupingMode('jenjang');
                                                            setShowSignatures(true);
                                                        }
                                                        showToast(`Preset "${preset.label}" diterapkan.`, 'success');
                                                    }}
                                                    className={`text-[11px] px-2.5 py-1.5 border rounded-lg font-medium transition-colors cursor-pointer ${preset.badgeClass}`}
                                                >
                                                    {preset.label}
                                                </button>
                                            ))}
                                            {formCatalog.customFields.length > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={handleApplyFormCustomPreset}
                                                    className="text-[11px] px-2 py-1 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100 font-semibold transition-colors cursor-pointer"
                                                >
                                                    Sesuai Form Kustom + Keuangan ({formCatalog.customFields.length})
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setVisibleColumns(allColumnDefs.map(c => c.id))}
                                                className="text-[11px] px-2 py-1 bg-slate-100 text-slate-700 border border-slate-300 rounded hover:bg-slate-200 font-medium transition-colors cursor-pointer"
                                            >
                                                Pilih Semua ({allColumnDefs.length})
                                            </button>
                                        </div>

                                        {/* Search Kolom */}
                                        <div className="relative">
                                            <i className="bi bi-search absolute left-2.5 top-2 text-slate-400 text-xs"></i>
                                            <input
                                                type="text"
                                                value={colSearch}
                                                onChange={e => setColSearch(e.target.value)}
                                                placeholder="Cari kolom (misal: Biaya, NIK, Ayah, TTL, Berkas)..."
                                                className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-1 focus:ring-teal-500 focus:border-teal-500 outline-none"
                                            />
                                            {colSearch && (
                                                <button
                                                    type="button"
                                                    onClick={() => setColSearch('')}
                                                    className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-700 text-xs"
                                                >
                                                    ✕
                                                </button>
                                            )}
                                        </div>

                                        {/* Category Filter Buttons */}
                                        <div className="flex flex-wrap gap-1">
                                            {CATEGORY_TABS.map(cat => (
                                                <button
                                                    key={cat.id}
                                                    type="button"
                                                    onClick={() => setColCategory(cat.id)}
                                                    className={`px-2 py-1 text-[10px] rounded-md border font-semibold transition-colors cursor-pointer ${
                                                        colCategory === cat.id
                                                            ? 'bg-teal-700 text-white border-teal-700'
                                                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                                                    }`}
                                                >
                                                    {cat.label}
                                                </button>
                                            ))}
                                        </div>

                                        {/* Checkbox Column List */}
                                        <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 bg-white">
                                            {filteredColumnCatalog.length > 0 ? (
                                                filteredColumnCatalog.map(col => {
                                                    const activeIndex = activeColumns.indexOf(col.id);
                                                    const isChecked = activeIndex !== -1;
                                                    return (
                                                        <div
                                                            key={col.id}
                                                            className={`flex items-center justify-between px-2.5 py-1.5 transition-colors ${
                                                                isChecked ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                                                            }`}
                                                        >
                                                            <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={isChecked}
                                                                    onChange={() => handleToggleColumn(col.id)}
                                                                    className="h-4 w-4 text-teal-600 rounded shrink-0"
                                                                />
                                                                <span className={`truncate ${isChecked ? 'font-semibold text-teal-950' : 'text-slate-700'}`}>
                                                                    {col.label}
                                                                </span>
                                                            </label>
                                                            <div className="flex items-center gap-1 shrink-0 ml-2">
                                                                {isChecked && (
                                                                    <>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleMoveColumn(col.id, -1)}
                                                                            disabled={activeIndex === 0}
                                                                            className="p-0.5 text-slate-500 hover:text-teal-700 disabled:opacity-25"
                                                                            title="Geser kolom ke kiri"
                                                                        >
                                                                            <i className="bi bi-arrow-up-short text-sm"></i>
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleMoveColumn(col.id, 1)}
                                                                            disabled={activeIndex === activeColumns.length - 1}
                                                                            className="p-0.5 text-slate-500 hover:text-teal-700 disabled:opacity-25"
                                                                            title="Geser kolom ke kanan"
                                                                        >
                                                                            <i className="bi bi-arrow-down-short text-sm"></i>
                                                                        </button>
                                                                    </>
                                                                )}
                                                                <span className="text-[10px] text-slate-400 uppercase font-mono ml-1">
                                                                    {col.category}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    );
                                                })
                                            ) : (
                                                <div className="p-4 text-center text-slate-400">
                                                    Tidak ada kolom yang cocok dengan pencarian.
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </>
                            )}

                            {configTab === 'keuangan' && (
                                <>
                                    <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 text-teal-950 space-y-1">
                                        <div className="font-bold flex items-center gap-1.5">
                                            <i className="bi bi-info-circle-fill text-teal-700"></i>
                                            <span>Rekap Serah Terima ke Bagian Keuangan</span>
                                        </div>
                                        <p className="text-[11px] text-teal-900 leading-relaxed">
                                            Centang komponen biaya yang perlu didaftarkan/dibayar oleh calon santri. Anda juga dapat menambah pos biaya manual bila Bagian Keuangan tidak menggunakan aplikasi ini atau master biaya belum diisi.
                                        </p>
                                    </div>

                                    {/* Biaya Pendaftaran */}
                                    <div className="bg-white p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                                        <label className="flex items-center justify-between gap-2 cursor-pointer">
                                            <div className="flex items-center gap-2 font-bold text-slate-800">
                                                <input
                                                    type="checkbox"
                                                    checked={includeBiayaPendaftaran}
                                                    onChange={e => setIncludeBiayaPendaftaran(e.target.checked)}
                                                    className="w-4 h-4 rounded text-teal-600"
                                                />
                                                <span>Sertakan Biaya Pendaftaran (Formulir)</span>
                                            </div>
                                        </label>
                                        {includeBiayaPendaftaran && (
                                            <div className="space-y-2">
                                                <div>
                                                    <label className="block text-[11px] text-slate-600 mb-1">Nominal Biaya Pendaftaran Default (Rp)</label>
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        step={5000}
                                                        value={biayaPendaftaranOverride}
                                                        onChange={e => setBiayaPendaftaranOverride(Math.max(0, Number(e.target.value) || 0))}
                                                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900"
                                                    />
                                                </div>
                                                {formCatalog.templateFees.length > 0 && (
                                                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                                                        <label className="flex items-start gap-2 cursor-pointer text-[11px] font-semibold text-slate-800">
                                                            <input
                                                                type="checkbox"
                                                                checked={useTemplateBiayaPendaftaran}
                                                                onChange={e => setUseTemplateBiayaPendaftaran(e.target.checked)}
                                                                className="w-3.5 h-3.5 rounded text-teal-600 mt-0.5 shrink-0"
                                                            />
                                                            <span>Ikuti tarif khusus template formulir per jenjang</span>
                                                        </label>
                                                        <div className="flex flex-wrap gap-1 pl-5">
                                                            {formCatalog.templateFees.map(tf => (
                                                                <span key={tf.templateId} className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-medium">
                                                                    {tf.jenjangName}: {formatRupiah(tf.biayaPendaftaran)}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {/* Checklist Data & Isian Form PSB (Otomatis dari Form / Template) */}
                                    <div className="bg-white p-3.5 rounded-xl border border-slate-200 space-y-3">
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <h4 className="font-bold text-slate-800">Checklist Data &amp; Isian Form PSB (Otomatis)</h4>
                                                <p className="text-[10px] text-slate-500 leading-snug mt-0.5">
                                                    Otomatis membaca field kustom &amp; isian keuangan dari formulir PSB. Centang kolom untuk ditampilkan di tabel/Excel, atau centang <strong>+ Hitung Nominal</strong> agar masuk ke Total Kewajiban.
                                                </p>
                                            </div>
                                        </div>

                                        {/* Custom Form Fields */}
                                        {formCatalog.customFields.length > 0 ? (() => {
                                            const financialFields = formCatalog.customFields.filter(cf => cf.isFinancial || cf.canBeFeeNominal);
                                            const hasNonFinancial = financialFields.length < formCatalog.customFields.length;
                                            const displayedFields =
                                                showAllFormCustomFields || financialFields.length === 0
                                                    ? formCatalog.customFields
                                                    : financialFields;

                                            return (
                                                <div className="space-y-1.5">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="text-[11px] font-bold text-indigo-900">
                                                            Isian Kustom Form ({displayedFields.length}/{formCatalog.customFields.length})
                                                        </span>
                                                        {hasNonFinancial && financialFields.length > 0 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setShowAllFormCustomFields(prev => !prev)}
                                                                className="text-[10px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                                                            >
                                                                {showAllFormCustomFields
                                                                    ? 'Khusus Keuangan Saja'
                                                                    : `Lihat Semua (${formCatalog.customFields.length})`}
                                                            </button>
                                                        )}
                                                    </div>
                                                    <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                                                        {displayedFields.map(cf => {
                                                            const colChecked = activeColumns.includes(cf.columnId);
                                                            const feeChecked = selectedCustomFeeFieldIds.includes(cf.fieldId);
                                                            return (
                                                                <div
                                                                    key={cf.fieldId}
                                                                    className={`px-2.5 py-2 space-y-1.5 transition-colors ${
                                                                        colChecked || feeChecked ? 'bg-indigo-50/50' : 'hover:bg-slate-50'
                                                                    }`}
                                                                >
                                                                    <div className="flex items-start justify-between gap-2">
                                                                        <label className="flex items-start gap-2 min-w-0 flex-1 cursor-pointer">
                                                                            <input
                                                                                type="checkbox"
                                                                                checked={colChecked}
                                                                                onChange={() => handleToggleColumn(cf.columnId)}
                                                                                className="w-4 h-4 rounded text-teal-600 mt-0.5 shrink-0"
                                                                            />
                                                                            <div className="min-w-0">
                                                                                <div className="font-semibold text-slate-800 leading-snug break-words">
                                                                                    {cf.label}
                                                                                </div>
                                                                                <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px] text-slate-500">
                                                                                    <span className="px-1.5 py-0.2 bg-slate-100 rounded border border-slate-200 text-slate-600">
                                                                                        {cf.sourceLabel}
                                                                                    </span>
                                                                                    <span>· {cf.sampleCount} terisi</span>
                                                                                    {cf.fieldType === 'file' && (
                                                                                        <span className="px-1 bg-amber-50 text-amber-800 border border-amber-200 rounded">Upload</span>
                                                                                    )}
                                                                                </div>
                                                                            </div>
                                                                        </label>
                                                                        {(cf.canBeFeeNominal || cf.nonZeroNominalCount > 0) && (
                                                                            <label
                                                                                className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] font-bold shrink-0 cursor-pointer transition-colors ${
                                                                                    feeChecked
                                                                                        ? 'bg-emerald-600 text-white border-emerald-700'
                                                                                        : 'bg-white text-emerald-800 border-emerald-300 hover:bg-emerald-50'
                                                                                }`}
                                                                                title="Tambahkan nominal dari isian form ini ke Total Kewajiban"
                                                                            >
                                                                                <input
                                                                                    type="checkbox"
                                                                                    checked={feeChecked}
                                                                                    onChange={() => handleToggleCustomFeeField(cf.fieldId)}
                                                                                    className="sr-only"
                                                                                />
                                                                                <i className={`bi ${feeChecked ? 'bi-check-square-fill' : 'bi-plus-circle'}`}></i>
                                                                                <span>Hitung Nominal</span>
                                                                            </label>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            );
                                        })() : (
                                            <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-2">
                                                Belum ada field kustom pada Pengaturan Form PSB. Jika Anda menambahkan pertanyaan kustom di Builder Form PSB, opsinya akan otomatis muncul di sini.
                                            </p>
                                        )}

                                        {/* Standard Financial Context Fields Active in Form */}
                                        <div className="space-y-1.5 pt-1 border-t border-slate-100">
                                            <span className="block text-[11px] font-bold text-slate-700">
                                                Data Keuangan Bawaan Form PSB
                                            </span>
                                            <div className="grid grid-cols-1 gap-1">
                                                {formCatalog.standardFinanceFields.map(sf => {
                                                    const checked = activeColumns.includes(sf.colId);
                                                    return (
                                                        <label
                                                            key={sf.colId}
                                                            className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                                                                checked
                                                                    ? 'bg-teal-50/70 border-teal-300 text-teal-950 font-semibold'
                                                                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                                            }`}
                                                        >
                                                            <span className="flex items-center gap-2 min-w-0">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={checked}
                                                                    onChange={() => handleToggleColumn(sf.colId)}
                                                                    className="w-3.5 h-3.5 rounded text-teal-600 shrink-0"
                                                                />
                                                                <span className="truncate text-[11px]">{sf.label}</span>
                                                            </span>
                                                            {sf.isActiveInForm && (
                                                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold shrink-0">
                                                                    Aktif di Form
                                                                </span>
                                                            )}
                                                        </label>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Master Biaya dari Pengaturan Pondok */}
                                    <div className="bg-white p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <h4 className="font-bold text-slate-800">Komponen dari Master Biaya ({settings.biaya?.length || 0})</h4>
                                            {(settings.biaya?.length || 0) > 0 && (
                                                <div className="flex items-center gap-2 text-[11px]">
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedBiayaIds(getDefaultEnrollmentBiayaIds(settings.biaya))}
                                                        className="text-teal-700 font-semibold hover:underline"
                                                    >
                                                        Biaya Masuk
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedBiayaIds((settings.biaya || []).map(b => b.id))}
                                                        className="text-slate-600 font-semibold hover:underline"
                                                    >
                                                        Semua
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedBiayaIds([])}
                                                        className="text-rose-600 font-semibold hover:underline"
                                                    >
                                                        Kosongkan
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        {settings.biaya && settings.biaya.length > 0 ? (
                                            <div className="max-h-52 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                                                {settings.biaya.map(biaya => {
                                                    const checked = selectedBiayaIds.includes(biaya.id);
                                                    const jenjangName = biaya.jenjangId
                                                        ? settings.jenjang.find(j => j.id === biaya.jenjangId)?.nama || `Jenjang #${biaya.jenjangId}`
                                                        : 'Semua Jenjang';
                                                    return (
                                                        <label
                                                            key={biaya.id}
                                                            className={`flex items-center justify-between gap-2 px-2.5 py-2 cursor-pointer transition-colors ${
                                                                checked ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                                                            }`}
                                                        >
                                                            <div className="flex items-start gap-2 min-w-0">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={checked}
                                                                    onChange={() => handleToggleBiaya(biaya.id)}
                                                                    className="w-4 h-4 rounded text-teal-600 mt-0.5 shrink-0"
                                                                />
                                                                <div className="min-w-0">
                                                                    <div className="font-semibold text-slate-800 truncate">{biaya.nama}</div>
                                                                    <div className="text-[10px] text-slate-500">
                                                                        {biaya.jenis} · {jenjangName}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                            <span className="font-mono tabular-nums font-bold text-teal-800 shrink-0">
                                                                {formatRupiah(biaya.nominal)}
                                                            </span>
                                                        </label>
                                                    );
                                                })}
                                            </div>
                                        ) : (
                                            <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                                                Belum ada item di Pengaturan Biaya Pesantren. Gunakan kolom <strong>Komponen Biaya Manual</strong> di bawah untuk menambahkan rincian biaya masuk / daftar ulang.
                                            </p>
                                        )}
                                    </div>

                                    {/* Tambah Biaya Manual (untuk Keuangan non-app atau pos tambahan) */}
                                    <div className="bg-white p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                                        <h4 className="font-bold text-slate-800">Tambah Komponen Biaya Manual</h4>
                                        <form onSubmit={handleAddCustomFee} className="space-y-2">
                                            <input
                                                type="text"
                                                value={newCustomFeeName}
                                                onChange={e => setNewCustomFeeName(e.target.value)}
                                                placeholder="Nama pos biaya (misal: Uang Pangkal / Kitab / Seragam)"
                                                className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800"
                                            />
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                <select
                                                    value={newCustomFeeJenjangId}
                                                    onChange={e => setNewCustomFeeJenjangId(e.target.value)}
                                                    className="w-full min-w-0 bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-slate-800"
                                                >
                                                    <option value="">Semua Jenjang</option>
                                                    {settings.jenjang.map(j => (
                                                        <option key={j.id} value={j.id}>Khusus {j.nama}</option>
                                                    ))}
                                                </select>
                                                <input
                                                    type="number"
                                                    min={0}
                                                    step={5000}
                                                    value={newCustomFeeNominal}
                                                    onChange={e => setNewCustomFeeNominal(e.target.value)}
                                                    placeholder="Nominal (Rp)"
                                                    className="w-full min-w-0 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-800"
                                                />
                                            </div>
                                            <button
                                                type="submit"
                                                className="w-full py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                            >
                                                <i className="bi bi-plus-circle"></i>
                                                <span>Tambah ke Daftar Biaya</span>
                                            </button>
                                        </form>

                                        {customFees.length > 0 && (
                                            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 mt-2">
                                                {customFees.map(cf => {
                                                    const jenjangName = cf.jenjangId
                                                        ? settings.jenjang.find(j => j.id === cf.jenjangId)?.nama || `Jenjang #${cf.jenjangId}`
                                                        : 'Semua Jenjang';
                                                    return (
                                                        <div key={cf.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                                                            <div className="min-w-0">
                                                                <div className="font-semibold text-slate-800 truncate">{cf.nama}</div>
                                                                <div className="text-[10px] text-slate-500">{jenjangName}</div>
                                                            </div>
                                                            <div className="flex items-center gap-2 shrink-0">
                                                                <span className="font-mono tabular-nums font-bold text-teal-800">
                                                                    {formatRupiah(cf.nominal)}
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setCustomFees(prev => prev.filter(x => x.id !== cf.id))}
                                                                    className="text-rose-600 hover:text-rose-800 p-1"
                                                                    title="Hapus item biaya manual"
                                                                >
                                                                    <i className="bi bi-trash"></i>
                                                                </button>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>

                                    {/* Catatan Keuangan */}
                                    <div className="bg-white p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                                        <label className="block font-bold text-slate-800">Catatan / Info Rekening Keuangan (Footer Cetak)</label>
                                        <textarea
                                            rows={3}
                                            value={catatanKeuangan}
                                            onChange={e => setCatatanKeuangan(e.target.value)}
                                            placeholder="Contoh: Pembayaran daftar ulang maksimal H+14 setelah pengumuman melalui Kasir Bendahara / Transfer BSI 7123456789 a.n. Yayasan..."
                                            className="w-full bg-white border border-slate-300 rounded-lg p-2 text-xs text-slate-800 focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none"
                                        />
                                    </div>
                                </>
                            )}

                            {configTab === 'pengesahan' && (
                                <div className="bg-white p-3.5 rounded-xl border border-slate-200 space-y-3.5">
                                    <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800">
                                        <input
                                            type="checkbox"
                                            checked={showSignatures}
                                            onChange={e => setShowSignatures(e.target.checked)}
                                            className="w-4 h-4 rounded text-teal-600"
                                        />
                                        <span>Tampilkan Blok Tanda Tangan Resmi</span>
                                    </label>

                                    <div className="space-y-3 pt-2 border-t border-slate-100">
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-700 mb-1">Jabatan Penandatangan 1 (Kiri)</label>
                                            <input
                                                type="text"
                                                value={sig1Title}
                                                onChange={e => setSig1Title(e.target.value)}
                                                className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs mb-1.5"
                                            />
                                            <div className="flex flex-col sm:flex-row gap-1.5">
                                                <input
                                                    type="text"
                                                    value={sig1Name}
                                                    onChange={e => setSig1Name(e.target.value)}
                                                    placeholder="Nama Admin / Panitia PSB"
                                                    className="flex-1 min-w-0 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                                                />
                                                {settings.tenagaPengajar?.length > 0 && (
                                                    <select
                                                        value=""
                                                        onChange={e => e.target.value && setSig1Name(e.target.value)}
                                                        className="w-full sm:w-32 bg-slate-50 border border-slate-300 rounded-lg px-1.5 py-1.5 text-[11px]"
                                                        title="Pilih cepat dari data Guru/Staf"
                                                    >
                                                        <option value="">Pilih Staf...</option>
                                                        {settings.tenagaPengajar.map(tp => (
                                                            <option key={tp.id} value={tp.nama}>{tp.nama}</option>
                                                        ))}
                                                    </select>
                                                )}
                                            </div>
                                        </div>

                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-700 mb-1">Jabatan Penandatangan 2 (Kanan)</label>
                                            <input
                                                type="text"
                                                value={sig2Title}
                                                onChange={e => setSig2Title(e.target.value)}
                                                className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs mb-1.5"
                                            />
                                            <div className="flex flex-col sm:flex-row gap-1.5">
                                                <input
                                                    type="text"
                                                    value={sig2Name}
                                                    onChange={e => setSig2Name(e.target.value)}
                                                    placeholder="Nama Bendahara / Pimpinan"
                                                    className="flex-1 min-w-0 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                                                />
                                                {settings.tenagaPengajar?.length > 0 && (
                                                    <select
                                                        value=""
                                                        onChange={e => e.target.value && setSig2Name(e.target.value)}
                                                        className="w-full sm:w-32 bg-slate-50 border border-slate-300 rounded-lg px-1.5 py-1.5 text-[11px]"
                                                        title="Pilih cepat dari data Guru/Staf"
                                                    >
                                                        <option value="">Pilih Staf...</option>
                                                        {settings.tenagaPengajar.map(tp => (
                                                            <option key={tp.id} value={tp.nama}>{tp.nama}</option>
                                                        ))}
                                                    </select>
                                                )}
                                            </div>
                                        </div>

                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-700 mb-1">Kota / Tempat Penetapan</label>
                                            <input
                                                type="text"
                                                value={tempatCetak}
                                                onChange={e => setTempatCetak(e.target.value)}
                                                className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                                            />
                                        </div>

                                        <button
                                            type="button"
                                            onClick={handleSaveSignatoryDefault}
                                            className="w-full py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                        >
                                            <i className="bi bi-save2"></i>
                                            <span>Simpan Pengesahan PSB Default</span>
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </aside>

                    {/* Right Live Preview Area */}
                    <main
                        className={`flex-1 min-w-0 min-h-0 flex-col bg-slate-200/90 overflow-hidden ${
                            mobileView === 'preview' ? 'flex' : 'hidden lg:flex'
                        }`}
                    >
                        {/* Mobile Zoom Sub-bar */}
                        <div className="flex md:hidden items-center justify-between gap-2 px-3 py-1.5 bg-slate-100 border-b border-slate-300 text-[11px] shrink-0 no-print">
                            <span className="font-semibold text-slate-600">Skala Pratinjau ({Math.round(zoomScale * 100)}%)</span>
                            <div className="flex items-center bg-white border border-slate-300 rounded-lg p-0.5">
                                {(['fit', '75', '90', '100'] as const).map(z => (
                                    <button
                                        key={z}
                                        type="button"
                                        onClick={() => setZoomLevel(z)}
                                        className={`px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer ${
                                            zoomLevel === z ? 'bg-teal-700 text-white' : 'text-slate-600'
                                        }`}
                                    >
                                        {z === 'fit' ? 'Fit' : `${z}%`}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div
                            ref={previewContainerRef}
                            className="flex-1 min-w-0 min-h-0 overflow-auto"
                        >
                            {/* w-max min-w-full + justify-center centers sheet when narrower than viewport, while aligning left edge at x=0 when wider so 100% zoom scrolls fully to left edge */}
                            <div className="w-max min-w-full min-h-full flex justify-center items-start p-2.5 sm:p-5 lg:p-6">
                                <div
                                    style={{
                                        width: sheetNaturalSize.width > 0 ? `${Math.round(sheetNaturalSize.width * zoomScale)}px` : sheetWidthCss,
                                        height: sheetNaturalSize.height > 0 ? `${Math.round(sheetNaturalSize.height * zoomScale)}px` : 'auto',
                                        position: 'relative',
                                        flexShrink: 0,
                                    }}
                                >
                                    <div
                                        style={{
                                            width: sheetWidthCss,
                                            transform: `scale(${zoomScale})`,
                                            transformOrigin: 'top left',
                                        }}
                                    >
                                        <div
                                            id="psb-pendaftar-list-print-sheet"
                                            ref={sheetRef}
                                            className="bg-white text-slate-950 p-7 shadow-xl border border-slate-300 box-border print:border-none print:shadow-none print:p-0 print:w-full"
                                            style={{ width: '100%' }}
                                        >
                                <style>{`
                                    @media print {
                                        #psb-pendaftar-list-print-sheet thead { display: table-header-group; }
                                        #psb-pendaftar-list-print-sheet tfoot { display: table-row-group; }
                                        #psb-pendaftar-list-print-sheet tr { page-break-inside: avoid; break-inside: avoid; }
                                        #psb-pendaftar-list-print-sheet .page-break-after { page-break-after: always !important; break-after: page !important; }
                                    }
                                `}</style>

                                {/* KOP RESMI PESANTREN */}
                                {(() => {
                                    const kopIdentityItems = getKopIdentityLines(settings);
                                    const kopContactItems = getKopContactItems(settings);
                                    return (
                                        <div className="border-b-2 border-double border-slate-900 pb-2.5 mb-3 text-black">
                                            <div className="flex justify-between items-center gap-3">
                                                <div className="w-14 h-14 flex justify-center items-center shrink-0">
                                                    {settings.logoYayasanUrl && (
                                                        <img
                                                            src={settings.logoYayasanUrl}
                                                            alt="Logo Yayasan"
                                                            referrerPolicy="no-referrer"
                                                            className="max-h-full max-w-full object-contain"
                                                        />
                                                    )}
                                                </div>
                                                <div className="text-center flex-1 px-2">
                                                    {settings.namaYayasan && (
                                                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-700 leading-tight">
                                                            {settings.namaYayasan}
                                                        </div>
                                                    )}
                                                    <h2 className="font-serif font-black text-lg uppercase tracking-wide text-slate-950 leading-tight">
                                                        {settings.namaPonpes || 'PONDOK PESANTREN'}
                                                    </h2>
                                                    <div className="font-bold text-[11px] uppercase tracking-wider text-teal-800 mt-0.5">
                                                        PANITIA PENERIMAAN SANTRI BARU (PSB)
                                                    </div>
                                                    {kopIdentityItems.length > 0 && (
                                                        <p className="text-[10px] font-semibold text-slate-700 mt-0.5 leading-snug">
                                                            {kopIdentityItems.join(' | ')}
                                                        </p>
                                                    )}
                                                    <p className="text-[10px] text-slate-700 mt-0.5 leading-snug">
                                                        {settings.alamat || 'Alamat Lembaga Pondok Pesantren'}
                                                    </p>
                                                    {kopContactItems.length > 0 && (
                                                        <p className="text-[10px] text-slate-600 leading-snug">
                                                            {kopContactItems.join(' | ')}
                                                        </p>
                                                    )}
                                                </div>
                                                <div className="w-14 h-14 flex justify-center items-center shrink-0">
                                                    {settings.logoPonpesUrl && (
                                                        <img
                                                            src={settings.logoPonpesUrl}
                                                            alt="Logo Ponpes"
                                                            referrerPolicy="no-referrer"
                                                            className="max-h-full max-w-full object-contain"
                                                        />
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })()}

                                {/* JUDUL LAPORAN */}
                                <div className="text-center mb-3 pb-2 border-b border-slate-300">
                                    <h3 className="font-bold text-sm uppercase tracking-tight text-slate-950">
                                        {reportTitle.trim() || 'DAFTAR PENDAFTAR SANTRI BARU'}
                                    </h3>
                                    {reportSubtitle.trim() && (
                                        <p className="text-[11px] font-medium text-slate-700 mt-0.5">{reportSubtitle}</p>
                                    )}
                                    <div className="text-[10px] text-slate-600 mt-1 flex flex-wrap justify-center items-center gap-2">
                                        <span>Tahun Ajaran: <strong className="text-slate-900">{activeTahunAjaranLabel || config.tahunAjaranAktif || '-'}</strong></span>
                                        <span aria-hidden="true">·</span>
                                        <span>Jenjang: <strong className="text-slate-900">{modalJenjangFilter ? (settings.jenjang.find(j => String(j.id) === modalJenjangFilter)?.nama || 'Filter') : 'Semua Jenjang'}</strong></span>
                                        <span aria-hidden="true">·</span>
                                        <span>Status: <strong className="text-slate-900">{modalStatusFilter || (scopeMode === 'accepted' ? 'Diterima' : 'Semua Status')}</strong></span>
                                        {modalKotaFilter && (
                                            <>
                                                <span aria-hidden="true">·</span>
                                                <span>Kota/Kab: <strong className="text-slate-900">{activeKotaLabel}</strong></span>
                                            </>
                                        )}
                                        <span aria-hidden="true">·</span>
                                        <span>Dicetak: {todayFormatted}</span>
                                    </div>
                                </div>

                                {/* RINGKASAN STATISTIK & KEUANGAN */}
                                {(showStatsSummary || (showKotaSummary && scopedKotaSummary.length > 0)) && (
                                    <div className="mb-3 border border-slate-300 rounded-lg bg-slate-50 overflow-hidden">
                                        {showStatsSummary && (
                                            <div className="grid grid-cols-4 gap-2 text-[10px] p-2">
                                                <div className="px-1.5 border-r border-slate-200 last:border-r-0">
                                                    <div className="text-slate-500">Total Pendaftar</div>
                                                    <div className="font-bold text-slate-900 text-xs tabular-nums">
                                                        {grandStats.total} Orang <span className="font-normal text-[10px] text-slate-600">({grandStats.l} L / {grandStats.p} P)</span>
                                                    </div>
                                                </div>
                                                <div className="px-1.5 border-r border-slate-200 last:border-r-0">
                                                    <div className="text-slate-500">Total Kewajiban Daftar Ulang</div>
                                                    <div className="font-bold text-teal-900 text-xs font-mono tabular-nums">
                                                        {formatRupiah(grandStats.totalBiayaMasuk)}
                                                    </div>
                                                </div>
                                                <div className="px-1.5 border-r border-slate-200 last:border-r-0">
                                                    <div className="text-slate-500">Sudah Terbayar (App)</div>
                                                    <div className="font-bold text-emerald-800 text-xs font-mono tabular-nums">
                                                        {formatRupiah(grandStats.totalTerbayar)}
                                                    </div>
                                                </div>
                                                <div className="px-1.5">
                                                    <div className="text-slate-500">Perlu Didaftarkan / Sisa</div>
                                                    <div className="font-bold text-amber-900 text-xs font-mono tabular-nums">
                                                        {formatRupiah(grandStats.totalSisa)} <span className="font-sans font-normal text-[10px] text-slate-600">({grandStats.belumTerdaftarCount} blm tercatat)</span>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                        {showKotaSummary && scopedKotaSummary.length > 0 && (
                                            <div className={`${showStatsSummary ? 'border-t border-slate-200 ' : ''}bg-white/80 px-2.5 py-1.5 text-[9.5px] text-slate-700 leading-relaxed`}>
                                                <strong className="text-slate-900 mr-1.5">Sebaran Kota/Kab ({scopedKotaSummary.length}):</strong>
                                                {scopedKotaSummary.map((k, idx) => (
                                                    <span key={k.key} className="inline-block mr-2 tabular-nums">
                                                        {k.label}: <strong className="text-teal-900">{k.count}</strong>{idx < scopedKotaSummary.length - 1 ? ' ·' : ''}
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* TABEL DATA PENDAFTAR */}
                                {scopedRows.length === 0 ? (
                                    <div className="py-10 text-center border border-dashed border-slate-300 rounded-lg text-xs text-slate-500">
                                        Tidak ada data pendaftar yang cocok dengan sumber data dan filter yang dipilih.
                                    </div>
                                ) : (
                                    <div className="space-y-4 print:space-y-0">
                                        {groups.map((grp, gIdx) => {
                                            const shouldBreak = pageBreakPerTable && gIdx < groups.length - 1;
                                            return (
                                                <React.Fragment key={grp.key}>
                                                    <div
                                                        className={`space-y-1 ${shouldBreak ? 'page-break-after' : ''}`}
                                                        style={shouldBreak ? { pageBreakAfter: 'always', breakAfter: 'page' } : undefined}
                                                    >
                                                        {pageBreakPerTable && gIdx > 0 && (
                                                            <div className="mb-2.5 pb-1.5 border-b border-slate-300 flex items-end justify-between gap-2">
                                                                <div>
                                                                    <div className="text-[9px] font-bold uppercase tracking-wider text-teal-800">
                                                                        {settings.namaPonpes || 'PONDOK PESANTREN'} · PSB {activeTahunAjaranLabel || config.tahunAjaranAktif || ''}
                                                                    </div>
                                                                    <h4 className="font-bold text-xs uppercase tracking-tight text-slate-950">
                                                                        {reportTitle.trim() || 'DAFTAR PENDAFTAR SANTRI BARU'}
                                                                    </h4>
                                                                    {reportSubtitle.trim() && (
                                                                        <p className="text-[10px] text-slate-600">{reportSubtitle}</p>
                                                                    )}
                                                                </div>
                                                                <div className="text-[9px] text-slate-600 text-right shrink-0">
                                                                    <div>Halaman {gIdx + 1} dari {groups.length}</div>
                                                                    <div>Dicetak: {todayFormatted}</div>
                                                                </div>
                                                            </div>
                                                        )}
                                                        {grp.title && (
                                                            <div className="flex items-center justify-between text-[11px] font-bold text-slate-900 bg-slate-100 border border-slate-300 px-2.5 py-1 rounded-t">
                                                                <span>{grp.title}</span>
                                                                <span className="font-mono tabular-nums text-slate-700">{grp.items.length} Pendaftar</span>
                                                            </div>
                                                        )}
                                                        <table className="w-full border-collapse table-fixed text-slate-900">
                                                            <colgroup>
                                                                {activeColumns.map(colId => (
                                                                    <col key={colId} style={{ width: `${getColumnPercent(colId)}%` }} />
                                                                ))}
                                                            </colgroup>
                                                            <thead
                                                                className="bg-slate-200 uppercase font-bold text-slate-900"
                                                                style={{ fontSize: densityStyle.fontSize, lineHeight: densityStyle.lineHeight }}
                                                            >
                                                                <tr>
                                                                    {activeColumns.map(colId => {
                                                                        const def = columnDefMap.get(colId);
                                                                        return (
                                                                            <th
                                                                                key={colId}
                                                                                className={`border border-slate-500 ${densityStyle.cellPadding} text-center align-middle`}
                                                                                style={{
                                                                                    width: `${getColumnPercent(colId)}%`,
                                                                                    wordBreak: 'break-word',
                                                                                    overflowWrap: 'anywhere',
                                                                                }}
                                                                            >
                                                                                {def?.label || colId}
                                                                            </th>
                                                                        );
                                                                    })}
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {grp.items.map((p, idx) => {
                                                                    const fin = financeSummaryById.get(p.id) || computePendaftarFinanceSummary(p, settings, financeConfig, tagihanBySantriId);
                                                                    return (
                                                                        <tr
                                                                            key={p.id}
                                                                            className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}
                                                                            style={{ fontSize: densityStyle.fontSize, lineHeight: densityStyle.lineHeight }}
                                                                        >
                                                                            {activeColumns.map(colId => (
                                                                                <td
                                                                                    key={colId}
                                                                                    className={getCellClass(colId)}
                                                                                    style={{
                                                                                        wordBreak: 'break-word',
                                                                                        overflowWrap: 'anywhere',
                                                                                    }}
                                                                                >
                                                                                    {getPendaftarColumnValue(p, idx, colId, settings, fin, financeConfig)}
                                                                                </td>
                                                                            ))}
                                                                        </tr>
                                                                    );
                                                                })}
                                                            </tbody>
                                                            {renderSummaryFooterRow(
                                                                grp.items,
                                                                grp.title ? `Subtotal ${grp.title}` : 'Total Keseluruhan'
                                                            )}
                                                        </table>
                                                        {shouldBreak && (
                                                            <div className="mt-3 pt-1.5 border-t border-dashed border-slate-300 text-[9px] text-slate-500 flex justify-between items-center">
                                                                <span>dibuat dengan eSantri Web by AI Projek | aiprojek01.my.id</span>
                                                                <span>{grp.items.length} Baris · Halaman {gIdx + 1} / {groups.length}</span>
                                                            </div>
                                                        )}
                                                    </div>
                                                    {shouldBreak && (
                                                        <div
                                                            aria-hidden="true"
                                                            className="no-print -mx-7 my-5 py-2.5 px-6 bg-slate-200/95 border-y-2 border-dashed border-slate-400 flex items-center justify-between text-[10px] font-bold text-slate-700 select-none shadow-inner"
                                                        >
                                                            <span className="flex items-center gap-1.5">
                                                                <i className="bi bi-scissors text-teal-700"></i>
                                                                <span>BATAS HALAMAN {gIdx + 1} (PAGE BREAK)</span>
                                                            </span>
                                                            <span className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700 shadow-2xs">
                                                                Tabel berikutnya mulai di Halaman {gIdx + 2} ↓
                                                            </span>
                                                        </div>
                                                    )}
                                                </React.Fragment>
                                            );
                                        })}

                                        {/* Grand Total Bar when multiple groups are active */}
                                        {groups.length > 1 && hasAnyCurrencyColumn && (
                                            <div className="border-2 border-slate-700 bg-slate-100 rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                                                <div className="font-bold uppercase text-slate-900">
                                                    Akumulasi Total ({grandStats.total} Pendaftar dari {groups.length} Kelompok)
                                                </div>
                                                <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums font-bold">
                                                    {activeColumns.includes('biayaPendaftaran') && (
                                                        <span>Biaya Daftar: {formatRupiah(grandStats.totalBiayaPendaftaran)}</span>
                                                    )}
                                                    {activeColumns.includes('totalBiayaMasuk') && (
                                                        <span className="text-teal-900">Total Kewajiban: {formatRupiah(grandStats.totalBiayaMasuk)}</span>
                                                    )}
                                                    {activeColumns.includes('nominalTerbayar') && (
                                                        <span className="text-emerald-800">Terbayar: {formatRupiah(grandStats.totalTerbayar)}</span>
                                                    )}
                                                    {activeColumns.includes('sisaKewajiban') && (
                                                        <span className="text-amber-900">Sisa / Didaftarkan: {formatRupiah(grandStats.totalSisa)}</span>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* CATATAN KEUANGAN */}
                                {catatanKeuangan.trim() && (
                                    <div className="mt-3 p-2.5 border border-slate-300 rounded bg-slate-50 text-[10px] text-slate-800 leading-relaxed break-inside-avoid">
                                        <strong className="text-slate-950">Catatan Keuangan / Pembayaran: </strong>
                                        <span>{catatanKeuangan.trim()}</span>
                                    </div>
                                )}

                                {/* BLOK TANDA TANGAN */}
                                {showSignatures && (
                                    <div className="mt-5 pt-3 border-t border-slate-300 break-inside-avoid">
                                        <div className="grid grid-cols-2 gap-8 items-stretch text-center text-[11px]">
                                            <div className="flex flex-col justify-between">
                                                <div>
                                                    <p className="text-[10px] text-transparent select-none mb-0.5" aria-hidden="true">&nbsp;</p>
                                                    <p className="text-slate-700 leading-snug">Diserahkan oleh,</p>
                                                    <p className="font-semibold text-slate-800 leading-snug">
                                                        {sig1Title || 'Koordinator / Admin PSB'}
                                                    </p>
                                                </div>
                                                <div className="mt-12">
                                                    <p className="font-bold text-slate-950 underline uppercase tracking-wide">
                                                        {sig1Name ? sig1Name : '( ............................................ )'}
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="flex flex-col justify-between">
                                                <div>
                                                    <p className="text-[10px] text-slate-700 mb-0.5">
                                                        {tempatCetak || 'Posko PSB Pesantren'}, {todayFormatted}
                                                    </p>
                                                    <p className="text-slate-700 leading-snug">Diterima / Diketahui,</p>
                                                    <p className="font-semibold text-slate-800 leading-snug">
                                                        {sig2Title || 'Bendahara Pesantren'}
                                                    </p>
                                                </div>
                                                <div className="mt-12">
                                                    <p className="font-bold text-slate-950 underline uppercase tracking-wide">
                                                        {sig2Name ? sig2Name : '( ............................................ )'}
                                                    </p>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {/* FOOTER */}
                                <div className="mt-4 pt-1.5 border-t border-dashed border-slate-300 text-[9px] text-slate-500 flex justify-between">
                                    <span>dibuat dengan eSantri Web by AI Projek | aiprojek01.my.id</span>
                                    <span>
                                        {pageBreakPerTable && groups.length > 1
                                            ? `${scopedRows.length} Total Baris · Halaman ${groups.length} / ${groups.length}`
                                            : `${scopedRows.length} Baris · ${activeColumns.length} Kolom`}
                                    </span>
                                </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </main>
                </div>
            </div>
        </div>,
        document.body
    );
};
