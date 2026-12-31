import type {
    CloudSyncConfig,
    PondokSettings,
    PortalConfig,
    PsbConfig,
    PsbFormTemplate,
} from '../types';

const pickNonEmpty = (primary?: string | null, fallback?: string | null): string | undefined => {
    const p = typeof primary === 'string' ? primary.trim() : '';
    if (p) return primary!.trim();
    const f = typeof fallback === 'string' ? fallback.trim() : '';
    if (f) return fallback!.trim();
    return typeof primary === 'string' ? primary : undefined;
};

const omitUndefined = <T extends Record<string, any>>(obj: T): T => {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
        if (v !== undefined) {
            out[k] = v;
        }
    }
    return out as T;
};

/**
 * B1: Daftar field portal yang eksplisit diizinkan untuk payload publik (allowlist).
 * Tidak pernah menyertakan rahasia admin atau kredensial privat (gasEndpoint, gasApiKey,
 * gasPublicKey, gasAdminKey, cloudflareApiKey). `supabaseAnonKey` hanya disertakan
 * bila provider portal aktif adalah `supabase`.
 */
export const sanitizePortalConfigForPublic = (
    portalConfig?: PortalConfig | null,
    options?: { encryptedKey?: string }
): Partial<PortalConfig> & { encryptedKey?: string } | undefined => {
    if (!portalConfig || typeof portalConfig !== 'object') return undefined;

    const provider = portalConfig.provider;
    const isSupabase = provider === 'supabase';
    const isCloudflare = provider === 'cloudflare';

    return omitUndefined({
        enabled: portalConfig.enabled,
        provider: portalConfig.provider,
        portalId: portalConfig.portalId,
        portalRequirePin: portalConfig.portalRequirePin,
        theme: portalConfig.theme,
        showFinance: portalConfig.showFinance,
        showAcademic: portalConfig.showAcademic,
        showAttendance: portalConfig.showAttendance,
        showTahfizh: portalConfig.showTahfizh,
        showHealth: portalConfig.showHealth,
        showLibrary: portalConfig.showLibrary,
        welcomeMessage: portalConfig.welcomeMessage,
        announcement: portalConfig.announcement,
        announcementPosts: Array.isArray(portalConfig.announcementPosts)
            ? portalConfig.announcementPosts
            : portalConfig.announcementPosts,
        contacts: Array.isArray(portalConfig.contacts) ? portalConfig.contacts : portalConfig.contacts,
        customLinks: Array.isArray(portalConfig.customLinks) ? portalConfig.customLinks : portalConfig.customLinks,
        baseUrl: portalConfig.baseUrl,
        standalonePublicUrl: portalConfig.standalonePublicUrl,
        useStandaloneUrl: portalConfig.useStandaloneUrl,
        firebaseCollection: portalConfig.firebaseCollection,
        lastSyncedAt: portalConfig.lastSyncedAt,
        lastSyncedSantriCount: portalConfig.lastSyncedSantriCount,
        lastSyncedCount: portalConfig.lastSyncedCount,
        lastPayloadSize: portalConfig.lastPayloadSize,
        ...(isCloudflare && portalConfig.cloudflareWorkerUrl
            ? { cloudflareWorkerUrl: portalConfig.cloudflareWorkerUrl }
            : {}),
        ...(isSupabase
            ? {
                  supabaseUrl: portalConfig.supabaseUrl,
                  supabaseTable: portalConfig.supabaseTable,
                  ...(portalConfig.supabaseAnonKey && !portalConfig.supabaseAnonKey.trim().startsWith('sb_secret_')
                      ? { supabaseAnonKey: portalConfig.supabaseAnonKey }
                      : {}),
              }
            : {}),
        ...(options?.encryptedKey !== undefined ? { encryptedKey: options.encryptedKey } : {}),
    });
};

/**
 * B1: Payload Portal Wali Santri hanya membutuhkan tahunAjaranAktif dari psbConfig.
 */
export const sanitizePsbConfigForPortalWali = (
    psbConfig?: PsbConfig | null
): { tahunAjaranAktif: string } | undefined => {
    if (!psbConfig || typeof psbConfig !== 'object') return undefined;
    return {
        tahunAjaranAktif: psbConfig.tahunAjaranAktif || '',
    };
};

const shouldIncludeCloudPublicKey = (provider?: string): boolean =>
    !provider || provider === 'gas' || provider === 'cloudflare_d1' || provider === 'cloudflare_r2';

/**
 * B1: Allowlist eksplisit template formulir PSB publik — tidak pernah menyertakan cloudApiKey atau cloudAdminKey.
 */
export const sanitizePsbTemplateForPublic = (tpl: PsbFormTemplate): Omit<PsbFormTemplate, 'cloudApiKey' | 'cloudAdminKey'> =>
    omitUndefined({
        id: tpl.id,
        name: tpl.name,
        tahunAjaranAktif: tpl.tahunAjaranAktif,
        gelombang: tpl.gelombang,
        targetJenjangId: tpl.targetJenjangId,
        designStyle: tpl.designStyle,
        activeFields: tpl.activeFields,
        requiredStandardFields: tpl.requiredStandardFields,
        requiredDocuments: tpl.requiredDocuments,
        customFields: tpl.customFields,
        submissionMethod: tpl.submissionMethod,
        backendProvider: tpl.backendProvider,
        googleScriptUrl: tpl.googleScriptUrl,
        ...(shouldIncludeCloudPublicKey(tpl.backendProvider) && tpl.cloudPublicKey
            ? { cloudPublicKey: tpl.cloudPublicKey }
            : {}),
        driveFolderId: tpl.driveFolderId,
        supabaseBucket: tpl.supabaseBucket,
        pinnedE2eeFingerprint: tpl.pinnedE2eeFingerprint,
        fieldHints: tpl.fieldHints,
        biayaPendaftaran: tpl.biayaPendaftaran,
        infoRekening: tpl.infoRekening,
        pesanSukses: tpl.pesanSukses,
        registrationDeadline: tpl.registrationDeadline,
        registrationDeadlineTime: tpl.registrationDeadlineTime,
        nomorHpAdmin: tpl.nomorHpAdmin,
    });

/**
 * B1: Allowlist eksplisit psbConfig untuk sinkronisasi konfigurasi formulir PSB publik.
 * Tidak pernah menyertakan cloudApiKey, cloudAdminKey, maupun templates[].cloudApiKey/cloudAdminKey.
 */
export const sanitizePsbConfigForPublicForm = (
    psbConfig?: PsbConfig | null
): Record<string, any> | undefined => {
    if (!psbConfig || typeof psbConfig !== 'object') return undefined;
    return omitUndefined({
        tahunAjaranAktif: psbConfig.tahunAjaranAktif,
        targetKuota: psbConfig.targetKuota,
        nomorHpAdmin: psbConfig.nomorHpAdmin,
        pesanSukses: psbConfig.pesanSukses,
        activeGelombang: psbConfig.activeGelombang,
        biayaPendaftaran: psbConfig.biayaPendaftaran,
        infoRekening: psbConfig.infoRekening,
        targetJenjangId: psbConfig.targetJenjangId,
        activeFields: psbConfig.activeFields,
        requiredStandardFields: psbConfig.requiredStandardFields,
        requiredDocuments: psbConfig.requiredDocuments,
        designStyle: psbConfig.designStyle,
        posterTitle: psbConfig.posterTitle,
        posterSubtitle: psbConfig.posterSubtitle,
        posterInfo: psbConfig.posterInfo,
        customFields: psbConfig.customFields,
        templates: Array.isArray(psbConfig.templates)
            ? psbConfig.templates.map(sanitizePsbTemplateForPublic)
            : undefined,
        submissionMethod: psbConfig.submissionMethod,
        backendProvider: psbConfig.backendProvider,
        googleScriptUrl: psbConfig.googleScriptUrl,
        ...(shouldIncludeCloudPublicKey(psbConfig.backendProvider) && psbConfig.cloudPublicKey
            ? { cloudPublicKey: psbConfig.cloudPublicKey }
            : {}),
        driveFolderId: psbConfig.driveFolderId,
        supabaseBucket: psbConfig.supabaseBucket,
        pinnedE2eeFingerprint: psbConfig.pinnedE2eeFingerprint,
        registrationDeadline: psbConfig.registrationDeadline,
        registrationDeadlineTime: psbConfig.registrationDeadlineTime,
        fieldHints: psbConfig.fieldHints,
        namaAdminPsb: psbConfig.namaAdminPsb,
        jabatanAdminPsb: psbConfig.jabatanAdminPsb,
        namaPimpinanPsb: psbConfig.namaPimpinanPsb,
        jabatanPimpinanPsb: psbConfig.jabatanPimpinanPsb,
        kotaSuratPsb: psbConfig.kotaSuratPsb,
        nomorSuratPengumumanPsb: psbConfig.nomorSuratPengumumanPsb,
        formatNomorSuratPsb: psbConfig.formatNomorSuratPsb,
    });
};

const stripPsbAdminSecrets = (psbConfig?: PsbConfig | null): PsbConfig | undefined => {
    if (!psbConfig || typeof psbConfig !== 'object') return psbConfig as undefined;
    const {
        cloudApiKey: _cak,
        cloudAdminKey: _cadm,
        ...restPsb
    } = psbConfig as any;

    if (Array.isArray(psbConfig.templates)) {
        restPsb.templates = psbConfig.templates.map((tpl) => {
            if (!tpl || typeof tpl !== 'object') return tpl;
            const {
                cloudApiKey: _tcak,
                cloudAdminKey: _tcadm,
                ...restTpl
            } = tpl as any;
            return restTpl;
        });
    }
    return restPsb as PsbConfig;
};

const stripPortalAdminSecrets = (portalConfig?: PortalConfig | null): PortalConfig | undefined => {
    if (!portalConfig || typeof portalConfig !== 'object') return portalConfig as undefined;
    const {
        gasAdminKey: _gad,
        cloudflareApiKey: _cfk,
        ...restPortal
    } = portalConfig as any;
    return restPortal as PortalConfig;
};

const stripAiSecrets = (aiConfig?: PondokSettings['aiConfig'] | null): PondokSettings['aiConfig'] | undefined => {
    if (!aiConfig || typeof aiConfig !== 'object') return aiConfig as undefined;
    const {
        openaiApiKey: _ok,
        geminiApiKey: _gk,
        openrouterApiKey: _rk,
        ...restAi
    } = aiConfig as any;
    return restAi as PondokSettings['aiConfig'];
};

/**
 * B2: Membersihkan rahasia admin, API key AI, & seluruh `cloudSyncConfig` sebelum settings dikirim ke
 * sinkronisasi eksternal (Dropbox, WebDAV, Firebase tenant), baik plaintext maupun sebelum dienkripsi E2EE.
 */
export const sanitizeSettingsForExternalSync = <T extends Record<string, any>>(settings: T): T => {
    if (!settings || typeof settings !== 'object') return settings;
    const { cloudSyncConfig: _csc, ...rest } = settings as any;
    if (rest.psbConfig) {
        rest.psbConfig = stripPsbAdminSecrets(rest.psbConfig);
    }
    if (rest.portalConfig) {
        rest.portalConfig = stripPortalAdminSecrets(rest.portalConfig);
    }
    if (rest.aiConfig) {
        rest.aiConfig = stripAiSecrets(rest.aiConfig);
    }
    return rest as T;
};

/**
 * B3: Membersihkan rahasia admin, API key AI, & token sync R2/D1 dari cadangan JSON standar (tanpa enkripsi).
 * Tidak digunakan pada cadangan terenkripsi AES-GCM agar kunci ikut tersimpan aman di dalamnya.
 */
export const sanitizeSettingsForPlainBackup = <T extends Record<string, any>>(settings: T): T => {
    if (!settings || typeof settings !== 'object') return settings;
    const cloned = { ...settings } as any;
    if (cloned.psbConfig) {
        cloned.psbConfig = stripPsbAdminSecrets(cloned.psbConfig);
    }
    if (cloned.portalConfig) {
        cloned.portalConfig = stripPortalAdminSecrets(cloned.portalConfig);
    }
    if (cloned.aiConfig) {
        cloned.aiConfig = stripAiSecrets(cloned.aiConfig);
    }
    if (cloned.cloudSyncConfig && typeof cloned.cloudSyncConfig === 'object') {
        const {
            supabaseAnonKey: _sbAnon,
            d1OwnerKey: _d1Own,
            d1MemberKey: _d1Mem,
            d1ApiToken: _d1,
            r2StaffKey: _r2stf,
            r2AdminKey: _r2adm,
            r2AccessKeyId: _r2Id,
            r2SecretAccessKey: _r2Sec,
            ...restSync
        } = cloned.cloudSyncConfig as CloudSyncConfig;
        cloned.cloudSyncConfig = restSync;
    }
    return cloned as T;
};

/**
 * B2 & B3: Menggabungkan settings dari cloud atau file cadangan dengan settings lokal
 * sehingga kunci rahasia lokal tidak pernah tertimpa oleh nilai kosong dari cloud/backup polos.
 */
export const mergeSettingsPreservingLocalSecrets = <T extends Record<string, any>>(
    incomingSettings: T,
    localSettings?: Partial<PondokSettings> | Record<string, any> | null,
    mergePortalFn?: (winner?: PortalConfig, secondary?: PortalConfig) => PortalConfig | undefined
): T => {
    if (!incomingSettings || typeof incomingSettings !== 'object') return incomingSettings;
    if (!localSettings || typeof localSettings !== 'object') return incomingSettings;

    const merged = { ...incomingSettings } as any;

    // 1. Preserve local cloudSyncConfig secrets & pairing
    if (localSettings.cloudSyncConfig || merged.cloudSyncConfig) {
        const incSync = (merged.cloudSyncConfig || {}) as Record<string, any>;
        const locSync = (localSettings.cloudSyncConfig || {}) as Record<string, any>;
        merged.cloudSyncConfig = {
            ...locSync,
            ...incSync,
            ...(locSync.firebasePairedTenantId
                ? {
                      firebasePairedTenantId: locSync.firebasePairedTenantId,
                      provider: locSync.provider || incSync.provider || 'firebase',
                  }
                : {}),
            ...(pickNonEmpty(incSync.supabaseAnonKey, locSync.supabaseAnonKey) !== undefined
                ? { supabaseAnonKey: pickNonEmpty(incSync.supabaseAnonKey, locSync.supabaseAnonKey) }
                : {}),
            ...(pickNonEmpty(incSync.supabasePairedTenantId, locSync.supabasePairedTenantId) !== undefined
                ? { supabasePairedTenantId: pickNonEmpty(incSync.supabasePairedTenantId, locSync.supabasePairedTenantId) }
                : {}),
            ...(pickNonEmpty(incSync.supabaseMemberRole, locSync.supabaseMemberRole) !== undefined
                ? { supabaseMemberRole: pickNonEmpty(incSync.supabaseMemberRole, locSync.supabaseMemberRole) }
                : {}),
            ...(pickNonEmpty(incSync.supabaseMemberLabel, locSync.supabaseMemberLabel) !== undefined
                ? { supabaseMemberLabel: pickNonEmpty(incSync.supabaseMemberLabel, locSync.supabaseMemberLabel) }
                : {}),
            ...(pickNonEmpty(incSync.d1OwnerKey, locSync.d1OwnerKey) !== undefined
                ? { d1OwnerKey: pickNonEmpty(incSync.d1OwnerKey, locSync.d1OwnerKey) }
                : {}),
            ...(pickNonEmpty(incSync.d1MemberKey, locSync.d1MemberKey) !== undefined
                ? { d1MemberKey: pickNonEmpty(incSync.d1MemberKey, locSync.d1MemberKey) }
                : {}),
            ...(pickNonEmpty(incSync.d1ApiToken, locSync.d1ApiToken) !== undefined
                ? { d1ApiToken: pickNonEmpty(incSync.d1ApiToken, locSync.d1ApiToken) }
                : {}),
            ...(pickNonEmpty(incSync.r2StaffKey, locSync.r2StaffKey) !== undefined
                ? { r2StaffKey: pickNonEmpty(incSync.r2StaffKey, locSync.r2StaffKey) }
                : {}),
            ...(pickNonEmpty(incSync.r2AdminKey, locSync.r2AdminKey) !== undefined
                ? { r2AdminKey: pickNonEmpty(incSync.r2AdminKey, locSync.r2AdminKey) }
                : {}),
            ...(pickNonEmpty(incSync.r2AccessKeyId, locSync.r2AccessKeyId) !== undefined
                ? { r2AccessKeyId: pickNonEmpty(incSync.r2AccessKeyId, locSync.r2AccessKeyId) }
                : {}),
            ...(pickNonEmpty(incSync.r2SecretAccessKey, locSync.r2SecretAccessKey) !== undefined
                ? { r2SecretAccessKey: pickNonEmpty(incSync.r2SecretAccessKey, locSync.r2SecretAccessKey) }
                : {}),
            ...(pickNonEmpty(incSync.dropboxAppKey, locSync.dropboxAppKey) !== undefined
                ? { dropboxAppKey: pickNonEmpty(incSync.dropboxAppKey, locSync.dropboxAppKey) }
                : {}),
            ...(pickNonEmpty(incSync.dropboxAppSecret, locSync.dropboxAppSecret) !== undefined
                ? { dropboxAppSecret: pickNonEmpty(incSync.dropboxAppSecret, locSync.dropboxAppSecret) }
                : {}),
            ...(pickNonEmpty(incSync.dropboxRefreshToken, locSync.dropboxRefreshToken) !== undefined
                ? { dropboxRefreshToken: pickNonEmpty(incSync.dropboxRefreshToken, locSync.dropboxRefreshToken) }
                : {}),
            ...(pickNonEmpty(incSync.dropboxToken, locSync.dropboxToken) !== undefined
                ? { dropboxToken: pickNonEmpty(incSync.dropboxToken, locSync.dropboxToken) }
                : {}),
            ...(pickNonEmpty(incSync.webdavPassword, locSync.webdavPassword) !== undefined
                ? { webdavPassword: pickNonEmpty(incSync.webdavPassword, locSync.webdavPassword) }
                : {}),
        };
    }

    // 2. Preserve local psbConfig admin/API secrets if incoming is empty/missing
    if (merged.psbConfig || localSettings.psbConfig) {
        const incPsb = (merged.psbConfig || {}) as PsbConfig;
        const locPsb = (localSettings.psbConfig || {}) as Partial<PsbConfig>;
        const preservedCloudApiKey = pickNonEmpty(incPsb.cloudApiKey, locPsb.cloudApiKey);
        const preservedCloudAdminKey = pickNonEmpty(incPsb.cloudAdminKey, locPsb.cloudAdminKey);
        const preservedCloudPublicKey = pickNonEmpty(incPsb.cloudPublicKey, locPsb.cloudPublicKey);

        let mergedTemplates = incPsb.templates;
        if (Array.isArray(incPsb.templates) && Array.isArray(locPsb.templates)) {
            const locTplMap = new Map(locPsb.templates.map((t) => [t.id, t]));
            mergedTemplates = incPsb.templates.map((tpl) => {
                const locTpl = locTplMap.get(tpl.id);
                if (!locTpl) return tpl;
                const tplApiKey = pickNonEmpty(tpl.cloudApiKey, locTpl.cloudApiKey);
                const tplAdminKey = pickNonEmpty(tpl.cloudAdminKey, locTpl.cloudAdminKey);
                const tplPublicKey = pickNonEmpty(tpl.cloudPublicKey, locTpl.cloudPublicKey);
                return {
                    ...tpl,
                    ...(tplApiKey !== undefined ? { cloudApiKey: tplApiKey } : {}),
                    ...(tplAdminKey !== undefined ? { cloudAdminKey: tplAdminKey } : {}),
                    ...(tplPublicKey !== undefined ? { cloudPublicKey: tplPublicKey } : {}),
                };
            });
        }

        merged.psbConfig = {
            ...incPsb,
            ...(preservedCloudApiKey !== undefined ? { cloudApiKey: preservedCloudApiKey } : {}),
            ...(preservedCloudAdminKey !== undefined ? { cloudAdminKey: preservedCloudAdminKey } : {}),
            ...(preservedCloudPublicKey !== undefined ? { cloudPublicKey: preservedCloudPublicKey } : {}),
            ...(mergedTemplates !== undefined ? { templates: mergedTemplates } : {}),
        };
    }

    // 3. Preserve local portalConfig admin/API secrets
    if (merged.portalConfig || localSettings.portalConfig) {
        const baseMergedPortal = mergePortalFn
            ? mergePortalFn(merged.portalConfig, localSettings.portalConfig)
            : {
                  ...(localSettings.portalConfig || {}),
                  ...(merged.portalConfig || {}),
              };
        if (baseMergedPortal) {
            const incP = (merged.portalConfig || {}) as Partial<PortalConfig>;
            const locP = (localSettings.portalConfig || {}) as Partial<PortalConfig>;
            const gasAdminKey = pickNonEmpty(incP.gasAdminKey, locP.gasAdminKey);
            const cloudflareApiKey = pickNonEmpty(incP.cloudflareApiKey, locP.cloudflareApiKey);
            const gasApiKey = pickNonEmpty(incP.gasApiKey, locP.gasApiKey);
            const gasPublicKey = pickNonEmpty(incP.gasPublicKey, locP.gasPublicKey);
            const gasEndpoint = pickNonEmpty(incP.gasEndpoint, locP.gasEndpoint);
            merged.portalConfig = {
                ...baseMergedPortal,
                ...(gasAdminKey !== undefined ? { gasAdminKey } : {}),
                ...(cloudflareApiKey !== undefined ? { cloudflareApiKey } : {}),
                ...(gasApiKey !== undefined ? { gasApiKey } : {}),
                ...(gasPublicKey !== undefined ? { gasPublicKey } : {}),
                ...(gasEndpoint !== undefined ? { gasEndpoint } : {}),
            };
        }
    }

    // 4. Preserve local AI BYOK secrets if incoming is empty/missing
    if (merged.aiConfig || localSettings.aiConfig) {
        const incAi = (merged.aiConfig || {}) as Record<string, any>;
        const locAi = (localSettings.aiConfig || {}) as Record<string, any>;
        const openaiApiKey = pickNonEmpty(incAi.openaiApiKey, locAi.openaiApiKey);
        const geminiApiKey = pickNonEmpty(incAi.geminiApiKey, locAi.geminiApiKey);
        const openrouterApiKey = pickNonEmpty(incAi.openrouterApiKey, locAi.openrouterApiKey);
        merged.aiConfig = {
            ...locAi,
            ...incAi,
            ...(openaiApiKey !== undefined ? { openaiApiKey } : {}),
            ...(geminiApiKey !== undefined ? { geminiApiKey } : {}),
            ...(openrouterApiKey !== undefined ? { openrouterApiKey } : {}),
        };
    }

    // 5. Preserve local raporCloudConfig if incoming settings payload omits it completely
    if (merged.raporCloudConfig === undefined && localSettings.raporCloudConfig) {
        merged.raporCloudConfig = localSettings.raporCloudConfig;
    }

    return merged as T;
};

const AUDIT_SECRET_KEY_NAMES = new Set([
    'cloudAdminKey',
    'cloudApiKey',
    'gasAdminKey',
    'cloudflareApiKey',
    'supabaseAnonKey',
    'd1OwnerKey',
    'd1MemberKey',
    'd1ApiToken',
    'r2StaffKey',
    'r2AdminKey',
    'r2AccessKeyId',
    'r2SecretAccessKey',
    'dropboxAppKey',
    'dropboxAppSecret',
    'dropboxRefreshToken',
    'dropboxToken',
    'webdavPassword',
    'openaiApiKey',
    'geminiApiKey',
    'openrouterApiKey',
    'passwordHash',
    'securityAnswerHash',
    'recoveryKeyHash',
]);

export const isAuditSecretKeyName = (key: string): boolean => AUDIT_SECRET_KEY_NAMES.has(key);

const AUDIT_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Redaksi field rahasia sebelum snapshot settings/users masuk ke db.auditLogs (yang ikut tersinkron ke cloud).
 */
export const redactSecretsForAudit = (
    value: any,
    depth: number = 0,
    seen: WeakSet<object> = new WeakSet()
): any => {
    if (!value || typeof value !== 'object' || depth > 6) return value;
    if (value instanceof Date) return value;
    if (seen.has(value)) return '[Referensi Melingkar]';
    seen.add(value);
    try {
        if (Array.isArray(value)) {
            return value.map((item) => redactSecretsForAudit(item, depth + 1, seen));
        }
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(value)) {
            if (AUDIT_PROTO_KEYS.has(k)) continue;
            if (AUDIT_SECRET_KEY_NAMES.has(k) && typeof v === 'string' && v.trim() !== '') {
                out[k] = '[REDACTED]';
            } else if (v && typeof v === 'object') {
                out[k] = redactSecretsForAudit(v, depth + 1, seen);
            } else {
                out[k] = v;
            }
        }
        return out;
    } finally {
        seen.delete(value);
    }
};
