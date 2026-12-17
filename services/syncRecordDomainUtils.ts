import type { ESantriDatabase } from '../db';
import type { E2eeConfig } from '../types';
import { E2EE_CHANGED_EVENT } from './e2eeService';

export const safeCloneRecord = <T>(val: T): T => {
    if (val === null || val === undefined || typeof val !== 'object') return val;
    if (typeof structuredClone === 'function') {
        try {
            return structuredClone(val);
        } catch {
            // Fallback untuk objek yang mengandung anggota non-cloneable
        }
    }
    return JSON.parse(JSON.stringify(val));
};

export const isNumericKeySyncTable = (tableName: string): boolean =>
    !['auditLogs', 'syncHistory', 'digitalAssets', 'settings'].includes(tableName);

export const isSettingsCloudConfigOnlyUpdate = (mods: any): boolean => {
    if (!mods || typeof mods !== 'object') return false;
    const modKeys = Object.keys(mods);
    return modKeys.length > 0 && modKeys.every((key) => key === 'cloudSyncConfig' || key.startsWith('cloudSyncConfig.'));
};

export const getSyncTimeMs = (val: unknown): number => {
    if (!val) return 0;
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    const t = new Date(val as string | number | Date).getTime();
    return Number.isNaN(t) ? 0 : t;
};

let runtimeIdCounter = Math.floor(Math.random() * 500);
const runtimeDeviceSalt = Math.floor(Math.random() * 500);

export const generateSyncSafeNumericId = (): number => {
    runtimeIdCounter = (runtimeIdCounter + 1) % 1000;
    return Date.now() * 1000 + ((runtimeIdCounter + runtimeDeviceSalt) % 1000);
};

export const applyDexieMods = (baseObj: any, mods: Record<string, any>) => {
    const cloned = baseObj ? safeCloneRecord(baseObj) : {};
    if (!mods || typeof mods !== 'object') return cloned;
    for (const [keyPath, value] of Object.entries(mods)) {
        if (!keyPath.includes('.')) {
            if (value === undefined) {
                delete cloned[keyPath];
            } else {
                cloned[keyPath] = value;
            }
        } else {
            const parts = keyPath.split('.');
            let cur = cloned;
            for (let i = 0; i < parts.length - 1; i++) {
                const p = parts[i];
                if (cur[p] === undefined || cur[p] === null || typeof cur[p] !== 'object') {
                    cur[p] = {};
                }
                cur = cur[p];
            }
            const lastKey = parts[parts.length - 1];
            if (value === undefined) {
                delete cur[lastKey];
            } else {
                cur[lastKey] = value;
            }
        }
    }
    return cloned;
};

export const mergeInventarisSubArrays = <T extends Record<string, any>>(
    localItem: Record<string, any> | undefined,
    incomingDoc: T
): T => {
    if (!localItem) return incomingDoc;
    const result: Record<string, any> = { ...incomingDoc };

    const servisA = Array.isArray(localItem.riwayatServis) ? localItem.riwayatServis : [];
    const servisB = Array.isArray(result.riwayatServis) ? result.riwayatServis : [];
    if (servisA.length > 0 || servisB.length > 0) {
        const sMap = new Map<string, any>();
        servisA.forEach((s: any) => {
            if (s?.id) sMap.set(s.id, s);
        });
        servisB.forEach((s: any) => {
            if (s?.id) sMap.set(s.id, s);
        });
        result.riwayatServis = Array.from(sMap.values()).sort((a, b) =>
            String(a.tanggal || '').localeCompare(String(b.tanggal || ''))
        );
    }

    const pinjamA = Array.isArray(localItem.riwayatPeminjaman) ? localItem.riwayatPeminjaman : [];
    const pinjamB = Array.isArray(result.riwayatPeminjaman) ? result.riwayatPeminjaman : [];
    if (pinjamA.length > 0 || pinjamB.length > 0) {
        const pMap = new Map<string, any>();
        pinjamA.forEach((p: any) => {
            if (p?.id) pMap.set(p.id, p);
        });
        pinjamB.forEach((p: any) => {
            if (!p?.id) return;
            const prev = pMap.get(p.id);
            if (prev && prev.status === 'Dikembalikan' && p.status !== 'Dikembalikan') return;
            pMap.set(p.id, p);
        });
        const mergedLoans = Array.from(pMap.values()).sort((a, b) =>
            String(a.tanggalPinjam || '').localeCompare(String(b.tanggalPinjam || ''))
        );
        result.riwayatPeminjaman = mergedLoans;
        result.statusPinjam = mergedLoans.some((l: any) => l.status === 'Dipinjam') ? 'Dipinjam' : 'Tersedia';
    }

    return result as T;
};

export const canonicalComparableRecordJson = (doc: Record<string, any>): string => {
    if (!doc || typeof doc !== 'object') return JSON.stringify(doc ?? null);
    const entries = Object.entries(doc)
        .filter(([k, v]) => k !== 'lastModified' && v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify(Object.fromEntries(entries));
};

export const syncLockedE2eeMetaToLocalDb = async (
    database: ESantriDatabase,
    meta?: E2eeConfig
): Promise<void> => {
    if (!meta || !meta.enabled) return;
    const local = await database.settings.toArray();
    if (local.length > 0) {
        const localCfg = local[0].e2eeConfig;
        if (localCfg && localCfg.enabled === false && localCfg.keyId === meta.keyId) {
            const remoteTs = Date.parse(meta.updatedAt || '') || 0;
            const localTs = Date.parse(localCfg.disabledAt || localCfg.updatedAt || '') || 0;
            if (remoteTs <= localTs) {
                return;
            }
        }
        if (!localCfg?.enabled || localCfg.keyId !== meta.keyId) {
            await database.settings.update(local[0].id!, { e2eeConfig: meta });
        }
    } else {
        await database.settings.add({ e2eeConfig: meta } as any);
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent(E2EE_CHANGED_EVENT));
    }
};
