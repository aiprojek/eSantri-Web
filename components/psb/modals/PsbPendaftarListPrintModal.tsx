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
import { getPsbRegistrationNumber, getTodayIsoDateLocal, parsePsbGelombangNumber, resolvePendaftarGelombang } from '../utils/psbUtils';
import {
    CURRENCY_SUMMARY_COLUMNS,
    DEFAULT_PSB_PRINT_COLUMNS,
    PSB_COLUMN_PRESETS,
    PSB_KOTA_EMPTY_KEY,
    PSB_PRINT_COLUMNS,
    PsbCustomFeeItem,
    PsbFinanceConfig,
    PsbFinanceSourceMode,
    PSB_CUSTOM_FEE_OPTION_OVERRIDES_STORAGE_KEY,
    PsbPendaftarFinanceSummary,
    PsbPrintColumnCategory,
    PsbPrintGroupingMode,
    buildAutoCustomFeeFieldMapping,
    buildCustomFeeOptionOverrideKey,
    buildPsbExcelRows,
    buildPsbPerJenjangFeeRecap,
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
    resolveEffectiveCustomOptionNominal,
    sanitizeExcelCellValue,
    toNumericJenjangId,
} from '../utils/psbPendaftarPrintUtils';

export type PsbPrintScopeMode = 'filtered' | 'accepted' | 'selected' | 'all_year';

interface PsbPendaftarListPrintModalProps {
    isOpen: boolean;
    onClose: () => void;
    allPendaftarList: Pendaftar[];
    filteredPendaftarList: Pendaftar[];
    selectedPendaftarList: Pendaftar[];
    initialScopeMode?: PsbPrintScopeMode;
    initialGelombangFilter?: string;
    activeTahunAjaranLabel: string;
    settings: PondokSettings;
    config: PsbConfig;
    onSaveConfig?: (newConfig: PsbConfig) => Promise<void> | void;
}

const STORAGE_CUSTOM_FEES_KEY = 'psb_print_custom_fees_v1';
const STORAGE_VISIBLE_COLS_KEY = 'psb_print_visible_columns_v1';
const STORAGE_CUSTOM_FEE_FIELDS_KEY = 'psb_print_custom_fee_fields_v1';
const STORAGE_CUSTOM_FEE_FIELDS_BY_JENJANG_KEY = 'psb_print_custom_fee_fields_by_jenjang_v1';
const STORAGE_CUSTOM_FEE_OPTION_OVERRIDES_KEY = PSB_CUSTOM_FEE_OPTION_OVERRIDES_STORAGE_KEY;
const STORAGE_FINANCE_SOURCE_MODE_KEY = 'psb_print_finance_source_mode_v1';
const STORAGE_SEEN_CUSTOM_COLS_KEY = 'psb_print_seen_custom_cols_v1';

const FINANCE_SOURCE_LABELS: Record<PsbFinanceSourceMode, string> = {
    master: 'Master Biaya App',
    form: 'Isian Form (Per Jenjang)',
    combined: 'Gabungan',
};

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
    initialGelombangFilter = '',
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
    const [modalGelombangFilter, setModalGelombangFilter] = useState<string>(initialGelombangFilter || '');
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

    const hasAnyRegistrationFee = useMemo(() => {
        if (Number(config.biayaPendaftaran || 0) > 0) return true;
        return (config.templates || []).some(
            (t) => typeof t.biayaPendaftaran === 'number' && Number.isFinite(t.biayaPendaftaran) && t.biayaPendaftaran > 0
        );
    }, [config.biayaPendaftaran, config.templates]);

    // Finance Handover Config State
    const [includeBiayaPendaftaran, setIncludeBiayaPendaftaran] = useState<boolean>(() => {
        if (Number(config.biayaPendaftaran || 0) > 0) return true;
        return (config.templates || []).some(
            (t) => typeof t.biayaPendaftaran === 'number' && Number.isFinite(t.biayaPendaftaran) && t.biayaPendaftaran > 0
        );
    });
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
    const [showFeeRecapSummary, setShowFeeRecapSummary] = useState<boolean>(true);
    const [showAllPerJenjangFields, setShowAllPerJenjangFields] = useState<boolean>(false);
    const [editingOverrideKey, setEditingOverrideKey] = useState<string | null>(null);
    const [editingOverrideDraft, setEditingOverrideDraft] = useState<string>('');
    const editingOverridePrevRef = useRef<number | undefined>(undefined);
    const [customFeeOptionOverrides, setCustomFeeOptionOverrides] = useState<Record<string, number>>(() => {
        try {
            const raw = localStorage.getItem(STORAGE_CUSTOM_FEE_OPTION_OVERRIDES_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
            }
        } catch {
            // ignore
        }
        return {};
    });
    const [financeSourceMode, setFinanceSourceMode] = useState<PsbFinanceSourceMode>(() => {
        try {
            const raw = localStorage.getItem(STORAGE_FINANCE_SOURCE_MODE_KEY);
            if (raw === 'master' || raw === 'form' || raw === 'combined') return raw;
        } catch {
            // ignore
        }
        return 'master';
    });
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
    const [selectedCustomFeeFieldIdsByJenjang, setSelectedCustomFeeFieldIdsByJenjang] = useState<Record<number, string[]>>(() => {
        try {
            const raw = localStorage.getItem(STORAGE_CUSTOM_FEE_FIELDS_BY_JENJANG_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
            }
        } catch {
            // ignore
        }
        return {};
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
            setModalGelombangFilter(initialGelombangFilter || '');
            setModalJenjangFilter('');
            setModalStatusFilter('');
            setModalKotaFilter('');
            setBiayaPendaftaranOverride(Number(config.biayaPendaftaran || 0));
            setIncludeBiayaPendaftaran(hasAnyRegistrationFee);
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
        initialGelombangFilter,
        selectedPendaftarList.length,
        config.biayaPendaftaran,
        hasAnyRegistrationFee,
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
            localStorage.setItem(STORAGE_CUSTOM_FEE_FIELDS_BY_JENJANG_KEY, JSON.stringify(selectedCustomFeeFieldIdsByJenjang));
        } catch {
            // ignore
        }
    }, [selectedCustomFeeFieldIdsByJenjang]);

    useEffect(() => {
        try {
            localStorage.setItem(STORAGE_CUSTOM_FEE_OPTION_OVERRIDES_KEY, JSON.stringify(customFeeOptionOverrides));
        } catch {
            // ignore
        }
    }, [customFeeOptionOverrides]);

    useEffect(() => {
        try {
            localStorage.setItem(STORAGE_FINANCE_SOURCE_MODE_KEY, financeSourceMode);
        } catch {
            // ignore
        }
    }, [financeSourceMode]);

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

    // Auto-sync newly discovered nominal fee fields into unified per-jenjang / global mapping
    // (without auto-bloating the table with separate columns for each jenjang)
    useEffect(() => {
        if (!isOpen || formCatalog.customFields.length === 0) return;
        const seenSet = new Set(seenCustomColIds);
        const unseen = formCatalog.customFields.filter(cf => !seenSet.has(cf.columnId));
        if (unseen.length === 0) return;

        setSeenCustomColIds(prev => [...new Set([...prev, ...unseen.map(u => u.columnId)])]);

        const auto = buildAutoCustomFeeFieldMapping(
            { ...formCatalog, customFields: unseen },
            settings.jenjang
        );
        const globalToAdd = auto.globalIds;
        const byJenjangToAdd = auto.byJenjang;
        if (globalToAdd.length === 0 && Object.keys(byJenjangToAdd).length === 0) return;

        if (globalToAdd.length > 0) {
            setSelectedCustomFeeFieldIds(prev => [...new Set([...prev, ...globalToAdd])]);
        }
        if (Object.keys(byJenjangToAdd).length > 0) {
            setSelectedCustomFeeFieldIdsByJenjang(prev => {
                const next = { ...prev };
                for (const [jIdStr, ids] of Object.entries(byJenjangToAdd)) {
                    const jId = Number(jIdStr);
                    next[jId] = Array.from(new Set([...(next[jId] || []), ...ids]));
                }
                return next;
            });
        }
    }, [isOpen, formCatalog.customFields, seenCustomColIds, settings.jenjang]);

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

    const gelombangOptions = useMemo(() => {
        const set = new Set<number>([1, 2]);
        if (config.activeGelombang) set.add(parsePsbGelombangNumber(config.activeGelombang, 1));
        (config.templates || []).forEach(t => {
            if (t.gelombang) set.add(parsePsbGelombangNumber(t.gelombang, 1));
        });
        allPendaftarList.forEach(p => {
            set.add(resolvePendaftarGelombang(p, config.activeGelombang || 1));
        });
        return Array.from(set).sort((a, b) => a - b);
    }, [config.activeGelombang, config.templates, allPendaftarList]);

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

        const fallbackWave = config.activeGelombang || 1;
        return base.filter(p => {
            if (modalGelombangFilter && String(resolvePendaftarGelombang(p, fallbackWave)) !== modalGelombangFilter) return false;
            if (modalJenjangFilter && String(p.jenjangId || '') !== modalJenjangFilter) return false;
            if (modalStatusFilter && p.status !== modalStatusFilter) return false;
            return true;
        });
    }, [
        scopeMode,
        selectedPendaftarList,
        acceptedPendaftarList,
        allPendaftarList,
        filteredPendaftarList,
        modalGelombangFilter,
        modalJenjangFilter,
        modalStatusFilter,
        config.activeGelombang,
    ]);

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
            financeSourceMode,
            includeBiayaPendaftaran,
            biayaPendaftaranOverride,
            useTemplateBiayaPendaftaran,
            selectedBiayaIds,
            selectedCustomFeeFieldIds,
            selectedCustomFeeFieldIdsByJenjang,
            customFeeOptionOverrides,
            customFees,
            catatanKeuangan,
        }),
        [
            financeSourceMode,
            includeBiayaPendaftaran,
            biayaPendaftaranOverride,
            useTemplateBiayaPendaftaran,
            selectedBiayaIds,
            selectedCustomFeeFieldIds,
            selectedCustomFeeFieldIdsByJenjang,
            customFeeOptionOverrides,
            customFees,
            catatanKeuangan,
        ]
    );

    const perJenjangFeeRecap = useMemo(
        () => buildPsbPerJenjangFeeRecap(scopedRows, settings, financeConfig),
        [scopedRows, settings, financeConfig]
    );

    const mappedFormFeeStats = useMemo(() => {
        const jenjangWithMapping = Object.values(selectedCustomFeeFieldIdsByJenjang).filter(ids => ids.length > 0).length;
        const totalPerJenjangFields = new Set(Object.values(selectedCustomFeeFieldIdsByJenjang).flat()).size;
        const globalFields = selectedCustomFeeFieldIds.length;
        return {
            jenjangWithMapping,
            totalUniqueFields: new Set([...Object.values(selectedCustomFeeFieldIdsByJenjang).flat(), ...selectedCustomFeeFieldIds]).size,
            totalPerJenjangFields,
            globalFields,
        };
    }, [selectedCustomFeeFieldIdsByJenjang, selectedCustomFeeFieldIds]);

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
        let totalMasterBiaya = 0;
        let totalFormCustomBiaya = 0;
        let totalManualBiaya = 0;
        let totalTagihanFallback = 0;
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
                totalMasterBiaya += fin.totalMasterBiaya;
                totalFormCustomBiaya += fin.totalFormCustomBiaya;
                totalManualBiaya += fin.totalManualBiaya;
                const configuredSum =
                    fin.biayaPendaftaran + fin.totalMasterBiaya + fin.totalFormCustomBiaya + fin.totalManualBiaya;
                if (configuredSum === 0 && fin.totalBiayaMasuk > 0) {
                    totalTagihanFallback += fin.totalBiayaMasuk;
                }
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
            totalMasterBiaya,
            totalFormCustomBiaya,
            totalManualBiaya,
            totalTagihanFallback,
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

    const ensureFormFeeModeActive = (nextWillHaveField: boolean) => {
        if (nextWillHaveField && financeSourceMode === 'master') {
            const nextMode: PsbFinanceSourceMode = selectedBiayaIds.length > 0 ? 'combined' : 'form';
            setFinanceSourceMode(nextMode);
            showToast(
                nextMode === 'form'
                    ? 'Sumber biaya otomatis diubah ke Isian Form (Per Jenjang) agar nominal langsung tampil.'
                    : 'Sumber biaya otomatis diubah ke Gabungan agar nominal form langsung dihitung (pilih Isian Form bila ingin mengabaikan Master App).',
                'info'
            );
        }
    };

    const handleToggleJenjangCustomFeeField = (jenjangId: number, fieldId: string) => {
        const current = selectedCustomFeeFieldIdsByJenjang[jenjangId] || [];
        const isAdding = !current.includes(fieldId);
        const next = isAdding ? [...current, fieldId] : current.filter(id => id !== fieldId);
        setSelectedCustomFeeFieldIdsByJenjang(prev => ({ ...prev, [jenjangId]: next }));
        if (isAdding) ensureFormFeeModeActive(true);
    };

    const handleToggleUnassignedCustomFeeField = (fieldId: string) => {
        const isAdding = !selectedCustomFeeFieldIds.includes(fieldId);
        setSelectedCustomFeeFieldIds(prev => (isAdding ? [...prev, fieldId] : prev.filter(id => id !== fieldId)));
        if (isAdding) ensureFormFeeModeActive(true);
    };

    const handleSetOptionNominalOverride = (
        jenjangId: number | undefined,
        fieldId: string,
        optionValue: string,
        rawInput: string,
        allowExplicitZero = false
    ) => {
        const key = buildCustomFeeOptionOverrideKey(jenjangId, fieldId, optionValue);
        const trimmed = rawInput.trim();
        if (trimmed === '') {
            setCustomFeeOptionOverrides(prev => {
                const next = { ...prev };
                delete next[key];
                return next;
            });
            return;
        }
        const digitsOnly = trimmed.replace(/[^0-9]/g, '');
        if (!digitsOnly) {
            setCustomFeeOptionOverrides(prev => {
                const next = { ...prev };
                delete next[key];
                return next;
            });
            return;
        }
        const parsed = Math.max(0, parseInt(digitsOnly, 10) || 0);
        if (parsed === 0 && !allowExplicitZero) {
            setCustomFeeOptionOverrides(prev => {
                const next = { ...prev };
                delete next[key];
                return next;
            });
            return;
        }
        setCustomFeeOptionOverrides(prev => ({ ...prev, [key]: parsed }));
    };

    const handleClearOptionNominalOverride = (jenjangId: number | undefined, fieldId: string, optionValue: string) => {
        const key = buildCustomFeeOptionOverrideKey(jenjangId, fieldId, optionValue);
        setCustomFeeOptionOverrides(prev => {
            const next = { ...prev };
            delete next[key];
            return next;
        });
        if (editingOverrideKey === key) {
            setEditingOverrideKey(null);
            setEditingOverrideDraft('');
            editingOverridePrevRef.current = undefined;
        }
    };

    const startEditingOverride = (oKey: string, initialNominal: number, existingOverride?: number) => {
        editingOverridePrevRef.current = existingOverride;
        setEditingOverrideKey(oKey);
        setEditingOverrideDraft(initialNominal > 0 ? String(initialNominal) : existingOverride === 0 ? '0' : '');
    };

    const commitEditingOverride = (
        jenjangId: number | undefined,
        fieldId: string,
        optionValue: string,
        explicitSubmit = false
    ) => {
        const draft = editingOverrideDraft.trim();
        const digits = draft.replace(/[^0-9]/g, '');
        if (digits === '0' && explicitSubmit) {
            handleSetOptionNominalOverride(jenjangId, fieldId, optionValue, '0', true);
        } else {
            handleSetOptionNominalOverride(jenjangId, fieldId, optionValue, digits, explicitSubmit && digits === '0');
        }
        setEditingOverrideKey(null);
        setEditingOverrideDraft('');
        editingOverridePrevRef.current = undefined;
    };

    const cancelEditingOverride = (jenjangId: number | undefined, fieldId: string, optionValue: string) => {
        const prevVal = editingOverridePrevRef.current;
        if (prevVal === undefined) {
            handleClearOptionNominalOverride(jenjangId, fieldId, optionValue);
        } else {
            handleSetOptionNominalOverride(jenjangId, fieldId, optionValue, String(prevVal), true);
        }
        setEditingOverrideKey(null);
        setEditingOverrideDraft('');
        editingOverridePrevRef.current = undefined;
    };

    const handleAutoDetectFormFeeMapping = () => {
        const auto = buildAutoCustomFeeFieldMapping(formCatalog, settings.jenjang);
        const mappedIds = new Set([...auto.globalIds, ...Object.values(auto.byJenjang).flat()]);
        const mappedCount = mappedIds.size;
        if (mappedCount === 0) {
            showToast('Belum ditemukan pertanyaan biaya pada form PSB. Centang manual di daftar tiap jenjang.', 'info');
            return;
        }
        const hasManualWillingness = formCatalog.customFields.some(
            cf => mappedIds.has(cf.fieldId) && cf.hasWillingnessFeeOption && cf.nonZeroNominalCount === 0
        );
        setSelectedCustomFeeFieldIds(auto.globalIds);
        setSelectedCustomFeeFieldIdsByJenjang(auto.byJenjang);
        ensureFormFeeModeActive(true);
        showToast(
            hasManualWillingness
                ? `Berhasil memetakan ${mappedCount} pertanyaan biaya (${Object.keys(auto.byJenjang).length} jenjang). Isi tarif Rp pada opsi Siap/Tidak Siap yang belum bernominal.`
                : `Berhasil memetakan ${mappedCount} pertanyaan biaya (${Object.keys(auto.byJenjang).length} jenjang terdeteksi).`,
            'success'
        );
    };

    const handleClearFormFeeMapping = () => {
        setSelectedCustomFeeFieldIds([]);
        setSelectedCustomFeeFieldIdsByJenjang({});
        showToast('Pemetaan pertanyaan biaya form dikosongkan.', 'info');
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

    const handleSaveSignatoryDefault = async () => {
        if (!onSaveConfig) {
            showToast('Perubahan tanda tangan diterapkan pada cetak sesi ini.', 'info');
            return;
        }
        try {
            await onSaveConfig({
                ...config,
                namaAdminPsb: sig1Name,
                jabatanAdminPsb: sig1Title,
                kotaSuratPsb: tempatCetak,
            });
            showToast('Pengesahan default PSB diperbarui.', 'success');
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan pengesahan default PSB.', 'error');
        }
    };

    const handlePrint = () => {
        if (scopedRows.length === 0) {
            showToast('Tidak ada data pendaftar yang cocok untuk dicetak.', 'error');
            return;
        }
        const safeTa = (activeTahunAjaranLabel || 'Aktif').replace(/[\/\\:*?"<>|]/g, '-');
        const waveSuffix = modalGelombangFilter ? `_Gel_${modalGelombangFilter}` : '';
        printToPdfNative(
            'psb-pendaftar-list-print-sheet',
            `Daftar_Pendaftar_PSB_${safeTa}${waveSuffix}_${getTodayIsoDateLocal()}`,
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
                const usedSheetNames = new Set<string>();
                for (const grp of groups) {
                    const rows = buildPsbExcelRows(grp.items, activeColumns, allColumnDefs, settings, financeConfig, tagihanBySantriId);
                    const ws = XLSX.utils.json_to_sheet(rows);
                    const baseName = (grp.title || 'Data')
                        .replace(/Gelombang\s+(\d+)/i, 'Gel.$1')
                        .replace(/Jenjang:\s*/i, '')
                        .replace(/[:\\/?*\[\]]/g, '-')
                        .trim();
                    let safeSheetName = (baseName.slice(0, 31) || 'Sheet').trim();
                    let suffix = 2;
                    while (usedSheetNames.has(safeSheetName.toLowerCase())) {
                        const tag = ` (${suffix++})`;
                        safeSheetName = `${baseName.slice(0, Math.max(1, 31 - tag.length)).trim()}${tag}`;
                    }
                    usedSheetNames.add(safeSheetName.toLowerCase());
                    XLSX.utils.book_append_sheet(wb, ws, safeSheetName);
                }
            } else {
                const rows = buildPsbExcelRows(scopedRows, activeColumns, allColumnDefs, settings, financeConfig, tagihanBySantriId);
                const ws = XLSX.utils.json_to_sheet(rows);
                const singleSheetName = modalGelombangFilter ? `Pendaftar Gel.${modalGelombangFilter}` : 'Daftar Pendaftar PSB';
                XLSX.utils.book_append_sheet(wb, ws, singleSheetName);
            }

            if (perJenjangFeeRecap.length > 0) {
                const recapRows: Array<Record<string, string | number>> = [];
                for (const grp of perJenjangFeeRecap) {
                    for (const r of grp.rows) {
                        recapRows.push({
                            Jenjang: sanitizeExcelCellValue(grp.jenjangName),
                            'Pertanyaan / Komponen Form': sanitizeExcelCellValue(r.fieldLabel),
                            'Opsi / Jawaban': sanitizeExcelCellValue(r.optionText),
                            'Jumlah Pendaftar': r.count,
                            'Tarif Satuan (Rp)': r.unitNominal,
                            'Subtotal (Rp)': r.subtotal,
                            Sumber: r.isOverridden ? 'Tarif Manual' : 'Otomatis Form',
                        });
                    }
                    recapRows.push({
                        Jenjang: sanitizeExcelCellValue(grp.jenjangName),
                        'Pertanyaan / Komponen Form': sanitizeExcelCellValue(`SUBTOTAL ${grp.jenjangName}`),
                        'Opsi / Jawaban': '',
                        'Jumlah Pendaftar': grp.totalApplicants,
                        'Tarif Satuan (Rp)': '',
                        'Subtotal (Rp)': grp.groupSubtotal,
                        Sumber: '',
                    });
                }
                const recapWs = XLSX.utils.json_to_sheet(recapRows);
                XLSX.utils.book_append_sheet(wb, recapWs, 'Rekap Biaya per Jenjang');
            }

            const fileName = `${buildStandardExportFileName(
                'psb-daftar-keuangan',
                [activeTahunAjaranLabel, modalGelombangFilter ? `Gel-${modalGelombangFilter}` : '', settings.namaPonpes].filter(Boolean)
            )}.xlsx`;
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
                                        <div className="grid grid-cols-2 gap-2 pt-1">
                                            <div className="min-w-0">
                                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Gelombang</label>
                                                <select
                                                    value={modalGelombangFilter}
                                                    onChange={e => setModalGelombangFilter(e.target.value)}
                                                    className="w-full min-w-0 bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-[11px] text-slate-800"
                                                >
                                                    <option value="">Semua Gelombang</option>
                                                    {gelombangOptions.map(w => (
                                                        <option key={w} value={String(w)}>Gelombang {w}</option>
                                                    ))}
                                                </select>
                                            </div>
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
                                            <div className="min-w-0">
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
                                            <div className="col-span-2 min-w-0">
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
                                                <option value="gelombang">Per Gelombang (Pisah Tabel + Subtotal per Gelombang)</option>
                                                <option value="gelombang_jenjang">Per Gelombang + Jenjang (Pisah Tabel per Gelombang &amp; Jenjang)</option>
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
                                                    checked={showFeeRecapSummary}
                                                    onChange={e => setShowFeeRecapSummary(e.target.checked)}
                                                    className="w-4 h-4 rounded text-teal-600"
                                                />
                                                <span>Tampilkan Rekap Opsi Biaya Form per Jenjang</span>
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
                                                        } else if (preset.id === 'keuangan-ringkas') {
                                                            setReportTitle('REKAPITULASI KEUANGAN PSB');
                                                            setOrientationMode('landscape');
                                                            setGroupingMode('jenjang');
                                                            setShowSignatures(true);
                                                        } else if (preset.id === 'serah-terima-keuangan') {
                                                            setReportTitle('BERITA ACARA & SERAH TERIMA KEUANGAN PSB');
                                                            setOrientationMode('landscape');
                                                            setGroupingMode('jenjang');
                                                            setShowSignatures(true);
                                                        }
                                                        const isFinancePreset =
                                                            preset.id === 'rekap-bendahara' ||
                                                            preset.id === 'keuangan-ringkas' ||
                                                            preset.id === 'serah-terima-keuangan';
                                                        showToast(
                                                            isFinancePreset
                                                                ? `Preset "${preset.label}" diterapkan (Sumber: ${FINANCE_SOURCE_LABELS[financeSourceMode]}).`
                                                                : `Preset "${preset.label}" diterapkan.`,
                                                            'success'
                                                        );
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

                                        {/* Quick Finance Source Switcher when financial columns are visible */}
                                        {(hasAnyCurrencyColumn || activeColumns.includes('rincianBiayaMasuk')) && (
                                            <div className="p-2.5 rounded-lg bg-emerald-50/80 border border-emerald-200 space-y-2">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-[11px] font-bold text-emerald-950 flex items-center gap-1.5">
                                                        <i className="bi bi-wallet2 text-emerald-700"></i>
                                                        Sumber Patokan Biaya Awal
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setConfigTab('keuangan')}
                                                        className="text-[10px] font-bold text-emerald-800 hover:underline cursor-pointer"
                                                    >
                                                        Atur Pemetaan →
                                                    </button>
                                                </div>
                                                <div className="grid grid-cols-3 gap-1">
                                                    {(['master', 'form', 'combined'] as PsbFinanceSourceMode[]).map(mode => {
                                                        const active = financeSourceMode === mode;
                                                        return (
                                                            <button
                                                                key={mode}
                                                                type="button"
                                                                onClick={() => {
                                                                    setFinanceSourceMode(mode);
                                                                    if (mode !== 'master' && mappedFormFeeStats.totalUniqueFields === 0) {
                                                                        const auto = buildAutoCustomFeeFieldMapping(formCatalog, settings.jenjang);
                                                                        const count = auto.globalIds.length + new Set(Object.values(auto.byJenjang).flat()).size;
                                                                        if (count > 0) {
                                                                            setSelectedCustomFeeFieldIds(auto.globalIds);
                                                                            setSelectedCustomFeeFieldIdsByJenjang(auto.byJenjang);
                                                                        }
                                                                    }
                                                                }}
                                                                className={`px-1.5 py-1.5 rounded-md border text-[10px] font-bold leading-tight transition-colors cursor-pointer ${
                                                                    active
                                                                        ? 'bg-emerald-700 text-white border-emerald-800 shadow-xs'
                                                                        : 'bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-100'
                                                                }`}
                                                            >
                                                                {mode === 'master' ? 'Master App' : mode === 'form' ? 'Form Per Jenjang' : 'Gabungan'}
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                                {financeSourceMode !== 'master' && (
                                                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-emerald-900">
                                                        <span>
                                                            {mappedFormFeeStats.totalUniqueFields > 0
                                                                ? `Terhubung: ${mappedFormFeeStats.jenjangWithMapping} jenjang · ${mappedFormFeeStats.totalUniqueFields} pertanyaan biaya`
                                                                : 'Belum ada pertanyaan biaya form yang dipetakan.'}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={handleAutoDetectFormFeeMapping}
                                                            className="font-bold text-emerald-800 underline cursor-pointer"
                                                        >
                                                            Deteksi Otomatis
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        )}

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
                                            Pilih sumber patokan biaya awal di bawah agar ketiga preset rekap keuangan otomatis menyatukan rincian &amp; total kewajiban, meskipun pertanyaan pilihan biaya tiap jenjang berbeda.
                                        </p>
                                    </div>

                                    {/* Sumber Patokan Biaya Awal */}
                                    <div className="bg-white p-3.5 rounded-xl border border-emerald-200 space-y-2.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
                                                <i className="bi bi-wallet2 text-emerald-700"></i>
                                                <span>Sumber Patokan Biaya Awal</span>
                                            </h4>
                                        </div>
                                        <div className="space-y-1.5">
                                            {(
                                                [
                                                    {
                                                        id: 'master',
                                                        title: 'Master Biaya Aplikasi',
                                                        desc: 'Gunakan daftar biaya dari menu Pengaturan Keuangan Pesantren.',
                                                    },
                                                    {
                                                        id: 'form',
                                                        title: 'Isian Form PSB (Per Jenjang)',
                                                        desc: 'Abaikan Master Biaya App; ambil patokan langsung dari jawaban form tiap jenjang ke kolom Rincian & Total yang sama.',
                                                    },
                                                    {
                                                        id: 'combined',
                                                        title: 'Gabungan (Master App + Form PSB)',
                                                        desc: 'Jumlahkan komponen dari Master Biaya Aplikasi sekaligus pilihan biaya dari isian formulir PSB.',
                                                    },
                                                ] as Array<{ id: PsbFinanceSourceMode; title: string; desc: string }>
                                            ).map(opt => {
                                                const active = financeSourceMode === opt.id;
                                                return (
                                                    <label
                                                        key={opt.id}
                                                        className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                                                            active
                                                                ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                                                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                                        }`}
                                                    >
                                                        <input
                                                            type="radio"
                                                            name="psb-finance-source-mode"
                                                            checked={active}
                                                            onChange={() => {
                                                                setFinanceSourceMode(opt.id);
                                                                if (opt.id !== 'master' && mappedFormFeeStats.totalUniqueFields === 0) {
                                                                    const auto = buildAutoCustomFeeFieldMapping(formCatalog, settings.jenjang);
                                                                    const count = auto.globalIds.length + new Set(Object.values(auto.byJenjang).flat()).size;
                                                                    if (count > 0) {
                                                                        setSelectedCustomFeeFieldIds(auto.globalIds);
                                                                        setSelectedCustomFeeFieldIdsByJenjang(auto.byJenjang);
                                                                    }
                                                                }
                                                            }}
                                                            className="mt-0.5 text-emerald-600 focus:ring-emerald-500 shrink-0"
                                                        />
                                                        <div className="min-w-0">
                                                            <div className="font-bold text-xs leading-tight">{opt.title}</div>
                                                            <div className="text-[10px] text-slate-600 leading-snug mt-0.5">{opt.desc}</div>
                                                        </div>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                        {/* Rincian Asal Total Kewajiban Daftar Ulang */}
                                        <div className="pt-2 border-t border-emerald-100 space-y-1 text-[10.5px]">
                                            <div className="font-bold text-slate-700 mb-1">
                                                Komposisi Total Kewajiban Daftar Ulang ({grandStats.total} pendaftar):
                                            </div>
                                            <div className="flex justify-between gap-2 text-slate-600">
                                                <span>Biaya Pendaftaran (Form)</span>
                                                <span className="font-mono tabular-nums">{formatRupiah(grandStats.totalBiayaPendaftaran)}</span>
                                            </div>
                                            <div className={`flex justify-between gap-2 ${financeSourceMode === 'form' ? 'text-slate-400 line-through' : 'text-slate-600'}`}>
                                                <span>Master Biaya Aplikasi</span>
                                                <span className="font-mono tabular-nums">
                                                    {financeSourceMode === 'form' ? 'Dilewati' : formatRupiah(grandStats.totalMasterBiaya)}
                                                </span>
                                            </div>
                                            <div className={`flex justify-between gap-2 ${financeSourceMode === 'master' ? 'text-slate-400 line-through' : 'text-indigo-800 font-semibold'}`}>
                                                <span>Isian Biaya Form PSB</span>
                                                <span className="font-mono tabular-nums">
                                                    {financeSourceMode === 'master' ? 'Tidak aktif' : formatRupiah(grandStats.totalFormCustomBiaya)}
                                                </span>
                                            </div>
                                            {grandStats.totalManualBiaya > 0 && (
                                                <div className="flex justify-between gap-2 text-slate-600">
                                                    <span>Komponen Biaya Manual</span>
                                                    <span className="font-mono tabular-nums">{formatRupiah(grandStats.totalManualBiaya)}</span>
                                                </div>
                                            )}
                                            {grandStats.totalTagihanFallback > 0 && (
                                                <div className="flex justify-between gap-2 text-amber-800">
                                                    <span>Fallback Tagihan Tercatat (App)</span>
                                                    <span className="font-mono tabular-nums">{formatRupiah(grandStats.totalTagihanFallback)}</span>
                                                </div>
                                            )}
                                            <div className="flex justify-between gap-2 pt-1 border-t border-slate-200 font-bold text-teal-900">
                                                <span>Total Kewajiban</span>
                                                <span className="font-mono tabular-nums">{formatRupiah(grandStats.totalBiayaMasuk)}</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* SATU PANEL TERPADU: Pengelompokan Isian Kustom Form Otomatis per Jenjang */}
                                    <div className="bg-white p-3.5 rounded-xl border border-indigo-200 space-y-3">
                                        <div className="space-y-1">
                                            <h4 className="font-bold text-indigo-950 flex items-center gap-1.5">
                                                <i className="bi bi-diagram-3-fill text-indigo-600"></i>
                                                <span>Isian Biaya Form PSB (Otomatis per Jenjang)</span>
                                            </h4>
                                            <p className="text-[10px] text-slate-600 leading-snug">
                                                Meskipun pertanyaan form sama antar jenjang, jawaban opsi &amp; jumlah pendaftar otomatis dikelompokkan berdasarkan masing-masing jenjang. Centang <strong>Hitung</strong> agar langsung masuk ke Rekap Keuangan, atau isi tarif Rp jika opsi jawaban belum memuat nominal.
                                            </p>
                                        </div>

                                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={handleAutoDetectFormFeeMapping}
                                                    className="px-2.5 py-1 rounded-md bg-indigo-700 hover:bg-indigo-800 text-white font-semibold text-[10px] cursor-pointer"
                                                >
                                                    Pilih Otomatis
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={handleClearFormFeeMapping}
                                                    className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-[10px] cursor-pointer"
                                                >
                                                    Kosongkan
                                                </button>
                                            </div>
                                            {formCatalog.customFields.length > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => setShowAllPerJenjangFields(prev => !prev)}
                                                    className="text-[10px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                                                >
                                                    {showAllPerJenjangFields ? 'Khusus Kandidat Biaya' : `Lihat Semua (${formCatalog.customFields.length})`}
                                                </button>
                                            )}
                                        </div>

                                        {formCatalog.customFields.length === 0 ? (
                                            <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                                                Belum ada field kustom terdeteksi pada Pengaturan Form PSB atau data pendaftar.
                                            </p>
                                        ) : (
                                            <div className="space-y-3">
                                                {(() => {
                                                    const normalizeFieldLbl = (lbl: string) => lbl.trim().replace(/\s+/g, ' ').toLowerCase();
                                                    const allScopedTemplateLabels = new Set(
                                                        formCatalog.customFields
                                                            .filter(cf => cf.jenjangIds.length > 0)
                                                            .map(cf => normalizeFieldLbl(cf.label))
                                                    );
                                                    return settings.jenjang.map(j => {
                                                    const jenjangApplicants = scopedRows.filter(p => toNumericJenjangId(p.jenjangId) === j.id);
                                                    const mappedIds = selectedCustomFeeFieldIdsByJenjang[j.id] || [];
                                                    const rawMatchedFields = formCatalog.customFields.filter(cf => {
                                                        const belongsToJenjang =
                                                            cf.jenjangIds.length === 0 ||
                                                            cf.jenjangIds.includes(j.id) ||
                                                            (cf.countByJenjang[j.id] || 0) > 0;
                                                        if (!belongsToJenjang) return false;
                                                        if (showAllPerJenjangFields) return true;
                                                        return (
                                                            cf.canBeFeeNominal ||
                                                            cf.isFinancial ||
                                                            mappedIds.includes(cf.fieldId) ||
                                                            (cf.jenjangIds.length === 0 && selectedCustomFeeFieldIds.includes(cf.fieldId))
                                                        );
                                                    });
                                                    const scopedLabelsInJenjang = new Set(
                                                        rawMatchedFields
                                                            .filter(cf => cf.jenjangIds.includes(j.id))
                                                            .map(cf => normalizeFieldLbl(cf.label))
                                                    );
                                                    const matchedFields = rawMatchedFields.filter(cf => {
                                                        const normLbl = normalizeFieldLbl(cf.label);
                                                        const isShadowedByJenjangOrOtherTemplate =
                                                            !cf.jenjangIds.includes(j.id) &&
                                                            (cf.countByJenjang[j.id] || 0) === 0 &&
                                                            (scopedLabelsInJenjang.has(normLbl) ||
                                                                (cf.jenjangIds.length === 0 && allScopedTemplateLabels.has(normLbl)));
                                                        return !isShadowedByJenjangOrOtherTemplate;
                                                    });
                                                    const activeCountInJenjang = matchedFields.filter(
                                                        cf =>
                                                            mappedIds.includes(cf.fieldId) ||
                                                            (cf.jenjangIds.length === 0 && selectedCustomFeeFieldIds.includes(cf.fieldId))
                                                    ).length;

                                                    return (
                                                        <div key={j.id} className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                                                            <div className="px-3 py-2 bg-slate-100/90 border-b border-slate-200 flex items-center justify-between gap-2">
                                                                <div className="min-w-0">
                                                                    <span className="font-bold text-slate-900 text-xs">{j.nama}</span>
                                                                    <span className="text-[10px] text-slate-600 ml-1.5">
                                                                        ({jenjangApplicants.length} pendaftar)
                                                                    </span>
                                                                </div>
                                                                <span className={`text-[10px] font-bold shrink-0 ${activeCountInJenjang > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                                                                    {activeCountInJenjang > 0 ? `${activeCountInJenjang} aktif` : 'Belum dipilih'}
                                                                </span>
                                                            </div>

                                                            <div className="p-2 space-y-2">
                                                                {matchedFields.length === 0 ? (
                                                                    <p className="text-[10px] text-slate-500 italic px-1 py-0.5">
                                                                        Tidak ada pertanyaan kandidat biaya untuk jenjang ini. Klik &ldquo;Lihat Semua&rdquo; bila perlu memilih manual.
                                                                    </p>
                                                                ) : (
                                                                    matchedFields.map(cf => {
                                                                        const isMapped =
                                                                            mappedIds.includes(cf.fieldId) ||
                                                                            (cf.jenjangIds.length === 0 && selectedCustomFeeFieldIds.includes(cf.fieldId));
                                                                        const colChecked = activeColumns.includes(cf.columnId);
                                                                        const jenjangCount = cf.countByJenjang[j.id] || 0;
                                                                        const jenjangOptions = cf.optionBreakdownByJenjang[j.id] || [];

                                                                        return (
                                                                            <div
                                                                                key={`${j.id}-${cf.fieldId}`}
                                                                                className={`rounded-lg border p-2.5 space-y-2 transition-colors ${
                                                                                    isMapped
                                                                                        ? 'bg-emerald-50/70 border-emerald-400'
                                                                                        : 'bg-white border-slate-200'
                                                                                }`}
                                                                            >
                                                                                <div className="flex flex-wrap items-start justify-between gap-2">
                                                                                    <label className="flex items-start gap-2 min-w-0 flex-1 cursor-pointer">
                                                                                        <input
                                                                                            type="checkbox"
                                                                                            checked={isMapped}
                                                                                            onChange={() => {
                                                                                                if (cf.jenjangIds.length === 0 && selectedCustomFeeFieldIds.includes(cf.fieldId) && !mappedIds.includes(cf.fieldId)) {
                                                                                                    handleToggleUnassignedCustomFeeField(cf.fieldId);
                                                                                                } else {
                                                                                                    handleToggleJenjangCustomFeeField(j.id, cf.fieldId);
                                                                                                }
                                                                                            }}
                                                                                            className="w-4 h-4 rounded text-emerald-600 mt-0.5 shrink-0"
                                                                                        />
                                                                                        <div className="min-w-0 flex-1">
                                                                                            <div className="font-semibold text-[11px] text-slate-900 leading-snug break-words">
                                                                                                {cf.label}
                                                                                            </div>
                                                                                            <div className="text-[10px] text-slate-500 mt-0.5 leading-tight">
                                                                                                {jenjangCount > 0 ? `${jenjangCount} terisi di ${j.nama}` : `${cf.sampleCount} total terisi`}
                                                                                                {cf.fieldType === 'file' ? ' · Upload' : ''}
                                                                                            </div>
                                                                                        </div>
                                                                                    </label>

                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={() => handleToggleColumn(cf.columnId)}
                                                                                        className={`px-2 py-1 rounded border text-[10px] font-semibold shrink-0 cursor-pointer transition-colors ${
                                                                                            colChecked
                                                                                                ? 'bg-teal-700 text-white border-teal-800'
                                                                                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                                                                                        }`}
                                                                                        title="Tampilkan sebagai kolom terpisah di tabel (opsional)"
                                                                                    >
                                                                                        {colChecked ? '✓ Kolom' : '+ Kolom'}
                                                                                    </button>
                                                                                </div>

                                                                                {/* Rincian Opsi Jawaban Spesifik Jenjang Ini */}
                                                                                {jenjangOptions.length > 0 ? (
                                                                                    <div className="pl-6 space-y-1">
                                                                                        {jenjangOptions.slice(0, 8).map(opt => {
                                                                                            const oKey = buildCustomFeeOptionOverrideKey(j.id, cf.fieldId, opt.value);
                                                                                            const resolved = resolveEffectiveCustomOptionNominal(
                                                                                                opt.value,
                                                                                                cf.fieldId,
                                                                                                j.id,
                                                                                                customFeeOptionOverrides
                                                                                            );
                                                                                            const hasExplicitOverride = Object.prototype.hasOwnProperty.call(customFeeOptionOverrides, oKey);
                                                                                            const isActiveEdit = editingOverrideKey === oKey;
                                                                                            const isEditing =
                                                                                                isActiveEdit ||
                                                                                                (isMapped && resolved.nominal === 0 && !hasExplicitOverride && cf.fieldType !== 'file');
                                                                                            const displayedEditValue = isActiveEdit
                                                                                                ? editingOverrideDraft
                                                                                                : hasExplicitOverride
                                                                                                    ? String(customFeeOptionOverrides[oKey])
                                                                                                    : resolved.parsedNominal > 0
                                                                                                        ? String(resolved.parsedNominal)
                                                                                                        : '';
                                                                                            return (
                                                                                                <div
                                                                                                    key={oKey}
                                                                                                    className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1 rounded bg-white border border-slate-200/90 text-[10px]"
                                                                                                >
                                                                                                    <div className="min-w-0 flex-1">
                                                                                                        <span className="font-medium text-slate-800 break-words">{opt.value}</span>
                                                                                                        <span className="text-slate-500 ml-1 tabular-nums">({opt.count} org)</span>
                                                                                                    </div>
                                                                                                    {isEditing ? (
                                                                                                        <div className="flex items-center gap-1 shrink-0">
                                                                                                            <span className="text-slate-500">Rp</span>
                                                                                                            <input
                                                                                                                type="text"
                                                                                                                inputMode="numeric"
                                                                                                                autoFocus={isActiveEdit}
                                                                                                                value={displayedEditValue}
                                                                                                                placeholder="Tarif"
                                                                                                                onFocus={e => {
                                                                                                                    if (!isActiveEdit) {
                                                                                                                        startEditingOverride(
                                                                                                                            oKey,
                                                                                                                            resolved.nominal,
                                                                                                                            hasExplicitOverride ? customFeeOptionOverrides[oKey] : undefined
                                                                                                                        );
                                                                                                                    }
                                                                                                                    e.currentTarget.select();
                                                                                                                }}
                                                                                                                onChange={e => {
                                                                                                                    const cleanDigits = e.target.value.replace(/[^0-9]/g, '');
                                                                                                                    if (!isActiveEdit) {
                                                                                                                        editingOverridePrevRef.current = hasExplicitOverride
                                                                                                                            ? customFeeOptionOverrides[oKey]
                                                                                                                            : undefined;
                                                                                                                        setEditingOverrideKey(oKey);
                                                                                                                    }
                                                                                                                    setEditingOverrideDraft(cleanDigits);
                                                                                                                    handleSetOptionNominalOverride(j.id, cf.fieldId, opt.value, cleanDigits);
                                                                                                                }}
                                                                                                                onKeyDown={e => {
                                                                                                                    if (e.key === 'Enter') {
                                                                                                                        e.preventDefault();
                                                                                                                        commitEditingOverride(j.id, cf.fieldId, opt.value, true);
                                                                                                                    } else if (e.key === 'Escape') {
                                                                                                                        e.preventDefault();
                                                                                                                        cancelEditingOverride(j.id, cf.fieldId, opt.value);
                                                                                                                    }
                                                                                                                }}
                                                                                                                onBlur={() => {
                                                                                                                    if (editingOverrideKey === oKey) {
                                                                                                                        commitEditingOverride(j.id, cf.fieldId, opt.value, false);
                                                                                                                    }
                                                                                                                }}
                                                                                                                className="w-24 bg-white border border-emerald-400 rounded px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                                                                                                            />
                                                                                                            {isActiveEdit && (
                                                                                                                <button
                                                                                                                    type="button"
                                                                                                                    onMouseDown={e => {
                                                                                                                        e.preventDefault();
                                                                                                                        commitEditingOverride(j.id, cf.fieldId, opt.value, true);
                                                                                                                    }}
                                                                                                                    className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] cursor-pointer leading-none"
                                                                                                                    title="Simpan tarif (Enter)"
                                                                                                                >
                                                                                                                    ✓
                                                                                                                </button>
                                                                                                            )}
                                                                                                            {resolved.isOverridden && (
                                                                                                                <button
                                                                                                                    type="button"
                                                                                                                    onMouseDown={e => {
                                                                                                                        e.preventDefault();
                                                                                                                        handleClearOptionNominalOverride(j.id, cf.fieldId, opt.value);
                                                                                                                    }}
                                                                                                                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                                                                                                    title="Reset ke nominal otomatis"
                                                                                                                >
                                                                                                                    ×
                                                                                                                </button>
                                                                                                            )}
                                                                                                        </div>
                                                                                                    ) : (
                                                                                                        <div className="flex items-center gap-1.5 shrink-0">
                                                                                                            <button
                                                                                                                type="button"
                                                                                                                onClick={() =>
                                                                                                                    isMapped &&
                                                                                                                    startEditingOverride(
                                                                                                                        oKey,
                                                                                                                        resolved.nominal,
                                                                                                                        hasExplicitOverride ? customFeeOptionOverrides[oKey] : undefined
                                                                                                                    )
                                                                                                                }
                                                                                                                className={`font-mono tabular-nums font-bold ${resolved.nominal > 0 ? 'text-emerald-800' : 'text-slate-400'} ${isMapped ? 'hover:underline cursor-pointer' : 'cursor-default'}`}
                                                                                                            >
                                                                                                                {resolved.nominal > 0 ? formatRupiah(resolved.nominal) : 'Rp 0'}
                                                                                                            </button>
                                                                                                            {isMapped && (
                                                                                                                <button
                                                                                                                    type="button"
                                                                                                                    onClick={() =>
                                                                                                                        startEditingOverride(
                                                                                                                            oKey,
                                                                                                                            resolved.nominal,
                                                                                                                            hasExplicitOverride ? customFeeOptionOverrides[oKey] : undefined
                                                                                                                        )
                                                                                                                    }
                                                                                                                    className="text-[9px] text-indigo-700 hover:underline cursor-pointer"
                                                                                                                >
                                                                                                                    ubah
                                                                                                                </button>
                                                                                                            )}
                                                                                                        </div>
                                                                                                    )}
                                                                                                </div>
                                                                                            );
                                                                                        })}
                                                                                        {jenjangOptions.length > 8 && (
                                                                                            <div className="text-[9px] text-slate-500 italic px-1">
                                                                                                +{jenjangOptions.length - 8} jawaban unik lainnya di {j.nama}
                                                                                            </div>
                                                                                        )}
                                                                                    </div>
                                                                                ) : (
                                                                                    cf.sampleValues.length > 0 && (
                                                                                        <div className="pl-6 text-[10px] text-slate-500 italic break-words">
                                                                                            Belum ada jawaban di {j.nama}. (Contoh di jenjang lain: {cf.sampleValues.join(' / ')})
                                                                                        </div>
                                                                                    )
                                                                                )}
                                                                            </div>
                                                                        );
                                                                    })
                                                                )}
                                                            </div>
                                                        </div>
                                                    );
                                                });
                                                })()}
                                            </div>
                                        )}

                                        {/* Standard Financial Context Fields Active in Form */}
                                        <div className="space-y-1.5 pt-2 border-t border-slate-200">
                                            <span className="block text-[11px] font-bold text-slate-700">
                                                Kolom Keuangan Bawaan Form PSB (Opsional)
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
                                                                    {tf.jenjangName}{tf.gelombang ? ` (Gel. ${tf.gelombang})` : ''}: {formatRupiah(tf.biayaPendaftaran)}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {/* Master Biaya dari Pengaturan Pondok */}
                                    <div className={`bg-white p-3.5 rounded-xl border border-slate-200 space-y-2.5 ${financeSourceMode === 'form' ? 'opacity-65' : ''}`}>
                                        {financeSourceMode === 'form' && (
                                            <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[10px] text-amber-900 font-medium">
                                                Tidak dihitung karena mode <strong>Isian Form PSB (Per Jenjang)</strong> sedang aktif. Ubah ke <strong>Gabungan</strong> atau <strong>Master Biaya Aplikasi</strong> untuk menyertakan komponen ini.
                                            </div>
                                        )}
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
                                        <span>Gelombang: <strong className="text-slate-900">{modalGelombangFilter ? `Gelombang ${modalGelombangFilter}` : 'Semua Gelombang'}</strong></span>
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

                                {/* REKAPITULASI PILIHAN BIAYA FORM PER JENJANG */}
                                {showFeeRecapSummary && perJenjangFeeRecap.length > 0 && (
                                    <div className="mb-3 border border-indigo-200 rounded-lg bg-indigo-50/40 overflow-hidden break-inside-avoid">
                                        <div className="px-2.5 py-1.5 bg-indigo-100/80 border-b border-indigo-200 flex items-center justify-between gap-2 text-[10px] font-bold text-indigo-950">
                                            <span>REKAPITULASI OPSI BIAYA FORM PSB PER JENJANG</span>
                                            <span className="font-mono tabular-nums text-indigo-900">
                                                Sumber: {FINANCE_SOURCE_LABELS[financeSourceMode]}
                                            </span>
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2">
                                            {perJenjangFeeRecap.map(grp => (
                                                <div key={grp.jenjangKey} className="bg-white border border-slate-200 rounded overflow-hidden">
                                                    <div className="px-2 py-1 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2 text-[9.5px] font-bold text-slate-900">
                                                        <span>{grp.jenjangName} ({grp.totalApplicants} org)</span>
                                                        <span className="font-mono tabular-nums text-teal-900">{formatRupiah(grp.groupSubtotal)}</span>
                                                    </div>
                                                    <div className="divide-y divide-slate-100">
                                                        {grp.rows.map((r, rIdx) => (
                                                            <div key={`${grp.jenjangKey}-${rIdx}`} className="px-2 py-1 flex items-start justify-between gap-2 text-[9px] leading-snug">
                                                                <div className="min-w-0 flex-1 text-slate-700">
                                                                    <span className="font-semibold text-slate-900">{r.fieldLabel}:</span>{' '}
                                                                    <span>{r.optionText}</span>{' '}
                                                                    <span className="text-slate-500 tabular-nums">({r.count}×)</span>
                                                                </div>
                                                                <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                                                                    {r.subtotal > 0 ? formatRupiah(r.subtotal) : 'Rp 0'}
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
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
