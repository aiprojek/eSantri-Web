import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { computeSha256Hex } from '../services/psbBerkasFetcher';
import { lockDeviceVault, setupE2eeConfig } from '../services/e2eeService';
import {
    decryptSantriBerkasBlob,
    getSantriBerkasByPendaftar,
    getSantriBerkasBySantri,
    saveUploadedPendaftarBerkas,
    saveUploadedSantriBerkas,
} from '../services/santriBerkasService';
import type { PondokSettings, Santri, User } from '../types';

const PNG_BYTES = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const JPEG_BYTES = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
    0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
]);

const PDF_BYTES = new Uint8Array([
    0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34,
    0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
]);

const PDF_BYTES_V2 = new Uint8Array([
    0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37,
    0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a, 0x21,
]);

const createMemoryStorage = (): Storage => {
    const store = new Map<string, string>();
    return {
        get length() {
            return store.size;
        },
        clear() {
            store.clear();
        },
        getItem(key: string) {
            return store.has(key) ? store.get(key)! : null;
        },
        key(index: number) {
            return Array.from(store.keys())[index] ?? null;
        },
        removeItem(key: string) {
            store.delete(key);
        },
        setItem(key: string, value: string) {
            store.set(String(key), String(value));
        },
    };
};

const makeUser = (overrides: Partial<User> = {}): User => ({
    id: 1,
    username: 'admin-berkas',
    passwordHash: 'hash',
    fullName: 'Admin Berkas',
    role: 'admin',
    permissions: {},
    ...overrides,
});

const makeSettings = (overrides: Partial<PondokSettings> = {}): PondokSettings =>
    ({
        namaPonpes: 'Ponpes Pengujian',
        alamat: 'Jl. Uji No. 1',
        jenjang: [{ id: 1, nama: 'MTs' }],
        kelas: [{ id: 1, nama: 'VII', jenjangId: 1 }],
        rombel: [{ id: 1, nama: 'VII-A', kelasId: 1 }],
        gedungAsrama: [],
        kamar: [],
        psbConfig: {
            tahunAjaranAktif: '2026/2027',
            targetKuota: 100,
            nomorHpAdmin: '081234567890',
            pesanSukses: 'Sukses',
            activeGelombang: 1,
            biayaPendaftaran: 0,
            infoRekening: '-',
            activeFields: [],
            requiredDocuments: [],
            backendProvider: 'gas',
        },
        ...overrides,
    }) as unknown as PondokSettings;

const makeSantri = (overrides: Partial<Santri> = {}): Santri => ({
    id: 501,
    nis: '2026001',
    namaLengkap: 'Ahmad Pindahan',
    jenisKelamin: 'Laki-laki',
    tempatLahir: 'Bandung',
    tanggalLahir: '2012-05-01',
    kewarganegaraan: 'WNI',
    alamat: { detail: 'Jl. Pesantren' },
    namaAyah: 'Bapak Ahmad',
    namaIbu: 'Ibu Siti',
    jenjangId: 1,
    kelasId: 1,
    rombelId: 1,
    tanggalMasuk: '2026-07-01',
    status: 'Aktif',
    jenisSantri: 'Mondok - Baru',
    ...overrides,
});

describe('saveUploadedSantriBerkas (Upload Baru & Ganti Berkas)', () => {
    beforeAll(() => {
        const ls = createMemoryStorage();
        const ss = createMemoryStorage();
        (globalThis as any).localStorage = ls;
        (globalThis as any).sessionStorage = ss;
        (globalThis as any).CustomEvent = class CustomEventShim {
            type: string;
            detail: any;
            constructor(type: string, init?: { detail?: any }) {
                this.type = type;
                this.detail = init?.detail;
            }
        };
        (globalThis as any).window = {
            crypto: webcrypto,
            localStorage: ls,
            sessionStorage: ss,
            indexedDB: globalThis.indexedDB,
            dispatchEvent: () => true,
        };
        if (!(globalThis as any).crypto?.subtle) {
            (globalThis as any).crypto = webcrypto;
        }
    });

    beforeEach(async () => {
        (globalThis as any).localStorage.clear();
        (globalThis as any).sessionStorage.clear();
        lockDeviceVault();
        await db.open();
        await db.santriBerkas.clear();
        await db.santri.clear();
        await db.pendaftar.clear();
        await db.auditLogs.clear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        lockDeviceVault();
    });

    it('saves a new local berkas for non-PSB / pindahan santri, assigns unique fieldIds, decrypts cleanly, and writes auditLog', async () => {
        const admin = makeUser();
        const settings = makeSettings();
        await db.santri.put(makeSantri({ id: 501 }));

        const pdfBlob = new Blob([PDF_BYTES], { type: 'application/pdf' });
        const savedFirst = await saveUploadedSantriBerkas({
            santriId: 501,
            file: pdfBlob,
            fileName: 'kk-pindahan.pdf',
            jenis: 'kk',
            fieldLabel: 'Kartu Keluarga',
            settings,
            currentUser: admin,
        });

        expect(savedFirst.id).toBeTypeOf('number');
        expect(savedFirst.santriId).toBe(501);
        expect(savedFirst.pendaftarId).toBeUndefined();
        expect(savedFirst.fieldId).toBe('upload_kk');
        expect(savedFirst.sumber).toBe('lokal');
        expect(savedFirst.sumberRef).toBe('');
        expect(savedFirst.statusUnduh).toBe('tersimpan');
        expect(savedFirst.sha256).toBe(await computeSha256Hex(PDF_BYTES));
        expect(savedFirst.terenkripsi).toBe(false);

        const decrypted = await decryptSantriBerkasBlob(savedFirst, settings, admin, { skipAuditLog: true });
        expect(new Uint8Array(await decrypted.arrayBuffer())).toEqual(PDF_BYTES);

        const compressor = vi.fn(async () => new Blob([JPEG_BYTES], { type: 'image/jpeg' }));
        const pngBlob = new Blob([PNG_BYTES], { type: 'image/png' });
        const savedSecond = await saveUploadedSantriBerkas({
            santriId: 501,
            file: pngBlob,
            fileName: 'kk-tambahan.png',
            jenis: 'kk',
            fieldLabel: 'KK Tambahan',
            settings,
            currentUser: admin,
            canvasCompressor: compressor,
        });

        expect(compressor).toHaveBeenCalledTimes(1);
        expect(savedSecond.fieldId).toBe('upload_kk_2');
        expect(savedSecond.mime).toBe('image/jpeg');
        expect(savedSecond.asliTanpaKompresi).toBe(false);
        expect(savedSecond.sha256).toBe(await computeSha256Hex(JPEG_BYTES));

        const list = await getSantriBerkasBySantri(501, undefined, admin);
        expect(list).toHaveLength(2);

        const logs = await db.auditLogs.toArray();
        const insertLogs = logs.filter(
            (l) => l.table_name === 'santriBerkas' && l.new_data?.action === 'upload_berkas_lokal'
        );
        expect(insertLogs.length).toBeGreaterThanOrEqual(1);
        expect(insertLogs[0].new_data?.santriId).toBe(501);
    });

    it('replaces an existing PSB berkas row in-place, preserves pendaftarId & fieldId, clears cloud refs, and logs audit', async () => {
        const admin = makeUser();
        const settings = makeSettings();
        await db.santri.put(makeSantri({ id: 701 }));

        const oldSha = await computeSha256Hex(PDF_BYTES);
        const existingId = await db.santriBerkas.add({
            santriId: 701,
            pendaftarId: 101,
            jenis: 'ijazah',
            fieldId: 'uploadIjazah',
            fieldLabel: 'Ijazah / SKL',
            namaBerkas: 'ijazah-buram.pdf',
            mime: 'application/pdf',
            ukuran: PDF_BYTES.byteLength,
            sha256: oldSha,
            sumberSha256: oldSha,
            blob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
            sumber: 'gas',
            sumberRef: 'https://drive.google.com/file/d/1OldBrokenFileId/view',
            statusUnduh: 'tersimpan',
            cloudDeletedAt: '2026-08-01T00:00:00.000Z',
            terenkripsi: false,
            createdAt: '2026-07-01T00:00:00.000Z',
            lastModified: Date.now() - 10000,
        });

        const replaced = await saveUploadedSantriBerkas({
            santriId: 701,
            file: new Blob([PDF_BYTES_V2], { type: 'application/pdf' }),
            fileName: 'ijazah-jelas-baru.pdf',
            jenis: 'ijazah',
            replaceBerkasId: existingId,
            settings,
            currentUser: admin,
        });

        expect(replaced.id).toBe(existingId);
        expect(replaced.pendaftarId).toBe(101);
        expect(replaced.santriId).toBe(701);
        expect(replaced.fieldId).toBe('uploadIjazah');
        expect(replaced.jenis).toBe('ijazah');
        expect(replaced.sumber).toBe('lokal');
        expect(replaced.sumberRef).toBe('');
        expect(replaced.cloudDeletedAt).toBeUndefined();
        expect(replaced.statusUnduh).toBe('tersimpan');
        expect(replaced.namaBerkas).toBe('ijazah-jelas-baru.pdf');
        expect(replaced.sha256).toBe(await computeSha256Hex(PDF_BYTES_V2));

        const storedRows = await db.santriBerkas.where('santriId').equals(701).toArray();
        expect(storedRows).toHaveLength(1);

        const decrypted = await decryptSantriBerkasBlob(storedRows[0], settings, admin, { skipAuditLog: true });
        expect(new Uint8Array(await decrypted.arrayBuffer())).toEqual(PDF_BYTES_V2);

        const logs = await db.auditLogs.toArray();
        const updateLog = logs.find(
            (l) => l.table_name === 'santriBerkas' && l.new_data?.action === 'ganti_berkas_lokal'
        );
        expect(updateLog).toBeDefined();
        expect(updateLog?.old_data?.sha256).toBe(oldSha);
        expect(updateLog?.new_data?.sha256).toBe(replaced.sha256);
        expect(updateLog?.new_data?.pendaftarId).toBe(101);
    });

    it('handles E2EE encryption on upload & replace when unlocked and rejects with E2EE_LOCKED when locked', async () => {
        const admin = makeUser();
        const { config: e2eeConfig } = await setupE2eeConfig('KunciSantriUpload2026!');
        const settings = makeSettings({ e2eeConfig });
        await db.santri.put(makeSantri({ id: 801 }));

        const psbBerkasId = await db.santriBerkas.add({
            santriId: 801,
            pendaftarId: 202,
            jenis: 'kk',
            fieldId: 'uploadKk',
            fieldLabel: 'Kartu Keluarga',
            namaBerkas: 'kk-lama.pdf',
            mime: 'application/pdf',
            ukuran: PDF_BYTES.byteLength,
            sha256: await computeSha256Hex(PDF_BYTES),
            blob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
            sumber: 'gas',
            sumberRef: 'https://drive.google.com/file/d/1KkLamaId/view',
            statusUnduh: 'tersimpan',
            terenkripsi: false,
            createdAt: '2026-07-01T00:00:00.000Z',
            lastModified: Date.now(),
        });

        // 1. Unlocked new upload (uses String(targetId) as docKey)
        const uploadedE2ee = await saveUploadedSantriBerkas({
            santriId: 801,
            file: new Blob([PDF_BYTES], { type: 'application/pdf' }),
            fileName: 'akta-baru.pdf',
            jenis: 'akta',
            settings,
            currentUser: admin,
        });
        expect(uploadedE2ee.terenkripsi).toBe(true);
        expect(uploadedE2ee.encryptionMeta?.context).toBe('berkas-local');
        const decNew = await decryptSantriBerkasBlob(uploadedE2ee, settings, admin, { skipAuditLog: true });
        expect(new Uint8Array(await decNew.arrayBuffer())).toEqual(PDF_BYTES);

        // 2. Unlocked replace of PSB row (uses `${pendaftarId}:${fieldId}` as docKey)
        const replacedE2ee = await saveUploadedSantriBerkas({
            santriId: 801,
            file: new Blob([PDF_BYTES_V2], { type: 'application/pdf' }),
            fileName: 'kk-pengganti.pdf',
            jenis: 'kk',
            replaceBerkasId: psbBerkasId,
            settings,
            currentUser: admin,
        });
        expect(replacedE2ee.terenkripsi).toBe(true);
        expect(replacedE2ee.pendaftarId).toBe(202);
        const decReplaced = await decryptSantriBerkasBlob(replacedE2ee, settings, admin, { skipAuditLog: true });
        expect(new Uint8Array(await decReplaced.arrayBuffer())).toEqual(PDF_BYTES_V2);

        // 3. Locked vault rejects both upload and replace without modifying DB
        lockDeviceVault();
        await expect(
            saveUploadedSantriBerkas({
                santriId: 801,
                file: new Blob([PDF_BYTES], { type: 'application/pdf' }),
                fileName: 'ditolak.pdf',
                jenis: 'lainnya',
                settings,
                currentUser: admin,
            })
        ).rejects.toThrow(/E2EE_LOCKED/);

        await expect(
            saveUploadedSantriBerkas({
                santriId: 801,
                file: new Blob([PDF_BYTES], { type: 'application/pdf' }),
                fileName: 'replace-ditolak.pdf',
                jenis: 'kk',
                replaceBerkasId: psbBerkasId,
                settings,
                currentUser: admin,
            })
        ).rejects.toThrow(/E2EE_LOCKED/);

        const rowAfterFailedReplace = await db.santriBerkas.get(psbBerkasId);
        expect(rowAfterFailedReplace?.namaBerkas).toBe('kk-pengganti.pdf');
    });

    it('rejects disallowed MIME/bytes, empty files, cross-santri replacement, and unauthorized users', async () => {
        const admin = makeUser();
        const readOnlyStaff = makeUser({
            id: 2,
            username: 'staff-ro',
            role: 'staff',
            permissions: { santri: 'read', psb: 'read' },
        });
        const settings = makeSettings();
        await db.santri.bulkPut([makeSantri({ id: 901 }), makeSantri({ id: 902 })]);

        const otherBerkasId = await db.santriBerkas.add({
            santriId: 902,
            jenis: 'kk',
            fieldId: 'upload_kk',
            mime: 'application/pdf',
            ukuran: PDF_BYTES.byteLength,
            sha256: await computeSha256Hex(PDF_BYTES),
            blob: new Blob([PDF_BYTES], { type: 'application/pdf' }),
            sumber: 'lokal',
            sumberRef: '',
            statusUnduh: 'tersimpan',
            terenkripsi: false,
            createdAt: new Date().toISOString(),
            lastModified: Date.now(),
        });

        await expect(
            saveUploadedSantriBerkas({
                santriId: 901,
                file: new Blob([PDF_BYTES], { type: 'application/pdf' }),
                jenis: 'kk',
                settings,
                currentUser: readOnlyStaff,
            })
        ).rejects.toThrow(/Akses ditolak/);

        await expect(
            saveUploadedSantriBerkas({
                santriId: 901,
                file: new Blob([], { type: 'application/pdf' }),
                fileName: 'kosong.pdf',
                jenis: 'kk',
                settings,
                currentUser: admin,
            })
        ).rejects.toThrow();

        await expect(
            saveUploadedSantriBerkas({
                santriId: 901,
                file: new Blob([new TextEncoder().encode('<script>alert(1)</script>')], { type: 'text/html' }),
                fileName: 'xss.html',
                jenis: 'lainnya',
                settings,
                currentUser: admin,
            })
        ).rejects.toThrow();

        await expect(
            saveUploadedSantriBerkas({
                santriId: 901,
                file: new Blob([PDF_BYTES], { type: 'application/pdf' }),
                fileName: 'cross.pdf',
                jenis: 'kk',
                replaceBerkasId: otherBerkasId,
                settings,
                currentUser: admin,
            })
        ).rejects.toThrow(/bukan milik santri ini/i);
    });
});

describe('saveUploadedPendaftarBerkas (Upload Manual Edit Pendaftar)', () => {
    it('stores manual applicant PDFs in db.santriBerkas, replaces in-place, and supports E2EE unlock/lock', async () => {
        const admin = makeUser();
        const plainSettings = makeSettings();
        const pendaftarId = 777001;

        // 1. Save initial PDF
        const saved = await saveUploadedPendaftarBerkas({
            pendaftarId,
            file: new Blob([PDF_BYTES], { type: 'application/pdf' }),
            fileName: 'kk-wa-manual.pdf',
            fieldId: 'Kartu Keluarga',
            fieldLabel: 'Kartu Keluarga',
            settings: plainSettings,
            currentUser: admin,
        });
        expect(saved.pendaftarId).toBe(pendaftarId);
        expect(saved.fieldId).toBe('Kartu Keluarga');
        expect(saved.sumber).toBe('lokal');
        expect(saved.statusUnduh).toBe('tersimpan');
        expect(saved.sha256).toBe(await computeSha256Hex(PDF_BYTES));

        // 2. Replace same slot in-place (idempotent)
        const replaced = await saveUploadedPendaftarBerkas({
            pendaftarId,
            file: new Blob([PDF_BYTES_V2], { type: 'application/pdf' }),
            fileName: 'kk-wa-revisi.pdf',
            fieldId: 'Kartu Keluarga',
            fieldLabel: 'Kartu Keluarga',
            settings: plainSettings,
            currentUser: admin,
        });
        expect(replaced.id).toBe(saved.id);
        expect(replaced.namaBerkas).toBe('kk-wa-revisi.pdf');
        expect(replaced.sha256).toBe(await computeSha256Hex(PDF_BYTES_V2));

        const list = await getSantriBerkasByPendaftar(pendaftarId, admin);
        expect(list).toHaveLength(1);
        const decrypted = await decryptSantriBerkasBlob(list[0], plainSettings, admin, { skipAuditLog: true });
        expect(new Uint8Array(await decrypted.arrayBuffer())).toEqual(PDF_BYTES_V2);

        // 3. E2EE enabled + unlocked encrypts locally
        const { config: e2eeConfig } = await setupE2eeConfig('KunciPendaftarUpload2026!');
        const e2eeSettings = makeSettings({ e2eeConfig });
        const encSaved = await saveUploadedPendaftarBerkas({
            pendaftarId,
            file: new Blob([PDF_BYTES], { type: 'application/pdf' }),
            fileName: 'akta-e2ee.pdf',
            fieldId: 'Akte Kelahiran',
            fieldLabel: 'Akte Kelahiran',
            settings: e2eeSettings,
            currentUser: admin,
        });
        expect(encSaved.terenkripsi).toBe(true);
        const encDec = await decryptSantriBerkasBlob(encSaved, e2eeSettings, admin, { skipAuditLog: true });
        expect(new Uint8Array(await encDec.arrayBuffer())).toEqual(PDF_BYTES);

        // 4. E2EE locked rejects upload
        lockDeviceVault();
        await expect(
            saveUploadedPendaftarBerkas({
                pendaftarId,
                file: new Blob([PDF_BYTES], { type: 'application/pdf' }),
                fileName: 'locked.pdf',
                fieldId: 'Ijazah Terakhir',
                fieldLabel: 'Ijazah Terakhir',
                settings: e2eeSettings,
                currentUser: admin,
            })
        ).rejects.toThrow(/E2EE_LOCKED/);
    });

    it('rejects empty files, disallowed MIME types, and unauthorized users', async () => {
        const admin = makeUser();
        const readOnlyStaff = makeUser({
            id: 9,
            username: 'ro',
            role: 'staff',
            permissions: { psb: 'read', santri: 'read' },
        });
        const settings = makeSettings();

        await expect(
            saveUploadedPendaftarBerkas({
                pendaftarId: 777002,
                file: new Blob([], { type: 'application/pdf' }),
                fieldId: 'Kartu Keluarga',
                settings,
                currentUser: admin,
            })
        ).rejects.toThrow(/kosong/i);

        await expect(
            saveUploadedPendaftarBerkas({
                pendaftarId: 777002,
                file: new Blob([new TextEncoder().encode('<script>1</script>')], { type: 'text/html' }),
                fileName: 'bad.html',
                fieldId: 'Kartu Keluarga',
                settings,
                currentUser: admin,
            })
        ).rejects.toThrow();

        await expect(
            saveUploadedPendaftarBerkas({
                pendaftarId: 777002,
                file: new Blob([PDF_BYTES], { type: 'application/pdf' }),
                fieldId: 'Kartu Keluarga',
                settings,
                currentUser: readOnlyStaff,
            })
        ).rejects.toThrow(/Akses ditolak/);
    });
});

