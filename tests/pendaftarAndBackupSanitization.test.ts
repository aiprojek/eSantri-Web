import { webcrypto } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { sanitizePendaftar } from '../utils/sanitizePendaftar';
import {
    sanitizeRestoredBackupTableRows,
    sanitizeRichHtmlForStorage,
} from '../utils/sanitizeBackup';
import { decryptBackupPayload, encryptBackupPayload } from '../utils/encryptedBackup';
import { generateReceiptHtml } from '../components/koperasi/Shared';
import { initialSettings } from '../data/mock';

describe('Bagian D — Sanitasi Pendaftar Lokal, Restore Cadangan (Plain & Terenkripsi), & Render HTML', () => {
    beforeAll(() => {
        if (!globalThis.crypto) {
            Object.defineProperty(globalThis, 'crypto', {
                value: webcrypto,
                configurable: true,
            });
        }
    });

    it('D2: menghapus payload XSS (<script>, <img onerror>, <svg/onload>, javascript:/data:text/html) pada field & customData bersarang', () => {
        const maliciousInput: any = {
            id: 101,
            nis: 'PSB-001',
            namaLengkap: '<img src=x onerror=alert(1)>Budi <script>alert(2)</script>Santoso',
            tempatLahir: '<svg/onload=alert(3)>Solo',
            alamat: {
                detail: 'Jl. Mawar <iframe src="javascript:alert(4)"></iframe> No. 5',
                kecamatan: '<scr<script>ipt>alert(5)</script>Laweyan',
            },
            namaAyah: '<img src=x onerror=alert(6) Ahmad',
            namaIbu: 'Siti javascript:alert(7)',
            catatan: 'Catatan <!-- hidden --> <a href="javascript:alert(8)">klik</a> data:text/html,<script>evil()</script>',
            fotoUrl: 'javascript:alert(9)',
            customData: JSON.stringify({
                hobiUtama: '<script>steal()</script>Membaca',
                catatanNested: {
                    judul: '<img src=x onerror=xss()>Prestasi',
                    tautan: 'vbscript:msgbox(1)',
                },
                daftarLink: ['https://pondok.sch.id/berkas.pdf', 'javascript:alert(10)'],
                __e2ee_bio: '{"v":1,"ct":"ciphertext-aman"}',
            }),
        };

        const clean = sanitizePendaftar(maliciousInput);

        expect(clean.namaLengkap).toBe('Budi Santoso');
        expect(clean.tempatLahir).toBe('Solo');
        expect(clean.alamat.detail).not.toMatch(/<iframe|javascript:/i);
        expect(clean.alamat.kecamatan).toBe('Laweyan');
        expect(clean.namaAyah).not.toMatch(/<img|onerror=/i);
        expect(clean.namaIbu).not.toMatch(/javascript:/i);
        expect(clean.catatan).not.toMatch(/javascript:|data:text\/html|<a\b|<!--/i);
        expect(clean.fotoUrl).toBeUndefined();

        const cleanCustom = JSON.parse(clean.customData || '{}');
        expect(cleanCustom.hobiUtama).toBe('Membaca');
        expect(cleanCustom.catatanNested.judul).toBe('Prestasi');
        expect(cleanCustom.catatanNested.tautan).toBe('');
        expect(cleanCustom.daftarLink).toEqual(['https://pondok.sch.id/berkas.pdf']);
        expect(cleanCustom.__e2ee_bio).toBe('{"v":1,"ct":"ciphertext-aman"}');
    });

    it("D2: mempertahankan karakter sah bahasa Indonesia/Arab (apostrof Mu'adz, &, tanda kutip, nilai < 75, URL/foto aman)", () => {
        const legitimateInput = {
            id: 202,
            nis: 'PSB-202',
            namaLengkap: "Mu'adz bin Jabal & A'isyah Syafi'i",
            namaPanggilan: "Mu'adz",
            tempatLahir: "Ma'had Al-Qur'an, Kota \"Surakarta\"",
            tanggalLahir: '2012-05-10',
            jenisKelamin: 'Laki-laki',
            kewarganegaraan: 'WNI',
            alamat: {
                detail: 'Jl. H. R. Rasuna Said No. 5 (RT 01/RW 02)',
                desaKelurahan: "Karanganyar & Sukoharjo'",
            },
            namaAyah: "Abdullah Syafi'i",
            namaIbu: "Khadijah Binti Khuwaylid",
            catatan: 'Nilai tes < 75 perlu pendampingan; anak ke-2 dari 4 bersaudara.',
            fotoUrl: 'https://cdn.example.com/foto.jpg?size=small&v=2',
            customData: JSON.stringify({
                namaMurobbi: "Ustadz Abu Mu'adz & Rekan",
            }),
        };

        const clean = sanitizePendaftar(legitimateInput);

        expect(clean.namaLengkap).toBe("Mu'adz bin Jabal & A'isyah Syafi'i");
        expect(clean.namaLengkap).not.toContain('&#039;');
        expect(clean.namaLengkap).not.toContain('&amp;');
        expect(clean.tempatLahir).toBe('Ma\'had Al-Qur\'an, Kota "Surakarta"');
        expect(clean.alamat.detail).toBe('Jl. H. R. Rasuna Said No. 5 (RT 01/RW 02)');
        expect(clean.alamat.desaKelurahan).toBe("Karanganyar & Sukoharjo'");
        expect(clean.catatan).toBe('Nilai tes < 75 perlu pendampingan; anak ke-2 dari 4 bersaudara.');
        expect(clean.fotoUrl).toBe('https://cdn.example.com/foto.jpg?size=small&v=2');

        const cleanCustom = JSON.parse(clean.customData || '{}');
        expect(cleanCustom.namaMurobbi).toBe("Ustadz Abu Mu'adz & Rekan");
    });

    it('D3: sanitasi restore cadangan JSON biasa untuk pendaftar, suratTemplates, arsipSurat, settings, & prototype pollution', () => {
        const maliciousPendaftarRow = JSON.parse(
            '{"id":1,"namaLengkap":"<script>alert(1)</script>Ahmad Mu\'adz","__proto__":{"polluted":true},"customData":{"note":"<img src=x onerror=alert(1)>Aman"}}'
        );

        const cleanPendaftar = sanitizeRestoredBackupTableRows('pendaftar', [maliciousPendaftarRow]);
        expect(cleanPendaftar[0].namaLengkap).toBe("Ahmad Mu'adz");
        expect(({} as any).polluted).toBeUndefined();
        expect(Object.prototype.hasOwnProperty.call(cleanPendaftar[0], '__proto__')).toBe(false);
        expect(JSON.parse(cleanPendaftar[0].customData).note).toBe('Aman');

        const cleanTemplates = sanitizeRestoredBackupTableRows('suratTemplates', [
            {
                id: 1,
                nama: '<img src=x onerror=alert(1)>Surat Keterangan',
                konten: '<p><strong>Kepada Yth.</strong> Wali {{nama_santri}}</p><script>steal()</script><img src="x" onerror="alert(1)"><a href="javascript:alert(2)">Link</a>',
            },
        ]);
        expect(cleanTemplates[0].nama).toBe('Surat Keterangan');
        expect(cleanTemplates[0].konten).toContain('<strong>Kepada Yth.</strong>');
        expect(cleanTemplates[0].konten).not.toMatch(/<script|onerror=|javascript:/i);

        const cleanArsip = sanitizeRestoredBackupTableRows('arsipSurat', [
            {
                id: 2,
                nomorSurat: '001/SK/2026<script>x()</script>',
                isiSurat: '<div style="text-align:center" onclick="evil()">Surat Resmi</div><iframe src="https://evil.test"></iframe>',
            },
        ]);
        expect(cleanArsip[0].nomorSurat).toBe('001/SK/2026');
        expect(cleanArsip[0].isiSurat).toContain('Surat Resmi');
        expect(cleanArsip[0].isiSurat).not.toMatch(/onclick=|<iframe/i);

        const cleanSettings = sanitizeRestoredBackupTableRows('settings', [
            {
                ...initialSettings,
                id: 1,
                namaPonpes: '<svg onload=alert(1)>Ponpes Al-Falah',
                koperasiSettings: {
                    ...initialSettings.koperasiSettings,
                    headerLine1: '<script>alert(1)</script>Koperasi Ponpes',
                    footerText: 'Terima kasih<img src=x onerror=alert(1)>',
                },
                portalConfig: {
                    ...initialSettings.portalConfig,
                    pengumuman: '<script>xss()</script>Pendaftaran Dibuka!',
                    customLinks: [
                        { label: '<b>Brosur</b>', url: 'https://ponpes.id/brosur.pdf' },
                        { label: 'Jahat', url: 'javascript:alert(1)' },
                    ],
                },
            },
        ]);
        expect(cleanSettings[0].namaPonpes).toBe('Ponpes Al-Falah');
        expect(cleanSettings[0].koperasiSettings.headerLine1).toBe('Koperasi Ponpes');
        expect(cleanSettings[0].koperasiSettings.footerText).toBe('Terima kasih');
        expect(cleanSettings[0].portalConfig.pengumuman).toBe('Pendaftaran Dibuka!');
        expect(cleanSettings[0].portalConfig.customLinks[0]).toEqual({
            label: 'Brosur',
            url: 'https://ponpes.id/brosur.pdf',
        });
        expect(cleanSettings[0].portalConfig.customLinks[1].url).toBe('');
    });

    it('D3: sanitasi restore cadangan terenkripsi (round-trip encryptBackupPayload -> decryptBackupPayload -> sanitizeRestoredBackupTableRows)', async () => {
        const maliciousBackupPayload = {
            pendaftar: [
                {
                    id: 77,
                    namaLengkap: '<img src=x onerror=alert(1)>Zaid bin Haritsah',
                    namaAyah: "Haritsah'",
                    customData: '{"asal":"<script>x()</script>Madinah"}',
                },
            ],
            arsipSurat: [
                {
                    id: 88,
                    perihal: '<svg onload=alert(1)>Undangan Wali',
                    isiSurat: '<p>Assalamu\'alaikum</p><img src=x onerror=alert(2)>',
                },
            ],
        };

        const envelope = await encryptBackupPayload(maliciousBackupPayload, 'SandiBackupKuat123!');
        const decrypted = (await decryptBackupPayload(envelope, 'SandiBackupKuat123!')) as Record<string, unknown[]>;

        const cleanPendaftar = sanitizeRestoredBackupTableRows('pendaftar', decrypted.pendaftar);
        const cleanArsip = sanitizeRestoredBackupTableRows('arsipSurat', decrypted.arsipSurat);

        expect(cleanPendaftar[0].namaLengkap).toBe('Zaid bin Haritsah');
        expect(cleanPendaftar[0].namaAyah).toBe("Haritsah'");
        expect(JSON.parse(cleanPendaftar[0].customData).asal).toBe('Madinah');
        expect(cleanArsip[0].perihal).toBe('Undangan Wali');
        expect(cleanArsip[0].isiSurat).toContain("<p>Assalamu'alaikum</p>");
        expect(cleanArsip[0].isiSurat).not.toMatch(/onerror=/i);
    });

    it('D3: generateReceiptHtml melakukan HTML escaping pada nama pembeli, header koperasi, & item produk', () => {
        const html = generateReceiptHtml(
            {
                id: 999001,
                tanggal: '2026-12-04T09:00:00.000Z',
                tipePembeli: 'Umum',
                namaPembeli: '<img src=x onerror=alert(1)>Pembeli',
                items: [{ produkId: 1, nama: '<script>evil()</script>Buku Tulis', harga: 5000, qty: 1, subtotal: 5000 }],
                totalBelanja: 5000,
                totalFinal: 5000,
                metodePembayaran: 'Tunai',
                statusTransaksi: 'Lunas',
                kasir: 'Kasir <b>1</b>',
            } as any,
            {
                ...initialSettings,
                koperasiSettings: {
                    ...initialSettings.koperasiSettings,
                    headerLine1: '<svg onload=alert(2)>KOPPONTREN',
                } as any,
            }
        );

        expect(html).not.toContain('<img src=x');
        expect(html).not.toContain('<script>evil()</script>');
        expect(html).not.toContain('<svg onload=');
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;Pembeli');
        expect(html).toContain('&lt;script&gt;evil()&lt;/script&gt;Buku Tulis');
        expect(sanitizeRichHtmlForStorage('<p>Aman</p><script>bad()</script>')).toBe('<p>Aman</p>');
    });
});
