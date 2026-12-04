import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { initialSettings } from '../data/mock';
import {
    buildFullPortalPayload,
    buildPublicPsbConfigPayload,
    syncPortalToFirebase,
} from '../services/portalGasService';
import { buildPublicPortalPayload } from '../services/firebaseRealtimeRuntime';
import { publishMasterData, uploadStaffChanges } from '../services/syncService';
import { prepareJsonBackupOutput } from '../contexts/SettingsContext';
import { decryptBackupPayload } from '../utils/encryptedBackup';
import { logActivity } from '../services/logService';
import {
    mergeSettingsPreservingLocalSecrets,
    redactSecretsForAudit,
    sanitizeSettingsForExternalSync,
    sanitizeSettingsForPlainBackup,
} from '../utils/secretSanitizer';
import type { CloudSyncConfig, PondokSettings } from '../types';

vi.mock('../firebaseApp', () => ({
    isFirebaseClientConfigReady: true,
    getFirebaseApp: () => ({ name: '[DEFAULT]' }),
    activeFirebaseConfig: {
        apiKey: 'AIzaSyFakeTestKey',
        authDomain: 'test.firebaseapp.com',
        projectId: 'test-proj',
        appId: '1:123:web:abc',
    },
}));

vi.mock('../firebaseAuth', () => ({
    auth: { currentUser: { uid: 'tenant-test-uid' } },
}));

const capturedFirestoreWrites: Array<{ path: string; data: any }> = [];

vi.mock('../firebase', () => {
    return {
        auth: { currentUser: { uid: 'tenant-test-uid' } },
        db: { _mock: true },
        collection: (_fdb: any, ...segments: string[]) => ({ path: segments.join('/') }),
        doc: (_fdb: any, ...segments: string[]) => ({ path: segments.join('/') }),
        getDocs: async () => ({
            docs: [],
            forEach: () => {},
        }),
        setDoc: async (ref: any, data: any) => {
            capturedFirestoreWrites.push({ path: ref?.path || 'unknown', data });
        },
        writeBatch: () => ({
            set: () => {},
            delete: () => {},
            commit: async () => {},
        }),
        onSnapshot: () => () => {},
        query: (ref: any) => ref,
        OperationType: { WRITE: 'write', LIST: 'list', DELETE: 'delete' },
        handleFirestoreError: (err: any) => {
            throw err;
        },
        deleteDoc: async () => {},
        getDoc: async () => ({ exists: () => false, data: () => null }),
    };
});

const SECRETS = {
    psbCloudApiKey: 'SENTINEL_SECRET_PSB_CLOUD_API_KEY_111',
    psbCloudAdminKey: 'SENTINEL_SECRET_PSB_CLOUD_ADMIN_KEY_222',
    tplCloudApiKey: 'SENTINEL_SECRET_TPL_CLOUD_API_KEY_333',
    tplCloudAdminKey: 'SENTINEL_SECRET_TPL_CLOUD_ADMIN_KEY_444',
    portalGasAdminKey: 'SENTINEL_SECRET_PORTAL_GAS_ADMIN_KEY_555',
    portalGasApiKey: 'SENTINEL_SECRET_PORTAL_GAS_API_KEY_666',
    portalGasPublicKey: 'SENTINEL_SECRET_PORTAL_GAS_PUBLIC_KEY_777',
    portalGasEndpoint: 'https://script.google.com/macros/s/SENTINEL_SECRET_GAS_URL_888/exec',
    portalCfApiKey: 'SENTINEL_SECRET_PORTAL_CF_API_KEY_999',
    d1ApiToken: 'SENTINEL_SECRET_D1_API_TOKEN_AAA',
    r2AccessKeyId: 'SENTINEL_SECRET_R2_ACCESS_KEY_BBB',
    r2SecretAccessKey: 'SENTINEL_SECRET_R2_SECRET_KEY_CCC',
    dropboxToken: 'SENTINEL_SECRET_DROPBOX_TOKEN_DDD',
    webdavPassword: 'SENTINEL_SECRET_WEBDAV_PASSWORD_EEE',
};

const PUBLIC_KEYS = {
    cloudPublicKey: 'PUBLIC_KEY_PSB_FORM_SAFE_123',
    tplCloudPublicKey: 'PUBLIC_KEY_TPL_PSB_FORM_SAFE_456',
    supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.public_supabase_anon_789',
};

const createTestSettingsWithAllSecrets = (overrides?: {
    portalProvider?: 'gas' | 'cloudflare' | 'firebase' | 'supabase' | 'standalone';
    psbProvider?: 'gas' | 'cloudflare_d1' | 'cloudflare_r2' | 'supabase';
}): PondokSettings => ({
    ...initialSettings,
    id: 1,
    namaPonpes: 'Ponpes Uji Keamanan',
    lastModified: Date.now(),
    psbConfig: {
        ...initialSettings.psbConfig,
        backendProvider: overrides?.psbProvider ?? 'cloudflare_d1',
        googleScriptUrl: 'https://psb.example.workers.dev',
        cloudApiKey: SECRETS.psbCloudApiKey,
        cloudPublicKey: PUBLIC_KEYS.cloudPublicKey,
        cloudAdminKey: SECRETS.psbCloudAdminKey,
        templates: [
            {
                id: 'tpl-1',
                name: 'Gelombang 1',
                activeFields: ['namaLengkap'],
                requiredDocuments: [],
                backendProvider: overrides?.psbProvider ?? 'cloudflare_d1',
                googleScriptUrl: 'https://psb.example.workers.dev',
                cloudApiKey: SECRETS.tplCloudApiKey,
                cloudPublicKey: PUBLIC_KEYS.tplCloudPublicKey,
                cloudAdminKey: SECRETS.tplCloudAdminKey,
            },
        ],
    },
    portalConfig: {
        theme: 'teal',
        showFinance: true,
        showAcademic: true,
        showAttendance: true,
        showTahfizh: true,
        showHealth: true,
        showLibrary: true,
        welcomeMessage: 'Selamat Datang',
        announcement: '',
        contacts: [],
        customLinks: [],
        ...initialSettings.portalConfig,
        enabled: true,
        provider: overrides?.portalProvider ?? 'gas',
        portalId: 'portal-test-01',
        gasEndpoint: SECRETS.portalGasEndpoint,
        gasApiKey: SECRETS.portalGasApiKey,
        gasPublicKey: SECRETS.portalGasPublicKey,
        gasAdminKey: SECRETS.portalGasAdminKey,
        cloudflareWorkerUrl: 'https://portal.example.workers.dev',
        cloudflareApiKey: SECRETS.portalCfApiKey,
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: PUBLIC_KEYS.supabaseAnonKey,
        supabaseTable: 'portal_data',
    },
    cloudSyncConfig: {
        provider: 'dropbox',
        dropboxAppKey: 'dropbox-app-key-test',
        dropboxRefreshToken: 'dropbox-refresh-token-test',
        dropboxToken: SECRETS.dropboxToken,
        dropboxTokenExpiresAt: Date.now() + 3600_000,
        webdavUrl: 'https://dav.example.com',
        webdavPassword: SECRETS.webdavPassword,
        firebasePairedTenantId: 'tenant-test-uid',
        d1WorkerUrl: 'https://d1.example.workers.dev',
        d1ApiToken: SECRETS.d1ApiToken,
        r2AccountId: 'acc-123',
        r2AccessKeyId: SECRETS.r2AccessKeyId,
        r2SecretAccessKey: SECRETS.r2SecretAccessKey,
        r2BucketName: 'esantri-bucket',
    },
});

const gunzipJson = async (buffer: ArrayBuffer): Promise<any> => {
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    const text = await new Response(stream).text();
    return JSON.parse(text);
};

describe('Fase B: Key leakage prevention across public payloads, external sync, and JSON backups', () => {
    beforeAll(() => {
        if (!globalThis.crypto?.subtle) {
            Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
        }
    });

    beforeEach(async () => {
        capturedFirestoreWrites.length = 0;
        await db.settings.clear();
        await db.santri.clear();
        await db.auditLogs.clear();
        await db.users.clear();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    describe('B1: Public payload builders use allowlists and never leak secrets', () => {
        const assertNoAdminOrPrivateSecretsInJson = (json: string) => {
            expect(json).not.toContain(SECRETS.psbCloudApiKey);
            expect(json).not.toContain(SECRETS.psbCloudAdminKey);
            expect(json).not.toContain(SECRETS.tplCloudApiKey);
            expect(json).not.toContain(SECRETS.tplCloudAdminKey);
            expect(json).not.toContain(SECRETS.portalGasAdminKey);
            expect(json).not.toContain(SECRETS.portalGasApiKey);
            expect(json).not.toContain(SECRETS.portalGasPublicKey);
            expect(json).not.toContain(SECRETS.portalGasEndpoint);
            expect(json).not.toContain(SECRETS.portalCfApiKey);
            expect(json).not.toContain(SECRETS.d1ApiToken);
            expect(json).not.toContain(SECRETS.r2AccessKeyId);
            expect(json).not.toContain(SECRETS.r2SecretAccessKey);
            expect(json).not.toContain(SECRETS.dropboxToken);
            expect(json).not.toContain(SECRETS.webdavPassword);
        };

        it('buildFullPortalPayload omits all admin secrets, cloudApiKey, cloudSyncConfig, and unused supabaseAnonKey/cloudPublicKey', async () => {
            const settings = createTestSettingsWithAllSecrets({ portalProvider: 'gas' });
            const res = await buildFullPortalPayload(settings);
            const json = JSON.stringify(res);

            assertNoAdminOrPrivateSecretsInJson(json);
            expect(json).not.toContain(PUBLIC_KEYS.supabaseAnonKey);
            expect(json).not.toContain(PUBLIC_KEYS.cloudPublicKey);
            expect(json).not.toContain(PUBLIC_KEYS.tplCloudPublicKey);

            // When portal provider IS supabase, supabaseAnonKey is included for portal
            const sbSettings = createTestSettingsWithAllSecrets({ portalProvider: 'supabase' });
            const sbRes = await buildFullPortalPayload(sbSettings);
            const sbJson = JSON.stringify(sbRes);
            assertNoAdminOrPrivateSecretsInJson(sbJson);
            expect(sbJson).toContain(PUBLIC_KEYS.supabaseAnonKey);
        });

        it('buildPublicPsbConfigPayload omits all admin secrets & template cloudApiKey/cloudAdminKey', () => {
            const settings = createTestSettingsWithAllSecrets({ portalProvider: 'gas', psbProvider: 'cloudflare_d1' });
            const res = buildPublicPsbConfigPayload(settings);
            const json = JSON.stringify(res);

            assertNoAdminOrPrivateSecretsInJson(json);
            expect(json).not.toContain(PUBLIC_KEYS.supabaseAnonKey);
            // Public write keys for PSB form ARE allowed
            expect(json).toContain(PUBLIC_KEYS.cloudPublicKey);
            expect(json).toContain(PUBLIC_KEYS.tplCloudPublicKey);
        });

        it('buildPublicPortalPayload omits all admin secrets, cloudApiKey, and unused supabaseAnonKey/cloudPublicKey', () => {
            const settings = createTestSettingsWithAllSecrets({ portalProvider: 'firebase' });
            const res = buildPublicPortalPayload(settings);
            const json = JSON.stringify(res);

            assertNoAdminOrPrivateSecretsInJson(json);
            expect(json).not.toContain(PUBLIC_KEYS.supabaseAnonKey);
            expect(json).not.toContain(PUBLIC_KEYS.cloudPublicKey);
            expect(res.portalConfig).toHaveProperty('encryptedKey');
        });

        it('syncPortalToFirebase writes publicPortals root document without any admin/API secrets', async () => {
            const settings = createTestSettingsWithAllSecrets({ portalProvider: 'firebase' });
            await syncPortalToFirebase(settings);

            expect(capturedFirestoreWrites.length).toBeGreaterThan(0);
            const publicPortalWrite = capturedFirestoreWrites.find((w) => w.path === 'publicPortals/tenant-test-uid');
            expect(publicPortalWrite).toBeDefined();

            const json = JSON.stringify(publicPortalWrite!.data);
            assertNoAdminOrPrivateSecretsInJson(json);
            expect(json).not.toContain(PUBLIC_KEYS.supabaseAnonKey);
            expect(json).not.toContain(PUBLIC_KEYS.cloudPublicKey);
        });
    });

    describe('B2: External sync strips admin secrets and cloudSyncConfig and preserves local secrets on merge', () => {
        it('sanitizeSettingsForExternalSync removes cloudSyncConfig and all PSB/Portal admin keys', () => {
            const settings = createTestSettingsWithAllSecrets();
            const sanitized = sanitizeSettingsForExternalSync(settings);
            const json = JSON.stringify(sanitized);

            expect(sanitized.cloudSyncConfig).toBeUndefined();
            expect(json).not.toContain(SECRETS.psbCloudApiKey);
            expect(json).not.toContain(SECRETS.psbCloudAdminKey);
            expect(json).not.toContain(SECRETS.tplCloudApiKey);
            expect(json).not.toContain(SECRETS.tplCloudAdminKey);
            expect(json).not.toContain(SECRETS.portalGasAdminKey);
            expect(json).not.toContain(SECRETS.portalCfApiKey);
            expect(json).not.toContain(SECRETS.d1ApiToken);
            expect(json).not.toContain(SECRETS.r2AccessKeyId);
            expect(json).not.toContain(SECRETS.r2SecretAccessKey);
            expect(json).not.toContain(SECRETS.dropboxToken);
            expect(json).not.toContain(SECRETS.webdavPassword);
            // Non-secret pondok info remains
            expect(sanitized.namaPonpes).toBe('Ponpes Uji Keamanan');
        });

        it('uploadStaffChanges and publishMasterData strip all secrets and cloudSyncConfig before uploading', async () => {
            const settings = createTestSettingsWithAllSecrets();
            await db.settings.put(settings);

            const uploadedBodies: ArrayBuffer[] = [];
            vi.stubGlobal(
                'fetch',
                vi.fn(async (_url: string, init?: RequestInit) => {
                    if (init?.body instanceof ArrayBuffer) {
                        uploadedBodies.push(init.body);
                    }
                    return new Response(JSON.stringify({ ok: true }), { status: 200 });
                })
            );

            const syncCfg: CloudSyncConfig = settings.cloudSyncConfig!;
            await uploadStaffChanges(syncCfg, 'admin', true);
            await publishMasterData(syncCfg);

            // Expect at least inbox upload + master_data + master_config = 3 uploads
            expect(uploadedBodies.length).toBe(3);

            for (const buf of uploadedBodies) {
                const parsed = await gunzipJson(buf);
                const json = JSON.stringify(parsed);
                expect(json).not.toContain(SECRETS.psbCloudApiKey);
                expect(json).not.toContain(SECRETS.psbCloudAdminKey);
                expect(json).not.toContain(SECRETS.tplCloudApiKey);
                expect(json).not.toContain(SECRETS.tplCloudAdminKey);
                expect(json).not.toContain(SECRETS.portalGasAdminKey);
                expect(json).not.toContain(SECRETS.portalCfApiKey);
                expect(json).not.toContain(SECRETS.d1ApiToken);
                expect(json).not.toContain(SECRETS.r2AccessKeyId);
                expect(json).not.toContain(SECRETS.r2SecretAccessKey);
                expect(json).not.toContain(SECRETS.dropboxToken);
                expect(json).not.toContain(SECRETS.webdavPassword);
            }
        });

        it('mergeSettingsPreservingLocalSecrets never overwrites local secret keys with empty cloud values', () => {
            const localSettings = createTestSettingsWithAllSecrets();
            const incomingFromCloud = sanitizeSettingsForExternalSync({
                ...localSettings,
                namaPonpes: 'Ponpes Diperbarui Cloud',
                psbConfig: {
                    ...localSettings.psbConfig,
                    cloudApiKey: '',
                    cloudAdminKey: '',
                    templates: [
                        {
                            ...localSettings.psbConfig.templates![0],
                            cloudApiKey: '',
                            cloudAdminKey: '',
                        },
                    ],
                },
                portalConfig: {
                    ...localSettings.portalConfig!,
                    gasAdminKey: '',
                    cloudflareApiKey: '',
                },
            });

            const merged = mergeSettingsPreservingLocalSecrets(incomingFromCloud, localSettings);
            expect(merged.namaPonpes).toBe('Ponpes Diperbarui Cloud');
            expect(merged.psbConfig?.cloudApiKey).toBe(SECRETS.psbCloudApiKey);
            expect(merged.psbConfig?.cloudAdminKey).toBe(SECRETS.psbCloudAdminKey);
            expect(merged.psbConfig?.templates?.[0]?.cloudApiKey).toBe(SECRETS.tplCloudApiKey);
            expect(merged.psbConfig?.templates?.[0]?.cloudAdminKey).toBe(SECRETS.tplCloudAdminKey);
            expect(merged.portalConfig?.gasAdminKey).toBe(SECRETS.portalGasAdminKey);
            expect(merged.portalConfig?.cloudflareApiKey).toBe(SECRETS.portalCfApiKey);
            expect(merged.cloudSyncConfig?.d1ApiToken).toBe(SECRETS.d1ApiToken);
            expect(merged.cloudSyncConfig?.r2AccessKeyId).toBe(SECRETS.r2AccessKeyId);
            expect(merged.cloudSyncConfig?.r2SecretAccessKey).toBe(SECRETS.r2SecretAccessKey);
        });

        it('logActivity and redactSecretsForAudit prevent settings secrets from leaking into db.auditLogs', async () => {
            const settings = createTestSettingsWithAllSecrets();
            const redacted = redactSecretsForAudit(settings);
            expect(JSON.stringify(redacted)).not.toContain(SECRETS.psbCloudAdminKey);
            expect(JSON.stringify(redacted)).not.toContain(SECRETS.r2SecretAccessKey);

            await logActivity('UPDATE', 'settings', '1', null, settings, 'admin');
            const logs = await db.auditLogs.toArray();
            expect(logs.length).toBe(1);
            const logJson = JSON.stringify(logs[0]);
            expect(logJson).not.toContain(SECRETS.psbCloudAdminKey);
            expect(logJson).not.toContain(SECRETS.psbCloudApiKey);
            expect(logJson).not.toContain(SECRETS.portalGasAdminKey);
            expect(logJson).not.toContain(SECRETS.portalCfApiKey);
            expect(logJson).not.toContain(SECRETS.d1ApiToken);
            expect(logJson).not.toContain(SECRETS.r2SecretAccessKey);
        });
    });

    describe('B3: JSON backups strip admin secrets when unencrypted and keep them when AES-GCM encrypted', () => {
        it('plain JSON backup excludes cloudAdminKey, gasAdminKey, templates[].cloudAdminKey, cloudApiKey, d1ApiToken, r2AccessKeyId, r2SecretAccessKey', async () => {
            const settings = createTestSettingsWithAllSecrets();
            const plainOutput = await prepareJsonBackupOutput({ settings: [settings], version: '3.0' });
            const json = JSON.stringify(plainOutput);

            expect(json).not.toContain(SECRETS.psbCloudAdminKey);
            expect(json).not.toContain(SECRETS.psbCloudApiKey);
            expect(json).not.toContain(SECRETS.tplCloudAdminKey);
            expect(json).not.toContain(SECRETS.tplCloudApiKey);
            expect(json).not.toContain(SECRETS.portalGasAdminKey);
            expect(json).not.toContain(SECRETS.portalCfApiKey);
            expect(json).not.toContain(SECRETS.d1ApiToken);
            expect(json).not.toContain(SECRETS.r2AccessKeyId);
            expect(json).not.toContain(SECRETS.r2SecretAccessKey);
            expect(plainOutput.settings[0].namaPonpes).toBe('Ponpes Uji Keamanan');
        });

        it('encrypted AES-GCM JSON backup retains all admin & sync secrets after decryption', async () => {
            const settings = createTestSettingsWithAllSecrets();
            const password = 'BackupSecretPassword!2026';
            const encryptedOutput = await prepareJsonBackupOutput({ settings: [settings], version: '3.0' }, password);

            expect(encryptedOutput.format).toBe('esantri-encrypted-backup');
            expect(JSON.stringify(encryptedOutput)).not.toContain(SECRETS.psbCloudAdminKey);

            const decrypted = (await decryptBackupPayload(encryptedOutput, password)) as { settings: PondokSettings[] };
            const restored = decrypted.settings[0];
            expect(restored.psbConfig.cloudAdminKey).toBe(SECRETS.psbCloudAdminKey);
            expect(restored.psbConfig.cloudApiKey).toBe(SECRETS.psbCloudApiKey);
            expect(restored.psbConfig.templates?.[0]?.cloudAdminKey).toBe(SECRETS.tplCloudAdminKey);
            expect(restored.portalConfig?.gasAdminKey).toBe(SECRETS.portalGasAdminKey);
            expect(restored.cloudSyncConfig.d1ApiToken).toBe(SECRETS.d1ApiToken);
            expect(restored.cloudSyncConfig.r2AccessKeyId).toBe(SECRETS.r2AccessKeyId);
            expect(restored.cloudSyncConfig.r2SecretAccessKey).toBe(SECRETS.r2SecretAccessKey);
        });

        it('restoring plain backup over existing local settings preserves existing local admin secrets', () => {
            const localSettings = createTestSettingsWithAllSecrets();
            const plainBackupSettings = sanitizeSettingsForPlainBackup({
                ...localSettings,
                namaPonpes: 'Ponpes Dari Backup',
            });

            const mergedOnRestore = mergeSettingsPreservingLocalSecrets(plainBackupSettings, localSettings);
            expect(mergedOnRestore.namaPonpes).toBe('Ponpes Dari Backup');
            expect(mergedOnRestore.psbConfig?.cloudAdminKey).toBe(SECRETS.psbCloudAdminKey);
            expect(mergedOnRestore.psbConfig?.cloudApiKey).toBe(SECRETS.psbCloudApiKey);
            expect(mergedOnRestore.psbConfig?.templates?.[0]?.cloudAdminKey).toBe(SECRETS.tplCloudAdminKey);
            expect(mergedOnRestore.portalConfig?.gasAdminKey).toBe(SECRETS.portalGasAdminKey);
            expect(mergedOnRestore.cloudSyncConfig?.d1ApiToken).toBe(SECRETS.d1ApiToken);
            expect(mergedOnRestore.cloudSyncConfig?.r2AccessKeyId).toBe(SECRETS.r2AccessKeyId);
            expect(mergedOnRestore.cloudSyncConfig?.r2SecretAccessKey).toBe(SECRETS.r2SecretAccessKey);
        });
    });
});
