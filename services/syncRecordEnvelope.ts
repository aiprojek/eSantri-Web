import { E2eeConfig } from '../types';
import {
    decryptAnyEnvelope,
    encryptObjectSym,
    isE2eeEnvelope,
} from './e2eeService';

export type UnwrappedSyncRecordResult<T = any> =
    | { ok: true; data: T }
    | { ok: false; locked: true; plaintextRejected?: false; e2eeConfig?: E2eeConfig }
    | { ok: false; locked?: false; plaintextRejected: true; rawData: any };

/**
 * Membungkus satu record/dokumen ke format amplop E2EE simetris (`__e2ee: 1, mode: 'sym_aes'`)
 * ketika E2EE modul Sync aktif. Backend eksternal hanya melihat metadata kunci & waktu/status.
 */
export const wrapSyncRecordWithE2ee = async (
    payload: Record<string, any>,
    e2eeCfg: E2eeConfig,
    options: {
        context: string;
        docId?: string;
        includePublicSettingsMeta?: boolean;
        includeDeletedFlag?: boolean;
    }
): Promise<Record<string, any>> => {
    const envelope = await encryptObjectSym(
        payload,
        e2eeCfg,
        options.context,
        options.docId ? { docId: options.docId } : undefined
    );

    const out: Record<string, any> = {
        lastModified: payload.lastModified || Date.now(),
        ...envelope,
    };

    if (options.includeDeletedFlag && payload.deleted !== undefined) {
        out.deleted = Boolean(payload.deleted);
    }

    if (options.includePublicSettingsMeta) {
        out.id = 'main';
        out.e2eeConfig = e2eeCfg;
    } else if (payload.santriId !== undefined && options.context.endsWith('saldoSantri')) {
        out.santriId = payload.santriId;
    } else if (payload.id !== undefined) {
        out.id = payload.id;
    }

    return out;
};

/**
 * Membuka amplop E2EE satu record/dokumen dari backend sync dan menolak plaintext bila `rejectPlaintext` aktif.
 */
export const unwrapSyncRecordEnvelope = async (
    rawData: any,
    options?: { expectedContext?: string; expectedDocId?: string; rejectPlaintext?: boolean }
): Promise<UnwrappedSyncRecordResult> => {
    if (isE2eeEnvelope(rawData)) {
        try {
            const decrypted = await decryptAnyEnvelope(
                rawData,
                rawData.mode === 'hybrid_rsa' ? { expectedContext: 'psb' } : options
            );
            return { ok: true, data: decrypted };
        } catch {
            return {
                ok: false,
                locked: true,
                e2eeConfig: (rawData as any)?.e2eeConfig,
            };
        }
    }

    if (options?.rejectPlaintext) {
        return {
            ok: false,
            plaintextRejected: true,
            rawData,
        };
    }

    return { ok: true, data: rawData };
};
