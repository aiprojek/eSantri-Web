import { db, ESantriDatabase } from '../db';
import type { CloudSyncConfig, SyncModelType, SyncProvider } from '../types';
import { getPendingRecordOpsCount } from './recordStoreSync';
import {
    getSyncModelForProvider,
    getSyncProviderLabel,
    isHubSpokeProvider,
} from './syncProviderRegistry';
import { getPendingChangesCount } from './syncService';

export const getSyncModelLabel = (model?: SyncModelType | null): string => {
    if (model === 'realtime') return 'Mode Real-Time';
    if (model === 'hub_spoke') return 'Mode Hub & Spoke';
    return 'Offline Mandiri';
};

export interface LocalSyncDatasetSummary {
    santri: number;
    tagihan: number;
    pembayaran: number;
    transaksiSaldo: number;
    transaksiKas: number;
    activeCoreCount: number;
    isEmpty: boolean;
}

export interface PendingSyncSummary {
    count: number;
    source: 'record_store' | 'hub_spoke' | 'firebase_sdk' | 'none';
}

export interface ProviderSwitchAssessment {
    requiresConfirmation: boolean;
    fromProvider: SyncProvider;
    toProvider: SyncProvider;
    targetModel: SyncModelType;
    isModelLevelSwitch: boolean;
    isSwitchingActiveProvider: boolean;
    isModelChange: boolean;
    pendingChangesCount: number;
    pendingSource: PendingSyncSummary['source'];
    localDataset: LocalSyncDatasetSummary;
    warnings: string[];
    recommendedSteps: string[];
}

export interface EmptyDevicePublishGuardResult {
    isEmptyDevice: boolean;
    activeCoreCount: number;
    warningTitle: string;
    warningMessage: string;
}

/**
 * Menghitung jumlah baris operasional inti (!deleted) untuk mendeteksi
 * apakah perangkat lokal masih kosong (mis. instalasi baru atau setelah reset).
 */
export const inspectLocalSyncDataset = async (
    database: ESantriDatabase = db
): Promise<LocalSyncDatasetSummary> => {
    const [santri, tagihan, pembayaran, transaksiSaldo, transaksiKas] = await Promise.all([
        database.santri.filter((r) => !r.deleted).count(),
        database.tagihan.filter((r) => !r.deleted).count(),
        database.pembayaran.filter((r) => !r.deleted).count(),
        database.transaksiSaldo.filter((r) => !r.deleted).count(),
        database.transaksiKas.filter((r) => !r.deleted).count(),
    ]);
    const activeCoreCount = santri + tagihan + pembayaran + transaksiSaldo + transaksiKas;
    return {
        santri,
        tagihan,
        pembayaran,
        transaksiSaldo,
        transaksiKas,
        activeCoreCount,
        isEmpty: activeCoreCount === 0,
    };
};

/**
 * Mengukur jumlah perubahan lokal tertunda pada penyedia yang sedang aktif saat ini.
 */
export const inspectPendingChangesForProvider = async (
    config: CloudSyncConfig | undefined,
    database: ESantriDatabase = db,
    storageOverride?: Storage
): Promise<PendingSyncSummary> => {
    if (!config || !config.provider || config.provider === 'none') {
        return { count: 0, source: 'none' };
    }
    if (config.provider === 'cloudflare_d1' || config.provider === 'supabase') {
        const tenantId =
            config.provider === 'supabase'
                ? String(config.supabasePairedTenantId || 'default').trim() || 'default'
                : String(config.d1TenantId || 'default').trim() || 'default';
        return {
            count: getPendingRecordOpsCount(config.provider, tenantId, storageOverride),
            source: 'record_store',
        };
    }
    if (isHubSpokeProvider(config.provider)) {
        const count = await getPendingChangesCount(config, { database }).catch(() => 0);
        return { count, source: 'hub_spoke' };
    }
    if (config.provider === 'firebase') {
        return { count: 0, source: 'firebase_sdk' };
    }
    return { count: 0, source: 'none' };
};

/**
 * Menilai risiko sebelum berpindah dari satu penyedia/model ke penyedia lain.
 * Memastikan admin/staff mendapat peringatan jelas bila masih ada antrean tertunda
 * atau bila perangkat masih kosong.
 */
export const evaluateProviderSwitchRisk = async (params: {
    savedConfig: CloudSyncConfig | undefined;
    currentDraftProvider?: SyncProvider;
    targetProvider: SyncProvider;
    targetModel?: SyncModelType;
    isModelSwitch?: boolean;
    database?: ESantriDatabase;
    storage?: Storage;
}): Promise<ProviderSwitchAssessment> => {
    const database = params.database ?? db;
    const savedProvider: SyncProvider = params.savedConfig?.provider || 'none';
    const effectiveFromProvider: SyncProvider =
        savedProvider !== 'none' ? savedProvider : params.currentDraftProvider || 'none';
    const toProvider: SyncProvider = params.targetProvider || 'none';

    const [localDataset, pending] = await Promise.all([
        inspectLocalSyncDataset(database),
        inspectPendingChangesForProvider(params.savedConfig, database, params.storage),
    ]);

    const fromModel = getSyncModelForProvider(effectiveFromProvider);
    const toModel = params.targetModel ?? getSyncModelForProvider(toProvider);
    const isModelLevelSwitch = Boolean(params.isModelSwitch);
    const isSwitchingActiveProvider =
        effectiveFromProvider !== 'none' && effectiveFromProvider !== toProvider;
    const isModelChange = fromModel !== toModel;
    const destinationLabel = isModelLevelSwitch
        ? getSyncModelLabel(toModel)
        : getSyncProviderLabel(toProvider);

    const warnings: string[] = [];
    const recommendedSteps: string[] = [];

    if (pending.count > 0) {
        warnings.push(
            `Ada ${pending.count} perubahan lokal yang belum terkirim ke ${getSyncProviderLabel(effectiveFromProvider)}. Jika berpindah sekarang, antrean tersebut tidak otomatis terkirim ke ${destinationLabel}.`
        );
        recommendedSteps.push(
            `Disarankan tekan Batal lalu selesaikan "Setor / Kirim Perubahan" di ${getSyncProviderLabel(effectiveFromProvider)} lebih dahulu.`
        );
    }

    if (isSwitchingActiveProvider) {
        warnings.push(
            `Berpindah dari ${getSyncProviderLabel(effectiveFromProvider)} ke ${destinationLabel} tidak menghapus database lokal Anda, namun baseline/kursor sinkronisasi penyedia lama akan diisolasi dan token/watermark master direset agar tidak memicu konflik versi palsu.`
        );
    }

    if (isModelLevelSwitch && toModel !== 'none') {
        recommendedSteps.push(
            `Setelah melanjutkan ke ${destinationLabel}, pilih penyedia layanan cloud yang akan digunakan pondok lalu lengkapi konfigurasinya.`
        );
    }

    if (localDataset.isEmpty && toProvider !== 'none') {
        warnings.push(
            `Perangkat ini masih KOSONG (0 data santri/transaksi). Setelah tersambung ke ${destinationLabel}, wajib tarik data terlebih dahulu dan JANGAN unggah dari perangkat kosong ini.`
        );
        recommendedSteps.push(
            `Setelah menyimpan pengaturan di ${destinationLabel}, jalankan "Tarik Data / Ambil Master" lebih dulu.`
        );
    } else if (!localDataset.isEmpty && isSwitchingActiveProvider && toProvider !== 'none') {
        recommendedSteps.push(
            `Tersedia ${localDataset.activeCoreCount.toLocaleString('id-ID')} catatan inti lokal. Jika backend tujuan pada ${destinationLabel} masih kosong, klik "Unggah Semua / Publikasikan Master" secara eksplisit setelah koneksi berhasil.`
        );
        recommendedSteps.push(
            `Jika backend tujuan pada ${destinationLabel} sudah berisi data terbaru dari perangkat lain, tarik data lebih dulu sebelum mengunggah.`
        );
    }

    const requiresConfirmation =
        isSwitchingActiveProvider || (pending.count > 0 && effectiveFromProvider !== toProvider);

    return {
        requiresConfirmation,
        fromProvider: effectiveFromProvider,
        toProvider,
        targetModel: toModel,
        isModelLevelSwitch,
        isSwitchingActiveProvider,
        isModelChange,
        pendingChangesCount: pending.count,
        pendingSource: pending.source,
        localDataset,
        warnings,
        recommendedSteps,
    };
};

/**
 * Menyiapkan objek CloudSyncConfig yang bersih & terisolasi saat berpindah penyedia
 * tanpa menghapus data lokal atau kredensial penyedia sebelumnya, namun membuang
 * watermark/ETag yang terikat pada penyedia sebelumnya.
 */
export const prepareCloudSyncConfigForSwitch = (
    currentConfig: CloudSyncConfig,
    nextProvider: SyncProvider
): CloudSyncConfig => {
    const nextModel = getSyncModelForProvider(nextProvider);
    const isChangingProvider =
        Boolean(currentConfig.provider) &&
        currentConfig.provider !== 'none' &&
        currentConfig.provider !== nextProvider;

    if (!isChangingProvider) {
        return {
            ...currentConfig,
            provider: nextProvider,
            syncModel: nextModel,
        };
    }

    return {
        ...currentConfig,
        provider: nextProvider,
        syncModel: nextModel,
        // Reset watermark/version tag penyedia sebelumnya agar tidak membawa ETag/rev lintas penyedia
        masterVersionTag: undefined,
        masterVersionTimestamp: undefined,
        lastSync: undefined,
        lastPullAt: undefined,
        lastPushAt: undefined,
    };
};

/**
 * Melindungi remote master cloud dari penimpaan tak disengaja oleh perangkat baru yang masih kosong.
 */
export const evaluateEmptyDevicePublishGuard = async (
    operation: 'publish_master' | 'push_all_realtime',
    providerLabel: string,
    database: ESantriDatabase = db
): Promise<EmptyDevicePublishGuardResult> => {
    const summary = await inspectLocalSyncDataset(database);
    if (!summary.isEmpty) {
        return {
            isEmptyDevice: false,
            activeCoreCount: summary.activeCoreCount,
            warningTitle: '',
            warningMessage: '',
        };
    }

    const actionLabel =
        operation === 'publish_master'
            ? `Publikasikan Master ke ${providerLabel}`
            : `Unggah Semua Data ke ${providerLabel}`;

    return {
        isEmptyDevice: true,
        activeCoreCount: 0,
        warningTitle: 'Peringatan Perangkat Kosong — Risiko Timpa Data!',
        warningMessage:
            `Database lokal perangkat ini masih KOSONG (0 santri, 0 tagihan, 0 pembayaran, 0 transaksi). Menjalankan "${actionLabel}" berisiko menimpa/mengosongkan data Master di Cloud.\n\n` +
            `Jika ini perangkat baru/pengganti, tekan Batal lalu jalankan "Tarik Data / Ambil Master" terlebih dahulu. Hanya lanjutkan jika pondok Anda benar-benar baru dan memang ingin menginisialisasi pengaturan kosong.`,
    };
};
