import React, { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../../AppContext';
import { PsbConfig, PondokSettings, PsbDesignStyle, PsbFormTemplate, PsbSubmissionMethod, PsbCloudProvider } from '../../types';
import { CustomFieldEditor } from './common/CustomFieldEditor';
import { getStandaloneDocumentStylesSync } from '../../utils/standaloneStyles';
import { triggerBlobDownload } from '../../utils/blobDownload';
import { DateInput } from '../common/DateInput';
import {
    PSB_STANDARD_FIELD_GROUPS,
    PSB_DEFAULT_FIELD_HINTS,
    extractDriveFolderId,
    isPhoneFieldKey,
    getPsbAcademicYearOptions,
    formatPsbWaNumber,
    formatPsbDeadlineLabel,
    escapePsbHtml,
    applyPsbTemplateToConfig,
    syncActivePsbTemplateInConfig,
    parsePsbGelombangNumber,
} from './utils/psbUtils';
import {
    buildPsbGasScriptV31,
    buildPsbStandaloneCloudHelperJs,
    buildPsbYearScopedSheetName,
    clearPsbGasProbeCache,
    clearPsbSupabaseProbeCache,
    clearPsbWorkerProbeCache,
    generatePsbAdminKey,
    generatePsbPublicKey,
    getPsbCloudProviderMeta,
    isPsbCloudEndpointValid,
    isSupabaseSecretKey,
    PSB_CLOUDFLARE_D1_WORKER_SCRIPT,
    PSB_CLOUDFLARE_R2_WORKER_SCRIPT,
    PSB_SUPABASE_SQL_SETUP,
    testPsbCloudConnection
} from '../../services/psbCloudService';
import {
    buildStandaloneHybridEncryptJsHelper,
    computePublicKeyFingerprint,
    formatPublicKeyFingerprint,
    normalizePublicKeyFingerprint,
} from '../../services/e2eeService';

interface PsbFormBuilderProps {
    config: PsbConfig;
    settings: PondokSettings;
    onSave: (c: PsbConfig) => Promise<void> | void;
}

const CLOUD_PROVIDERS: PsbCloudProvider[] = ['gas', 'cloudflare_d1', 'cloudflare_r2', 'supabase'];
const usesDualKeyProvider = (p: PsbCloudProvider): boolean =>
    p === 'gas' || p === 'cloudflare_d1' || p === 'cloudflare_r2';

export const PsbFormBuilder: React.FC<PsbFormBuilderProps> = ({ config, settings, onSave }) => {
    const { showToast, showConfirmation } = useAppContext();
    const normalizeSubmissionMethod = (method?: PsbSubmissionMethod): PsbSubmissionMethod => {
        if (method === 'portal') return 'hybrid';
        return method || 'whatsapp';
    };
    const [localConfig, setLocalConfig] = useState<PsbConfig>({
        ...config,
        // Backward compatibility: If undefined, assume all active fields are required (old behavior) or init empty
        requiredStandardFields: config.requiredStandardFields || config.activeFields,
        registrationDeadline: config.registrationDeadline || '',
        registrationDeadlineTime: config.registrationDeadline ? (config.registrationDeadlineTime || '') : '',
    });

    useEffect(() => {
        setLocalConfig(prev => ({
            ...prev,
            tahunAjaranAktif: config.tahunAjaranAktif || prev.tahunAjaranAktif,
            nomorHpAdmin: config.nomorHpAdmin ?? prev.nomorHpAdmin,
            namaAdminPsb: config.namaAdminPsb ?? prev.namaAdminPsb,
            jabatanAdminPsb: config.jabatanAdminPsb ?? prev.jabatanAdminPsb,
            namaPimpinanPsb: config.namaPimpinanPsb ?? prev.namaPimpinanPsb,
            jabatanPimpinanPsb: config.jabatanPimpinanPsb ?? prev.jabatanPimpinanPsb,
            kotaSuratPsb: config.kotaSuratPsb ?? prev.kotaSuratPsb,
            pinnedE2eeFingerprint: config.pinnedE2eeFingerprint ?? prev.pinnedE2eeFingerprint,
        }));
    }, [config]);

    const { activeYear: pondokActiveYear, nextYear: pondokNextYear, options: psbYearOptions } = getPsbAcademicYearOptions(settings);
    
    const [templateName, setTemplateName] = useState('');
    const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
    const [biayaPendaftaranInput, setBiayaPendaftaranInput] = useState<string>('');
    const [newDoc, setNewDoc] = useState('');
    
    // State for submission method & cloud backend
    const [submissionMethod, setSubmissionMethod] = useState<PsbSubmissionMethod>(normalizeSubmissionMethod(config.submissionMethod));
    const [backendProvider, setBackendProvider] = useState<PsbCloudProvider>(config.backendProvider || 'gas');
    const [googleScriptUrl, setGoogleScriptUrl] = useState(config.googleScriptUrl || '');
    const [cloudApiKey, setCloudApiKey] = useState(config.cloudApiKey || '');
    const savedInitialPub = (config.cloudPublicKey || '').trim();
    const savedInitialAdm = (config.cloudAdminKey || '').trim();
    const initialProv = config.backendProvider || 'gas';
    const initialPubKey = savedInitialPub || (usesDualKeyProvider(initialProv) ? generatePsbPublicKey() : '');
    const initialAdmKey = (savedInitialAdm && savedInitialAdm !== initialPubKey)
        ? savedInitialAdm
        : (usesDualKeyProvider(initialProv) ? generatePsbAdminKey(initialPubKey) : '');
    const [cloudPublicKey, setCloudPublicKey] = useState(initialPubKey);
    const [cloudAdminKey, setCloudAdminKey] = useState(initialAdmKey);
    const [showCloudAdminKey, setShowCloudAdminKey] = useState(false);
    const [driveFolderId, setDriveFolderId] = useState(config.driveFolderId || '');
    const [supabaseBucket, setSupabaseBucket] = useState(config.supabaseBucket || 'psb-berkas');

    const prevExternalCloudRef = React.useRef({
        url: config.googleScriptUrl || '',
        provider: config.backendProvider || 'gas',
        pub: (config.cloudPublicKey || '').trim(),
        adm: (config.cloudAdminKey || '').trim(),
        folderId: config.driveFolderId || '',
        bucket: config.supabaseBucket || 'psb-berkas',
    });

    useEffect(() => {
        const prev = prevExternalCloudRef.current;
        const nextUrl = config.googleScriptUrl || '';
        const nextProv = config.backendProvider || 'gas';
        const nextPub = (config.cloudPublicKey || '').trim();
        const nextAdm = (config.cloudAdminKey || '').trim();
        const nextFolder = config.driveFolderId || '';
        const nextBucket = config.supabaseBucket || 'psb-berkas';
        if (
            nextUrl !== prev.url ||
            nextProv !== prev.provider ||
            nextPub !== prev.pub ||
            nextAdm !== prev.adm ||
            nextFolder !== prev.folderId ||
            nextBucket !== prev.bucket
        ) {
            if (nextUrl !== prev.url) setGoogleScriptUrl(nextUrl);
            if (nextProv !== prev.provider) setBackendProvider(nextProv);
            if (nextPub && nextPub !== prev.pub) setCloudPublicKey(nextPub);
            if (nextAdm && nextAdm !== prev.adm) setCloudAdminKey(nextAdm);
            if (nextFolder !== prev.folderId) setDriveFolderId(nextFolder);
            if (nextBucket !== prev.bucket) setSupabaseBucket(nextBucket);
            prevExternalCloudRef.current = {
                url: nextUrl,
                provider: nextProv,
                pub: nextPub,
                adm: nextAdm,
                folderId: nextFolder,
                bucket: nextBucket,
            };
        }
    }, [config.googleScriptUrl, config.backendProvider, config.cloudPublicKey, config.cloudAdminKey, config.driveFolderId, config.supabaseBucket]);
    const cleanDriveFolderId = extractDriveFolderId(driveFolderId);
    const [showScriptHelper, setShowScriptHelper] = useState(false);
    const [copiedScript, setCopiedScript] = useState(false);
    const [isTestingCloud, setIsTestingCloud] = useState(false);
    const [cloudTestResult, setCloudTestResult] = useState<{ ok: boolean; message: string } | null>(null);
    const [manualZoom, setManualZoom] = useState(1);
    const [printPaperSize, setPrintPaperSize] = useState<'A4' | 'F4'>('A4');
    const [printScaleMode, setPrintScaleMode] = useState<'auto' | 'fit_1_page' | '95' | '90' | '85' | '80' | '75'>('fit_1_page');
    const [mobileTab, setMobileTab] = useState<'config' | 'preview'>('config');

    const e2eePsbActive = Boolean(
        settings.e2eeConfig?.enabled &&
        settings.e2eeConfig?.modules?.psb &&
        settings.e2eeConfig?.publicKeySpki &&
        settings.e2eeConfig?.keyId
    );
    const [activeKeyFingerprint, setActiveKeyFingerprint] = useState<string>(
        normalizePublicKeyFingerprint(settings.e2eeConfig?.publicKeyFingerprint)
    );

    useEffect(() => {
        let cancelled = false;
        if (!e2eePsbActive || !settings.e2eeConfig?.publicKeySpki) {
            setActiveKeyFingerprint('');
            return;
        }
        computePublicKeyFingerprint(settings.e2eeConfig.publicKeySpki)
            .then((fp) => {
                if (cancelled) return;
                setActiveKeyFingerprint(fp);
                setLocalConfig((prev) =>
                    prev.pinnedE2eeFingerprint ? prev : { ...prev, pinnedE2eeFingerprint: fp }
                );
            })
            .catch(() => {
                if (!cancelled) setActiveKeyFingerprint('');
            });
        return () => {
            cancelled = true;
        };
    }, [e2eePsbActive, settings.e2eeConfig?.publicKeySpki]);

    const pinnedFingerprintNorm = normalizePublicKeyFingerprint(localConfig.pinnedE2eeFingerprint);
    const effectivePinnedFingerprint = pinnedFingerprintNorm || activeKeyFingerprint;
    const isPinnedFingerprintMismatched = Boolean(
        e2eePsbActive && activeKeyFingerprint && pinnedFingerprintNorm && pinnedFingerprintNorm !== activeKeyFingerprint
    );

    const handleRefreshFingerprintPin = () => {
        if (!activeKeyFingerprint) {
            showToast('Kunci publik E2EE PSB belum tersedia atau Web Crypto tidak aktif.', 'error');
            return;
        }
        setLocalConfig((prev) => ({
            ...prev,
            pinnedE2eeFingerprint: activeKeyFingerprint,
        }));
        showToast('Pin fingerprint E2EE diperbarui. Simpan konfigurasi dan unduh ulang formulir HTML.', 'success');
    };

    const styles: {id: PsbDesignStyle, label: string}[] = [
        { id: 'classic', label: 'Klasik Tradisional' },
        { id: 'modern', label: 'Modern Tech' },
        { id: 'bold', label: 'Bold & Clean' },
        { id: 'dark', label: 'Premium Dark' },
        { id: 'ceria', label: 'Ceria (TPQ/TK)' }
    ];

    // Shared standard field definitions and hints
    const DEFAULT_FIELD_HINTS = PSB_DEFAULT_FIELD_HINTS;
    const fieldGroups = PSB_STANDARD_FIELD_GROUPS;

    const toggleField = (key: string) => {
        const currentActive = localConfig.activeFields;
        const currentRequired = localConfig.requiredStandardFields || [];
        
        let nextActive: string[];
        let nextRequired: string[];

        if (currentActive.includes(key)) {
            // Remove
            nextActive = currentActive.filter(k => k !== key);
            nextRequired = currentRequired.filter(k => k !== key);
        } else {
            // Add (Default to required for UX consistency, can be unchecked)
            nextActive = [...currentActive, key];
            nextRequired = [...currentRequired, key];
        }
        
        setLocalConfig({ 
            ...localConfig, 
            activeFields: nextActive,
            requiredStandardFields: nextRequired 
        });
    };

    const toggleRequired = (key: string) => {
        const current = localConfig.requiredStandardFields || [];
        const next = current.includes(key) ? current.filter(k => k !== key) : [...current, key];
        setLocalConfig({ ...localConfig, requiredStandardFields: next });
    };

    const addDocument = () => {
        if (!newDoc.trim()) return;
        setLocalConfig({ ...localConfig, requiredDocuments: [...localConfig.requiredDocuments, newDoc.trim()] });
        setNewDoc('');
    };

    const removeDocument = (index: number) => {
        const updated = localConfig.requiredDocuments.filter((_, i) => i !== index);
        setLocalConfig({ ...localConfig, requiredDocuments: updated });
    };

    const providerMeta = useMemo(() => getPsbCloudProviderMeta(backendProvider), [backendProvider]);

    const cloudSetupScriptCode = useMemo(() => {
        switch (backendProvider) {
            case 'cloudflare_d1':
                return PSB_CLOUDFLARE_D1_WORKER_SCRIPT;
            case 'cloudflare_r2':
                return PSB_CLOUDFLARE_R2_WORKER_SCRIPT;
            case 'supabase':
                return PSB_SUPABASE_SQL_SETUP;
            case 'gas':
            default:
                return buildPsbGasScriptV31(cleanDriveFolderId, cloudPublicKey.trim(), cloudAdminKey.trim());
        }
    }, [backendProvider, cleanDriveFolderId, cloudPublicKey, cloudAdminKey]);

    const validateCloudFields = (): boolean => {
        if (submissionMethod === 'whatsapp') return true;
        if (!isPsbCloudEndpointValid(googleScriptUrl, backendProvider)) {
            showToast(
                backendProvider === 'gas'
                    ? 'URL Google Apps Script belum valid. Gunakan link deployment yang berakhiran /exec.'
                    : 'URL Endpoint Cloud belum valid. Pastikan diawali https://',
                'error'
            );
            return false;
        }
        if (backendProvider === 'supabase') {
            if (!cloudApiKey.trim()) {
                showToast('Supabase Anon / Publishable Key wajib diisi untuk mode Supabase.', 'error');
                return false;
            }
            if (isSupabaseSecretKey(cloudApiKey)) {
                showToast('Dilarang memakai sb_secret_ key di aplikasi/formulir! Gunakan Anon / Publishable Key.', 'error');
                return false;
            }
        }
        if (usesDualKeyProvider(backendProvider)) {
            const cleanPub = cloudPublicKey.trim();
            const cleanAdm = cloudAdminKey.trim();
            const pubLabel = backendProvider === 'gas' ? 'PUBLIC_KEY' : 'PUBLIC_WRITE_KEY';
            if (!cleanPub) {
                showToast(`Kunci Kirim Publik (${pubLabel}) wajib diisi sebelum menyimpan atau menerbitkan formulir ${providerMeta.name}.`, 'error');
                return false;
            }
            if (cleanAdm.length < 32) {
                showToast('Kunci Admin (ADMIN_KEY) minimal 32 karakter acak.', 'error');
                return false;
            }
            if (cleanAdm === cleanPub) {
                showToast(`ADMIN_KEY tidak boleh sama dengan ${pubLabel}.`, 'error');
                return false;
            }
        }
        return true;
    };

    const resolvedAdminWa = useMemo(
        () => formatPsbWaNumber(localConfig.nomorHpAdmin, settings.telepon),
        [localConfig.nomorHpAdmin, settings.telepon]
    );

    // Save Logic wrapper to include new fields
    const handleFinalSave = async () => {
        if (!validateCloudFields()) return;
        if ((submissionMethod === 'whatsapp' || submissionMethod === 'hybrid') && !resolvedAdminWa) {
            showToast('Nomor WhatsApp Admin PSB wajib diisi (minimal 9 digit) untuk metode WhatsApp / Hybrid.', 'error');
            return;
        }
        const draftConfig: PsbConfig = {
            ...localConfig,
            nomorHpAdmin: (localConfig.nomorHpAdmin || '').trim(),
            registrationDeadline: (localConfig.registrationDeadline || '').trim(),
            registrationDeadlineTime: (localConfig.registrationDeadline || '').trim()
                ? (localConfig.registrationDeadlineTime || '').trim()
                : '',
            submissionMethod: normalizeSubmissionMethod(submissionMethod),
            backendProvider,
            googleScriptUrl: googleScriptUrl.trim(),
            cloudApiKey: cloudApiKey.trim(),
            cloudPublicKey: cloudPublicKey.trim(),
            cloudAdminKey: cloudAdminKey.trim(),
            driveFolderId: cleanDriveFolderId,
            supabaseBucket: supabaseBucket.trim() || 'psb-berkas',
            pinnedE2eeFingerprint: e2eePsbActive
                ? effectivePinnedFingerprint
                : localConfig.pinnedE2eeFingerprint,
        };
        const parsedTemplateBiaya =
            biayaPendaftaranInput.trim() === ''
                ? null
                : Number.isFinite(Number(biayaPendaftaranInput)) && Number(biayaPendaftaranInput) >= 0
                  ? Math.round(Number(biayaPendaftaranInput))
                  : undefined;
        const configToSave: PsbConfig = {
            ...draftConfig,
            templates: syncActivePsbTemplateInConfig(draftConfig, activeTemplateId, parsedTemplateBiaya),
        };
        clearPsbGasProbeCache(googleScriptUrl.trim() || undefined);
        clearPsbWorkerProbeCache(googleScriptUrl.trim() || undefined);
        clearPsbSupabaseProbeCache(googleScriptUrl.trim() || undefined);
        try {
            await onSave(configToSave);
            setLocalConfig(configToSave);
            if (!activeTemplateId && biayaPendaftaranInput.trim() !== '') {
                showToast('Biaya pendaftaran template belum tersimpan karena belum ada template aktif. Klik "Simpan Template" untuk menyimpannya.', 'info');
            }
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan konfigurasi formulir PSB.', 'error');
        }
    };

    const handleSaveTemplate = async () => {
        if (!templateName.trim()) {
            showToast('Nama formulir/template tidak boleh kosong.', 'error');
            return;
        }
        if (!validateCloudFields()) return;
        if ((submissionMethod === 'whatsapp' || submissionMethod === 'hybrid') && !resolvedAdminWa) {
            showToast('Nomor WhatsApp Admin PSB wajib diisi (minimal 9 digit) untuk metode WhatsApp / Hybrid.', 'error');
            return;
        }

        const isNew = !activeTemplateId;
        const cleanDeadline = (localConfig.registrationDeadline || '').trim();
        const cleanDeadlineTime = cleanDeadline ? (localConfig.registrationDeadlineTime || '').trim() : '';
        const cleanWa = (localConfig.nomorHpAdmin || '').trim();
        const newTemplate: PsbFormTemplate = {
            id: activeTemplateId || 'tpl_' + Date.now(),
            name: templateName.trim(),
            tahunAjaranAktif: localConfig.tahunAjaranAktif,
            gelombang: parsePsbGelombangNumber(localConfig.activeGelombang, 1),
            targetJenjangId: localConfig.targetJenjangId,
            designStyle: localConfig.designStyle,
            activeFields: localConfig.activeFields,
            requiredStandardFields: localConfig.requiredStandardFields, // Save required state
            requiredDocuments: localConfig.requiredDocuments,
            customFields: localConfig.customFields || [],
            submissionMethod: normalizeSubmissionMethod(submissionMethod),
            backendProvider,
            googleScriptUrl: googleScriptUrl.trim(),
            cloudApiKey: cloudApiKey.trim(),
            cloudPublicKey: cloudPublicKey.trim(),
            cloudAdminKey: cloudAdminKey.trim(),
            driveFolderId: cleanDriveFolderId,
            supabaseBucket: supabaseBucket.trim() || 'psb-berkas',
            pinnedE2eeFingerprint: e2eePsbActive
                ? effectivePinnedFingerprint
                : localConfig.pinnedE2eeFingerprint,
            fieldHints: localConfig.fieldHints ? { ...localConfig.fieldHints } : {},
            registrationDeadline: cleanDeadline,
            registrationDeadlineTime: cleanDeadlineTime,
            nomorHpAdmin: cleanWa,
            ...(biayaPendaftaranInput.trim() !== '' && Number.isFinite(Number(biayaPendaftaranInput)) && Number(biayaPendaftaranInput) >= 0
                ? { biayaPendaftaran: Math.round(Number(biayaPendaftaranInput)) }
                : {}),
        };

        let updatedTemplates;
        if (isNew) {
            updatedTemplates = [...(localConfig.templates || []), newTemplate];
        } else {
            updatedTemplates = (localConfig.templates || []).map(t => t.id === activeTemplateId ? newTemplate : t);
        }

        const newConfig = {
            ...localConfig,
            nomorHpAdmin: cleanWa,
            registrationDeadline: cleanDeadline,
            registrationDeadlineTime: cleanDeadlineTime,
            pinnedE2eeFingerprint: e2eePsbActive ? effectivePinnedFingerprint : localConfig.pinnedE2eeFingerprint,
            templates: updatedTemplates,
        };
        clearPsbGasProbeCache(googleScriptUrl.trim() || undefined);
        clearPsbWorkerProbeCache(googleScriptUrl.trim() || undefined);
        clearPsbSupabaseProbeCache(googleScriptUrl.trim() || undefined);
        try {
            await onSave(newConfig);
            setLocalConfig(newConfig);
            if (isNew) {
                setActiveTemplateId(newTemplate.id);
            }
            showToast(isNew ? 'Template baru disimpan.' : 'Perubahan template disimpan.', 'success');
        } catch (err: any) {
            showToast(err?.message || 'Gagal menyimpan template formulir PSB.', 'error');
        }
    };

    const handleLoadTemplate = (templateId: string) => {
        const tpl = localConfig.templates?.find(t => t.id === templateId);
        if (tpl) {
            showConfirmation('Muat Formulir?', `Konfigurasi saat ini akan ditimpa dengan data dari "${tpl.name}".`, () => {
                setLocalConfig(prev => applyPsbTemplateToConfig(prev, tpl));
                const nextProv = tpl.backendProvider || localConfig.backendProvider || 'gas';
                const nextPub =
                    (tpl.cloudPublicKey || '').trim() ||
                    (localConfig.cloudPublicKey || '').trim() ||
                    (usesDualKeyProvider(nextProv) ? generatePsbPublicKey() : '');
                const rawAdm =
                    (tpl.cloudAdminKey || '').trim() ||
                    (localConfig.cloudAdminKey || '').trim();
                const nextAdm = (rawAdm && rawAdm !== nextPub)
                    ? rawAdm
                    : (usesDualKeyProvider(nextProv) ? generatePsbAdminKey(nextPub) : '');
                setSubmissionMethod(normalizeSubmissionMethod(tpl.submissionMethod));
                setBackendProvider(nextProv);
                setGoogleScriptUrl(tpl.googleScriptUrl || '');
                setCloudApiKey(tpl.cloudApiKey ?? localConfig.cloudApiKey ?? '');
                setCloudPublicKey(nextPub);
                setCloudAdminKey(nextAdm);
                setDriveFolderId(tpl.driveFolderId || localConfig.driveFolderId || '');
                setSupabaseBucket(tpl.supabaseBucket || localConfig.supabaseBucket || 'psb-berkas');
                setCloudTestResult(null);

                setTemplateName(tpl.name);
                setActiveTemplateId(tpl.id);
                setBiayaPendaftaranInput(
                    typeof tpl.biayaPendaftaran === 'number' && Number.isFinite(tpl.biayaPendaftaran) && tpl.biayaPendaftaran >= 0
                        ? String(tpl.biayaPendaftaran)
                        : ''
                );
                showToast(`Formulir "${tpl.name}" dimuat.`, 'success');
            }, { confirmColor: 'blue', confirmText: 'Ya, Muat' });
        }
    };

    const handleDeleteTemplate = (templateId: string) => {
        const tplName = localConfig.templates?.find(t => t.id === templateId)?.name;
        showConfirmation('Hapus Formulir?', `Hapus arsip "${tplName}"?`, async () => {
            const updatedTemplates = (localConfig.templates || []).filter(t => t.id !== templateId);
            const newConfig = { ...localConfig, templates: updatedTemplates };
            try {
                await onSave(newConfig);
                setLocalConfig(newConfig);
                if (activeTemplateId === templateId) {
                    setActiveTemplateId(null);
                    setTemplateName('');
                    setBiayaPendaftaranInput('');
                }
            } catch (err: any) {
                showToast(err?.message || 'Gagal menghapus template formulir PSB.', 'error');
            }
        }, { confirmColor: 'red' });
    };

    const handleResetSelection = () => {
        setActiveTemplateId(null);
        setTemplateName('');
        setBiayaPendaftaranInput('');
        setLocalConfig(prev => ({ ...prev, registrationDeadline: '', registrationDeadlineTime: '' }));
        showToast('Mode formulir baru. Deadline direset agar tidak terbawa dari formulir sebelumnya.', 'info');
    };

    const handleTestCloudConnection = async () => {
        setIsTestingCloud(true);
        setCloudTestResult(null);
        try {
            const res = await testPsbCloudConnection({
                endpointUrl: googleScriptUrl,
                backendProvider,
                apiKey: cloudApiKey,
                publicKey: cloudPublicKey,
                adminKey: cloudAdminKey,
            });
            setCloudTestResult({ ok: true, message: res.message });
        } catch (err: any) {
            setCloudTestResult({ ok: false, message: err?.message || 'Gagal menguji koneksi server Cloud.' });
        } finally {
            setIsTestingCloud(false);
        }
    };

    const handleCopyCloudScript = async () => {
        const text = cloudSetupScriptCode.trim();
        let ok = false;
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                await navigator.clipboard.writeText(text);
                ok = true;
            }
        } catch {
            ok = false;
        }
        if (!ok) {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand('copy');
                ta.remove();
            } catch {
                ok = false;
            }
        }
        if (!ok) {
            showToast('Gagal menyalin skrip otomatis. Silakan blok dan salin manual.', 'error');
            return;
        }
        setCopiedScript(true);
        showToast(
            backendProvider === 'gas'
                ? 'Script GAS disalin! Deploy via Kelola deployment > Edit > Version: New version, lalu terbitkan ulang formulir.'
                : `Kode ${providerMeta.name} berhasil disalin ke clipboard!`,
            'success'
        );
        setTimeout(() => setCopiedScript(false), 2500);
    };

    const generateHtml = (
        isForPreview = false,
        printOptions?: {
            paperSize?: 'A4' | 'F4';
            scaleMode?: 'auto' | 'fit_1_page' | '95' | '90' | '85' | '80' | '75';
            fitScale?: number;
            naturalWidthPx?: number;
            hostStylesHtml?: string;
        }
    ) => {
        const standaloneStyles = getStandaloneDocumentStylesSync();
        const style = localConfig.designStyle || 'classic';
        const targetJenjang = settings.jenjang.find((j) => j.id === localConfig.targetJenjangId);
        const jenjangName = targetJenjang ? targetJenjang.nama : 'Umum';
        const rawBaseSheetName = templateName ? templateName : `Pendaftar ${jenjangName}`;
        const activePsbYear = localConfig.tahunAjaranAktif || settings.psbConfig?.tahunAjaranAktif || '';
        const targetSheetName = buildPsbYearScopedSheetName(rawBaseSheetName, activePsbYear);
        
        // Helper to generate inputs based on theme
        const renderInput = (label: string, name: string, type: string = 'text', placeholder: string = '', required: boolean = false, hint: string = '') => {
            const safeLabel = escapePsbHtml(label);
            const safeHint = escapePsbHtml(hint);
            const commonPrint = `border-none border-b border-gray-400 bg-transparent rounded-none px-0`;
            const reqStar = required ? '<span class="text-red-500">*</span>' : '';
            const reqAttr = required ? 'required' : '';
            const hintHtml = safeHint ? `<p class="text-[11px] text-gray-500 mb-1.5 italic font-normal print:text-gray-600 print:text-[10px] leading-snug">${safeHint}</p>` : '';
            const isPhone = isPhoneFieldKey(name) || type === 'tel';
            const isDate = !isPhone && type === 'date';
            const actualType = isPhone ? 'tel' : type;
            const phoneAttrs = isPhone
                ? `inputmode="numeric" pattern="^08[0-9]{7,13}$" title="Wajib angka saja diawali 08 tanpa spasi (Contoh: 081234567890)" oninput="this.value = window.sanitizePhoneInput ? window.sanitizePhoneInput(this.value) : this.value"`
                : isDate
                ? `data-psb-date="true" title="Format tanggal: dd/mm/yyyy (Hari/Bulan/Tahun)"`
                : '';
            const actualPlaceholder = escapePsbHtml(
                placeholder || (isPhone ? 'Contoh: 081234567890 (Tanpa spasi/strip)' : isDate ? 'dd/mm/yyyy' : '')
            );

            // Handling file input logic
            if (type === 'file') {
                if (submissionMethod === 'whatsapp') {
                    // Plain WA method: Cannot send files easily
                    return `
                    <div class="mb-4 break-inside-avoid">
                        <label class="block text-gray-600 text-sm font-bold mb-0.5 print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">${safeLabel} ${reqStar}</label>
                        ${hintHtml}
                        <div class="p-3 bg-blue-50 border border-blue-100 rounded text-xs text-blue-800 print:hidden">
                            <i class="bi bi-info-circle-fill"></i> Lampirkan file ini secara manual di chat WhatsApp setelah klik Kirim.
                        </div>
                        <div class="hidden print:block p-2 border border-dashed border-gray-400 rounded text-xs text-black mt-1">
                            [ &nbsp;&nbsp; ] Lampirkan Berkas Fisik / Dokumen: <strong>${safeLabel}</strong>
                        </div>
                    </div>`;
                } else {
                    // Google Sheet OR Hybrid mode: Use real file input for Drive upload
                    return `
                    <div class="mb-4 break-inside-avoid">
                        <label class="block text-gray-600 text-sm font-bold mb-0.5 print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">${safeLabel} ${reqStar}</label>
                        ${hintHtml}
                        <input type="file" name="${name}" accept="image/*,application/pdf" ${reqAttr} class="w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 transition print:hidden" />
                        <p class="text-[10px] text-gray-400 mt-1 print:hidden">Maks 5MB. PDF atau Foto.</p>
                        <div class="hidden print:block p-2 border border-dashed border-gray-400 rounded text-xs text-black mt-1">
                            [ &nbsp;&nbsp; ] Lampirkan Berkas Fisik / Dokumen: <strong>${safeLabel}</strong>
                        </div>
                    </div>`;
                }
            }

            // Standard Inputs
             if (style === 'classic') {
                return `
                <div class="mb-5 break-inside-avoid">
                    <label class="block text-[#1B4D3E] text-sm font-bold mb-0.5 print:text-black font-serif">${safeLabel} ${reqStar}</label>
                    ${hintHtml}
                    <input type="${actualType}" name="${name}" ${reqAttr} ${phoneAttrs} class="w-full border-b-2 border-gray-300 focus:border-[#1B4D3E] outline-none py-2 bg-transparent transition font-serif placeholder-gray-400 print:${commonPrint} print:border-black" placeholder="${actualPlaceholder}">
                </div>`;
            } else if (style === 'modern') {
                return `
                <div class="mb-4 break-inside-avoid">
                    <label class="text-xs font-bold text-gray-500 uppercase tracking-wide block mb-0.5 print:text-black">${safeLabel} ${reqStar}</label>
                    ${hintHtml}
                    <input type="${actualType}" name="${name}" ${reqAttr} ${phoneAttrs} class="w-full bg-gray-50 border border-gray-200 rounded-lg px-4 py-2.5 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition outline-none placeholder-gray-400 print:${commonPrint} print:text-black" placeholder="${actualPlaceholder}">
                </div>`;
            } else if (style === 'bold') {
                return `
                <div class="mb-4 border-b border-gray-100 pb-2 break-inside-avoid">
                    <label class="font-bold text-gray-700 block mb-0.5 print:text-black">${safeLabel} ${reqStar}</label>
                    ${hintHtml}
                    <input type="${actualType}" name="${name}" ${reqAttr} ${phoneAttrs} class="w-full bg-gray-50 border-0 border-b-2 border-gray-300 focus:border-red-600 focus:bg-white px-2 py-2 transition outline-none placeholder-gray-400 print:${commonPrint} print:text-black" placeholder="${actualPlaceholder}">
                </div>`;
            } else if (style === 'dark') {
                return `
                <div class="mb-6 group break-inside-avoid">
                    <label class="block text-xs text-amber-500 uppercase tracking-widest mb-0.5 group-focus-within:text-white transition print:text-black">${safeLabel} ${reqStar}</label>
                    ${safeHint ? `<p class="text-[11px] text-slate-400 mb-1.5 italic font-normal print:text-gray-600 print:text-[10px] leading-snug">${safeHint}</p>` : ''}
                    <input type="${actualType}" name="${name}" ${reqAttr} ${phoneAttrs} class="w-full bg-slate-800 border-b border-slate-600 focus:border-amber-500 px-0 py-3 text-white outline-none transition placeholder-slate-600 print:bg-white print:text-black print:border-gray-400" placeholder="${actualPlaceholder}">
                </div>`;
            } else { // ceria
                 return `
                 <div class="mb-4 break-inside-avoid">
                    <label class="block text-gray-500 text-xs font-bold uppercase mb-0.5 ml-1 print:text-black">${safeLabel} ${reqStar}</label>
                    ${hintHtml}
                    <input type="${actualType}" name="${name}" ${reqAttr} ${phoneAttrs} class="w-full bg-orange-50 border-none rounded-xl px-4 py-3 focus:ring-2 focus:ring-orange-300 outline-none font-bold text-gray-700 placeholder-gray-400 print:bg-white print:border-b print:border-gray-400 print:rounded-none print:text-black" placeholder="${actualPlaceholder}">
                 </div>`;
            }
        };

        const activeFieldsHtml = fieldGroups.flatMap(group => {
            const groupFields = group.fields.filter(f => localConfig.activeFields.includes(f.key));
            if (groupFields.length === 0) return [];
            
            const safeGroupTitle = escapePsbHtml(group.title);
            let header = '';
            if (style === 'classic') header = `<h3 class="bg-[#1B4D3E] text-[#D4AF37] px-6 py-2 font-bold uppercase text-sm mb-6 inline-block rounded-r-full break-after-avoid print:bg-gray-100 print:text-black print:border print:border-black print:shadow-none font-serif tracking-widest shadow-sm">${safeGroupTitle}</h3>`;
            else if (style === 'modern') header = `<h3 class="text-blue-600 font-bold text-lg mb-4 flex items-center gap-2 border-b pb-1 break-after-avoid print:text-black print:border-black"><span class="bg-blue-100 p-1.5 rounded text-sm print:hidden"><i class="bi bi-caret-right-fill"></i></span> ${safeGroupTitle}</h3>`;
            else if (style === 'bold') header = `<h3 class="text-xl font-bold text-gray-800 border-l-4 border-red-700 pl-3 mb-4 break-after-avoid print:text-black print:border-black">${safeGroupTitle}</h3>`;
            else if (style === 'dark') header = `<h3 class="text-white font-serif text-xl border-b border-slate-700 pb-2 mb-4 print:text-black print:border-gray-700 break-after-avoid">${safeGroupTitle}</h3>`;
            else if (style === 'ceria') header = `<div class="flex items-center gap-3 mb-4 break-after-avoid"><div class="w-8 h-8 bg-orange-100 rounded-full flex items-center justify-center text-orange-500 text-lg print:hidden"><i class="bi bi-star-fill"></i></div><h3 class="font-bold text-gray-700 text-lg print:text-black">${safeGroupTitle}</h3></div>`;

            const fieldsHtml = groupFields.map(f => {
                const isRequired = (localConfig.requiredStandardFields || []).includes(f.key);
                const hint = (localConfig.fieldHints && localConfig.fieldHints[f.key] !== undefined)
                    ? localConfig.fieldHints[f.key]
                    : (DEFAULT_FIELD_HINTS[f.key] || '');
                const hintHtml = hint ? `<p class="text-[11px] text-gray-500 mb-1.5 italic font-normal print:text-gray-600 print:text-[10px] leading-snug">${escapePsbHtml(hint)}</p>` : '';
                
                if (f.key === 'jenisKelamin') {
                     // Simple radio logic
                     return `
                     <div class="mb-4 break-inside-avoid">
                        <label class="block text-sm font-bold mb-0.5 print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">Jenis Kelamin ${isRequired ? '<span class="text-red-500">*</span>' : ''}</label>
                        ${hintHtml}
                        <div class="flex gap-4 mt-1 ${style === 'classic' ? 'font-serif' : ''}">
                            <label class="flex items-center gap-2 cursor-pointer"><input type="radio" name="jenisKelamin" value="Laki-laki" ${isRequired ? 'required' : ''}> Laki-laki</label>
                            <label class="flex items-center gap-2 cursor-pointer"><input type="radio" name="jenisKelamin" value="Perempuan" ${isRequired ? 'required' : ''}> Perempuan</label>
                        </div>
                     </div>`;
                }

                if (f.type === 'select' || (f.options && f.options.length > 0)) {
                    const opts = f.options || [];
                    const safeStdLabel = escapePsbHtml(f.label);
                    const optionsHtml = opts.map(opt => {
                        const safeOpt = escapePsbHtml(opt);
                        return `<option value="${safeOpt}">${safeOpt}</option>`;
                    }).join('');
                    return `
                    <div class="mb-4 break-inside-avoid">
                        <label class="block text-sm font-bold mb-0.5 print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">${safeStdLabel} ${isRequired ? '<span class="text-red-500">*</span>' : ''}</label>
                        ${hintHtml}
                        <select name="${f.key}" ${isRequired ? 'required' : ''} class="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 outline-none print:bg-transparent print:border-black ${style === 'classic' ? 'bg-transparent border-b-2 rounded-none border-gray-300 focus:border-[#1B4D3E] font-serif' : ''}">
                            <option value="">-- Pilih ${safeStdLabel} --</option>
                            ${optionsHtml}
                        </select>
                    </div>`;
                }

                if (f.type === 'markdown' || f.key === 'catatan') {
                    const safeStdLabel = escapePsbHtml(f.label);
                    return `
                    <div class="mb-4 break-inside-avoid md:col-span-2">
                        <div class="flex items-center justify-between mb-0.5">
                            <label class="block text-sm font-bold print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">${safeStdLabel} ${isRequired ? '<span class="text-red-500">*</span>' : ''}</label>
                            <span class="text-[11px] text-teal-700 bg-teal-50 px-2 py-0.5 rounded font-mono border border-teal-200 print:hidden"><i class="bi bi-markdown mr-1"></i>Markdown</span>
                        </div>
                        ${hintHtml}
                        <div class="border border-gray-300 rounded-lg overflow-hidden bg-white shadow-2xs print:shadow-none print:border-black">
                            <div class="flex items-center gap-1.5 p-1.5 bg-gray-100 border-b border-gray-200 text-xs no-print">
                                <button type="button" onclick="insertMd('field_${f.key}', '**', '**')" class="px-2 py-0.5 font-bold bg-white border rounded hover:bg-gray-50" title="Tebal">B</button>
                                <button type="button" onclick="insertMd('field_${f.key}', '*', '*')" class="px-2 py-0.5 italic bg-white border rounded hover:bg-gray-50" title="Miring">I</button>
                                <button type="button" onclick="insertMd('field_${f.key}', '### ')" class="px-2 py-0.5 font-semibold bg-white border rounded hover:bg-gray-50" title="Judul">H3</button>
                                <button type="button" onclick="insertMd('field_${f.key}', '- ')" class="px-2 py-0.5 bg-white border rounded hover:bg-gray-50" title="Poin Bullets">• Poin</button>
                                <button type="button" onclick="insertMd('field_${f.key}', '1. ')" class="px-2 py-0.5 bg-white border rounded hover:bg-gray-50" title="Daftar Angka">1. Angka</button>
                                <button type="button" onclick="insertMd('field_${f.key}', '- [ ] ')" class="px-2 py-0.5 bg-white border rounded hover:bg-gray-50" title="Checklist">☑ Checklist</button>
                                <button type="button" onclick="insertMd('field_${f.key}', '> ')" class="px-2 py-0.5 bg-white border rounded hover:bg-gray-50" title="Kutipan">&quot; Kutipan</button>
                            </div>
                            <textarea id="field_${f.key}" name="${f.key}" rows="3" ${isRequired ? 'required' : ''} class="w-full p-2.5 text-sm outline-none resize-y" placeholder="Catatan santri atau harapan wali murid... (Mendukung format markdown)"></textarea>
                        </div>
                    </div>`;
                }

                const inputType = f.type === 'date' || f.key.toLowerCase().includes('tanggal') 
                    ? 'date' 
                    : (f.type as any) === 'tel' || isPhoneFieldKey(f.key)
                    ? 'tel'
                    : f.type === 'number' || ['anakKe', 'jumlahSaudara', 'tinggiBadan', 'beratBadan', 'tahunLulusSebelumnya', 'targetJuz'].includes(f.key)
                    ? 'number'
                    : 'text';

                return renderInput(f.label, f.key, inputType, '', isRequired, hint);
            }).join('');

            return [`<section class="mb-8 break-inside-avoid">${header}<div class="grid grid-cols-1 md:grid-cols-2 gap-6 px-2">${fieldsHtml}</div></section>`];
        }).join('');

        const customFieldsHtml = localConfig.customFields?.map(field => {
            const hint = field.hint || '';
            const safeCustomLabel = escapePsbHtml(field.label);
            const hintHtml = hint ? `<p class="text-[11px] text-gray-500 mb-1.5 italic font-normal print:text-gray-600 print:text-[10px] leading-snug">${escapePsbHtml(hint)}</p>` : '';
            if (field.type === 'section') return `<h4 class="font-bold text-lg mt-6 mb-3 border-b-2 border-gray-300 pb-1 break-after-avoid print:text-black print:border-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif uppercase border-[#1B4D3E]/30' : ''}">${safeCustomLabel}</h4>`;
            if (field.type === 'statement') return `<div class="mb-4 text-sm text-justify leading-relaxed print:text-black ${style === 'classic' ? 'font-serif' : ''}">${safeCustomLabel}</div>`;
            if (field.type === 'text') return renderInput(field.label, `custom_${field.id}`, 'text', '', field.required, hint);
            if (field.type === 'file') return renderInput(field.label, `custom_${field.id}`, 'file', '', field.required, hint);
            if (field.type === 'date') return renderInput(field.label, `custom_${field.id}`, 'date', '', field.required, hint);
            if (field.type === 'number') return renderInput(field.label, `custom_${field.id}`, 'number', '', field.required, hint);
            
            if (field.type === 'select') {
                const opts = field.options?.map(o => o.trim()).filter(Boolean) || [];
                const optionsHtml = opts.map(opt => {
                    const safeOpt = escapePsbHtml(opt);
                    return `<option value="${safeOpt}">${safeOpt}</option>`;
                }).join('');
                return `
                <div class="mb-4 break-inside-avoid">
                    <label class="block text-gray-600 text-sm font-bold mb-0.5 print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">${safeCustomLabel} ${field.required ? '<span class="text-red-500">*</span>' : ''}</label>
                    ${hintHtml}
                    <select name="custom_${field.id}" ${field.required ? 'required' : ''} class="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 outline-none print:border-black ${style === 'classic' ? 'bg-transparent border-b-2 rounded-none border-gray-300 focus:border-[#1B4D3E] font-serif' : ''}">
                        <option value="">-- Pilih ${safeCustomLabel} --</option>
                        ${optionsHtml}
                    </select>
                </div>`;
            }

            if (field.type === 'markdown') {
                return `
                <div class="mb-4 break-inside-avoid">
                    <div class="flex items-center justify-between mb-0.5">
                        <label class="block text-gray-600 text-sm font-bold print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">${safeCustomLabel} ${field.required ? '<span class="text-red-500">*</span>' : ''}</label>
                        <span class="text-[11px] text-teal-700 bg-teal-50 px-2 py-0.5 rounded font-mono border border-teal-200 print:hidden"><i class="bi bi-markdown mr-1"></i>Markdown</span>
                    </div>
                    ${hintHtml}
                    <div class="border border-gray-300 rounded-lg overflow-hidden bg-white shadow-2xs print:shadow-none print:border-black">
                        <div class="flex items-center gap-1.5 p-1.5 bg-gray-100 border-b border-gray-200 text-xs no-print">
                            <button type="button" onclick="insertMd('custom_${field.id}', '**', '**')" class="px-2 py-0.5 font-bold bg-white border rounded hover:bg-gray-50" title="Tebal">B</button>
                            <button type="button" onclick="insertMd('custom_${field.id}', '*', '*')" class="px-2 py-0.5 italic bg-white border rounded hover:bg-gray-50" title="Miring">I</button>
                            <button type="button" onclick="insertMd('custom_${field.id}', '### ')" class="px-2 py-0.5 font-semibold bg-white border rounded hover:bg-gray-50" title="Judul">H3</button>
                            <button type="button" onclick="insertMd('custom_${field.id}', '- ')" class="px-2 py-0.5 bg-white border rounded hover:bg-gray-50" title="Poin Bullets">• Poin</button>
                            <button type="button" onclick="insertMd('custom_${field.id}', '1. ')" class="px-2 py-0.5 bg-white border rounded hover:bg-gray-50" title="Daftar Angka">1. Angka</button>
                            <button type="button" onclick="insertMd('custom_${field.id}', '- [ ] ')" class="px-2 py-0.5 bg-white border rounded hover:bg-gray-50" title="Checklist">☑ Checklist</button>
                            <button type="button" onclick="insertMd('custom_${field.id}', '> ')" class="px-2 py-0.5 bg-white border rounded hover:bg-gray-50" title="Kutipan">&quot; Kutipan</button>
                        </div>
                        <textarea id="custom_${field.id}" name="custom_${field.id}" rows="3" ${field.required ? 'required' : ''} class="w-full p-2.5 text-sm outline-none resize-y" placeholder="Catatan terformat markdown..."></textarea>
                    </div>
                </div>`;
            }

            if (field.type === 'paragraph') return `<div class="mb-4 break-inside-avoid"><label class="block text-gray-600 text-sm font-bold mb-0.5 print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">${safeCustomLabel} ${field.required ? '<span class="text-red-500">*</span>' : ''}</label>${hintHtml}<textarea name="custom_${field.id}" rows="3" ${field.required ? 'required' : ''} class="w-full bg-gray-50 border border-gray-300 rounded-lg p-2.5 outline-none print:bg-white print:border-black ${style === 'classic' ? 'bg-transparent border-b-2 rounded-none border-gray-300 focus:border-[#1B4D3E] font-serif' : ''}"></textarea></div>`;
            if (field.type === 'radio' || field.type === 'checkbox') {
                const opts = field.options?.map(o => o.trim()).filter(Boolean) || [];
                const optionsHtml = opts.map(opt => {
                    const safeOpt = escapePsbHtml(opt);
                    return `<label class="flex items-center gap-2 cursor-pointer p-1"><input type="${field.type}" name="custom_${field.id}${field.type==='checkbox'?'[]':''}" value="${safeOpt}" class="w-4 h-4 text-teal-600" ${field.required && field.type === 'radio' ? 'required' : ''}> <span class="text-sm">${safeOpt}</span></label>`;
                }).join('');
                const cbReqAttrs = field.type === 'checkbox' && field.required && opts.length > 0
                    ? `data-required-checkbox-group="true" data-group-label="${safeCustomLabel}"`
                    : '';
                return `<div class="mb-4 break-inside-avoid"><label class="block text-gray-600 text-sm font-bold mb-0.5 print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">${safeCustomLabel} ${field.required ? '<span class="text-red-500">*</span>' : ''}</label>${hintHtml}<div ${cbReqAttrs} class="space-y-1 mt-1 ${style === 'classic' ? 'font-serif' : ''}">${optionsHtml}</div></div>`;
            }
            return '';
        }).join('') || '';

        const docsHtml = localConfig.requiredDocuments.map(doc => {
            const safeDoc = escapePsbHtml(doc);
            return `<label class="flex items-center gap-3 p-3 border rounded cursor-pointer hover:bg-gray-50 print:border-black ${style === 'classic' ? 'border-[#1B4D3E]/30 bg-white font-serif' : ''}">
                <input type="checkbox" name="docs[]" value="${safeDoc}" class="w-5 h-5 text-teal-600 print:text-black">
                <span class="text-sm">${safeDoc} (Bawa Fisik Saat Daftar Ulang)</span>
             </label>`;
        }).join('');

        const psbYearDisplay = escapePsbHtml(String(localConfig.tahunAjaranAktif || settings.psbConfig?.tahunAjaranAktif || new Date().getFullYear()));
        const activeWaveNum = parsePsbGelombangNumber(localConfig.activeGelombang ?? settings.psbConfig?.activeGelombang, 1);
        const safePonpesName = escapePsbHtml(settings.namaPonpes || 'Pondok Pesantren');
        let bodyClass = isForPreview 
            ? "bg-white min-h-screen p-6 sm:p-10 font-sans text-gray-800 m-0"
            : "bg-gray-100 min-h-screen py-10 font-sans text-gray-800 print:bg-white print:py-0";
        let wrapperClass = isForPreview 
            ? "w-full max-w-2xl mx-auto"
            : "bg-white shadow-xl mx-auto max-w-2xl p-8 rounded-lg print:shadow-none print:max-w-none print:p-0";
        let headerHtml = `<div class="text-center mb-8"><h1 class="text-2xl font-bold">${safePonpesName}</h1><p>Formulir Pendaftaran Santri Baru • Tahun Ajaran ${psbYearDisplay} • Gelombang ${activeWaveNum}</p></div>`;

        if (style === 'classic') {
            bodyClass = isForPreview 
                ? "bg-white min-h-screen p-6 sm:p-10 font-serif text-gray-900 m-0 border-t-[8px] border-[#1B4D3E]"
                : "bg-[#F3F4F6] min-h-screen py-10 font-serif text-gray-900 print:bg-white";
            wrapperClass = isForPreview 
                ? "w-full max-w-[210mm] mx-auto"
                : "bg-[#fff] shadow-2xl mx-auto max-w-[210mm] p-10 rounded-sm border-t-[8px] border-[#1B4D3E] print:shadow-none print:border-none print:rounded-none print:max-w-none";
            headerHtml = `
                <div class="text-center mb-12 relative">
                    <div class="absolute top-0 left-1/2 transform -translate-x-1/2 w-24 h-1 bg-[#D4AF37] rounded-full"></div>
                    <h1 class="text-3xl font-bold text-[#1B4D3E] mt-6 mb-2 uppercase tracking-wide leading-tight">${safePonpesName}</h1>
                    <div class="text-[#D4AF37] font-semibold italic text-lg border-b border-gray-200 pb-4 inline-block px-10">Penerimaan Santri Baru</div>
                    <p class="text-xs text-gray-500 mt-2 font-sans tracking-widest uppercase">Tahun Ajaran ${psbYearDisplay} • Gelombang ${activeWaveNum}</p>
                </div>
            `;
        } else if (style === 'modern') {
             bodyClass = isForPreview 
                ? "bg-white min-h-screen font-sans m-0 p-0"
                : "bg-slate-50 min-h-screen py-10 font-sans print:bg-white";
             wrapperClass = isForPreview 
                ? "w-full max-w-[210mm] mx-auto overflow-hidden"
                : "bg-white shadow-xl mx-auto max-w-[210mm] border border-gray-200 rounded-xl overflow-hidden print:shadow-none print:border-none print:rounded-none print:max-w-none";
             headerHtml = `<div class="bg-blue-600 p-8 text-white flex justify-between items-center print:bg-white print:text-black print:border-b-2 print:border-blue-600 print:mb-6"><div><h1 class="text-3xl font-bold tracking-tight">Penerimaan Santri Baru</h1><p class="text-blue-100 print:text-gray-600">${safePonpesName} • Tahun Ajaran ${psbYearDisplay} • Gelombang ${activeWaveNum}</p></div><div class="text-5xl opacity-30 print:hidden"><i class="bi bi-pencil-square"></i></div></div><div class="p-8 print:p-0">`;
        } 
        else if (style === 'bold') {
            bodyClass = isForPreview 
                ? "bg-white min-h-screen p-6 sm:p-8 font-sans m-0"
                : "bg-zinc-100 min-h-screen py-10 font-sans print:bg-white";
            wrapperClass = isForPreview 
                ? "w-full max-w-2xl mx-auto p-6 sm:p-8 border-2 border-black shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] print:shadow-none print:border-none"
                : "bg-white shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] mx-auto max-w-2xl p-8 border-2 border-black print:shadow-none print:border-none";
            headerHtml = `<div class="mb-10 border-b-4 border-black pb-4"><h1 class="text-4xl font-black uppercase tracking-tighter">${safePonpesName}</h1><p class="text-lg font-bold bg-black text-white inline-block px-2 transform -skew-x-12 print:transform-none">PENERIMAAN SANTRI BARU • TA ${psbYearDisplay} • GELOMBANG ${activeWaveNum}</p></div>`;
        } else if (style === 'dark') {
            bodyClass = isForPreview 
                ? "bg-slate-900 min-h-screen p-6 sm:p-10 font-sans text-slate-200 m-0"
                : "bg-slate-900 min-h-screen py-10 font-sans print:bg-white";
            wrapperClass = isForPreview 
                ? "w-full max-w-2xl mx-auto"
                : "bg-slate-800 shadow-2xl mx-auto max-w-2xl p-10 rounded-2xl border border-slate-700 text-slate-200 print:bg-white print:text-black print:shadow-none";
            headerHtml = `<div class="text-center mb-12"><div class="inline-block p-4 rounded-full bg-slate-700/50 mb-4 print:hidden"><i class="bi bi-buildings-fill text-4xl text-amber-500"></i></div><h1 class="text-3xl font-serif text-white print:text-black">${safePonpesName}</h1><p class="text-xs text-amber-400 print:text-gray-600 mt-2 uppercase tracking-widest font-bold">Penerimaan Santri Baru • Tahun Ajaran ${psbYearDisplay} • Gelombang ${activeWaveNum}</p><div class="h-1 w-20 bg-amber-500 mx-auto mt-4 rounded-full print:bg-black"></div></div>`;
        } else { // ceria
            bodyClass = isForPreview 
                ? "bg-yellow-50/50 min-h-screen p-6 sm:p-8 font-comic m-0"
                : "bg-yellow-50 min-h-screen py-10 font-comic print:bg-white";
            wrapperClass = isForPreview 
                ? "w-full max-w-2xl mx-auto p-6 sm:p-8 rounded-[2rem] border-4 border-orange-200 bg-white"
                : "bg-white shadow-xl mx-auto max-w-2xl p-8 rounded-[2rem] border-4 border-orange-200 print:border-none print:shadow-none";
            headerHtml = `<div class="text-center mb-8 bg-orange-100 p-6 rounded-[2rem] print:bg-transparent print:p-0"><h1 class="text-3xl font-bold text-orange-600 print:text-black">${safePonpesName}</h1><p class="text-orange-800 print:text-gray-600 font-bold">Formulir Pendaftaran Santri Baru • TA ${psbYearDisplay} • Gelombang ${activeWaveNum}</p></div>`;
        }
        
        const closeDiv = style === 'modern' ? '</div>' : '';
        const buttonSubtext = e2eePsbActive ? 'Data diamankan dengan cara enkripsi' : '';
        let buttonColor = submissionMethod === 'whatsapp' ? 'bg-green-600 hover:bg-green-700' : submissionMethod === 'hybrid' ? 'bg-teal-600 hover:bg-teal-700' : 'bg-blue-600 hover:bg-blue-700';
        if (style === 'classic') {
            buttonColor = 'bg-[#1B4D3E] hover:bg-[#14392e] text-[#fbf9f4] font-serif tracking-wider shadow-md';
        } else if (style === 'bold') {
            buttonColor = 'bg-black hover:bg-red-700 text-white font-black uppercase tracking-wider border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-y-0.5 transition-all';
        } else if (style === 'dark') {
            buttonColor = 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold tracking-wide shadow-lg shadow-amber-500/20';
        } else if (style === 'ceria') {
            buttonColor = 'bg-orange-500 hover:bg-orange-600 text-white font-bold rounded-2xl shadow-md shadow-orange-300';
        }
        
        const adminPhone = formatPsbWaNumber(localConfig.nomorHpAdmin, settings.telepon);
        const fieldLabelMapObj: Record<string, string> = {
            'docs[]': 'Checklist Berkas Persyaratan',
            'docs': 'Checklist Berkas Persyaratan'
        };
        (localConfig.customFields || []).forEach(field => {
            if (field.id && field.label) {
                const cleanLbl = field.label.trim();
                fieldLabelMapObj[`custom_${field.id}`] = cleanLbl;
                fieldLabelMapObj[`custom_${field.id}[]`] = cleanLbl;
                fieldLabelMapObj[field.id] = cleanLbl;
                fieldLabelMapObj[`${field.id}[]`] = cleanLbl;
            }
        });
        const safeJsonForScript = (val: unknown): string =>
            JSON.stringify(val).replace(/<\//g, '<\\/').replace(/<!--/g, '<\\!--');
        const fieldLabelMapJson = safeJsonForScript(fieldLabelMapObj);
        let modalHtml = '';
        let submitScript = '';

        const obfuscateParam = (val: string) => {
            if (!val) return '""';
            try {
                const b64 = btoa(encodeURIComponent(val.trim()));
                const reversed = b64.split('').reverse().join('');
                return safeJsonForScript(reversed);
            } catch {
                return safeJsonForScript(val || '');
            }
        };
        const obfuscatedEp = obfuscateParam(googleScriptUrl);
        const obfuscatedDf = obfuscateParam(cleanDriveFolderId);

        const waE2eeHelperJs = e2eePsbActive && settings.e2eeConfig?.publicKeySpki && settings.e2eeConfig?.keyId
            ? buildStandaloneHybridEncryptJsHelper(
                  settings.e2eeConfig.publicKeySpki,
                  settings.e2eeConfig.keyId,
                  'psb',
                  effectivePinnedFingerprint
              )
            : '';

        if (submissionMethod === 'whatsapp') {
             modalHtml = `
             <div id="waModal" class="no-print print:hidden fixed inset-0 z-50 hidden items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
                 <div class="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl text-left border border-gray-100 my-8">
                     <div class="flex items-center gap-3 mb-4">
                         <div class="w-12 h-12 rounded-2xl bg-green-100 text-green-600 flex items-center justify-center text-2xl shrink-0">
                             <i class="bi bi-whatsapp"></i>
                         </div>
                         <div>
                             <h3 class="text-base font-bold text-gray-900 leading-tight">Panduan Pengiriman WhatsApp</h3>
                             <p class="text-xs text-gray-500 mt-0.5">Petunjuk agar data pendaftaran santri baru berhasil diproses panitia:</p>
                         </div>
                     </div>
                     <div class="space-y-2 my-3">
                         <div class="flex items-start gap-2.5 text-xs text-gray-700 bg-gray-50 p-2.5 rounded-xl border border-gray-100">
                             <span class="w-5 h-5 rounded-full bg-slate-800 text-white font-bold flex items-center justify-center shrink-0 text-[10px] mt-0.5">1</span>
                             <div><strong>Salin Pesan (Cadangan):</strong> Klik tombol <em>"Salin Pesan"</em> terlebih dahulu agar pesan konfirmasi tersimpan di clipboard Anda.</div>
                         </div>
                         <div class="flex items-start gap-2.5 text-xs text-gray-700 bg-gray-50 p-2.5 rounded-xl border border-gray-100">
                             <span class="w-5 h-5 rounded-full bg-green-600 text-white font-bold flex items-center justify-center shrink-0 text-[10px] mt-0.5">2</span>
                             <div><strong>Kirim Pesan ke Admin:</strong> Klik tombol <em>"Kirim Pesan"</em> untuk membuka WhatsApp Admin lengkap dengan data pendaftaran.</div>
                         </div>
                         <div class="flex items-start gap-2.5 text-xs text-amber-900 bg-amber-50 p-2.5 rounded-xl border border-amber-200">
                             <span class="w-5 h-5 rounded-full bg-amber-600 text-white font-bold flex items-center justify-center shrink-0 text-[10px] mt-0.5">3</span>
                             <div><strong>Jika Pesan Terpotong / Gagal Disalin:</strong> Klik <em>"Unduh Cadangan (.txt)"</em> lalu kirim file tersebut sebagai dokumen ke WhatsApp Admin. Jangan ubah atau hapus baris <code>PSB_START ... PSB_END</code>.</div>
                         </div>
                     </div>
                     <div id="waLengthWarning" class="hidden text-[11px] text-rose-800 bg-rose-50 border border-rose-200 rounded-xl p-2.5 mb-2 leading-relaxed">
                         <strong>Perhatian:</strong> Panjang pesan cukup besar sehingga sebagian browser ponsel dapat memotong teks saat membuka WhatsApp. Disarankan klik <strong>Unduh Cadangan (.txt)</strong> dan kirim file tersebut langsung ke WhatsApp Admin.
                     </div>
                     <div class="space-y-2 my-3">
                         <div>
                             <label class="block font-bold text-gray-700 text-[11px] mb-1">Pesan Konfirmasi Pendaftaran:</label>
                             <textarea id="waModalMessage" rows="4" readonly class="w-full bg-gray-50 border border-gray-300 rounded-lg p-2 font-mono text-[11px] text-gray-800 outline-none" placeholder="Menyiapkan pesan..."></textarea>
                         </div>
                     </div>
                     <div class="mt-4 flex flex-col gap-2">
                         <div class="grid grid-cols-2 gap-2">
                             <button type="button" id="waCopyBtn" onclick="copyWaMessage()" class="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 shadow-sm transition-all text-xs">
                                 <i class="bi bi-clipboard-fill"></i> Salin Pesan
                             </button>
                             <button type="button" id="waProceedBtn" onclick="proceedWaSubmit()" class="w-full bg-green-600 hover:bg-green-700 text-white font-bold py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 shadow-md transition-all text-xs">
                                 <i class="bi bi-whatsapp text-base"></i> Kirim Pesan
                             </button>
                         </div>
                         <button type="button" id="waDownloadTxtBtn" onclick="downloadWaBackupTxt()" class="w-full bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-300 font-bold py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 text-xs transition">
                             <i class="bi bi-file-earmark-arrow-down-fill text-teal-700"></i> Unduh Cadangan (.txt)
                         </button>
                         <button type="button" onclick="closeWaModal()" class="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold py-1.5 rounded-xl text-xs transition">
                             Tutup / Periksa Kembali
                         </button>
                     </div>
                 </div>
             </div>`;

             submitScript = `<script>
${waE2eeHelperJs}
function setWaValidationBanner(msg){
    const banner = document.getElementById('psb-validation-banner');
    if(!banner) return;
    if(msg){
        banner.textContent = msg;
        banner.style.display = 'block';
    }else{
        banner.textContent = '';
        banner.style.display = 'none';
    }
}
async function submitForm(){
    if(typeof window.__psbEnforceDeadline==='function'&&window.__psbEnforceDeadline()) return;
    const form=document.getElementById('psbForm');
    setWaValidationBanner('');
    if(!form.checkValidity()){
        const firstInvalid=form.querySelector(':invalid');
        let fieldName='';
        if(firstInvalid){
            const container=firstInvalid.closest('div');
            const lblEl=container?container.querySelector('label'):null;
            fieldName=(lblEl&&lblEl.textContent?lblEl.textContent:(firstInvalid.getAttribute('name')||'')).replace(/\\*/g,'').trim();
            try{firstInvalid.scrollIntoView({behavior:'smooth',block:'center'});}catch(e){}
            try{firstInvalid.focus({preventScroll:true});}catch(e){}
        }
        setWaValidationBanner(fieldName?('Mohon lengkapi atau periksa kembali kolom wajib: '+fieldName):'Mohon lengkapi seluruh kolom bertanda wajib (*) sebelum mengirim formulir.');
        form.reportValidity();
        return;
    }
    const reqGroups=form.querySelectorAll('[data-required-checkbox-group="true"]');
    for(let i=0;i<reqGroups.length;i++){
        if(reqGroups[i].querySelectorAll('input[type="checkbox"]:checked').length===0){
            const grpLbl=reqGroups[i].getAttribute('data-group-label')||'Pilihan wajib';
            setWaValidationBanner('Harap pilih minimal satu opsi pada: '+grpLbl);
            try{reqGroups[i].scrollIntoView({behavior:'smooth',block:'center'});}catch(e){}
            alert('Harap pilih minimal satu opsi pada: '+grpLbl);
            return;
        }
    }

    const FIELD_LABEL_MAP=${fieldLabelMapJson};
    function resolveCustomKey(rawKey){
        if(FIELD_LABEL_MAP[rawKey]) return FIELD_LABEL_MAP[rawKey];
        const noBracket=rawKey.replace(/\\[\\]$/,'');
        if(FIELD_LABEL_MAP[noBracket]) return FIELD_LABEL_MAP[noBracket];
        return rawKey.replace(/^custom_/,'').replace(/\\[\\]$/,'');
    }

    const submitBtn=document.getElementById('submit-btn');
    const origBtnHtml=submitBtn?submitBtn.innerHTML:'';
    if(submitBtn){
        submitBtn.disabled=true;
        submitBtn.innerHTML='<span class="inline-block animate-spin mr-2">↻</span> Menyiapkan Pesan Pendaftaran...';
    }

    try {
        const formData=new FormData(form);
        const data={tanggalDaftar:new Date().toISOString(),tahunAjaranAktif:${safeJsonForScript(localConfig.tahunAjaranAktif || '')},gelombang:${activeWaveNum},status:'Baru'};
        const customData={};
        formData.forEach((value,key)=>{
            if(value instanceof File) return;
            if(key==='_hp'||key==='website_hp') return;
            const trimmedVal = typeof value === 'string' ? value.trim() : value;
            if(trimmedVal === '' || trimmedVal === null || trimmedVal === undefined) return;
            if(key.startsWith('custom_')){
                const labelKey=resolveCustomKey(key);
                if(customData[labelKey]){
                    customData[labelKey]=customData[labelKey]+', '+trimmedVal;
                }else{
                    customData[labelKey]=trimmedVal;
                }
            }else if(key==='docs[]'){
                const docLabel='Checklist Berkas Persyaratan';
                customData[docLabel]=customData[docLabel]?(customData[docLabel]+', '+trimmedVal):trimmedVal;
            }else{
                data[key]=trimmedVal;
            }
        });
        if(Object.keys(customData).length > 0){
            data.customData=JSON.stringify(customData);
        }

        const cleanData={};
        Object.keys(data).forEach(k=>{
            const v=data[k];
            if(v===undefined||v===null) return;
            if(typeof v==='string'&&v.trim()==='') return;
            cleanData[k]=v;
        });

        let payloadBlock=cleanData;
        const isE2ee=(typeof window.__esantriEncryptHybrid==='function');
        if(isE2ee){
            payloadBlock=await window.__esantriEncryptHybrid(cleanData);
        }

        const displayNama=isE2ee?'[TERENKRIPSI E2EE]':(cleanData.namaLengkap||'-');
        const noReg = cleanData.nomorRegistrasi || 'PSB-' + new Date().getFullYear() + '-' + Math.random().toString(36).substring(2, 8).toUpperCase();
        const tglDaftarStr = new Date(cleanData.tanggalDaftar || Date.now()).toLocaleDateString('id-ID');

        let message="*BUKTI PENDAFTARAN SANTRI BARU*\\n*"+${safeJsonForScript(settings.namaPonpes || 'Pondok Pesantren')}+"*\\n\\n";
        message+="Assalamu'alaikum Warahmatullahi Wabarakatuh,\\n";
        message+="Berikut bukti data pendaftaran PSB untuk:\\n\\n";
        message+="• No. Registrasi: *"+noReg+"*\\n";
        message+="• Nama Lengkap: *"+displayNama+"*\\n";
        message+="• Jenjang: *"+${safeJsonForScript(jenjangName)}+"* ("+(cleanData.jalurPendaftaran||'Reguler')+")\\n";
        message+="• Status: *Baru*\\n";
        message+="• Tanggal Daftar: "+tglDaftarStr+"\\n\\n";
        message+="Lembar formulir fisik telah tercatat di posko penerimaan. Mohon simpan bukti nomor registrasi ini.\\n";
        message+="Terima kasih.\\n";
        message+="_Panitia PSB "+${safeJsonForScript(settings.namaPonpes || '')}+"_\\n\\n";
        message+="--------------------------------------------------\\n";
        message+="PSB_START\\n"+JSON.stringify(payloadBlock)+"\\nPSB_END\\n\\n";
        message+="di kirim dari eSantri Web by AI Projek | aiprojek01.my.id";

        window.__generatedPsbWaMessage = message;
        window.__generatedPsbWaFileName = ('Cadangan_PSB_' + noReg + '.txt').replace(/[^a-zA-Z0-9._-]/g, '_');
        const ta = document.getElementById('waModalMessage');
        if(ta) ta.value = message;

        const lenWarn = document.getElementById('waLengthWarning');
        if(lenWarn){
            const encodedLen = encodeURIComponent(message).length;
            if(encodedLen > 3500){
                lenWarn.classList.remove('hidden');
            }else{
                lenWarn.classList.add('hidden');
            }
        }

        const modal=document.getElementById('waModal');
        if(modal){
            modal.classList.remove('hidden');
            modal.classList.add('flex');
        }
    } catch (err) {
        const msg = "Gagal menyiapkan pesan pendaftaran: " + (err && err.message ? err.message : "Error");
        setWaValidationBanner(msg);
        alert(msg);
    } finally {
        if(submitBtn){
            submitBtn.disabled=false;
            submitBtn.innerHTML=origBtnHtml;
        }
    }
}
function closeWaModal(){
    const modal=document.getElementById('waModal');
    if(modal){
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
}
async function copyPsbTextSafely(text){
    if(!text) return false;
    if(navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext){
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch(e) {}
    }
    const helper=document.createElement('textarea');
    helper.value=text;
    helper.setAttribute('aria-hidden','true');
    helper.style.position='fixed';
    helper.style.top='0';
    helper.style.left='-9999px';
    helper.style.width='1px';
    helper.style.height='1px';
    helper.style.opacity='0.01';
    helper.style.fontSize='16px';
    document.body.appendChild(helper);
    let copied=false;
    try {
        helper.focus({preventScroll:true});
    } catch(e) {
        try { helper.focus(); } catch(err) {}
    }
    try {
        helper.select();
        helper.setSelectionRange(0, text.length);
        copied=Boolean(document.execCommand && document.execCommand('copy'));
    } catch(e) {
        copied=false;
    } finally {
        try { document.body.removeChild(helper); } catch(e) {}
    }
    return copied;
}
function downloadPsbTextFile(filename, content){
    if(!content) return false;
    try {
        const blob=new Blob([content],{type:'text/plain;charset=utf-8'});
        const url=URL.createObjectURL(blob);
        const a=document.createElement('a');
        a.href=url;
        a.download=filename||'Cadangan_PSB.txt';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(()=>{ try { URL.revokeObjectURL(url); } catch(e) {} }, 1500);
        return true;
    } catch(e) {
        return false;
    }
}
async function copyWaMessage(){
    const text = window.__generatedPsbWaMessage || document.getElementById('waModalMessage')?.value || '';
    const btn = document.getElementById('waCopyBtn');
    if(!text) return;
    const ok = await copyPsbTextSafely(text);
    if(ok && btn){
        const orig = btn.innerHTML;
        btn.innerHTML = '<i class="bi bi-check2-all text-emerald-300"></i> Tersalin!';
        setTimeout(()=>{ btn.innerHTML = orig; }, 3000);
    } else if(!ok) {
        alert('Browser perangkat ini membatasi fitur salin otomatis (terutama untuk pesan panjang). Silakan klik tombol "Unduh Cadangan (.txt)" lalu kirim file tersebut ke WhatsApp Admin.');
    }
}
function downloadWaBackupTxt(){
    const text = window.__generatedPsbWaMessage || document.getElementById('waModalMessage')?.value || '';
    if(!text){
        alert('Pesan cadangan belum siap. Silakan ulangi proses kirim formulir.');
        return;
    }
    const ok = downloadPsbTextFile(window.__generatedPsbWaFileName || 'Cadangan_PSB.txt', text);
    if(!ok){
        alert('Gagal mengunduh file cadangan di browser ini. Silakan gunakan tombol Salin Pesan.');
    }
}
async function proceedWaSubmit(){
    const btn=document.getElementById('waProceedBtn');
    const originalText=btn.innerHTML;
    btn.disabled=true;
    btn.innerHTML='<span class="inline-block animate-spin mr-2">↻</span> Membuka WhatsApp...';

    try {
        const message = window.__generatedPsbWaMessage || document.getElementById('waModalMessage')?.value || '';
        setTimeout(()=>{
            window.open('https://wa.me/${adminPhone}?text='+encodeURIComponent(message),'_blank','noopener,noreferrer');
            btn.disabled=false;
            btn.innerHTML=originalText;
        },400);
    } catch (err) {
        alert("Gagal membuka WhatsApp: " + (err && err.message ? err.message : "Error"));
        btn.disabled=false;
        btn.innerHTML=originalText;
    }
}
</script>`;
        } else if (submissionMethod === 'google_sheet') {
             modalHtml = `
             <div id="gsSuccessModal" class="no-print print:hidden fixed inset-0 z-50 hidden items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
                 <div class="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl text-center border border-gray-100 my-8">
                     <div class="w-14 h-14 rounded-full bg-teal-100 text-teal-600 flex items-center justify-center text-3xl mx-auto mb-3">
                         <i class="bi bi-check-circle-fill"></i>
                     </div>
                     <h3 class="text-lg font-bold text-gray-900">Pendaftaran Berhasil Dikirim!</h3>
                     <p class="text-xs text-gray-600 mt-2 leading-relaxed">
                         Alhamdulillah, formulir pendaftaran santri baru dan berkas persyaratan Anda telah berhasil diterima dan tersimpan ke sistem <strong>${escapePsbHtml(settings.namaPonpes)}</strong>.
                     </p>
                     <div class="bg-teal-50 border border-teal-200 text-teal-900 text-xs p-3 rounded-xl mt-4 text-left">
                         <div class="flex items-center gap-2 font-bold mb-1">
                             <i class="bi bi-info-circle-fill text-teal-600"></i> Informasi Selanjutnya:
                         </div>
                         <p>Panitia PSB akan segera memverifikasi data dan berkas yang Anda kirimkan. Pastikan nomor kontak yang didaftarkan selalu aktif.</p>
                     </div>
                     <button type="button" onclick="closeGsSuccessModal()" class="w-full mt-5 bg-teal-600 hover:bg-teal-700 text-white font-bold py-2.5 rounded-xl text-sm shadow-md transition">
                         Selesai &amp; Tutup
                     </button>
                 </div>
             </div>
             <div id="gsErrorModal" class="no-print print:hidden fixed inset-0 z-50 hidden items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
                 <div class="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl text-left border border-gray-100 my-8">
                     <div class="text-center mb-3">
                         <div class="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center text-2xl mx-auto mb-2 shadow-inner">
                             <i class="bi bi-exclamation-triangle-fill"></i>
                         </div>
                         <h4 class="text-base font-bold text-gray-900">Pendaftaran Belum Berhasil Terkirim</h4>
                         <p class="text-xs text-rose-700 mt-1 font-medium leading-relaxed">
                             Data formulir &amp; berkas lampiran <strong>belum tersimpan</strong> di server panitia.
                         </p>
                     </div>
                     <div class="bg-amber-50 border border-amber-200 text-amber-950 text-xs p-3 rounded-xl mb-3 space-y-1.5 leading-relaxed">
                         <div class="font-bold flex items-center gap-1.5 text-amber-900">
                             <i class="bi bi-shield-check"></i> Isian Formulir Anda Aman
                         </div>
                         <p>Seluruh isian data yang telah Anda ketik tetap tersimpan dan tidak hilang. Jangan menutup halaman jika ingin mencoba kirim ulang.</p>
                     </div>
                     <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-700 space-y-1.5">
                         <div class="font-bold text-slate-800">Saran Pemeriksaan:</div>
                         <ul class="list-disc pl-4 space-y-1 text-[11px] text-slate-600">
                             <li>Pastikan koneksi internet ponsel/laptop aktif dan stabil.</li>
                             <li>Jika mengunggah foto berkas, sistem otomatis mengompresi gambar. Pastikan file tidak rusak.</li>
                             <li>Server cloud mungkin sedang padat. Silakan klik tombol <strong>Coba Kirim Ulang Sekarang</strong>.</li>
                         </ul>
                     </div>
                     <div class="mt-2.5">
                         <label class="block font-bold text-slate-600 text-[11px] mb-1">Keterangan Kendala:</label>
                         <div id="gsErrorDetail" class="w-full bg-rose-50/60 border border-rose-200 text-rose-800 rounded-lg p-2 font-mono text-[11px] break-words">
                             -
                         </div>
                     </div>
                     <div class="mt-4 space-y-2">
                         <button type="button" id="gsRetryBtn" onclick="submitForm()" class="w-full bg-teal-600 hover:bg-teal-700 text-white font-bold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 shadow-md transition text-sm">
                             <i class="bi bi-arrow-clockwise text-base"></i> Coba Kirim Ulang Sekarang
                         </button>
                         <div class="grid grid-cols-2 gap-2">
                             <button type="button" onclick="closeGsErrorModal()" class="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold py-2 px-3 rounded-xl text-xs transition text-center">
                                 <i class="bi bi-pencil-square mr-1"></i> Periksa Berkas
                             </button>
                             <button type="button" onclick="openGsHelpWa()" class="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2 px-3 rounded-xl text-xs transition shadow-sm text-center">
                                 <i class="bi bi-whatsapp mr-1"></i> Bantuan Panitia
                             </button>
                         </div>
                     </div>
                 </div>
             </div>`;

             const cloudHelperJs = buildPsbStandaloneCloudHelperJs({
                 provider: backendProvider,
                 endpointObfuscatedExpr: obfuscatedEp,
                 driveFolderObfuscatedExpr: obfuscatedDf,
                 apiKey: backendProvider === 'gas' ? undefined : cloudApiKey,
                 publicKey: usesDualKeyProvider(backendProvider) ? cloudPublicKey : undefined,
                 supabaseBucket,
                 tahunAjaranAktif: localConfig.tahunAjaranAktif || settings.psbConfig?.tahunAjaranAktif || '',
                 jenjangId: localConfig.targetJenjangId,
                 gelombang: activeWaveNum,
                 sheetName: targetSheetName,
                 fieldLabelMapJson,
                 e2eePublicKey: e2eePsbActive ? settings.e2eeConfig?.publicKeySpki : undefined,
                 e2eeKeyId: e2eePsbActive ? settings.e2eeConfig?.keyId : undefined,
                 e2eeFingerprint: e2eePsbActive ? effectivePinnedFingerprint : undefined,
             });

             submitScript = `<script>
${cloudHelperJs}
async function submitForm(){
    if(typeof window.__psbEnforceDeadline==='function'&&window.__psbEnforceDeadline()) return;
    const form=document.getElementById('psbForm');
    if(!validatePsbForm(form)) return;
    const errModal=document.getElementById('gsErrorModal');
    if(errModal){
        errModal.classList.add('hidden');
        errModal.classList.remove('flex');
    }
    const btn=document.getElementById('submit-btn');
    const originalContent=btn.innerHTML;
    btn.disabled=true;
    btn.innerHTML='<span class="inline-block animate-spin mr-2">↻</span> Mengoptimalkan Berkas &amp; Mengirim...';
    try{
        await dispatchPsbToCloud(form, null, function(msg){
            btn.innerHTML='<span class="inline-block animate-spin mr-2">↻</span> ' + msg;
        });
        const modal=document.getElementById('gsSuccessModal');
        if(modal){
            modal.classList.remove('hidden');
            modal.classList.add('flex');
        }else{
            alert("Pendaftaran Berhasil! Data dan Berkas telah tersimpan.");
            form.reset();
        }
    }catch(error){
        console.error('Gagal mengirim formulir PSB ke Cloud:', error);
        const errMsg=(error && error.message) || "Terjadi kesalahan koneksi saat mengirim formulir.";
        const gsErrModal=document.getElementById('gsErrorModal');
        const gsErrDetail=document.getElementById('gsErrorDetail');
        if(gsErrModal && gsErrDetail){
            gsErrDetail.textContent=errMsg;
            gsErrModal.classList.remove('hidden');
            gsErrModal.classList.add('flex');
        }else{
            alert("Gagal mengirim formulir: " + errMsg);
        }
    }finally{
        btn.disabled=false;
        btn.innerHTML=originalContent;
    }
}
function closeGsSuccessModal(){
    const modal=document.getElementById('gsSuccessModal');
    if(modal){
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
    const form=document.getElementById('psbForm');
    if(form) form.reset();
}
function closeGsErrorModal(){
    const modal=document.getElementById('gsErrorModal');
    if(modal){
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
}
function openGsHelpWa(){
    const form=document.getElementById('psbForm');
    let santriName='';
    if(form){
        const nameInput=form.querySelector('[name="namaLengkap"]') || form.querySelector('[name="namaSantri"]') || form.querySelector('[name="nama_lengkap"]');
        santriName=nameInput && nameInput.value ? nameInput.value.trim() : '';
    }
    const errText=document.getElementById('gsErrorDetail')?.textContent?.trim() || 'Koneksi / upload berkas terkendala';
    const msg="Assalamu'alaikum Admin Panitia PSB " + ${safeJsonForScript(settings.namaPonpes || 'Pondok Pesantren')} + ",\\n\\nSaya mengalami kendala teknis saat mengirim formulir pendaftaran santri baru secara online:\\n" +
        (santriName ? ("• Calon Santri: *" + santriName + "*\\n") : "") +
        "• Jenjang: " + ${safeJsonForScript(jenjangName)} + "\\n" +
        "• Keterangan Kendala: " + errText + "\\n\\n" +
        "Data formulir dan berkas saya belum berhasil masuk ke server panitia. Mohon panduan teknis dari panitia. Terima kasih.";
    window.open('https://wa.me/${adminPhone}?text=' + encodeURIComponent(msg), '_blank', 'noopener,noreferrer');
}
</script>`;
        } else {
             modalHtml = `
             <div id="hybridModal" class="no-print print:hidden fixed inset-0 z-50 hidden items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
                 <div class="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl text-left border border-gray-100 my-8">
                     <div id="hybridInitialContent">
                         <div class="flex items-center gap-3 mb-4">
                             <div class="flex items-center gap-1.5 p-2 bg-teal-50 rounded-2xl text-teal-700 shrink-0">
                                 <i class="bi bi-cloud-check-fill text-xl"></i>
                                 <i class="bi bi-plus text-xs"></i>
                                 <i class="bi bi-whatsapp text-xl text-green-600"></i>
                             </div>
                             <div>
                                 <h3 class="text-base font-bold text-gray-900 leading-tight">Panduan Langkah Pendaftaran</h3>
                                 <p class="text-xs text-gray-500 mt-0.5">Pendaftaran diproses dalam 2 tahapan otomatis agar berkas &amp; data aman:</p>
                             </div>
                         </div>
                         <div class="space-y-3 my-4">
                             <div class="p-3 bg-teal-50/80 border border-teal-200 rounded-xl space-y-1">
                                 <div class="flex items-center gap-2 text-xs font-bold text-teal-900">
                                     <span class="w-5 h-5 rounded-full bg-teal-600 text-white flex items-center justify-center text-[10px] shrink-0">1</span>
                                     <span>Langkah 1: Penyimpanan Data Pendaftaran</span>
                                 </div>
                                 <p class="text-xs text-teal-800 pl-7 leading-relaxed">Seluruh isian formulir dan berkas/dokumen persyaratan Anda akan otomatis dikirim dan tersimpan aman di sistem panitia.</p>
                             </div>
                             <div class="p-3 bg-green-50/80 border border-green-200 rounded-xl space-y-1">
                                 <div class="flex items-center gap-2 text-xs font-bold text-green-900">
                                     <span class="w-5 h-5 rounded-full bg-green-600 text-white flex items-center justify-center text-[10px] shrink-0">2</span>
                                     <span>Langkah 2: Konfirmasi Ringkas ke WhatsApp Admin</span>
                                 </div>
                                 <p class="text-xs text-green-800 pl-7 leading-relaxed">Setelah data tersimpan, WhatsApp Admin akan terbuka dengan pesan konfirmasi ringkas. Unduh juga file cadangan <code>.txt</code> — file hanya perlu dikirim jika Admin menyatakan data belum masuk di server.</p>
                             </div>
                         </div>
                         <div class="mt-6 flex flex-col gap-2">
                             <button type="button" id="hybridProceedBtn" onclick="proceedHybridSubmit()" class="w-full bg-teal-600 hover:bg-teal-700 text-white font-bold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 shadow-md transition-all text-sm">
                                 <i class="bi bi-arrow-right-circle-fill text-lg"></i> Mulai Kirim &amp; Lanjutkan ke WA
                             </button>
                             <button type="button" onclick="closeHybridModal()" class="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold py-2 rounded-xl text-xs transition">
                                 Periksa Formulir Kembali
                             </button>
                         </div>
                     </div>
                     <div id="hybridProgressContent" class="hidden text-center py-4">
                         <div class="animate-spin rounded-full h-12 w-12 border-4 border-teal-600 border-t-transparent mx-auto mb-4"></div>
                         <h4 id="hybridStatusTitle" class="text-base font-bold text-gray-800">Sedang Memproses Pendaftaran...</h4>
                         <p id="hybridStatusDesc" class="text-xs text-gray-500 mt-1">Mohon tunggu, jangan menutup halaman ini.</p>
                     </div>
                     <div id="hybridDoneContent" class="hidden text-left py-2">
                         <div class="text-center">
                             <div class="w-12 h-12 rounded-full bg-green-100 text-green-600 flex items-center justify-center text-2xl mx-auto mb-2">
                                 <i class="bi bi-check-circle-fill"></i>
                             </div>
                             <h4 class="text-base font-bold text-gray-800">Data Siap Dikonfirmasi ke WhatsApp Admin</h4>
                             <p id="hybridDoneDesc" class="text-xs text-gray-600 mt-1 leading-relaxed"></p>
                         </div>
                         <div class="bg-amber-50 border border-amber-200 text-amber-950 text-[11px] p-2.5 rounded-xl mt-3 space-y-1 leading-relaxed">
                             <div class="font-bold text-amber-900">Panduan Konfirmasi (Admin &amp; Pendaftar):</div>
                             <ol class="list-decimal pl-4 space-y-0.5">
                                 <li>Klik <strong>Kirim Pesan</strong> untuk mengirim konfirmasi ringkas ke WhatsApp Admin.</li>
                                 <li>Klik <strong>Unduh Cadangan (.txt)</strong> untuk menyimpan arsip pendaftaran di perangkat Anda.</li>
                                 <li>Tunggu pengecekan dari Admin:
                                     <ul class="list-disc pl-4 mt-0.5 space-y-0.5">
                                         <li><strong>Jika data sudah masuk ke Cloud:</strong> file <code>.txt</code> <strong>tidak perlu dikirim</strong>.</li>
                                         <li><strong>Jika data belum masuk ke Cloud:</strong> Anda <strong>wajib mengirim file <code>.txt</code></strong> tersebut ke WhatsApp Admin agar dapat diimpor manual.</li>
                                     </ul>
                                 </li>
                             </ol>
                         </div>
                         <div class="mt-2.5">
                             <label class="block font-bold text-gray-700 text-[11px] mb-1">Pesan Konfirmasi Ringkas:</label>
                             <textarea id="hybridWaMessage" rows="5" readonly class="w-full bg-gray-50 border border-gray-300 rounded-lg p-2 font-mono text-[11px] text-gray-800 outline-none"></textarea>
                         </div>
                         <div class="grid grid-cols-2 gap-2 mt-3">
                             <button type="button" id="hybridCopyBtn" onclick="copyHybridWaMessage()" class="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 text-xs transition">
                                 <i class="bi bi-clipboard-fill"></i> Salin Pesan
                             </button>
                             <button type="button" onclick="openHybridWaManual()" class="w-full bg-green-600 hover:bg-green-700 text-white font-bold py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 text-xs transition shadow-sm">
                                 <i class="bi bi-whatsapp"></i> Kirim Pesan
                             </button>
                         </div>
                         <button type="button" id="hybridDownloadTxtBtn" onclick="downloadHybridBackupTxt()" class="w-full mt-2 bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-300 font-bold py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 text-xs transition">
                             <i class="bi bi-file-earmark-arrow-down-fill text-teal-700"></i> Unduh Cadangan (.txt)
                         </button>
                         <button type="button" onclick="finishHybridSubmit()" class="w-full mt-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold py-2 rounded-xl text-xs transition">
                             Selesai &amp; Tutup
                         </button>
                     </div>
                     <div id="hybridErrorContent" class="hidden text-left py-2">
                         <div class="text-center mb-3">
                             <div class="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center text-2xl mx-auto mb-2 shadow-inner">
                                 <i class="bi bi-exclamation-triangle-fill"></i>
                             </div>
                             <h4 class="text-base font-bold text-gray-900">Pendaftaran Belum Berhasil Terkirim</h4>
                             <p class="text-xs text-rose-700 mt-1 font-medium leading-relaxed">
                                 Data formulir &amp; berkas lampiran <strong>belum tersimpan</strong> di server panitia.
                             </p>
                         </div>
                         <div class="bg-amber-50 border border-amber-200 text-amber-950 text-xs p-3 rounded-xl mb-3 space-y-1.5 leading-relaxed">
                             <div class="font-bold flex items-center gap-1.5 text-amber-900">
                                 <i class="bi bi-shield-check"></i> Isian Formulir Anda Aman
                             </div>
                             <p>Seluruh isian data yang telah Anda ketik tetap tersimpan di formulir ini dan tidak hilang. Jangan menutup halaman jika ingin mencoba kirim ulang.</p>
                         </div>
                         <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-700 space-y-1.5">
                             <div class="font-bold text-slate-800">Saran Pemeriksaan:</div>
                             <ul class="list-disc pl-4 space-y-1 text-[11px] text-slate-600">
                                 <li>Pastikan koneksi internet ponsel/laptop aktif dan stabil (coba hubungkan ke Wi-Fi jika ada).</li>
                                 <li>Jika mengunggah foto berkas dari kamera, pastikan file terbaca jelas (sistem otomatis mengompresi ukuran).</li>
                                 <li>Server cloud mungkin sedang padat. Silakan klik tombol <strong>Coba Kirim Ulang Sekarang</strong> di bawah.</li>
                             </ul>
                         </div>
                         <div class="mt-2.5">
                             <label class="block font-bold text-slate-600 text-[11px] mb-1">Keterangan Teknis:</label>
                             <div id="hybridErrorDetail" class="w-full bg-rose-50/60 border border-rose-200 text-rose-800 rounded-lg p-2 font-mono text-[11px] break-words">
                                 -
                             </div>
                         </div>
                         <div class="mt-4 space-y-2">
                             <button type="button" id="hybridRetryBtn" onclick="proceedHybridSubmit()" class="w-full bg-teal-600 hover:bg-teal-700 text-white font-bold py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 shadow-md transition text-sm">
                                 <i class="bi bi-arrow-clockwise text-base"></i> Coba Kirim Ulang Sekarang
                             </button>
                             <div class="grid grid-cols-2 gap-2">
                                 <button type="button" onclick="closeHybridModal()" class="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold py-2 px-3 rounded-xl text-xs transition text-center">
                                     <i class="bi bi-pencil-square mr-1"></i> Periksa Berkas
                                 </button>
                                 <button type="button" onclick="openHybridHelpWa()" class="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2 px-3 rounded-xl text-xs transition shadow-sm text-center">
                                     <i class="bi bi-whatsapp mr-1"></i> Bantuan Panitia
                                 </button>
                             </div>
                         </div>
                     </div>
                 </div>
             </div>`;

             const cloudHelperJs = buildPsbStandaloneCloudHelperJs({
                 provider: backendProvider,
                 endpointObfuscatedExpr: obfuscatedEp,
                 driveFolderObfuscatedExpr: obfuscatedDf,
                 apiKey: backendProvider === 'gas' ? undefined : cloudApiKey,
                 publicKey: usesDualKeyProvider(backendProvider) ? cloudPublicKey : undefined,
                 supabaseBucket,
                 tahunAjaranAktif: localConfig.tahunAjaranAktif || settings.psbConfig?.tahunAjaranAktif || '',
                 jenjangId: localConfig.targetJenjangId,
                 gelombang: activeWaveNum,
                 sheetName: targetSheetName,
                 fieldLabelMapJson,
                 e2eePublicKey: e2eePsbActive ? settings.e2eeConfig?.publicKeySpki : undefined,
                 e2eeKeyId: e2eePsbActive ? settings.e2eeConfig?.keyId : undefined,
                 e2eeFingerprint: e2eePsbActive ? effectivePinnedFingerprint : undefined,
             });

             submitScript = `<script>
${cloudHelperJs}
function submitForm(){
    if(typeof window.__psbEnforceDeadline==='function'&&window.__psbEnforceDeadline()) return;
    const form=document.getElementById('psbForm');
    if(!validatePsbForm(form)) return;
    const modal=document.getElementById('hybridModal');
    if(modal){
        document.getElementById('hybridInitialContent').classList.remove('hidden');
        document.getElementById('hybridProgressContent').classList.add('hidden');
        document.getElementById('hybridDoneContent').classList.add('hidden');
        const errBox=document.getElementById('hybridErrorContent');
        if(errBox) errBox.classList.add('hidden');
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }
}
function closeHybridModal(){
    const modal=document.getElementById('hybridModal');
    if(modal){
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
}
async function proceedHybridSubmit(){
    if(typeof window.__psbEnforceDeadline==='function'&&window.__psbEnforceDeadline()) return;
    const form=document.getElementById('psbForm');
    const initBox=document.getElementById('hybridInitialContent');
    const progBox=document.getElementById('hybridProgressContent');
    const doneBox=document.getElementById('hybridDoneContent');
    const errorBox=document.getElementById('hybridErrorContent');
    const statusTitle=document.getElementById('hybridStatusTitle');
    const statusDesc=document.getElementById('hybridStatusDesc');
    const doneDesc=document.getElementById('hybridDoneDesc');
    const errorDetail=document.getElementById('hybridErrorDetail');

    initBox.classList.add('hidden');
    if(errorBox) errorBox.classList.add('hidden');
    if(doneBox) doneBox.classList.add('hidden');
    progBox.classList.remove('hidden');
    statusTitle.textContent="Langkah 1: Menyiapkan Data Pendaftaran...";
    statusDesc.textContent="Sedang memeriksa formulir dan berkas persyaratan...";

    try{
        const collected=await collectPsbFormPayload(form, function(msg){
            if(statusDesc) statusDesc.textContent=msg;
        });

        statusTitle.textContent="Langkah 2: Mengirim Data Pendaftaran...";
        statusDesc.textContent="";

        await dispatchPsbToCloud(form, collected, function(msg){
            if(statusDesc) statusDesc.textContent=msg;
        });

        // HANYA JIKA CLOUD BERHASIL, siapkan pesan konfirmasi WhatsApp resmi
        statusTitle.textContent="Langkah 3: Menyiapkan Konfirmasi WhatsApp...";
        statusDesc.textContent="Data tersimpan! Menyiapkan konfirmasi otomatis ke Admin...";

        const textOnlyData={};
        Object.keys(collected.data || {}).forEach(k=>{
            const v=collected.data[k];
            if(v===undefined||v===null) return;
            if(typeof v==='string'&&v.trim()==='') return;
            textOnlyData[k]=v;
        });
        const fileCount=collected.pendingFiles.length;
        for(let i=0;i<fileCount;i++){
            textOnlyData[collected.pendingFiles[i].targetKey+'_status']="[Tersimpan di Cloud]";
        }
        let waBackupObj=textOnlyData;
        if(typeof window.__esantriEncryptHybrid==='function'){
            waBackupObj=await window.__esantriEncryptHybrid(textOnlyData);
        }
        const jsonString=JSON.stringify(waBackupObj);
        const utf8Bytes=new TextEncoder().encode(jsonString);
        let binStr='';
        for(let i=0;i<utf8Bytes.length;i++){binStr+=String.fromCharCode(utf8Bytes[i]);}
        const encodedBackup=btoa(binStr);

        if(doneDesc){
            doneDesc.textContent = fileCount > 0
                ? ("Alhamdulillah, data pendaftaran dan " + fileCount + " berkas persyaratan Anda telah berhasil diterima dan tersimpan di sistem server panitia. Kirim konfirmasi ringkas ke WhatsApp Panitia PSB dan simpan file cadangan (.txt) sebagai arsip.")
                : "Alhamdulillah, data pendaftaran Anda telah berhasil diterima dan tersimpan di sistem server panitia (tanpa lampiran berkas). Kirim konfirmasi ringkas ke WhatsApp Panitia PSB dan simpan file cadangan (.txt) sebagai arsip.";
        }

        let displayNama=(typeof window.__esantriEncryptHybrid==='function') ? '[TERENKRIPSI E2EE]' : (textOnlyData.namaLengkap || textOnlyData.namaSantri || '-');
        let displayWali=(typeof window.__esantriEncryptHybrid==='function') ? '[TERENKRIPSI E2EE]' : (textOnlyData.namaWali || textOnlyData.namaAyah || textOnlyData.namaIbu || '-');
        let regNo=textOnlyData.nomorRegistrasi || '-';
        let fileStatusLine = fileCount > 0
            ? ("• Status Berkas: *✅ Berhasil Terunggah ke Server (" + fileCount + " berkas)*\\n")
            : "• Status Berkas: *Tidak Ada Berkas Dilampirkan*\\n";

        let message="*BUKTI PENDAFTARAN SANTRI BARU (PSB ONLINE)*\\n*"+${safeJsonForScript(settings.namaPonpes || 'Pondok Pesantren')}+"*\\n\\n";
        message+="Assalamu'alaikum Admin Panitia PSB,\\n";
        message+="Saya telah berhasil mengirim formulir pendaftaran santri baru secara online.\\n\\n";
        message+="*Detail Pendaftar:*\\n";
        message+="• No. Registrasi: *"+regNo+"*\\n";
        message+="• Nama Calon Santri: *"+displayNama+"*\\n";
        message+="• Jenjang: *"+${safeJsonForScript(jenjangName)}+"*\\n";
        message+="• Nama Wali: "+displayWali+"\\n";
        message+="• Status Server: *✅ Data Terkirim ke Cloud*\\n";
        message+=fileStatusLine+"\\n";
        message+="Mohon konfirmasi apakah data pendaftaran sudah masuk di sistem panitia.\\n";
        message+="_Catatan: Jika data belum masuk, saya akan mengirimkan file cadangan (.txt) melalui WhatsApp ini._\\n\\n";
        message+="--------------------------------------------------\\n";
        message+="dikirim dari eSantri Web by AI Projek | aiprojek01.my.id";

        let backupTxt="*CADANGAN DATA PENDAFTARAN SANTRI BARU (PSB ONLINE)*\\n*"+${safeJsonForScript(settings.namaPonpes || 'Pondok Pesantren')}+"*\\n";
        backupTxt+="No. Registrasi: "+regNo+"\\n";
        backupTxt+="Jenjang: "+${safeJsonForScript(jenjangName)}+"\\n";
        backupTxt+="Waktu Simpan: "+new Date().toLocaleString('id-ID')+"\\n\\n";
        backupTxt+="PENTING: Kirim file .txt ini ke WhatsApp Admin HANYA JIKA Admin mengonfirmasi data belum masuk di server Cloud.\\n";
        backupTxt+="Jangan mengubah atau menghapus baris di antara PSB_BACKUP_START dan PSB_BACKUP_END.\\n\\n";
        backupTxt+="PSB_BACKUP_START\\n"+encodedBackup+"\\nPSB_BACKUP_END\\n\\n";
        backupTxt+="--------------------------------------------------\\n";
        backupTxt+="dikirim dari eSantri Web by AI Projek | aiprojek01.my.id";

        window.__generatedHybridWaMessage = message;
        window.__generatedHybridBackupTxt = backupTxt;
        window.__generatedHybridBackupFileName = ('Cadangan_PSB_' + regNo + '.txt').replace(/[^a-zA-Z0-9._-]/g, '_');
        const hta = document.getElementById('hybridWaMessage');
        if(hta) hta.value = message;

        setTimeout(()=>{
            progBox.classList.add('hidden');
            doneBox.classList.remove('hidden');
        },400);

    }catch(error){
        console.error("Gagal mengirim formulir PSB ke Cloud:", error);
        progBox.classList.add('hidden');

        // Pastikan tidak ada pesan sukses palsu
        window.__generatedHybridWaMessage = '';
        window.__generatedHybridBackupTxt = '';
        const hta = document.getElementById('hybridWaMessage');
        if(hta) hta.value = '';
        if(doneBox) doneBox.classList.add('hidden');

        const errMsg=(error && error.message) || "Terjadi kendala jaringan saat menghubungi server panitia.";
        if(errorDetail) errorDetail.textContent=errMsg;
        if(errorBox) errorBox.classList.remove('hidden');
    }
}
async function copyHybridTextSafely(text){
    if(!text) return false;
    if(navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext){
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch(e) {}
    }
    const helper=document.createElement('textarea');
    helper.value=text;
    helper.setAttribute('aria-hidden','true');
    helper.style.position='fixed';
    helper.style.top='0';
    helper.style.left='-9999px';
    helper.style.width='1px';
    helper.style.height='1px';
    helper.style.opacity='0.01';
    helper.style.fontSize='16px';
    document.body.appendChild(helper);
    let copied=false;
    try {
        helper.focus({preventScroll:true});
    } catch(e) {
        try { helper.focus(); } catch(err) {}
    }
    try {
        helper.select();
        helper.setSelectionRange(0, text.length);
        copied=Boolean(document.execCommand && document.execCommand('copy'));
    } catch(e) {
        copied=false;
    } finally {
        try { document.body.removeChild(helper); } catch(e) {}
    }
    return copied;
}
function downloadHybridTextFile(filename, content){
    if(!content) return false;
    try {
        const blob=new Blob([content],{type:'text/plain;charset=utf-8'});
        const url=URL.createObjectURL(blob);
        const a=document.createElement('a');
        a.href=url;
        a.download=filename||'Cadangan_PSB.txt';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(()=>{ try { URL.revokeObjectURL(url); } catch(e) {} }, 1500);
        return true;
    } catch(e) {
        return false;
    }
}
async function copyHybridWaMessage(){
    const text = window.__generatedHybridWaMessage || document.getElementById('hybridWaMessage')?.value || '';
    const btn = document.getElementById('hybridCopyBtn');
    if(!text) return;
    const ok = await copyHybridTextSafely(text);
    if(ok && btn){
        const orig = btn.innerHTML;
        btn.innerHTML = '<i class="bi bi-check2-all text-emerald-300"></i> Tersalin!';
        setTimeout(()=>{ btn.innerHTML = orig; }, 3000);
    } else if(!ok) {
        alert('Browser perangkat ini membatasi fitur salin otomatis. Silakan tekan tombol "Kirim Pesan" atau "Unduh Cadangan (.txt)".');
    }
}
function downloadHybridBackupTxt(){
    const txt = window.__generatedHybridBackupTxt || '';
    if(!txt){
        alert('File cadangan belum siap. Pastikan pendaftaran sudah berhasil dikirim ke server.');
        return;
    }
    const ok = downloadHybridTextFile(window.__generatedHybridBackupFileName || 'Cadangan_PSB.txt', txt);
    if(!ok){
        alert('Gagal mengunduh file cadangan di browser ini.');
    }
}
function openHybridWaManual(){
    const message = window.__generatedHybridWaMessage || document.getElementById('hybridWaMessage')?.value || '';
    if(!message){
        alert('Pendaftaran belum berhasil dikirim ke server. Silakan coba kirim ulang terlebih dahulu.');
        return;
    }
    window.open('https://wa.me/${adminPhone}?text='+encodeURIComponent(message),'_blank','noopener,noreferrer');
}
function openHybridHelpWa(){
    const form=document.getElementById('psbForm');
    let santriName='';
    if(form){
        const nameInput=form.querySelector('[name="namaLengkap"]') || form.querySelector('[name="namaSantri"]') || form.querySelector('[name="nama_lengkap"]');
        santriName=nameInput && nameInput.value ? nameInput.value.trim() : '';
    }
    const errText=document.getElementById('hybridErrorDetail')?.textContent?.trim() || 'Koneksi / upload berkas terkendala';
    const msg="Assalamu'alaikum Admin Panitia PSB " + ${safeJsonForScript(settings.namaPonpes || 'Pondok Pesantren')} + ",\\n\\nSaya mengalami kendala teknis saat mengirim formulir pendaftaran santri baru secara online:\\n" +
        (santriName ? ("• Calon Santri: *" + santriName + "*\\n") : "") +
        "• Jenjang: " + ${safeJsonForScript(jenjangName)} + "\\n" +
        "• Keterangan Kendala: " + errText + "\\n\\n" +
        "Data formulir dan berkas saya belum berhasil masuk ke server panitia. Mohon panduan teknis dari panitia. Terima kasih.";
    window.open('https://wa.me/${adminPhone}?text=' + encodeURIComponent(msg), '_blank', 'noopener,noreferrer');
}
function finishHybridSubmit(){
    closeHybridModal();
    const form=document.getElementById('psbForm');
    if(form) form.reset();
}
</script>`;
        }

        // --- INJECT DEADLINE LOGIC ---
        const deadlineCheckScript = `
        <script>
            (function() {
                const deadlineStr = ${safeJsonForScript((localConfig.registrationDeadline || '').trim())};
                const deadlineTimeStr = ${safeJsonForScript((localConfig.registrationDeadline || '').trim() ? (localConfig.registrationDeadlineTime || '').trim() : '')};
                if (!deadlineStr) return;

                const dm = deadlineStr.match(/^(\\d{4})-(\\d{2})-(\\d{2})/);
                const tm = deadlineTimeStr.match(/^([01]?\\d|2[0-3]):([0-5]\\d)$/);
                const hasExplicitTime = Boolean(tm);
                const limit = dm
                    ? (hasExplicitTime
                        ? new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]), 0, 0)
                        : new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), 23, 59, 59, 999))
                    : new Date(deadlineStr);
                if (isNaN(limit.getTime())) return;
                if (!dm) {
                    if (hasExplicitTime) limit.setHours(Number(tm[1]), Number(tm[2]), 0, 0);
                    else limit.setHours(23, 59, 59, 999);
                }

                const pad2 = function(n) { return String(n).padStart(2, '0'); };
                const timeLabel = hasExplicitTime ? (pad2(tm[1]) + ':' + tm[2]) : '23:59';
                const dateLabel = limit.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
                const fullLabel = dateLabel + ' pukul ' + timeLabel;
                let locked = false;
                let timerId = null;

                function formatCountdown(ms) {
                    const sec = Math.max(0, Math.floor(ms / 1000));
                    const hrs = Math.floor(sec / 3600);
                    const mins = Math.floor((sec % 3600) / 60);
                    const secs = sec % 60;
                    return pad2(hrs) + ':' + pad2(mins) + ':' + pad2(secs);
                }

                function updateInfoBanner() {
                    const form = document.getElementById('psbForm');
                    if (!form || locked) return;
                    let info = document.getElementById('psb-deadline-info-banner');
                    if (!info) {
                        info = document.createElement('div');
                        info.id = 'psb-deadline-info-banner';
                        info.className = 'no-print bg-amber-50 border-l-4 border-amber-500 text-amber-900 p-3.5 mb-5 rounded shadow-sm break-inside-avoid text-xs flex flex-wrap items-center justify-between gap-2';
                        form.insertBefore(info, form.firstChild);
                    }
                    const remain = limit.getTime() - Date.now();
                    const cdHtml = (remain > 0 && remain <= 86400000)
                        ? '<span class="px-2 py-0.5 rounded bg-amber-200/80 text-amber-950 font-mono font-bold whitespace-nowrap">Sisa ' + formatCountdown(remain) + '</span>'
                        : '';
                    info.innerHTML = '<div class="flex items-center gap-2"><i class="bi bi-clock-history text-amber-600 text-base shrink-0"></i><span>Batas akhir pengisian formulir: <strong>' + fullLabel + '</strong> (waktu perangkat).</span></div>' + cdHtml;
                }

                function enforceDeadline() {
                    if (Date.now() <= limit.getTime()) return false;
                    if (locked) return true;
                    locked = true;
                    if (timerId) { clearInterval(timerId); timerId = null; }

                    const info = document.getElementById('psb-deadline-info-banner');
                    if (info && info.parentNode) info.parentNode.removeChild(info);

                    const hybridModal = document.getElementById('hybridModal');
                    if (hybridModal) {
                        hybridModal.classList.add('hidden');
                        hybridModal.classList.remove('flex');
                    }

                    const form = document.getElementById('psbForm');
                    const btn = document.getElementById('submit-btn');
                    if (form && btn) {
                        const inputs = form.querySelectorAll('input, select, textarea, button');
                        inputs.forEach(function(el) { el.disabled = true; });
                        btn.innerHTML = "<i class='bi bi-lock-fill'></i> Pendaftaran Ditutup";
                        btn.className = "w-full flex justify-center items-center gap-2 bg-gray-400 text-white font-bold py-3 rounded-lg cursor-not-allowed";
                        btn.onclick = null;

                        if (!document.getElementById('psb-deadline-closed-banner')) {
                            const banner = document.createElement('div');
                            banner.id = 'psb-deadline-closed-banner';
                            banner.className = 'bg-red-100 border-l-4 border-red-500 text-red-700 p-4 mb-6 rounded shadow-sm break-inside-avoid';
                            banner.innerHTML = '<div class="flex items-center gap-2"><i class="bi bi-exclamation-circle-fill text-xl shrink-0"></i><div><p class="font-bold">Mohon Maaf</p><p class="text-sm">Masa pendaftaran telah berakhir pada tanggal ' + fullLabel + '.</p></div></div>';
                            form.insertBefore(banner, form.firstChild);
                        }
                    }
                    return true;
                }

                window.__psbEnforceDeadline = enforceDeadline;
                if (!enforceDeadline()) {
                    updateInfoBanner();
                    timerId = setInterval(function() {
                        if (!enforceDeadline()) updateInfoBanner();
                    }, 1000);
                }
            })();
            (function() {
                var warnEl = document.getElementById('psb-e2ee-crypto-warning');
                var e2eeActive = ${Boolean(settings.e2eeConfig?.enabled && settings.e2eeConfig?.modules?.psb && settings.e2eeConfig?.publicKeySpki)};
                if (warnEl && e2eeActive && (!window.crypto || !window.crypto.subtle)) {
                    warnEl.style.display = 'flex';
                }
            })();
        </script>
        `;

        const effectivePaper = printOptions?.paperSize || printPaperSize || 'A4';
        const effectiveScaleMode = printOptions?.scaleMode || 'auto';
        const isFitOnePage = effectiveScaleMode === 'fit_1_page' && typeof printOptions?.fitScale === 'number';
        const fitScaleVal = isFitOnePage ? Math.min(1, Math.max(0.32, printOptions!.fitScale!)) : 1;
        const manualPercentScale = ['95', '90', '85', '80', '75'].includes(effectiveScaleMode)
            ? Number(effectiveScaleMode) / 100
            : 1;
        const pageWcm = effectivePaper === 'F4' ? 21.5 : 21;
        const pageHcm = effectivePaper === 'F4' ? 33 : 29.7;
        const safeHcm = Number((pageHcm - 0.05).toFixed(2));
        const pageSizeCss = effectivePaper === 'F4' ? '21.5cm 33cm' : 'A4 portrait';
        const naturalWidthPx = printOptions?.naturalWidthPx || (effectivePaper === 'F4' ? 722 : 703);
        const useHostStyles = Boolean(printOptions?.hostStylesHtml);
        const hasFileUploadField = (localConfig.customFields || []).some((f) => f.type === 'file');
        const unencryptedAttachmentNoticeHtml = '';

        return `<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
    <title>Formulir PSB - ${safePonpesName}</title>
    <!-- Fonts & Icons -->
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&family=Playfair+Display:ital,wght@0,600;0,700;0,800;1,600&family=Comic+Neue:wght@400;700&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css">
    ${useHostStyles ? printOptions!.hostStylesHtml : `<!-- Tailwind CSS CDN -->
    <script src="https://cdn.tailwindcss.com"></script>
    <script>
        tailwind.config = {
            theme: {
                extend: {
                    fontFamily: {
                        sans: ['"Plus Jakarta Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
                        serif: ['"Playfair Display"', 'Georgia', 'serif'],
                        comic: ['"Comic Neue"', 'Comic Sans MS', 'cursive', 'sans-serif']
                    }
                }
            }
        };
    </script>`}
    <style>
        ${standaloneStyles}
        /* Theme Fallbacks & Specific Overrides */
        .font-comic { font-family: "Comic Neue", "Comic Sans MS", cursive, sans-serif !important; }
        .font-serif { font-family: "Playfair Display", Georgia, serif !important; }
        .font-sans { font-family: "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif !important; }
        
        .screen-only { display: block; }
        .print-only { display: none; }

        @media print {
            @page {
                size: ${pageSizeCss};
                margin: ${isFitOnePage ? '0' : '10mm 12mm'};
            }
            html, body {
                background: #ffffff !important;
                background-color: #ffffff !important;
                color: #000000 !important;
                margin: 0 !important;
                padding: 0 !important;
                min-height: 0 !important;
                height: auto !important;
                filter: none !important;
                -webkit-filter: none !important;
                backdrop-filter: none !important;
                -webkit-backdrop-filter: none !important;
                text-rendering: geometricPrecision !important;
                -webkit-font-smoothing: antialiased !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
            }
            *, *::before, *::after {
                box-shadow: none !important;
                -webkit-box-shadow: none !important;
                text-shadow: none !important;
                filter: none !important;
                -webkit-filter: none !important;
                backdrop-filter: none !important;
                -webkit-backdrop-filter: none !important;
                transition: none !important;
                animation: none !important;
            }
            .no-print, .screen-only { display: none !important; }
            .print-only { display: block !important; }
            .printable-content-wrapper {
                box-shadow: none !important;
                margin: 0 !important;
                transform: none !important;
            }
            #psb-standalone-sheet {
                background: #ffffff !important;
                color: #000000 !important;
                box-shadow: none !important;
                border: none !important;
                border-radius: 0 !important;
                margin: 0 !important;
                max-width: none !important;
                width: 100% !important;
                padding: 0 !important;
                overflow: visible !important;
            }
            ${isFitOnePage ? `
            .psb-vector-fit-page {
                display: block !important;
                position: relative !important;
                width: ${pageWcm}cm !important;
                height: ${safeHcm}cm !important;
                max-height: ${safeHcm}cm !important;
                padding: 0.9cm 1.1cm !important;
                margin: 0 auto !important;
                box-sizing: border-box !important;
                overflow: hidden !important;
                page-break-inside: avoid !important;
                break-inside: avoid !important;
                background: #ffffff !important;
            }
            .psb-vector-fit-viewport {
                position: relative !important;
                width: ${Math.round(naturalWidthPx * fitScaleVal)}px !important;
                height: 100% !important;
                margin: 0 auto !important;
                overflow: visible !important;
            }
            #psb-standalone-sheet {
                position: absolute !important;
                top: 0 !important;
                left: 0 !important;
                width: ${naturalWidthPx}px !important;
                transform: scale(${fitScaleVal}) !important;
                transform-origin: top left !important;
            }
            ` : manualPercentScale < 1 ? `
            #psb-standalone-sheet {
                zoom: ${manualPercentScale} !important;
            }
            ` : ''}
        }
    </style>
</head>
<body class="${bodyClass}">
<div class="psb-vector-fit-page"><div class="psb-vector-fit-viewport"><div id="psb-standalone-sheet" class="${wrapperClass}">${headerHtml}<noscript><div class="no-print mb-5 bg-rose-50 border border-rose-300 text-rose-900 rounded-lg p-3.5 text-xs"><strong>JavaScript Tidak Aktif:</strong> Jika membuka file formulir lewat penampil dokumen WhatsApp/File Manager, silakan buka melalui aplikasi browser (<strong>Google Chrome / Safari</strong>) agar tombol Kirim Formulir berfungsi.</div></noscript><div id="psb-e2ee-crypto-warning" style="display:none;" class="no-print mb-5 bg-amber-50 border border-amber-300 text-amber-900 rounded-lg p-3.5 text-xs flex items-start gap-2.5"><i class="bi bi-shield-exclamation text-amber-600 text-lg shrink-0"></i><div><p class="font-bold">Koneksi Aman (HTTPS) Diperlukan</p><p class="mt-0.5 leading-relaxed">Fitur keamanan pengiriman data (E2EE) tidak aktif karena halaman tidak dibuka melalui tautan <strong>HTTPS</strong> resmi. Silakan buka ulang melalui tautan formulir resmi panitia.</p></div></div><form id="psbForm" onsubmit="event.preventDefault();"><div class="mb-6 break-inside-avoid"><label class="block font-bold mb-1 text-gray-700 print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">Jenjang Pendidikan</label><div class="font-bold text-lg p-2 bg-gray-50 border-b border-gray-300 print:border-none print:bg-transparent print:p-0 print:text-black ${style === 'classic' ? 'bg-transparent border-b-2 border-gray-300' : ''}">${escapePsbHtml(jenjangName)}</div><input type="hidden" name="jenjangId" value="${localConfig.targetJenjangId||''}" /><input type="hidden" name="gelombang" value="${activeWaveNum}" /></div><div aria-hidden="true" style="position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;"><label for="psb_hp_field">Website</label><input id="psb_hp_field" type="text" name="_hp" value="" tabindex="-1" autocomplete="off" /></div>${activeFieldsHtml}${localConfig.requiredDocuments.length>0?`<div class="mt-8 mb-6 p-4 border rounded-lg break-inside-avoid print:border-black print:bg-white ${style === 'classic' ? 'border-[#1B4D3E]/30 bg-[#f0fdf4]/30' : ''}"><h4 class="font-bold mb-3 print:text-black ${style === 'classic' ? 'text-[#1B4D3E] font-serif' : ''}">Checklist Persyaratan Berkas (Bawa Fisik)</h4><div class="grid grid-cols-1 md:grid-cols-2 gap-3">${docsHtml}</div></div>`:''}${customFieldsHtml}${unencryptedAttachmentNoticeHtml}<div class="mt-8 no-print space-y-3"><div id="psb-validation-banner" role="alert" style="display:none;" class="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"></div><button type="button" id="submit-btn" onclick="submitForm()" class="w-full flex justify-center items-center gap-2 ${buttonColor} text-white font-bold py-3 rounded-lg transition shadow-md"><i class="bi bi-send-fill text-xl"></i> Kirim Formulir</button>${buttonSubtext ? `<p class="text-xs text-center text-emerald-700 mt-2 flex items-center justify-center gap-1 font-medium"><i class="bi bi-shield-lock-fill"></i> ${buttonSubtext}</p>` : ''}</div><div class="mt-8 pt-4 border-t border-gray-300 text-center text-xs text-gray-600"><div>Tahun Ajaran ${psbYearDisplay} • Gelombang ${activeWaveNum}</div><div class="mt-1">dibuat dengan aplikasi eSantri Web by AI Projek | aiprojek01.my.id</div></div></form>${closeDiv}</div></div></div><script>
function insertMd(elemId, before, after) {
    after = after || '';
    var el = document.getElementById(elemId);
    if (!el) return;
    var start = el.selectionStart || 0;
    var end = el.selectionEnd || 0;
    var current = el.value || '';
    var sel = current.substring(start, end) || 'teks';
    var rep = before + sel + after;
    el.value = current.substring(0, start) + rep + current.substring(end);
    el.focus();
    el.setSelectionRange(start + before.length, start + before.length + sel.length);
}
window.sanitizePhoneInput = function(val) {
    if (!val) return '';
    var digits = String(val).replace(/[^0-9]/g, '');
    if (!digits) return '';
    if (digits.indexOf('62') === 0) return '0' + digits.substring(2);
    if (digits.indexOf('8') === 0) return '0' + digits;
    return digits;
};
(function initPsbDdMmYyyyInputs() {
    var ISO_RE = /^(\\d{4})-(\\d{2})-(\\d{2})(?:[T\\s].*)?$/;
    var DMY_RE = /^(\\d{1,2})[/\\-.](\\d{1,2})[/\\-.](\\d{4})$/;
    function isValidDateParts(d, m, y) {
        if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1) return false;
        var probe = new Date(y, m - 1, d);
        return probe.getFullYear() === y && probe.getMonth() === m - 1 && probe.getDate() === d;
    }
    function isoToDmy(iso) {
        if (!iso) return '';
        var match = String(iso).trim().match(ISO_RE);
        if (!match) return '';
        var y = Number(match[1]), m = Number(match[2]), d = Number(match[3]);
        if (!isValidDateParts(d, m, y)) return '';
        return String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0') + '/' + y;
    }
    function dmyToIso(raw) {
        if (!raw) return '';
        var t = String(raw).trim();
        var im = t.match(ISO_RE);
        if (im) {
            var iy = Number(im[1]), imo = Number(im[2]), id = Number(im[3]);
            return isValidDateParts(id, imo, iy)
                ? String(iy).padStart(4, '0') + '-' + String(imo).padStart(2, '0') + '-' + String(id).padStart(2, '0')
                : '';
        }
        var dm = t.match(DMY_RE);
        if (dm) {
            var d = Number(dm[1]), m = Number(dm[2]), y = Number(dm[3]);
            return isValidDateParts(d, m, y)
                ? String(y).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0')
                : '';
        }
        return '';
    }
    function maskDmy(raw) {
        var t = String(raw || '').trim();
        if (!t) return '';
        var im = t.match(ISO_RE);
        if (im) {
            var iy = Number(im[1]), imo = Number(im[2]), id = Number(im[3]);
            if (isValidDateParts(id, imo, iy)) {
                return String(id).padStart(2, '0') + '/' + String(imo).padStart(2, '0') + '/' + iy;
            }
        }
        var digits = String(raw || '').replace(/\\D/g, '').slice(0, 8);
        if (digits.length <= 2) return digits;
        if (digits.length <= 4) return digits.slice(0, 2) + '/' + digits.slice(2);
        return digits.slice(0, 2) + '/' + digits.slice(2, 4) + '/' + digits.slice(4);
    }

    var inputs = document.querySelectorAll('input[type="date"], input[data-psb-date="true"]');
    var bindings = [];
    var isDarkStyle = ${JSON.stringify(style === 'dark')};

    inputs.forEach(function(orig) {
        if (orig.dataset.psbDateEnhanced === '1') return;
        var fieldName = orig.getAttribute('name') || '';
        var initialIso = dmyToIso(orig.value || '');
        var isRequired = orig.hasAttribute('required');
        var origClass = orig.className || '';
        var parent = orig.parentNode;
        if (!parent) return;

        var wrap = document.createElement('div');
        wrap.className = 'relative flex items-center w-full';

        var visible = document.createElement('input');
        visible.type = 'text';
        visible.setAttribute('inputmode', 'numeric');
        visible.setAttribute('autocomplete', 'off');
        visible.setAttribute('maxlength', '10');
        visible.setAttribute('placeholder', 'dd/mm/yyyy');
        visible.setAttribute('title', 'Format tanggal: dd/mm/yyyy (Hari/Bulan/Tahun)');
        visible.setAttribute('data-date-format', 'dd/mm/yyyy');
        visible.setAttribute('data-psb-date-enhanced', '1');
        visible.className = origClass + ' pr-9';
        if (isRequired) visible.required = true;
        if (orig.id) visible.id = orig.id;
        if (orig.disabled) visible.disabled = true;
        visible.value = isoToDmy(initialIso);

        var hidden = document.createElement('input');
        hidden.type = 'hidden';
        if (fieldName) hidden.name = fieldName;
        hidden.value = initialIso;

        var pickerWrap = document.createElement('div');
        pickerWrap.className = 'no-print absolute inset-y-0 right-0 flex items-center justify-center w-9 overflow-hidden';
        pickerWrap.title = 'Pilih tanggal dari kalender';

        var iconBtn = document.createElement('button');
        iconBtn.type = 'button';
        iconBtn.tabIndex = -1;
        iconBtn.className = 'pointer-events-none flex items-center justify-center w-full h-full ' + (isDarkStyle ? 'text-slate-300' : 'text-gray-500');
        iconBtn.innerHTML = '<i class="bi bi-calendar3 text-sm"></i>';

        var nativePicker = document.createElement('input');
        nativePicker.type = 'date';
        nativePicker.tabIndex = -1;
        nativePicker.setAttribute('aria-hidden', 'true');
        nativePicker.setAttribute('data-psb-date-enhanced', '1');
        nativePicker.className = 'absolute inset-0 w-full h-full opacity-0 cursor-pointer';
        nativePicker.value = initialIso;
        if (orig.min) nativePicker.min = orig.min;
        if (orig.max) nativePicker.max = orig.max;
        if (orig.disabled) nativePicker.disabled = true;

        function setInvalid(msg) {
            visible.setCustomValidity(msg || '');
            if (msg) {
                visible.classList.add('border-red-500', 'ring-1', 'ring-red-400');
            } else {
                visible.classList.remove('border-red-500', 'ring-1', 'ring-red-400');
            }
        }

        function syncFromVisible(strict) {
            var masked = maskDmy(visible.value);
            if (visible.value !== masked) visible.value = masked;
            if (!masked) {
                hidden.value = '';
                nativePicker.value = '';
                setInvalid('');
                return;
            }
            if (masked.length === 10) {
                var iso = dmyToIso(masked);
                if (!iso) {
                    hidden.value = '';
                    nativePicker.value = '';
                    setInvalid('Tanggal tidak valid. Gunakan format dd/mm/yyyy.');
                } else {
                    hidden.value = iso;
                    nativePicker.value = iso;
                    setInvalid('');
                }
            } else if (strict) {
                hidden.value = '';
                nativePicker.value = '';
                setInvalid('Lengkapi tanggal dengan format dd/mm/yyyy.');
            } else {
                setInvalid('');
            }
        }

        visible.addEventListener('input', function() { syncFromVisible(false); });
        visible.addEventListener('blur', function() { syncFromVisible(true); });
        visible.addEventListener('paste', function(e) {
            var txt = (e.clipboardData || window.clipboardData) ? (e.clipboardData || window.clipboardData).getData('text') : '';
            if (!txt) return;
            e.preventDefault();
            visible.value = maskDmy(txt);
            syncFromVisible(true);
        });
        nativePicker.addEventListener('change', function() {
            var iso = dmyToIso(nativePicker.value);
            hidden.value = iso;
            visible.value = isoToDmy(iso);
            setInvalid('');
        });
        nativePicker.addEventListener('click', function() {
            try {
                if (typeof nativePicker.showPicker === 'function') nativePicker.showPicker();
            } catch (_) {}
        });

        pickerWrap.appendChild(iconBtn);
        pickerWrap.appendChild(nativePicker);
        wrap.appendChild(visible);
        wrap.appendChild(hidden);
        wrap.appendChild(pickerWrap);
        parent.replaceChild(wrap, orig);

        bindings.push({ visible: visible, hidden: hidden, nativePicker: nativePicker, setInvalid: setInvalid });
    });

    var psbForm = document.getElementById('psbForm');
    if (psbForm && bindings.length > 0) {
        psbForm.addEventListener('reset', function() {
            setTimeout(function() {
                bindings.forEach(function(b) {
                    b.visible.value = '';
                    b.hidden.value = '';
                    b.nativePicker.value = '';
                    b.setInvalid('');
                });
            }, 0);
        });
    }
})();
</script>
${modalHtml}${submitScript}${deadlineCheckScript}</body></html>`;
    };

    const handleDownloadPdf = () => {
        // Collect already-compiled host styles so vector printing never races against external CDN scripts
        let hostStylesHtml = '';
        document.querySelectorAll('style, link[rel="stylesheet"]').forEach(node => {
            hostStylesHtml += node.outerHTML;
        });

        const naturalWidthPx = printPaperSize === 'F4' ? 729 : 710; // ~19.3cm / ~18.8cm printable width at 96dpi
        const availableHeightPx = printPaperSize === 'F4' ? 1175 : 1050; // printable height inside 0.9cm top/bottom padding

        const launchVectorIframePrint = (computedFitScale?: number) => {
            const html = generateHtml(false, {
                paperSize: printPaperSize,
                scaleMode: printScaleMode,
                fitScale: computedFitScale,
                naturalWidthPx,
                hostStylesHtml
            });

            const iframe = document.createElement('iframe');
            iframe.style.position = 'fixed';
            iframe.style.left = '0';
            iframe.style.top = '0';
            iframe.style.width = printPaperSize === 'F4' ? '215mm' : '210mm';
            iframe.style.height = printPaperSize === 'F4' ? '330mm' : '297mm';
            iframe.style.border = '0';
            iframe.style.opacity = '0';
            iframe.style.pointerEvents = 'none';
            iframe.style.zIndex = '-9999';
            document.body.appendChild(iframe);

            const doc = iframe.contentWindow?.document;
            if (!doc) {
                document.body.removeChild(iframe);
                showToast('Gagal menyiapkan dokumen cetak formulir.', 'error');
                return;
            }

            doc.open();
            doc.write(html);
            doc.close();

            let printTriggered = false;
            const triggerOnce = () => {
                if (printTriggered) return;
                printTriggered = true;
                try {
                    iframe.contentWindow?.focus();
                    iframe.contentWindow?.print();
                } catch (err) {
                    console.error('Print error:', err);
                }
            };

            const waitForAssets = () => {
                const win = iframe.contentWindow;
                const idoc = win?.document;
                if (!win || !idoc) {
                    triggerOnce();
                    return;
                }
                const imgs = Array.from(idoc.images || []);
                const imgPromises = imgs.map(img =>
                    img.complete
                        ? Promise.resolve()
                        : new Promise<void>(resolve => {
                              img.addEventListener('load', () => resolve(), { once: true });
                              img.addEventListener('error', () => resolve(), { once: true });
                          })
                );
                const fontPromise = idoc.fonts?.ready ? idoc.fonts.ready.catch(() => {}) : Promise.resolve();
                Promise.all([Promise.all(imgPromises), fontPromise]).then(() => {
                    requestAnimationFrame(() => {
                        requestAnimationFrame(() => {
                            setTimeout(triggerOnce, 150);
                        });
                    });
                });
            };

            if (doc.readyState === 'complete') {
                waitForAssets();
            } else {
                iframe.onload = waitForAssets;
            }
            setTimeout(triggerOnce, 3000);
            setTimeout(() => {
                if (document.body.contains(iframe)) {
                    document.body.removeChild(iframe);
                }
            }, 60000);
        };

        if (printScaleMode === 'fit_1_page') {
            // Measure exact print-mode height in an offscreen measurement iframe (hiding .no-print buttons, showing .print-only boxes)
            const measureIframe = document.createElement('iframe');
            measureIframe.style.position = 'fixed';
            measureIframe.style.left = '-9999px';
            measureIframe.style.top = '0';
            measureIframe.style.width = `${naturalWidthPx}px`;
            measureIframe.style.height = '1200px';
            measureIframe.style.visibility = 'hidden';
            measureIframe.style.pointerEvents = 'none';
            document.body.appendChild(measureIframe);

            const mDoc = measureIframe.contentWindow?.document;
            if (!mDoc) {
                document.body.removeChild(measureIframe);
                launchVectorIframePrint(0.75);
                return;
            }

            const measureHtml = generateHtml(true, {
                paperSize: printPaperSize,
                scaleMode: 'auto',
                naturalWidthPx,
                hostStylesHtml: `${hostStylesHtml}<style>
                    html, body { margin: 0 !important; padding: 0 !important; width: ${naturalWidthPx}px !important; background: #fff !important; }
                    .no-print, .screen-only { display: none !important; }
                    .print-only { display: block !important; }
                    #psb-standalone-sheet { padding: 0 !important; margin: 0 !important; max-width: none !important; width: ${naturalWidthPx}px !important; border: none !important; box-shadow: none !important; }
                </style>`
            });

            mDoc.open();
            mDoc.write(measureHtml);
            mDoc.close();

            const finishMeasure = () => {
                const fontReady = mDoc.fonts?.ready ? mDoc.fonts.ready.catch(() => {}) : Promise.resolve();
                fontReady.then(() => {
                    requestAnimationFrame(() => {
                        const sheetEl = mDoc.getElementById('psb-standalone-sheet');
                        const rawHeight = sheetEl ? sheetEl.scrollHeight : (mDoc.body?.scrollHeight || availableHeightPx);
                        if (document.body.contains(measureIframe)) {
                            document.body.removeChild(measureIframe);
                        }
                        const ratio = rawHeight > 0 ? Math.min(1, Number(((availableHeightPx / rawHeight) * 0.985).toFixed(4))) : 1;
                        launchVectorIframePrint(ratio);
                    });
                });
            };

            if (mDoc.readyState === 'complete') {
                finishMeasure();
            } else {
                measureIframe.onload = finishMeasure;
            }
        } else {
            launchVectorIframePrint();
        }
    };

    const handleDownloadForm = () => {
        if (submissionMethod !== 'whatsapp' && usesDualKeyProvider(backendProvider)) {
            const cleanPub = cloudPublicKey.trim();
            const pubLabel = backendProvider === 'gas' ? 'PUBLIC_KEY' : 'PUBLIC_WRITE_KEY';
            if (!cleanPub) {
                showToast(`Isi Kunci Kirim Publik (${pubLabel}) terlebih dahulu sebelum mengunduh HTML formulir.`, 'error');
                return;
            }
            if (cleanPub === cloudAdminKey.trim()) {
                showToast(`${pubLabel} tidak boleh sama dengan ADMIN_KEY.`, 'error');
                return;
            }
        }
        if (submissionMethod !== 'whatsapp' && backendProvider === 'supabase') {
            const cleanKey = cloudApiKey.trim();
            if (!cleanKey) {
                showToast('Isi Supabase Anon / Publishable Key terlebih dahulu sebelum mengunduh HTML formulir.', 'error');
                return;
            }
            if (isSupabaseSecretKey(cleanKey)) {
                showToast('Dilarang memakai sb_secret_ key di formulir HTML publik! Gunakan Anon / Publishable Key.', 'error');
                return;
            }
        }
        if ((submissionMethod === 'whatsapp' || submissionMethod === 'hybrid') && !resolvedAdminWa) {
            showToast('Isi Nomor WhatsApp Admin PSB terlebih dahulu sebelum mengunduh HTML formulir.', 'error');
            return;
        }
        const html = generateHtml();
        const blob = new Blob([html], { type: 'text/html' });
        const targetJenjang = settings.jenjang.find((j) => j.id === localConfig.targetJenjangId);
        const jenjangName = targetJenjang ? targetJenjang.nama.replace(/\s+/g, '_') : 'Umum';
        const cleanName = (templateName || `Form_PSB_${jenjangName}`).replace(/[/\\?%*:|"<>]/g, '_');
        triggerBlobDownload(blob, `${cleanName}.html`);
    };

    useEffect(() => {
        const iframe = document.getElementById('preview-frame') as HTMLIFrameElement;
        if (iframe) {
            const html = generateHtml(true);
            iframe.srcdoc = html;
            iframe.onload = () => {
                try {
                    if (iframe.contentWindow?.document?.body) {
                        const h = iframe.contentWindow.document.body.scrollHeight;
                        if (h > 500) {
                            iframe.style.height = `${h + 60}px`;
                        }
                    }
                } catch {
                    // cross-origin safety
                }
            };
        }
    }, [localConfig, settings, templateName, submissionMethod, backendProvider, googleScriptUrl, cloudApiKey, cloudPublicKey, driveFolderId, supabaseBucket, effectivePinnedFingerprint]);


    return (
        <div className="flex flex-col gap-4">
            {/* Mobile View Toggle */}
            <div className="lg:hidden flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200">
                <button
                    type="button"
                    onClick={() => setMobileTab('config')}
                    className={`flex-1 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                        mobileTab === 'config'
                            ? 'bg-teal-700 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                    <i className="bi bi-sliders text-sm"></i>
                    <span>Desain &amp; Pengaturan</span>
                </button>
                <button
                    type="button"
                    onClick={() => setMobileTab('preview')}
                    className={`flex-1 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                        mobileTab === 'preview'
                            ? 'bg-teal-700 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                    <i className="bi bi-eye-fill text-sm"></i>
                    <span>Pratinjau Live Form</span>
                </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-0 lg:h-[calc(100vh-200px)]">
                <div className={`lg:col-span-4 bg-white p-4 sm:p-6 rounded-xl shadow-md overflow-y-auto ${mobileTab === 'config' ? 'block' : 'hidden lg:block'} h-auto lg:h-full space-y-6 text-sm`}>
                
                {/* 1. CONFIG UTAMA */}
                <div>
                    <h3 className="font-bold text-gray-700 mb-4 border-b pb-2">1. Konfigurasi Dasar</h3>
                    <div className="space-y-3">
                        <div>
                            <label className="block text-xs font-bold text-gray-500 mb-1">Judul Formulir</label>
                            <input type="text" value={templateName} onChange={e => setTemplateName(e.target.value)} placeholder="Contoh: Pendaftaran Gelombang 1" className="w-full border rounded p-2 text-sm" />
                        </div>
                        <div className="bg-teal-50/60 border border-teal-200 rounded-lg p-3 space-y-2">
                            <div className="flex items-center justify-between">
                                <label className="block text-xs font-bold text-teal-900">Tahun Ajaran PSB</label>
                                <div className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => setLocalConfig({ ...localConfig, tahunAjaranAktif: pondokActiveYear })}
                                        className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                                            localConfig.tahunAjaranAktif === pondokActiveYear
                                                ? 'bg-teal-700 text-white border-teal-700'
                                                : 'bg-white text-teal-700 border-teal-300 hover:bg-teal-100'
                                        }`}
                                        title={`Gunakan Tahun Ajaran Aktif (${pondokActiveYear})`}
                                    >
                                        TA Aktif ({pondokActiveYear})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setLocalConfig({ ...localConfig, tahunAjaranAktif: pondokNextYear })}
                                        className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                                            localConfig.tahunAjaranAktif === pondokNextYear
                                                ? 'bg-teal-700 text-white border-teal-700'
                                                : 'bg-white text-teal-700 border-teal-300 hover:bg-teal-100'
                                        }`}
                                        title={`Gunakan Tahun Ajaran Depan (${pondokNextYear})`}
                                    >
                                        TA Depan ({pondokNextYear})
                                    </button>
                                </div>
                            </div>
                            <input
                                type="text"
                                list="psb-academic-years"
                                value={localConfig.tahunAjaranAktif || ''}
                                onChange={e => setLocalConfig({ ...localConfig, tahunAjaranAktif: e.target.value })}
                                placeholder="Contoh: 2026/2027"
                                className="w-full bg-white border border-teal-300 rounded p-2 text-sm font-bold text-teal-950"
                            />
                            <datalist id="psb-academic-years">
                                {psbYearOptions.map(yr => (
                                    <option key={yr} value={yr} />
                                ))}
                            </datalist>
                            <p className="text-[11px] text-teal-700 leading-tight">
                                <i className="bi bi-info-circle mr-1"></i>
                                Seringkali PSB dibuka lebih awal untuk tahun ajaran berikutnya. Anda bebas mengatur Tahun Ajaran PSB di sini tanpa mengubah Tahun Ajaran Aktif pondok.
                            </p>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label className="block text-xs font-bold text-gray-500 mb-1">Target Jenjang</label>
                                <select value={localConfig.targetJenjangId || 0} onChange={e => setLocalConfig({...localConfig, targetJenjangId: parseInt(e.target.value)})} className="w-full border rounded p-2 text-sm">
                                    <option value={0}>-- Pilih Jenjang --</option>
                                    {settings.jenjang.map(j => <option key={j.id} value={j.id}>{j.nama}</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-gray-500 mb-1">Gelombang Pendaftaran</label>
                                <select
                                    value={parsePsbGelombangNumber(localConfig.activeGelombang, 1)}
                                    onChange={e => setLocalConfig({...localConfig, activeGelombang: parsePsbGelombangNumber(e.target.value, 1)})}
                                    className="w-full border rounded p-2 text-sm font-semibold text-teal-900 bg-white"
                                >
                                    {[1, 2, 3, 4, 5].map(w => (
                                        <option key={w} value={w}>Gelombang {w}</option>
                                    ))}
                                    {parsePsbGelombangNumber(localConfig.activeGelombang, 1) > 5 && (
                                        <option value={parsePsbGelombangNumber(localConfig.activeGelombang, 1)}>
                                            Gelombang {parsePsbGelombangNumber(localConfig.activeGelombang, 1)}
                                        </option>
                                    )}
                                </select>
                            </div>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-gray-500 mb-1">Biaya Pendaftaran Template (Rp, Opsional)</label>
                            <input
                                type="number"
                                min={0}
                                step={1000}
                                value={biayaPendaftaranInput}
                                onChange={e => setBiayaPendaftaranInput(e.target.value)}
                                placeholder="Kosongkan untuk mengikuti biaya default global"
                                className="w-full border rounded p-2 text-sm bg-white"
                            />
                            <p className="text-[11px] text-gray-500 mt-1">
                                Biarkan kosong jika biaya pendaftaran sama dengan pengaturan umum / antar gelombang.
                            </p>
                            {!activeTemplateId && biayaPendaftaranInput.trim() !== '' && (
                                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1.5">
                                    Klik <strong>Simpan Template</strong> agar biaya khusus ini tersimpan pada formulir baru.
                                </p>
                            )}
                        </div>
                         <div>
                            <label className="block text-xs font-bold text-gray-500 mb-1">Gaya Desain</label>
                            <select value={localConfig.designStyle || 'classic'} onChange={e => setLocalConfig({...localConfig, designStyle: e.target.value as PsbDesignStyle})} className="w-full border rounded p-2 text-sm">
                                {styles.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                            </select>
                        </div>
                         
                         {/* DEADLINE CONFIG PER FORMULIR */}
                         <div className="bg-red-50 p-2.5 rounded-lg border border-red-200 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                                <label className="block text-xs font-bold text-red-700">
                                    Masa Berlaku Formulir Ini (Deadline)
                                </label>
                                {templateName.trim() && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white border border-red-200 text-red-700 truncate max-w-[130px]">
                                        {templateName.trim()}
                                    </span>
                                )}
                            </div>
                            <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                                <DateInput
                                    value={localConfig.registrationDeadline || ''}
                                    onChange={e =>
                                        setLocalConfig({
                                            ...localConfig,
                                            registrationDeadline: e.target.value,
                                            registrationDeadlineTime: e.target.value ? (localConfig.registrationDeadlineTime || '') : '',
                                        })
                                    }
                                    className="flex-1 min-w-[140px] border border-red-300 rounded p-2 text-sm bg-white"
                                />
                                <input
                                    type="time"
                                    value={localConfig.registrationDeadline ? (localConfig.registrationDeadlineTime || '') : ''}
                                    disabled={!localConfig.registrationDeadline}
                                    onChange={e =>
                                        setLocalConfig({
                                            ...localConfig,
                                            registrationDeadlineTime: e.target.value,
                                        })
                                    }
                                    title="Jam terakhir pengisian (kosong = 23:59)"
                                    className="w-[106px] border border-red-300 rounded p-2 text-sm bg-white font-mono disabled:bg-red-100/60 disabled:text-red-300 disabled:cursor-not-allowed"
                                />
                                {localConfig.registrationDeadline && (
                                    <button
                                        type="button"
                                        onClick={() => setLocalConfig({ ...localConfig, registrationDeadline: '', registrationDeadlineTime: '' })}
                                        className="px-2 py-2 rounded border border-red-200 bg-white text-red-600 hover:bg-red-100 text-xs font-semibold cursor-pointer"
                                        title="Hapus batas waktu formulir ini"
                                    >
                                        <i className="bi bi-x-lg"></i>
                                    </button>
                                )}
                            </div>
                            <p className="text-[10px] text-red-700 leading-snug">
                                Terikat khusus pada formulir/template ini. Jika jam dikosongkan, otomatis tutup pukul <strong>23:59</strong> (waktu perangkat). Kosongkan tanggal bila dibuka tanpa batas waktu.
                            </p>
                        </div>

                        {/* PENGESAHAN & TANDA TANGAN DOKUMEN PSB */}
                        <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2.5">
                            <div className="flex items-center gap-1.5 border-b border-slate-200 pb-1.5">
                                <i className="bi bi-pen-fill text-teal-600 text-xs"></i>
                                <label className="text-xs font-bold text-slate-800">Tanda Tangan Dokumen &amp; Laporan PSB</label>
                            </div>
                            <p className="text-[10px] text-slate-500 leading-tight">
                                Nama dan jabatan ini akan otomatis dicetak pada lembar Laporan Rekapitulasi Statistik dan Surat Pengumuman Kelulusan PSB.
                            </p>
                            <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Nama Admin / Ketua Panitia PSB</label>
                                <input
                                    type="text"
                                    value={localConfig.namaAdminPsb || ''}
                                    onChange={e => setLocalConfig({ ...localConfig, namaAdminPsb: e.target.value })}
                                    placeholder="Contoh: Ust. H. Ahmad Fauzi, M.Pd"
                                    className="w-full bg-white border border-slate-300 rounded-lg p-1.5 text-xs text-slate-800 focus:border-teal-500 outline-none"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Jabatan Admin / Panitia</label>
                                <input
                                    type="text"
                                    value={localConfig.jabatanAdminPsb || ''}
                                    onChange={e => setLocalConfig({ ...localConfig, jabatanAdminPsb: e.target.value })}
                                    placeholder="Koordinator Administrator PSB / Ketua Panitia PSB"
                                    className="w-full bg-white border border-slate-300 rounded-lg p-1.5 text-xs text-slate-800 focus:border-teal-500 outline-none"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Nama Pimpinan / Mudir 'Aam</label>
                                <input
                                    type="text"
                                    value={localConfig.namaPimpinanPsb || ''}
                                    onChange={e => setLocalConfig({ ...localConfig, namaPimpinanPsb: e.target.value })}
                                    placeholder="Contoh: KH. Abdullah Faqih, Lc"
                                    className="w-full bg-white border border-slate-300 rounded-lg p-1.5 text-xs text-slate-800 focus:border-teal-500 outline-none"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Kota / Lokasi Dokumen</label>
                                <input
                                    type="text"
                                    value={localConfig.kotaSuratPsb || ''}
                                    onChange={e => setLocalConfig({ ...localConfig, kotaSuratPsb: e.target.value })}
                                    placeholder="Contoh: Jombang, Jawa Timur"
                                    className="w-full bg-white border border-slate-300 rounded-lg p-1.5 text-xs text-slate-800 focus:border-teal-500 outline-none"
                                />
                            </div>
                        </div>

                        <div>
                            <label className="block text-xs font-bold text-gray-500 mb-1">Metode Pengiriman Formulir HTML</label>
                            <select value={submissionMethod} onChange={e => setSubmissionMethod(e.target.value as any)} className="w-full border rounded p-2 text-sm bg-blue-50 border-blue-200">
                                <option value="whatsapp">WhatsApp (Teks Langsung)</option>
                                <option value="google_sheet">Cloud Backend Langsung (GAS / Cloudflare / Supabase)</option>
                                <option value="hybrid">Hybrid (Cloud Backend + WA Backup)</option>
                            </select>
                            <p className="mt-1 text-[10px] text-gray-500">Gunakan <strong>Hybrid</strong> agar formulir HTML menyimpan data &amp; berkas ke Cloud sekaligus mengirim konfirmasi WA Admin.</p>
                        </div>

                        {/* NOMOR WHATSAPP ADMIN PSB */}
                        <div className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                            submissionMethod === 'whatsapp' || submissionMethod === 'hybrid'
                                ? 'bg-green-50/70 border-green-200'
                                : 'bg-gray-50 border-gray-200'
                        }`}>
                            <div className="flex items-center justify-between gap-2">
                                <label className="font-bold text-gray-800 flex items-center gap-1.5">
                                    <i className="bi bi-whatsapp text-green-600"></i>
                                    <span>Nomor WhatsApp Admin PSB</span>
                                </label>
                                {settings.telepon?.trim() && settings.telepon.trim() !== (localConfig.nomorHpAdmin || '').trim() && (
                                    <button
                                        type="button"
                                        onClick={() => setLocalConfig({ ...localConfig, nomorHpAdmin: settings.telepon.trim() })}
                                        className="text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-green-300 text-green-800 hover:bg-green-100 cursor-pointer"
                                        title={`Gunakan nomor telepon pondok (${settings.telepon})`}
                                    >
                                        Gunakan No. Pondok
                                    </button>
                                )}
                            </div>
                            <input
                                type="tel"
                                inputMode="tel"
                                value={localConfig.nomorHpAdmin || ''}
                                onChange={e => setLocalConfig({ ...localConfig, nomorHpAdmin: e.target.value })}
                                placeholder="Contoh: 081234567890 atau +6281234567890"
                                className="w-full border border-gray-300 rounded-lg p-2 text-sm bg-white font-mono focus:border-green-500 focus:ring-1 focus:ring-green-500 outline-none"
                            />
                            {resolvedAdminWa ? (
                                <p className="text-[10px] text-green-800">
                                    Tujuan WA formulir: <code className="bg-white px-1 py-0.5 rounded border border-green-200 font-mono">wa.me/{resolvedAdminWa}</code>
                                    {!localConfig.nomorHpAdmin?.trim() && settings.telepon?.trim() ? ' (mengikuti No. Pondok)' : ''}
                                </p>
                            ) : (
                                <p className="text-[10px] text-red-700 font-semibold">
                                    Nomor WA belum valid (min. 9 digit). Wajib diisi bila memakai metode WhatsApp / Hybrid.
                                </p>
                            )}
                            {(submissionMethod === 'whatsapp' || submissionMethod === 'hybrid') &&
                                (localConfig.nomorHpAdmin || '').trim() === '08123456789' && (
                                <p className="text-[10px] text-amber-800 bg-amber-100/80 border border-amber-200 rounded p-1.5 leading-snug">
                                    <i className="bi bi-exclamation-triangle-fill mr-1 text-amber-600"></i>
                                    Masih menggunakan nomor contoh bawaan (<code>08123456789</code>). Segera ganti dengan nomor WhatsApp resmi panitia PSB.
                                </p>
                            )}
                        </div>

                        {e2eePsbActive && (
                            <div className={`p-3 rounded-xl border text-xs space-y-2 ${isPinnedFingerprintMismatched ? 'bg-amber-50 border-amber-300' : 'bg-emerald-50/70 border-emerald-200'}`}>
                                <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold text-slate-800 flex items-center gap-1.5 text-[11px]">
                                        <i className={`bi ${isPinnedFingerprintMismatched ? 'bi-exclamation-triangle-fill text-amber-600' : 'bi-shield-lock-fill text-emerald-700'}`}></i>
                                        <span>Pin Fingerprint Public Key E2EE</span>
                                    </span>
                                    <button
                                        type="button"
                                        onClick={handleRefreshFingerprintPin}
                                        className="shrink-0 text-[10px] font-bold px-2 py-1 rounded bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 cursor-pointer"
                                    >
                                        Perbarui Pin Fingerprint
                                    </button>
                                </div>
                                <div className="text-[10px] text-slate-600 space-y-1">
                                    <div>
                                        Key ID: <code className="bg-white px-1 rounded border border-slate-200 font-mono">{settings.e2eeConfig?.keyId}</code>
                                    </div>
                                    <div className="break-all">
                                        Pin formulir:{' '}
                                        <code className="bg-white px-1 rounded border border-slate-200 font-mono">
                                            {formatPublicKeyFingerprint(effectivePinnedFingerprint) || '(belum dihitung)'}
                                        </code>
                                    </div>
                                    {isPinnedFingerprintMismatched && (
                                        <div className="text-amber-900 font-medium bg-amber-100/80 border border-amber-300 rounded p-2 leading-snug">
                                            Pin formulir berbeda dengan kunci E2EE aktif (
                                            <code className="font-mono break-all">{formatPublicKeyFingerprint(activeKeyFingerprint)}</code>
                                            ). Klik <strong>Perbarui Pin Fingerprint</strong>, simpan konfigurasi, lalu unduh ulang HTML agar pendaftar tidak ditolak.
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        {submissionMethod !== 'whatsapp' && (
                            <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 text-xs space-y-3">
                                <div>
                                    <label className="font-bold block text-gray-700 mb-1.5">
                                        Pilih Server Backend &amp; Penyimpanan Lampiran
                                    </label>
                                    <div className="grid grid-cols-2 gap-1.5">
                                        {CLOUD_PROVIDERS.map((pid) => {
                                            const m = getPsbCloudProviderMeta(pid);
                                            const active = backendProvider === pid;
                                            return (
                                                <button
                                                    key={pid}
                                                    type="button"
                                                    onClick={() => {
                                                        setBackendProvider(pid);
                                                        if (usesDualKeyProvider(pid)) {
                                                            const pub = cloudPublicKey.trim() || generatePsbPublicKey();
                                                            if (!cloudPublicKey.trim()) setCloudPublicKey(pub);
                                                            const currentAdm = cloudAdminKey.trim();
                                                            if (!currentAdm || currentAdm === pub) {
                                                                if (googleScriptUrl.trim()) {
                                                                    setCloudAdminKey('');
                                                                    showToast('URL server sudah terisi — masukkan ADMIN_KEY yang sama dengan server atau buat kunci baru secara manual.', 'info');
                                                                } else {
                                                                    setCloudAdminKey(generatePsbAdminKey(pub));
                                                                }
                                                            }
                                                        }
                                                        setCloudTestResult(null);
                                                    }}
                                                    className={`p-2 rounded-lg border text-left transition-all cursor-pointer ${
                                                        active
                                                            ? 'border-teal-600 bg-teal-50 text-teal-950 ring-1 ring-teal-500'
                                                            : 'border-gray-200 bg-white hover:bg-gray-100 text-gray-700'
                                                    }`}
                                                >
                                                    <div className="font-bold text-[11px] truncate">{m.shortName}</div>
                                                    <div className="text-[10px] text-gray-500 truncate">{m.attachmentLabel}</div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <p className="text-[10px] text-slate-600 mt-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1.5 leading-snug">
                                        <i className="bi bi-info-circle-fill text-teal-700 mr-1"></i>
                                        {providerMeta.helperSummary}
                                    </p>
                                </div>

                                <div>
                                    <label className="font-bold block text-gray-700 mb-1">
                                        {providerMeta.endpointLabel}
                                    </label>
                                    <div className="flex gap-1.5">
                                        <input
                                            type="text"
                                            value={googleScriptUrl}
                                            onChange={e => {
                                                setGoogleScriptUrl(e.target.value);
                                                setCloudTestResult(null);
                                            }}
                                            placeholder={providerMeta.endpointPlaceholder}
                                            className="flex-1 min-w-0 border border-gray-300 rounded-lg p-2 font-mono text-xs bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden"
                                        />
                                        <button
                                            type="button"
                                            onClick={handleTestCloudConnection}
                                            disabled={isTestingCloud || !googleScriptUrl.trim()}
                                            className="shrink-0 px-2.5 py-1.5 rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-900 font-bold text-[11px] disabled:opacity-50 transition-colors cursor-pointer"
                                            title="Uji koneksi ke endpoint server ini"
                                        >
                                            {isTestingCloud ? <i className="bi bi-arrow-repeat animate-spin"></i> : 'Tes Link'}
                                        </button>
                                    </div>
                                    {googleScriptUrl.trim() && !isPsbCloudEndpointValid(googleScriptUrl, backendProvider) && (
                                        <p className="text-[10px] text-red-600 mt-1">
                                            ⚠️ {backendProvider === 'gas'
                                                ? 'URL belum valid. Gunakan URL deployment Web App yang berakhiran /exec.'
                                                : 'Format URL belum valid. Pastikan diawali https://'}
                                        </p>
                                    )}
                                    {cloudTestResult && (
                                        <p className={`text-[10px] mt-1 font-medium whitespace-pre-line leading-relaxed ${cloudTestResult.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
                                            {cloudTestResult.ok ? '✅ ' : '❌ '}{cloudTestResult.message}
                                        </p>
                                    )}
                                </div>

                                {providerMeta.supportsApiKey && (
                                    <div>
                                        <label className="font-bold block text-gray-700 mb-1">
                                            {providerMeta.apiKeyLabel}
                                        </label>
                                        <input
                                            type="password"
                                            value={cloudApiKey}
                                            onChange={e => {
                                                setCloudApiKey(e.target.value);
                                                setCloudTestResult(null);
                                            }}
                                            placeholder={providerMeta.apiKeyPlaceholder}
                                            className="w-full border border-gray-300 rounded-lg p-2 font-mono text-xs bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden"
                                        />
                                        <p className="text-[10px] text-gray-500 mt-1">{providerMeta.apiKeyHelp}</p>
                                    </div>
                                )}

                                {(backendProvider === 'cloudflare_d1' || backendProvider === 'cloudflare_r2') && cloudApiKey.trim() !== '' && (
                                    <div className="p-2.5 rounded-lg border border-amber-200 bg-amber-50/80 flex flex-wrap items-center justify-between gap-2 text-[10px] text-amber-950">
                                        <span className="flex-1 min-w-[160px] leading-snug">
                                            <strong>Token Worker Lama (<code>API_KEY</code>) terdeteksi.</strong> Setelah deploy Worker v2 (Dual Key), Anda dapat menghapusnya.
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setCloudApiKey('');
                                                setCloudTestResult(null);
                                            }}
                                            className="px-2 py-0.5 rounded bg-white border border-amber-300 text-amber-900 font-bold hover:bg-amber-100 shrink-0 cursor-pointer"
                                        >
                                            Hapus Key Lama
                                        </button>
                                    </div>
                                )}

                                {usesDualKeyProvider(backendProvider) && (
                                    <div className="p-2.5 rounded-lg border border-teal-200 bg-teal-50/60 space-y-2.5">
                                        <div className="font-bold text-teal-950 text-[11px] flex items-center gap-1">
                                            <i className="bi bi-shield-lock-fill text-teal-700"></i>
                                            <span>Kunci Keamanan {backendProvider === 'gas' ? 'GAS' : 'Cloudflare Worker'} (Publik &amp; Admin)</span>
                                        </div>
                                        <div>
                                            <div className="flex items-center justify-between mb-1">
                                                <label className="font-bold text-gray-700 text-[10px] uppercase">
                                                    Kunci Kirim Publik ({backendProvider === 'gas' ? 'PUBLIC_KEY' : 'PUBLIC_WRITE_KEY'})
                                                </label>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const nextPub = generatePsbPublicKey();
                                                        setCloudPublicKey(nextPub);
                                                        if (cloudAdminKey.trim() === nextPub) {
                                                            setCloudAdminKey(generatePsbAdminKey(nextPub));
                                                        }
                                                        setCloudTestResult(null);
                                                    }}
                                                    className="text-[10px] font-bold text-teal-700 hover:text-teal-900 bg-white border border-teal-300 px-1.5 py-0.5 rounded cursor-pointer"
                                                >
                                                    Acak Ulang
                                                </button>
                                            </div>
                                            <input
                                                type="text"
                                                value={cloudPublicKey}
                                                onChange={e => {
                                                    setCloudPublicKey(e.target.value);
                                                    setCloudTestResult(null);
                                                }}
                                                placeholder="pub_..."
                                                className="w-full border border-gray-300 rounded-lg p-2 font-mono text-xs bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden"
                                            />
                                            <p className="text-[10px] text-gray-600 mt-1 leading-snug">
                                                {backendProvider === 'gas'
                                                    ? <>Tertanam di HTML formulir (<strong>bukan rahasia</strong> — anti-penyalahgunaan &amp; rotasi). Jika diubah, wajib salin script baru &amp; terbitkan ulang formulir.</>
                                                    : <>Tertanam di HTML formulir (<strong>bukan rahasia</strong> — hanya untuk POST pendaftaran). Wajib dipasang sebagai Secret <code>PUBLIC_WRITE_KEY</code> di Cloudflare Worker.</>}
                                            </p>
                                        </div>
                                        <div>
                                            <div className="flex items-center justify-between mb-1">
                                                <label className="font-bold text-gray-700 text-[10px] uppercase">
                                                    Kunci Admin (ADMIN_KEY &ge;32 kar)
                                                </label>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setCloudAdminKey(generatePsbAdminKey(cloudPublicKey));
                                                        setCloudTestResult(null);
                                                    }}
                                                    className="text-[10px] font-bold text-rose-700 hover:text-rose-900 bg-white border border-rose-300 px-1.5 py-0.5 rounded cursor-pointer"
                                                >
                                                    Acak Ulang
                                                </button>
                                            </div>
                                            <div className="relative">
                                                <input
                                                    type={showCloudAdminKey ? 'text' : 'password'}
                                                    value={cloudAdminKey}
                                                    onChange={e => {
                                                        setCloudAdminKey(e.target.value);
                                                        setCloudTestResult(null);
                                                    }}
                                                    placeholder="adm_... (minimal 32 karakter)"
                                                    className="w-full border border-gray-300 rounded-lg p-2 pr-8 font-mono text-xs bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => setShowCloudAdminKey(prev => !prev)}
                                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                                                    title={showCloudAdminKey ? 'Sembunyikan' : 'Tampilkan'}
                                                >
                                                    <i className={`bi ${showCloudAdminKey ? 'bi-eye-slash' : 'bi-eye'}`}></i>
                                                </button>
                                            </div>
                                            <p className="text-[10px] text-rose-800 mt-1 leading-snug">
                                                <strong>RAHASIA lokal Admin saja:</strong> Tidak pernah masuk ke file HTML formulir. Wajib untuk tarik data &amp; baca/hapus lampiran privat.
                                            </p>
                                        </div>
                                    </div>
                                )}

                                {providerMeta.usesDriveFolder && (
                                    <div>
                                        <label className="font-bold block text-gray-700 mb-1">
                                            ID atau Link Folder Google Drive Tujuan Berkas (Opsional)
                                        </label>
                                        <input
                                            type="text"
                                            value={driveFolderId}
                                            onChange={e => setDriveFolderId(e.target.value)}
                                            placeholder="Tempel Link Folder Drive atau ID Folder (cth: 1a2B3c4D5e...)"
                                            className="w-full border border-gray-300 rounded-lg p-2 font-mono text-xs bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden"
                                        />
                                        {driveFolderId.trim() ? (
                                            cleanDriveFolderId ? (
                                                <p className="text-[10px] text-teal-700 mt-1 flex items-center gap-1 font-medium">
                                                    <i className="bi bi-check-circle-fill"></i> ID Folder Induk: <code className="bg-teal-100 px-1 rounded font-bold">{cleanDriveFolderId}</code> (Subfolder <code>berkas-psb-{String(localConfig.tahunAjaranAktif || new Date().getFullYear()).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}</code> otomatis dibuat di dalamnya)
                                                </p>
                                            ) : (
                                                <p className="text-[10px] text-amber-700 mt-1">
                                                    ⚠️ Format ID Folder belum dikenali. Salin link folder dari browser (<code>drive.google.com/drive/folders/ID_FOLDER</code>).
                                                </p>
                                            )
                                        ) : (
                                            <p className="text-[10px] text-gray-500 mt-1">
                                                Jika dikosongkan, GAS otomatis membuat folder <code>berkas-psb-{String(localConfig.tahunAjaranAktif || new Date().getFullYear()).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}</code> di Drive utama. Jika diisi link folder induk, subfolder per tahun ajaran otomatis dibuat di dalamnya.
                                            </p>
                                        )}
                                    </div>
                                )}

                                {providerMeta.usesSupabaseBucket && (
                                    <div>
                                        <label className="font-bold block text-gray-700 mb-1">
                                            Nama Bucket Supabase Storage
                                        </label>
                                        <input
                                            type="text"
                                            value={supabaseBucket}
                                            onChange={e => setSupabaseBucket(e.target.value)}
                                            placeholder="psb-berkas"
                                            className="w-full border border-gray-300 rounded-lg p-2 font-mono text-xs bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-hidden"
                                        />
                                        <p className="text-[10px] text-gray-500 mt-1">
                                            Default: <code>psb-berkas</code> (otomatis terbuat di SQL Setup di bawah).
                                        </p>
                                    </div>
                                )}

                                <div className="pt-1">
                                    <button
                                        type="button"
                                        onClick={() => setShowScriptHelper(!showScriptHelper)}
                                        className="w-full flex items-center justify-between px-3 py-2 bg-teal-50 hover:bg-teal-100/70 border border-teal-200 rounded-lg text-teal-900 font-semibold text-xs transition-colors"
                                    >
                                        <span className="flex items-center gap-1.5">
                                            <i className="bi bi-code-slash text-teal-700"></i>
                                            <span>{providerMeta.scriptButtonLabel}</span>
                                        </span>
                                        <i className={`bi ${showScriptHelper ? 'bi-chevron-up' : 'bi-chevron-down'} text-teal-600`}></i>
                                    </button>

                                    {showScriptHelper && (
                                        <div className="mt-2.5 space-y-3 bg-white p-3 rounded-xl border border-teal-200 shadow-2xs">
                                            {backendProvider === 'gas' ? (
                                                <div className="bg-teal-50/60 p-2.5 rounded-lg border border-teal-200/70 text-[11px] text-teal-950 space-y-1.5">
                                                    <div className="font-bold flex items-center gap-1 text-teal-900 text-xs">
                                                        <i className="bi bi-lightning-charge-fill text-amber-500"></i>
                                                        Panduan Google Sheets &amp; Drive (Otomatis Per Tahun Ajaran):
                                                    </div>
                                                    <ol className="list-decimal pl-4 space-y-1 text-gray-700">
                                                        <li>Di Google Spreadsheet panitia, buka <strong>Ekstensi &gt; Apps Script</strong>, hapus isi <code>Code.gs</code>, lalu tempel kode v4 di bawah.</li>
                                                        <li><strong>1 Link GAS Bisa Lintas Tahun:</strong> Setiap pendaftar masuk, tab Google Sheets otomatis diberi penanda tahun (mis. <code>Pendaftar MTs (2026-2027)</code>) dan berkasnya dikelompokkan ke folder <code>berkas-psb-&lt;tahun-ajaran&gt;</code>. Anda cukup pakai 1 link <code>/exec</code> yang sama untuk tahun-tahun berikutnya (membuat Spreadsheet baru hanya opsional bila ingin file terpisah).</li>
                                                        <li>Klik <strong>Deploy &gt; Deployment Baru &gt; Aplikasi Web</strong> &gt; Akses: <strong>Siapa Saja (Anyone)</strong>, lalu salin URL <code>/exec</code>.</li>
                                                        <li>Bila memperbarui isi <code>Code.gs</code>, wajib deploy via <strong>Deploy &gt; Manage deployments (Kelola Deployment) &gt; Edit &gt; Version: New version</strong>, lalu terbitkan ulang formulir HTML.</li>
                                                    </ol>
                                                </div>
                                            ) : backendProvider === 'cloudflare_d1' ? (
                                                <div className="bg-teal-50/60 p-2.5 rounded-lg border border-teal-200/70 text-[11px] text-teal-950 space-y-1.5">
                                                    <div className="font-bold text-teal-900 text-xs">Panduan Cloudflare Workers D1 + R2 (Terharden v1):</div>
                                                    <ol className="list-decimal pl-4 space-y-1 text-gray-700">
                                                        <li>Buat <strong>D1 Database</strong> (<code>db_psb</code>) dan jalankan query SQL <code>CREATE TABLE psb_submissions</code> di bagian atas kode Worker.</li>
                                                        <li>Buat <strong>R2 Bucket</strong> (biarkan <strong>Privat</strong>, misal <code>psb-berkas</code> — tanpa Public Access).</li>
                                                        <li>Di Worker Settings &gt; Bindings &amp; Variables: pasang D1 <code>DB</code>, R2 <code>R2_BUCKET</code>, Secret <code>PUBLIC_WRITE_KEY</code> &amp; <code>ADMIN_KEY</code> (dari kolom di atas), serta opsional <code>RATE_LIMITER</code>.</li>
                                                        <li>Deploy Worker lalu tempel URL <code>*.workers.dev</code> di atas, simpan konfigurasi, &amp; terbitkan ulang formulir HTML.</li>
                                                    </ol>
                                                </div>
                                            ) : backendProvider === 'cloudflare_r2' ? (
                                                <div className="bg-teal-50/60 p-2.5 rounded-lg border border-teal-200/70 text-[11px] text-teal-950 space-y-1.5">
                                                    <div className="font-bold text-teal-900 text-xs">Panduan Cloudflare Workers R2 Only (Terharden v1):</div>
                                                    <ol className="list-decimal pl-4 space-y-1 text-gray-700">
                                                        <li>Buat 1 <strong>R2 Bucket</strong> baru di Cloudflare Dashboard (biarkan <strong>Privat</strong>, tanpa r2.dev).</li>
                                                        <li>Buat Worker, tempel kode di bawah, lalu pasang binding R2 <code>R2_BUCKET</code>, Secret <code>PUBLIC_WRITE_KEY</code> &amp; <code>ADMIN_KEY</code> (berbeda satu sama lain), serta opsional <code>RATE_LIMITER</code>.</li>
                                                        <li>Deploy Worker, salin URL <code>*.workers.dev</code> ke kolom di atas, simpan konfigurasi, &amp; terbitkan ulang formulir HTML.</li>
                                                    </ol>
                                                </div>
                                            ) : (
                                                <div className="bg-teal-50/60 p-2.5 rounded-lg border border-teal-200/70 text-[11px] text-teal-950 space-y-1.5">
                                                    <div className="font-bold text-teal-900 text-xs">Panduan Supabase PostgreSQL + Storage Privat (v3):</div>
                                                    <ol className="list-decimal pl-4 space-y-1 text-gray-700">
                                                        <li>Buat akun panitia di <strong>Authentication &gt; Users &gt; Add user</strong>.</li>
                                                        <li>Buka Project Supabase &gt; <strong>SQL Editor</strong> &gt; jalankan script SQL v3 di bawah, lalu jalankan perintah <code>INSERT INTO public.psb_admins</code> (sesuai contoh di komentar SQL) untuk mendaftarkan email admin.</li>
                                                        <li>Matikan <em>Allow new users to sign up</em> di <strong>Authentication &gt; Settings</strong> sebagai lapisan tambahan, lalu salin Project URL &amp; <code>sb_publishable_...</code> / <code>anon public</code> key ke kolom di atas (dilarang pakai <code>sb_secret_</code>).</li>
                                                    </ol>
                                                </div>
                                            )}

                                            {/* Kode Script Lengkap (Rapi & Responsif) */}
                                            <div className="rounded-xl border border-slate-700/80 overflow-hidden bg-slate-900 shadow-sm mt-2">
                                                <div className="bg-slate-800 px-3 py-2.5 border-b border-slate-700 flex flex-wrap items-center justify-between gap-2">
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        <span className="w-6 h-6 rounded bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
                                                            <i className="bi bi-file-earmark-code-fill text-xs"></i>
                                                        </span>
                                                        <div className="min-w-0">
                                                            <div className="font-bold text-slate-100 text-xs truncate">
                                                                {providerMeta.name}
                                                            </div>
                                                            <div className="text-[10px] text-slate-400">{providerMeta.scriptBadge}</div>
                                                        </div>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={handleCopyCloudScript}
                                                        className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-xs ${
                                                            copiedScript
                                                                ? 'bg-emerald-600 text-white'
                                                                : 'bg-teal-600 hover:bg-teal-500 text-white active:scale-95'
                                                        }`}
                                                        title="Salin seluruh kode program ke clipboard"
                                                    >
                                                        <i className={`bi ${copiedScript ? 'bi-check2-all text-sm' : 'bi-clipboard'}`}></i>
                                                        <span>{copiedScript ? 'Tersalin!' : 'Salin Kode Script'}</span>
                                                    </button>
                                                </div>
                                                <textarea
                                                    readOnly
                                                    value={cloudSetupScriptCode}
                                                    rows={8}
                                                    className="w-full bg-slate-950 text-emerald-300 font-mono text-[11px] p-3 border-0 focus:ring-0 focus:outline-hidden resize-y leading-relaxed"
                                                    placeholder="// Kode backend PSB..."
                                                />
                                                <div className="bg-slate-900/90 px-3 py-1.5 border-t border-slate-800 text-[10px] text-slate-400 flex items-center justify-between">
                                                    <span>💡 Klik textarea lalu tekan Ctrl+A jika ingin memilih manual</span>
                                                    <span className="text-teal-400 font-mono font-semibold">{providerMeta.scriptBadge}</span>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                         <div className="flex gap-2 mt-2">
                             {activeTemplateId ? (
                                <>
                                    <button onClick={handleSaveTemplate} className="flex-1 bg-blue-600 text-white py-1.5 rounded text-xs font-bold hover:bg-blue-700 shadow-sm">Update Template</button>
                                    <button onClick={handleResetSelection} className="bg-gray-200 text-gray-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-300" title="Batal Edit / Buat Baru"><i className="bi bi-plus-square"></i> Baru</button>
                                </>
                             ) : (
                                <button onClick={handleSaveTemplate} className="flex-1 bg-teal-600 text-white py-1.5 rounded text-xs font-bold hover:bg-teal-700 shadow-sm">Simpan Template Baru</button>
                             )}
                             {activeTemplateId && <button onClick={() => handleDeleteTemplate(activeTemplateId)} className="bg-red-100 text-red-600 px-3 rounded text-xs font-bold hover:bg-red-200"><i className="bi bi-trash"></i></button>}
                        </div>
                        {localConfig.templates && localConfig.templates.length > 0 && (
                             <div className="border rounded max-h-40 overflow-y-auto mt-2">
                                 {localConfig.templates.map(t => (
                                     <div
                                         key={t.id}
                                         onClick={() => handleLoadTemplate(t.id)}
                                         className={`p-2 hover:bg-gray-100 cursor-pointer text-xs border-b last:border-0 flex items-center justify-between gap-2 ${activeTemplateId === t.id ? 'bg-blue-50 font-semibold' : ''}`}
                                     >
                                         <span className="truncate">{t.name}</span>
                                         <span className="flex items-center gap-1.5 shrink-0">
                                             <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 font-bold">
                                                 Gel. {parsePsbGelombangNumber(t.gelombang, 1)}
                                             </span>
                                             {t.registrationDeadline ? (
                                                 <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 font-medium">
                                                     s/d {formatPsbDeadlineLabel(t.registrationDeadline, t.registrationDeadlineTime)}
                                                 </span>
                                             ) : (
                                                 <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">
                                                     Tanpa batas
                                                 </span>
                                             )}
                                             <span className="text-gray-400">
                                                 {settings.jenjang.find(j=>j.id===t.targetJenjangId)?.nama}
                                             </span>
                                         </span>
                                     </div>
                                 ))}
                             </div>
                        )}
                    </div>
                </div>

                <div>
                    <h3 className="font-bold text-gray-700 mb-4 border-b pb-2">2. Kelengkapan Data</h3>
                    <div className="space-y-4 max-h-64 overflow-y-auto border p-2 rounded bg-gray-50 shadow-inner">
                        {fieldGroups.map((group, gIdx) => (
                            <div key={gIdx} className="border-b pb-2 mb-2 last:border-0">
                                <h4 className="font-bold text-[10px] text-teal-700 mb-1 uppercase tracking-tight">{group.title}</h4>
                                <div className="space-y-1.5">
                                    {group.fields.map(f => {
                                        const isActive = localConfig.activeFields.includes(f.key);
                                        const isRequired = (localConfig.requiredStandardFields || []).includes(f.key);
                                        const currentHint = (localConfig.fieldHints && localConfig.fieldHints[f.key] !== undefined)
                                            ? localConfig.fieldHints[f.key]
                                            : (DEFAULT_FIELD_HINTS[f.key] || '');
                                        return (
                                            <div key={f.key} className="p-1.5 rounded hover:bg-gray-100/80 bg-white/50 border border-gray-100">
                                                <div className="flex items-center justify-between">
                                                    <label className="flex items-center gap-2 cursor-pointer flex-grow">
                                                        <input 
                                                            type="checkbox" 
                                                            checked={isActive} 
                                                            onChange={() => toggleField(f.key)} 
                                                            className="text-teal-600 rounded w-4 h-4"
                                                        />
                                                        <span className="text-xs text-gray-700 font-medium">{f.label}</span>
                                                    </label>
                                                    {isActive && (
                                                        <label className="flex items-center gap-1 cursor-pointer bg-white px-1.5 py-0.5 rounded border border-gray-200 hover:border-red-300">
                                                            <input 
                                                                type="checkbox" 
                                                                checked={isRequired} 
                                                                onChange={() => toggleRequired(f.key)} 
                                                                className="text-red-600 rounded w-3.5 h-3.5 focus:ring-red-500"
                                                            />
                                                            <span className={`text-[10px] ${isRequired ? 'text-red-600 font-bold' : 'text-gray-400'}`}>Wajib?</span>
                                                        </label>
                                                    )}
                                                </div>

                                                {/* Hint input for active field */}
                                                {isActive && (
                                                    <div className="mt-1.5 pl-6 pr-0.5 flex items-center gap-1.5">
                                                        <span className="text-[10px] text-teal-700 font-semibold shrink-0 flex items-center gap-1">
                                                            <i className="bi bi-info-circle text-[11px]"></i> Hint:
                                                        </span>
                                                        <input
                                                            type="text"
                                                            value={currentHint}
                                                            onChange={(e) => {
                                                                const val = e.target.value;
                                                                setLocalConfig(prev => ({
                                                                    ...prev,
                                                                    fieldHints: {
                                                                        ...(prev.fieldHints || {}),
                                                                        [f.key]: val
                                                                    }
                                                                }));
                                                            }}
                                                            placeholder={`Petunjuk pengisian ${f.label.toLowerCase()}...`}
                                                            className="flex-1 bg-white border border-gray-200 rounded px-2 py-0.5 text-[11px] text-gray-700 placeholder-gray-400 focus:border-teal-500 focus:ring-1 focus:ring-teal-500 outline-none"
                                                            title="Teks petunjuk yang muncul tepat di bawah pertanyaan/permintaan data"
                                                        />
                                                        {currentHint !== (DEFAULT_FIELD_HINTS[f.key] || '') && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setLocalConfig(prev => ({
                                                                        ...prev,
                                                                        fieldHints: {
                                                                            ...(prev.fieldHints || {}),
                                                                            [f.key]: DEFAULT_FIELD_HINTS[f.key] || ''
                                                                        }
                                                                    }));
                                                                }}
                                                                className="text-[10px] text-gray-400 hover:text-teal-700 p-0.5 shrink-0"
                                                                title="Reset ke petunjuk standar"
                                                            >
                                                                <i className="bi bi-arrow-counterclockwise"></i>
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                 <div>
                    <h3 className="font-bold text-gray-700 mb-4 border-b pb-2">3. Persyaratan Berkas</h3>
                    <div className="space-y-2 bg-gray-50 p-3 rounded-lg border">
                        <div className="flex gap-2">
                            <input type="text" value={newDoc} onChange={e => setNewDoc(e.target.value)} onKeyDown={e => e.key === 'Enter' && addDocument()} placeholder="Tambah Berkas (cth: KK)" className="flex-grow border rounded p-1.5 text-xs"/>
                            <button onClick={addDocument} className="bg-teal-600 text-white px-3 rounded text-xs">Tambah</button>
                        </div>
                        <div className="space-y-1">
                            {localConfig.requiredDocuments.map((doc, idx) => (
                                <div key={idx} className="flex justify-between items-center bg-white px-2 py-1 rounded border group">
                                    <span className="text-xs text-gray-700">{doc}</span>
                                    <button onClick={() => removeDocument(idx)} className="text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"><i className="bi bi-x-circle"></i></button>
                                </div>
                            ))}
                            {localConfig.requiredDocuments.length === 0 && <p className="text-[10px] text-gray-400 italic text-center">Belum ada berkas persyaratan.</p>}
                        </div>
                    </div>
                </div>

                <div>
                    <h3 className="font-bold text-gray-700 mb-4 border-b pb-2">4. Pertanyaan Tambahan & Upload</h3>
                    <CustomFieldEditor fields={localConfig.customFields ?? []} onChange={(fields) => setLocalConfig({...localConfig, customFields: fields})} />
                    <p className="text-[10px] text-gray-500 mt-2 italic">* Gunakan tipe 'Unggah Dokumen' untuk meminta file upload (Mode Cloud).</p>
                    <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900 leading-snug">
                        <i className="bi bi-exclamation-triangle-fill text-amber-600 mr-1"></i>
                        <strong>Catatan Privasi Lampiran:</strong> Berkas lampiran PSB (KK, akta, ijazah, foto) <strong>tidak dienkripsi E2EE</strong> (diunggah mentah) meskipun modul E2EE PSB aktif, agar tetap dapat dibuka/dipratinjau oleh panitia di backend (Google Drive / R2 / Supabase / Storage).
                    </div>
                </div>

                <div className="pt-4 border-t sticky bottom-0 bg-white">
                    <button onClick={handleFinalSave} className="w-full bg-blue-600 text-white py-2 rounded hover:bg-blue-700 font-medium shadow-md">Simpan Konfigurasi Utama</button>
                </div>
            </div>
            
            <div className={`lg:col-span-8 flex flex-col h-[75vh] min-h-[480px] lg:h-full bg-white rounded-xl shadow-xs border border-gray-200 overflow-hidden ${mobileTab === 'preview' ? 'flex' : 'hidden lg:flex'}`}>
                {/* Toolbar following ReportPreviewPanel reference */}
                <div className="bg-white border-b px-3 sm:px-4 py-2.5 flex flex-wrap gap-2 justify-between items-center z-20 shadow-2xs shrink-0">
                    <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-gray-800 flex items-center gap-1.5">
                            <i className="bi bi-eye text-teal-600"></i> Preview Formulir
                        </span>
                        {templateName && (
                            <span className="bg-teal-50 text-teal-700 border border-teal-200 text-xs px-2 py-0.5 rounded-full font-medium">
                                {templateName}
                            </span>
                        )}
                    </div>

                    <div className="flex items-center flex-wrap justify-end gap-2">
                        {/* Zoom Controls (Preview Layar) */}
                        <div className="flex items-center bg-gray-100 rounded-lg p-1" title="Zoom Tampilan Layar">
                            <button
                                type="button"
                                onClick={() => setManualZoom(z => Math.max(0.4, Number((z - 0.1).toFixed(2))))}
                                className="h-7 w-7 hover:bg-white rounded text-gray-700 transition flex items-center justify-center cursor-pointer"
                                title="Perkecil Pratinjau Layar"
                            >
                                <i className="bi bi-dash"></i>
                            </button>
                            <span className="text-[11px] font-mono w-11 text-center font-medium text-gray-700">
                                {Math.round(manualZoom * 100)}%
                            </span>
                            <button
                                type="button"
                                onClick={() => setManualZoom(z => Math.min(2, Number((z + 0.1).toFixed(2))))}
                                className="h-7 w-7 hover:bg-white rounded text-gray-700 transition flex items-center justify-center cursor-pointer"
                                title="Perbesar Pratinjau Layar"
                            >
                                <i className="bi bi-plus"></i>
                            </button>
                            <button
                                type="button"
                                onClick={() => setManualZoom(0.82)}
                                className={`ml-1 h-7 px-2 text-[11px] rounded transition cursor-pointer ${Math.abs(manualZoom - 0.82) < 0.02 ? 'bg-white text-teal-700 font-bold border border-teal-200' : 'hover:bg-white text-gray-600 border border-transparent hover:border-gray-200'}`}
                                title="Muat Lebar Pratinjau Layar (Fit)"
                            >
                                Fit
                            </button>
                            <button
                                type="button"
                                onClick={() => setManualZoom(1)}
                                className={`ml-0.5 h-7 px-2 text-[11px] rounded transition cursor-pointer ${manualZoom === 1 ? 'bg-white text-teal-700 font-bold border border-teal-200' : 'hover:bg-white text-gray-600 border border-transparent hover:border-gray-200'}`}
                                title="Reset Ukuran Normal (100%)"
                            >
                                100%
                            </button>
                        </div>

                        {/* Vector Print Paper & Scale Settings (tajam seperti Rapor) */}
                        <div className="flex items-center gap-1 bg-slate-100 border border-slate-200 rounded-lg px-2 py-1 text-xs">
                            <i className="bi bi-aspect-ratio text-teal-700 text-xs"></i>
                            <select
                                value={printPaperSize}
                                onChange={e => setPrintPaperSize(e.target.value as 'A4' | 'F4')}
                                className="bg-transparent font-bold text-slate-700 text-xs outline-none cursor-pointer"
                                title="Ukuran Kertas Cetak Formulir"
                            >
                                <option value="A4">A4</option>
                                <option value="F4">F4</option>
                            </select>
                            <span className="text-slate-300">|</span>
                            <select
                                value={printScaleMode}
                                onChange={e => setPrintScaleMode(e.target.value as any)}
                                className="bg-transparent font-bold text-indigo-900 text-xs outline-none cursor-pointer"
                                title="Skala Cetak Vektor (Tajam seperti Rapor)"
                            >
                                <option value="fit_1_page">Fit 1 Halaman</option>
                                <option value="auto">100% (Otomatis)</option>
                                <option value="95">Skala 95%</option>
                                <option value="90">Skala 90%</option>
                                <option value="85">Skala 85%</option>
                                <option value="80">Skala 80%</option>
                                <option value="75">Skala 75%</option>
                            </select>
                        </div>

                        <button
                            type="button"
                            onClick={handleDownloadPdf}
                            className="bg-gray-700 hover:bg-gray-800 text-white px-3 py-1.5 rounded-lg text-sm font-medium shadow-xs flex items-center gap-2 transition cursor-pointer"
                            title="Cetak atau Simpan PDF Vektor Tajam"
                        >
                            <i className="bi bi-printer"></i>
                            <span className="hidden sm:inline">Cetak / PDF</span>
                        </button>
                        <button
                            type="button"
                            onClick={handleDownloadForm}
                            className="bg-teal-600 hover:bg-teal-700 text-white px-3 py-1.5 rounded-lg text-sm font-medium shadow-xs flex items-center gap-2 transition cursor-pointer"
                            title="Unduh Formulir HTML Mandiri"
                        >
                            <i className="bi bi-download"></i>
                            <span className="hidden sm:inline">Unduh Formulir HTML</span>
                        </button>
                    </div>
                </div>

                {/* Preview Canvas with single paper sheet */}
                <div id="preview-area" className="flex-grow overflow-auto p-3 sm:p-6 flex justify-center items-start bg-gray-200/50">
                    <div 
                        className="printable-content-wrapper origin-top transition-transform duration-200 w-full max-w-[210mm] shadow-xl rounded-xl border border-gray-300 bg-white overflow-hidden"
                        style={{ transform: `scale(${manualZoom})`, transformOrigin: 'top center' }}
                    >
                        <iframe
                            id="preview-frame"
                            className="w-full border-0 block min-h-[960px]"
                            title="Form Preview"
                        />
                    </div>
                </div>
            </div>
        </div>
    </div>
    );
};
