import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initialSettings } from '../data/mock';
import { db } from '../db';
import { logActivity } from '../services/logService';
import { downloadAndMergeMaster, publishMasterData } from '../services/syncService';
import { prepareJsonBackupOutput } from '../contexts/SettingsContext';
import { decryptBackupPayload, encryptBackupPayload } from '../utils/encryptedBackup';
import {
    bytesToBase64Chunked,
    encodeJsonPartsToUint8Array,
    serializeObjectToJsonParts,
} from '../utils/chunkedJson';
import {
    healPendaftarRecordWithDetails,
    resolveCustomFieldLabel,
} from '../components/psb/utils/psbUtils';
import { sanitizePendaftar } from '../utils/sanitizePendaftar';
import { Pendaftar, PondokSettings } from '../types';
import {
    createVirtualSyncDevice,
    destroyVirtualSyncDevice,
    InMemoryFileStoreAdapter,
    VirtualSyncDevice,
} from './helpers/syncConvergenceHarness';

describe('Sync/Backup Invalid String Length & PSB Auto-Heal Regression', () => {
    const devices: VirtualSyncDevice[] = [];

    beforeAll(() => {
        if (!globalThis.crypto?.subtle) {
            Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
        }
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        while (devices.length > 0) {
            const dev = devices.pop();
            if (dev) await destroyVirtualSyncDevice(dev);
        }
        await db.auditLogs.clear();
    });

    it('serializeObjectToJsonParts chunks arrays/strings safely including UTF-16 surrogate pairs without calling root JSON.stringify', () => {
        const longText = `${'A'.repeat(262_143)}\uD83D\uDE00${'B'.repeat(300_000)}`;
        const payload = {
            empty: [],
            skipMe: undefined,
            items: Array.from({ length: 120 }, (_, i) => ({
                id: i + 1,
                nama: `Santri ${i + 1}`,
                note: 'x'.repeat(300),
            })),
            largeString: longText,
            timestamp: '2026-12-09T00:00:00.000Z',
        };

        const origStringify = JSON.stringify;
        const stringifySpy = vi.spyOn(JSON, 'stringify').mockImplementation((val: any, ...rest: any[]) => {
            if (val === payload) {
                throw new RangeError('Invalid string length');
            }
            return origStringify(val, ...(rest as [any, any]));
        });

        const parts = serializeObjectToJsonParts(payload, { maxChunkChars: 8192 });
        expect(parts.length).toBeGreaterThan(3);

        const bytes = encodeJsonPartsToUint8Array(parts);
        const parsed = JSON.parse(new TextDecoder().decode(bytes));
        expect(parsed.empty).toEqual([]);
        expect('skipMe' in parsed).toBe(false);
        expect(parsed.items).toHaveLength(120);
        expect(parsed.items[119].nama).toBe('Santri 120');
        expect(parsed.largeString).toBe(longText);
        expect(parsed.timestamp).toBe('2026-12-09T00:00:00.000Z');
        expect(stringifySpy).toHaveBeenCalled();
    });

    it('bytesToBase64Chunked encodes multi-chunk buffers accurately and guards huge outputs with clear message', () => {
        for (const len of [0, 1, 2, 3, 24575, 24576, 24577, 65540]) {
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) {
                bytes[i] = (i * 31) & 0xff;
            }
            const chunked = bytesToBase64Chunked(bytes);
            const expected = Buffer.from(bytes).toString('base64');
            expect(chunked).toBe(expected);
        }

        expect(() =>
            bytesToBase64Chunked(new Uint8Array(1024), {
                maxOutputChars: 100,
                contextLabel: 'Cadangan tes',
            })
        ).toThrow(/Cadangan tes terlalu besar/);
    });

    it('publishMasterData with new PSB applicants avoids monolithic root JSON.stringify and round-trips via downloadAndMergeMaster', async () => {
        const store = new InMemoryFileStoreAdapter();
        const admin = await createVirtualSyncDevice({ name: 'AdminPsb', username: 'admin', provider: 'dropbox' });
        const staff = await createVirtualSyncDevice({ name: 'StaffPsb', username: 'staff', provider: 'dropbox' });
        devices.push(admin, staff);

        await admin.database.pendaftar.bulkPut([
            sanitizePendaftar({
                id: 9001,
                namaLengkap: 'Ahmad Calon Santri Baru',
                jenisKelamin: 'Laki-laki',
                tempatLahir: 'Bandung',
                tanggalLahir: '2012-04-15',
                kewarganegaraan: 'WNI',
                alamat: { detail: 'Jl. Pesantren No. 1' },
                namaAyah: 'H. Abdullah',
                namaIbu: 'Siti Aminah',
                jenjangId: 1,
                kelasId: 0,
                rombelId: 0,
                tanggalMasuk: '2026-12-01',
                tanggalDaftar: '2026-12-01',
                jenisSantri: 'Mondok - Baru',
                status: 'Baru',
                customData: JSON.stringify({
                    __cloudSubmissionId: 'sub_abc_9001',
                    'Kartu Keluarga': 'https://drive.google.com/file/d/12345678901234567/view',
                }),
                deleted: false,
                lastModified: 1700000100000,
            }),
        ]);

        const origStringify = JSON.stringify;
        vi.spyOn(JSON, 'stringify').mockImplementation((val: any, ...rest: any[]) => {
            if (val && typeof val === 'object' && !Array.isArray(val) && 'santri' in val && 'pendaftar' in val && 'auditLogs' in val) {
                throw new RangeError('Invalid string length');
            }
            return origStringify(val, ...(rest as [any, any]));
        });

        const pubRes = await publishMasterData(admin.config, admin.getDeps(store));
        expect(pubRes.timestamp).toBeTruthy();

        const mergeRes = await downloadAndMergeMaster(staff.config, { skipAutoReconcile: true }, staff.getDeps(store));
        expect(mergeRes.status).toBe('merged');

        const syncedPendaftar = await staff.database.pendaftar.get(9001);
        expect(syncedPendaftar?.namaLengkap).toBe('Ahmad Calon Santri Baru');
        expect(JSON.parse(syncedPendaftar?.customData || '{}').__cloudSubmissionId).toBe('sub_abc_9001');
    });

    it('encrypted & plain backup serialization round-trips without monolithic root JSON.stringify', async () => {
        const rawData = {
            settings: [{ ...initialSettings, id: 1 }],
            santri: [{ id: 1, namaLengkap: 'Santri Satu' }],
            pendaftar: [{ id: 2, namaLengkap: 'Pendaftar Baru' }],
            version: '3.0',
            timestamp: '2026-12-09T01:00:00.000Z',
        };

        const origStringify = JSON.stringify;
        vi.spyOn(JSON, 'stringify').mockImplementation((val: any, ...rest: any[]) => {
            if (val && typeof val === 'object' && !Array.isArray(val) && 'santri' in val && 'pendaftar' in val && 'version' in val) {
                throw new RangeError('Invalid string length');
            }
            return origStringify(val, ...(rest as [any, any]));
        });

        const plainOutput = await prepareJsonBackupOutput(rawData);
        const plainBlob = new Blob(serializeObjectToJsonParts(plainOutput), { type: 'application/json' });
        const parsedPlain = JSON.parse(await plainBlob.text());
        expect(parsedPlain.pendaftar[0].namaLengkap).toBe('Pendaftar Baru');

        const encryptedEnvelope = await encryptBackupPayload(rawData, 'SandiKuat#2026');
        const encBlob = new Blob(serializeObjectToJsonParts(encryptedEnvelope as unknown as Record<string, unknown>), {
            type: 'application/json',
        });
        const parsedEnvelope = JSON.parse(await encBlob.text());
        const decrypted = await decryptBackupPayload(parsedEnvelope, 'SandiKuat#2026');
        expect((decrypted.pendaftar as any[])[0].namaLengkap).toBe('Pendaftar Baru');
    });

    it('preserves __cloudSubmissionId & __e2ee_bio and guarantees strict idempotence on healPendaftarRecordWithDetails', () => {
        const settingsWithCustomFields: PondokSettings = {
            ...initialSettings,
            psbConfig: {
                ...initialSettings.psbConfig,
                customFields: [
                    { id: 'field_1700000001', label: 'Ukuran Seragam', type: 'text', required: false },
                ],
            },
        };

        expect(resolveCustomFieldLabel('__cloudSubmissionId', settingsWithCustomFields, 1)).toBe('__cloudSubmissionId');
        expect(resolveCustomFieldLabel('__e2ee_bio', settingsWithCustomFields, 1)).toBe('__e2ee_bio');

        const rawApplicant: Pendaftar = {
            id: 5501,
            nis: '',
            namaLengkap: 'Zaid Calon Baru',
            jenisKelamin: 'Laki-laki',
            tempatLahir: 'Surabaya',
            tanggalLahir: '2013-02-10',
            kewarganegaraan: 'WNI',
            alamat: { detail: 'Jl. Melati' },
            namaAyah: 'Hasan',
            namaIbu: 'Fatimah',
            teleponAyah: '+6281234567890',
            jenjangId: 1,
            kelasId: 0,
            rombelId: 0,
            tanggalMasuk: '2026-12-09',
            jenisSantri: 'Mondok - Baru',
            tanggalDaftar: '2026-12-09',
            status: 'Baru',
            customData: JSON.stringify({
                __cloudSubmissionId: 'cloud-row-5501',
                __e2ee_bio: 'encrypted-envelope-marker',
                custom_field_1700000001: 'XL',
                hobi_tambahan: ['Panahan', 'Renang'],
            }),
        };

        const pass1 = healPendaftarRecordWithDetails(rawApplicant, settingsWithCustomFields);
        const clean1 = sanitizePendaftar(pass1.healed);
        expect(pass1.changed).toBe(true);

        const custom1 = JSON.parse(clean1.customData || '{}');
        expect(custom1.__cloudSubmissionId).toBe('cloud-row-5501');
        expect(custom1.__e2ee_bio).toBe('encrypted-envelope-marker');
        expect(custom1['Ukuran Seragam']).toBe('XL');
        expect(custom1['Hobi tambahan']).toBe('Panahan, Renang');

        const pass2 = healPendaftarRecordWithDetails(clean1, settingsWithCustomFields);
        expect(pass2.changed).toBe(false);
    });

    it('sanitizeSnapshot recursively strips oversized nested base64 and long text inside auditLogs', async () => {
        const bigImg = `data:image/jpeg;base64,${'A'.repeat(1200)}`;
        const bigText = 'Z'.repeat(3500);

        await logActivity(
            'UPDATE',
            'pendaftar',
            '777',
            { nested: { deepImg: bigImg, deepText: bigText, arr: [bigImg, bigText] } },
            { nested: { deepImg: bigImg } },
            'admin_test'
        );

        const logs = await db.auditLogs.toArray();
        expect(logs.length).toBe(1);
        expect(logs[0].old_data.nested.deepImg).toBe('[Data Berkas/Gambar Base64]');
        expect(logs[0].old_data.nested.deepText.endsWith('...[dipotong]')).toBe(true);
        expect(logs[0].old_data.nested.deepText.length).toBeLessThan(2020);
        expect(logs[0].old_data.nested.arr[0]).toBe('[Data Berkas/Gambar Base64]');
    });

    it('PoC: serializeObjectToJsonParts chunks nested arrays on RangeError and respects Date.toJSON()', () => {
        const createdAt = new Date('2026-12-09T12:00:00.000Z');
        const giantNestedArray = ['alpha', 'beta', { deep: 'gamma' }];
        const recordWithGiantArray = {
            id: 42,
            createdAt,
            nestedList: giantNestedArray,
        };
        const payload = {
            records: [recordWithGiantArray],
        };

        const origStringify = JSON.stringify;
        vi.spyOn(JSON, 'stringify').mockImplementation((val: any, ...rest: any[]) => {
            if (val === recordWithGiantArray || val === giantNestedArray) {
                throw new RangeError('Invalid string length');
            }
            return origStringify(val, ...(rest as [any, any]));
        });

        const parts = serializeObjectToJsonParts(payload);
        const parsed = JSON.parse(new TextDecoder().decode(encodeJsonPartsToUint8Array(parts)));
        expect(parsed.records).toHaveLength(1);
        expect(parsed.records[0].createdAt).toBe('2026-12-09T12:00:00.000Z');
        expect(parsed.records[0].nestedList).toEqual(['alpha', 'beta', { deep: 'gamma' }]);
    });

    it('PoC: sanitizeSnapshot preserves Date, strips binary buffers & proto keys, redacts secrets, and stops cycles cleanly', async () => {
        const circular: any = {
            createdAt: new Date('2026-12-09T08:30:00.000Z'),
            binaryBuf: new Uint8Array([1, 2, 3, 4]),
            nested: {
                cloudAdminKey: 'super-secret-admin-key',
                geminiApiKey: 'AIzaSecretKey123',
            },
        };
        circular.self = circular;
        const rawWithProto = JSON.parse('{"__proto__":{"polluted":true},"safeField":"ok"}');

        await logActivity('UPDATE', 'settings', 'audit-poc-1', rawWithProto, circular, 'auditor');

        const logs = await db.auditLogs.toArray();
        expect(logs.length).toBe(1);
        expect(logs[0].old_data.safeField).toBe('ok');
        expect(Object.prototype.hasOwnProperty.call(logs[0].old_data, '__proto__')).toBe(false);
        expect(logs[0].new_data.createdAt).toBe('2026-12-09T08:30:00.000Z');
        expect(logs[0].new_data.binaryBuf).toBe('[Data Biner]');
        expect(logs[0].new_data.nested.cloudAdminKey).toBe('[REDACTED]');
        expect(logs[0].new_data.nested.geminiApiKey).toBe('[REDACTED]');
        expect(logs[0].new_data.self).toBe('[Referensi Melingkar]');
    });

    it('PoC: healPendaftarRecordWithDetails promotes customData.tahunAjaran instead of dropping it before aliasMap', () => {
        const applicant = {
            id: 6601,
            namaLengkap: 'Umar Calon Baru',
            jenisKelamin: 'Laki-laki',
            tempatLahir: 'Yogyakarta',
            tanggalLahir: '2012-06-01',
            kewarganegaraan: 'WNI',
            alamat: { detail: 'Jl. Kenanga' },
            namaAyah: 'Ali',
            namaIbu: 'Aisyah',
            jenjangId: 1,
            kelasId: 0,
            rombelId: 0,
            tanggalMasuk: '2026-12-09',
            jenisSantri: 'Mondok - Baru',
            tanggalDaftar: '2026-12-09',
            status: 'Baru',
            customData: JSON.stringify({
                tahunAjaran: '2027/2028',
                __cloudSubmissionId: 'sub-6601',
            }),
        } as Pendaftar;

        const pass1 = healPendaftarRecordWithDetails(applicant, initialSettings);
        expect(pass1.changed).toBe(true);
        expect(pass1.healed.tahunAjaran).toBe('2027/2028');
        const customAfter = JSON.parse(pass1.healed.customData || '{}');
        expect(customAfter.tahunAjaran).toBeUndefined();
        expect(customAfter.__cloudSubmissionId).toBe('sub-6601');

        const pass2 = healPendaftarRecordWithDetails(pass1.healed, initialSettings);
        expect(pass2.changed).toBe(false);
    });

    it('PoC: decryptBackupPayload rejects malformed base64 and non-12-byte IV with safe Indonesian error', async () => {
        const valid = await encryptBackupPayload({ santri: [{ id: 1 }] }, 'SandiKuat#2026');

        await expect(
            decryptBackupPayload({ ...valid, ciphertext: '%%%invalid-base64%%%' }, 'SandiKuat#2026')
        ).rejects.toThrow('Password cadangan salah atau file cadangan rusak/dimodifikasi.');

        const shortIvB64 = Buffer.from(new Uint8Array(4)).toString('base64');
        await expect(
            decryptBackupPayload({ ...valid, iv: shortIvB64 }, 'SandiKuat#2026')
        ).rejects.toThrow('Password cadangan salah atau file cadangan rusak/dimodifikasi.');
    });
});
