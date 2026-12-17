import DOMPurify from 'dompurify';
import {
    migrateUserPermissions,
    type PermissionMigrationItem,
    CURRENT_PERMISSION_VERSION,
} from '../services/permissionMigrationService';
import { mergeSettingsPreservingLocalSecrets } from './secretSanitizer';
import { sanitizePendaftar, sanitizeTextForStorage } from './sanitizePendaftar';
import { SAFE_IMG, isSafeHttpUrl } from './safePreview';
import { compactAuditLogRow, isAuditLogRowOversized } from './auditLogCompact';

const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Membersihkan properti berbahaya (`__proto__`, `constructor`, `prototype`) secara rekursif
 * agar restore JSON tidak memicu prototype pollution.
 */
export function stripPrototypeKeys<T>(input: T, depth: number = 0): T {
    if (depth > 12 || input === null || input === undefined || typeof input !== 'object') {
        return input;
    }
    if (Array.isArray(input)) {
        return input.map((item) => stripPrototypeKeys(item, depth + 1)) as unknown as T;
    }
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
        if (PROTO_KEYS.has(k)) continue;
        clean[k] = stripPrototypeKeys(v, depth + 1);
    }
    return clean as T;
}

/**
 * Sanitasi HTML kaya (untuk `suratTemplates.konten` & `arsipSurat.isiSurat`)
 * secara isomorfik (Node + Browser) dengan mempertahankan markup pemformatan surat yang sah.
 */
export function sanitizeRichHtmlForStorage(rawHtml: unknown, maxLen: number = 250000): string {
    if (typeof rawHtml !== 'string' || !rawHtml) return '';
    let html = rawHtml.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

    for (let pass = 0; pass < 5; pass++) {
        const before = html;
        html = html.replace(/<!--[\s\S]*?-->/g, '');
        // Tag aktif berbahaya beserta kontennya
        html = html.replace(/<(script|style|iframe|object|embed|svg|math|noscript|applet|base|meta|link|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
        // Tag self-closing / tidak tertutup berbahaya
        html = html.replace(/<\/?(?:script|style|iframe|object|embed|svg|math|noscript|applet|base|meta|link|form|input|textarea|select|button)\b[^<>]*(?:>|$)/gi, '');
        // Hapus seluruh event handler inline (onerror=..., onload=..., onclick=..., dsb.)
        html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
        // Hapus atribut berbahaya (srcdoc, formaction)
        html = html.replace(/\s+(?:srcdoc|formaction)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
        // Bersihkan nilai href / src yang mengandung skema berbahaya
        html = html.replace(
            /\s+(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
            (_match, attr: string, dq?: string, sq?: string, bare?: string) => {
                const rawUrl = (dq ?? sq ?? bare ?? '').trim();
                const lower = rawUrl.toLowerCase().replace(/[\s\u0000-\u001f]+/g, '');
                if (
                    lower.startsWith('javascript:') ||
                    lower.startsWith('vbscript:') ||
                    lower.startsWith('data:text/') ||
                    lower.startsWith('data:image/svg') ||
                    lower.startsWith('data:application/')
                ) {
                    return ` ${attr}=""`;
                }
                if (lower.startsWith('data:') && !SAFE_IMG.test(rawUrl)) {
                    return ` ${attr}=""`;
                }
                return ` ${attr}="${rawUrl.replace(/"/g, '&quot;')}"`;
            }
        );
        // Bersihkan expression() / url(javascript:) di style inline
        html = html.replace(
            /\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
            (_match, dq?: string, sq?: string) => {
                const styleVal = dq ?? sq ?? '';
                if (/expression\s*\(|(?:javascript|vbscript)\s*:|data\s*:\s*text\/html|-moz-binding/i.test(styleVal)) {
                    return '';
                }
                return ` style="${styleVal.replace(/"/g, '&quot;')}"`;
            }
        );
        if (html === before) break;
    }

    if (typeof window !== 'undefined' && typeof DOMPurify?.sanitize === 'function' && (DOMPurify as any).isSupported) {
        html = DOMPurify.sanitize(html, {
            FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'textarea', 'select', 'button'],
            FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'srcdoc', 'formaction'],
        });
    }

    return html.length > maxLen ? html.slice(0, maxLen) : html;
}

export function sanitizeSuratTemplateRecord(raw: unknown): Record<string, unknown> {
    const clean = stripPrototypeKeys(
        raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {}
    );
    if (clean.nama !== undefined) clean.nama = sanitizeTextForStorage(clean.nama, 200);
    if (clean.kategori !== undefined) clean.kategori = sanitizeTextForStorage(clean.kategori, 100);
    if (clean.kodeSurat !== undefined) clean.kodeSurat = sanitizeTextForStorage(clean.kodeSurat, 50);
    if (clean.perihalDefault !== undefined) clean.perihalDefault = sanitizeTextForStorage(clean.perihalDefault, 300);
    if (clean.deskripsi !== undefined) clean.deskripsi = sanitizeTextForStorage(clean.deskripsi, 1000);
    if (clean.konten !== undefined) clean.konten = sanitizeRichHtmlForStorage(clean.konten);
    return clean;
}

export function sanitizeArsipSuratRecord(raw: unknown): Record<string, unknown> {
    const clean = stripPrototypeKeys(
        raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {}
    );
    if (clean.nomorSurat !== undefined) clean.nomorSurat = sanitizeTextForStorage(clean.nomorSurat, 150);
    if (clean.perihal !== undefined) clean.perihal = sanitizeTextForStorage(clean.perihal, 300);
    if (clean.namaSantri !== undefined) clean.namaSantri = sanitizeTextForStorage(clean.namaSantri, 200);
    if (clean.penerima !== undefined) clean.penerima = sanitizeTextForStorage(clean.penerima, 200);
    if (clean.penandatangan !== undefined) clean.penandatangan = sanitizeTextForStorage(clean.penandatangan, 200);
    if (clean.tempatSurat !== undefined) clean.tempatSurat = sanitizeTextForStorage(clean.tempatSurat, 150);
    if (clean.isiSurat !== undefined) clean.isiSurat = sanitizeRichHtmlForStorage(clean.isiSurat);
    return clean;
}

const sanitizeRestoredSafeUrl = (val: unknown): string => {
    if (typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (!trimmed) return '';
    if (SAFE_IMG.test(trimmed)) return trimmed;
    if (isSafeHttpUrl(trimmed) && !/[<>]/.test(trimmed)) return trimmed;
    return '';
};

export function sanitizeRestoredSettingsRecord(raw: unknown): Record<string, unknown> {
    const clean = stripPrototypeKeys(
        raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {}
    );
    if (clean.namaPonpes !== undefined) clean.namaPonpes = sanitizeTextForStorage(clean.namaPonpes, 200);
    if (clean.alamat !== undefined) clean.alamat = sanitizeTextForStorage(clean.alamat, 500);
    if (clean.telepon !== undefined) clean.telepon = sanitizeTextForStorage(clean.telepon, 60);
    if (clean.email !== undefined) clean.email = sanitizeTextForStorage(clean.email, 150);
    if (clean.website !== undefined) {
        const w = String(clean.website || '').trim();
        clean.website = w && (isSafeHttpUrl(w) || !/^(?:javascript|vbscript|data):/i.test(w))
            ? sanitizeTextForStorage(w, 300)
            : '';
    }
    if (clean.logoPonpesUrl !== undefined) {
        clean.logoPonpesUrl = sanitizeRestoredSafeUrl(clean.logoPonpesUrl);
    }

    if (clean.koperasiSettings && typeof clean.koperasiSettings === 'object' && !Array.isArray(clean.koperasiSettings)) {
        const ks = { ...(clean.koperasiSettings as Record<string, unknown>) };
        if (ks.headerLine1 !== undefined) ks.headerLine1 = sanitizeTextForStorage(ks.headerLine1, 200);
        if (ks.headerLine2 !== undefined) ks.headerLine2 = sanitizeTextForStorage(ks.headerLine2, 300);
        if (ks.footerText !== undefined) ks.footerText = sanitizeTextForStorage(ks.footerText, 500);
        clean.koperasiSettings = ks;
    }

    if (clean.portalConfig && typeof clean.portalConfig === 'object' && !Array.isArray(clean.portalConfig)) {
        const pc = { ...(clean.portalConfig as Record<string, unknown>) };
        if (pc.pengumuman !== undefined) pc.pengumuman = sanitizeTextForStorage(pc.pengumuman, 5000);
        if (pc.welcomeMessage !== undefined) pc.welcomeMessage = sanitizeTextForStorage(pc.welcomeMessage, 2000);
        if (pc.tagline !== undefined) pc.tagline = sanitizeTextForStorage(pc.tagline, 300);
        if (pc.googleScriptUrl !== undefined) pc.googleScriptUrl = sanitizeRestoredSafeUrl(pc.googleScriptUrl);
        if (pc.cfWorkerUrl !== undefined) pc.cfWorkerUrl = sanitizeRestoredSafeUrl(pc.cfWorkerUrl);
        if (Array.isArray(pc.customLinks)) {
            pc.customLinks = pc.customLinks
                .filter((item) => item && typeof item === 'object')
                .map((item) => {
                    const linkObj = { ...(item as Record<string, unknown>) };
                    if (linkObj.label !== undefined) linkObj.label = sanitizeTextForStorage(linkObj.label, 150);
                    if (linkObj.title !== undefined) linkObj.title = sanitizeTextForStorage(linkObj.title, 150);
                    if (linkObj.url !== undefined) linkObj.url = sanitizeRestoredSafeUrl(linkObj.url);
                    return linkObj;
                });
        }
        clean.portalConfig = pc;
    }

    return clean;
}

export function sanitizeRestoredBackupTableRows(
    tableKey: string,
    rawRows: unknown[],
    options?: {
        localSettingSnapshot?: any;
        mergePortalConfig?: (local: any, incoming: any) => any;
        permissionMigrationItems?: PermissionMigrationItem[];
    }
): any[] {
    const validObjects = (rawRows || [])
        .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
        .map((row) => stripPrototypeKeys(row));

    if (tableKey === 'pendaftar') {
        return validObjects.map((row) => sanitizePendaftar(row));
    }

    if (tableKey === 'suratTemplates') {
        return validObjects.map((row) => sanitizeSuratTemplateRecord(row));
    }

    if (tableKey === 'arsipSurat') {
        return validObjects.map((row) => sanitizeArsipSuratRecord(row));
    }

    if (tableKey === 'users') {
        return validObjects.map((rawUser) => {
            const result = migrateUserPermissions(rawUser as any);
            if (result.changed && options?.permissionMigrationItems) {
                options.permissionMigrationItems.push({
                    userId: result.user.id,
                    username: result.user.username,
                    role: result.user.role,
                    fromVersion: (rawUser as any)?.permissionVersion ?? 0,
                    toVersion: result.user.permissionVersion ?? CURRENT_PERMISSION_VERSION,
                    reason: result.reason,
                });
            }
            return result.user;
        });
    }

    if (tableKey === 'settings') {
        return validObjects.map((rawSetting) => {
            const cleanedSetting = sanitizeRestoredSettingsRecord(rawSetting);
            if (options?.localSettingSnapshot) {
                return mergeSettingsPreservingLocalSecrets(
                    cleanedSetting,
                    options.localSettingSnapshot,
                    options.mergePortalConfig
                );
            }
            return cleanedSetting;
        });
    }

    if (tableKey === 'auditLogs') {
        return validObjects.map((row) => {
            const rec = row as Record<string, any>;
            return isAuditLogRowOversized(rec) ? compactAuditLogRow(rec) : row;
        });
    }

    return validObjects;
}
