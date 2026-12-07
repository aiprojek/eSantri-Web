import type { SyncModelType, SyncProvider } from '../types';

export interface SyncProviderCapability {
    id: Exclude<SyncProvider, 'none'>;
    label: string;
    shortLabel: string;
    model: Exclude<SyncModelType, 'none'>;
    dataSyncSupported: boolean;
    disabledReason?: string;
}

export const SYNC_PROVIDER_REGISTRY: ReadonlyArray<SyncProviderCapability> = [
    {
        id: 'firebase',
        label: 'Firebase Firestore (Google)',
        shortLabel: 'Firebase',
        model: 'realtime',
        dataSyncSupported: true,
    },
    {
        id: 'supabase',
        label: 'Supabase (PostgreSQL Realtime)',
        shortLabel: 'Supabase',
        model: 'realtime',
        dataSyncSupported: true,
    },
    {
        id: 'cloudflare_d1',
        label: 'Cloudflare D1 + Workers',
        shortLabel: 'Cloudflare D1',
        model: 'realtime',
        dataSyncSupported: true,
    },
    {
        id: 'cloudflare_r2',
        label: 'Cloudflare R2 (Worker API)',
        shortLabel: 'Cloudflare R2',
        model: 'hub_spoke',
        dataSyncSupported: true,
    },
    {
        id: 'dropbox',
        label: 'Dropbox Cloud',
        shortLabel: 'Dropbox',
        model: 'hub_spoke',
        dataSyncSupported: true,
    },
    {
        id: 'webdav',
        label: 'WebDAV / Nextcloud',
        shortLabel: 'WebDAV',
        model: 'hub_spoke',
        dataSyncSupported: true,
    },
] as const;

const REGISTRY_MAP = new Map<string, SyncProviderCapability>(
    SYNC_PROVIDER_REGISTRY.map((entry) => [entry.id, entry])
);

export const getSyncProviderCapability = (provider?: SyncProvider | string | null): SyncProviderCapability | null => {
    if (!provider || provider === 'none') return null;
    return REGISTRY_MAP.get(provider) ?? null;
};

export const getSyncProviderLabel = (provider?: SyncProvider | string | null): string => {
    if (!provider || provider === 'none') return 'Tidak Aktif';
    return REGISTRY_MAP.get(provider)?.label ?? String(provider);
};

export const getSyncModelForProvider = (provider?: SyncProvider | string | null): SyncModelType => {
    if (!provider || provider === 'none') return 'none';
    const cap = REGISTRY_MAP.get(provider);
    if (cap) return cap.model;
    return 'none';
};

export const isDataSyncSupportedProvider = (provider?: SyncProvider | string | null): boolean => {
    if (!provider || provider === 'none') return false;
    return Boolean(REGISTRY_MAP.get(provider)?.dataSyncSupported);
};

export const isHubSpokeProvider = (provider?: SyncProvider | string | null): boolean => {
    const cap = getSyncProviderCapability(provider);
    return Boolean(cap && cap.model === 'hub_spoke' && cap.dataSyncSupported);
};

export const isRealtimeProvider = (provider?: SyncProvider | string | null): boolean => {
    const cap = getSyncProviderCapability(provider);
    return Boolean(cap && cap.model === 'realtime' && cap.dataSyncSupported);
};

export const getDefaultProviderForModel = (model: SyncModelType): SyncProvider => {
    if (model === 'none') return 'none';
    const match = SYNC_PROVIDER_REGISTRY.find((entry) => entry.model === model && entry.dataSyncSupported);
    return match ? match.id : 'none';
};

export const getUnsupportedSyncProviderMessage = (provider?: SyncProvider | string | null): string => {
    if (!provider || provider === 'none') {
        return 'Penyedia sinkronisasi cloud belum dipilih atau belum diaktifkan.';
    }
    const cap = REGISTRY_MAP.get(provider);
    if (cap && !cap.dataSyncSupported) {
        return `Penyedia "${cap.label}" belum mendukung sinkronisasi data. Silakan pilih penyedia aktif (Supabase, Cloudflare D1, Cloudflare R2, Dropbox, WebDAV, atau Firebase).`;
    }
    return `Penyedia "${String(provider)}" belum mendukung sinkronisasi data.`;
};

export const assertHubSpokeDataSyncSupported = (
    provider?: SyncProvider | string | null
): 'dropbox' | 'webdav' | 'cloudflare_r2' => {
    if (provider === 'dropbox' || provider === 'webdav' || provider === 'cloudflare_r2') {
        const cap = REGISTRY_MAP.get(provider);
        if (cap?.dataSyncSupported) return provider;
    }
    throw new Error(getUnsupportedSyncProviderMessage(provider));
};

export const assertAnyDataSyncSupported = (
    provider?: SyncProvider | string | null
): 'firebase' | 'supabase' | 'cloudflare_d1' | 'dropbox' | 'webdav' | 'cloudflare_r2' => {
    if (
        provider === 'firebase' ||
        provider === 'supabase' ||
        provider === 'cloudflare_d1' ||
        provider === 'dropbox' ||
        provider === 'webdav' ||
        provider === 'cloudflare_r2'
    ) {
        const cap = REGISTRY_MAP.get(provider);
        if (cap?.dataSyncSupported) return provider;
    }
    throw new Error(getUnsupportedSyncProviderMessage(provider));
};
