import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Pendaftar, PendaftarStatus, PondokSettings, PsbConfig } from '../types';

const mockTextCalls: string[] = [];
const mockSaveCalls: string[] = [];
const mockAutoTableCalls: any[] = [];

vi.mock('../utils/lazyClientLibs', () => {
    class MockJsPdf {
        internal = {
            pageSize: {
                getWidth: () => 210,
                getHeight: () => 297,
            },
        };
        lastAutoTable = { finalY: 120 };
        setFont() {}
        setFontSize() {}
        setTextColor() {}
        setDrawColor() {}
        setLineWidth() {}
        setFillColor() {}
        line() {}
        roundedRect() {}
        addImage() {}
        addPage() {}
        setPage() {}
        getNumberOfPages() {
            return 1;
        }
        getTextWidth(text: string) {
            return text.length * 2;
        }
        splitTextToSize(text: string) {
            return [text];
        }
        text(text: string | string[]) {
            if (Array.isArray(text)) {
                mockTextCalls.push(text.join('\n'));
            } else {
                mockTextCalls.push(text);
            }
        }
        save(fileName: string) {
            mockSaveCalls.push(fileName);
        }
    }

    return {
        loadJsPdf: vi.fn(async () => ({ jsPDF: MockJsPdf })),
        loadJsPdfAutoTable: vi.fn(async () => ({
            default: vi.fn((doc: { lastAutoTable: { finalY: number } }, options?: any) => {
                mockAutoTableCalls.push(options);
                doc.lastAutoTable = { finalY: (doc.lastAutoTable?.finalY || 100) + 20 };
            }),
        })),
    };
});

import { exportPsbAnnouncementPdf, exportPsbDashboardReportPdf } from '../utils/psbPdfExport';
import { getTodayIsoDateLocal } from '../components/psb/utils/psbUtils';

const createBaseOptions = () => {
    const settings = {
        namaYayasan: 'Yayasan Al-Hikmah',
        namaPonpes: 'Pesantren Al-Hikmah',
        alamat: 'Jl. Pesantren No. 1',
        jenjang: [{ id: 1, nama: 'MTs', kode: 'MTS' }],
    } as unknown as PondokSettings;

    const config = {
        tahunAjaranAktif: '2026/2027',
    } as unknown as PsbConfig;

    const pendaftarList = [
        {
            id: 1,
            namaLengkap: 'Ahmad',
            jenisKelamin: 'Laki-laki',
            jenjangId: 1,
            status: 'Diterima',
            tanggalDaftar: '2026-04-01',
        },
    ] as unknown as Pendaftar[];

    const statusStats: Record<PendaftarStatus, number> = {
        Baru: 0,
        'Verifikasi Berkas': 0,
        'Ujian Masuk': 0,
        Cadangan: 0,
        Diterima: 1,
        Ditolak: 0,
    };

    return {
        settings,
        config,
        pendaftarList,
        statsByJenjang: [{ id: 1, name: 'MTs', total: 1, l: 1, p: 0, percent: '100.0' }],
        statusStats,
        jalurStats: [{ name: 'Reguler', count: 1, percent: '100.0' }],
        dailyTrend: [{ dateFormatted: '1 Apr', count: 1 }],
        adminName: 'Ustadz Ahmad Zaki',
        adminJabatan: 'Koordinator Administrator PSB',
        pimpinanName: 'KH. Abdullah Faqih',
        pimpinanJabatan: 'Pimpinan Pondok Pesantren',
        tempatCetak: 'Jombang',
    };
};

describe('exportPsbDashboardReportPdf', () => {
    beforeEach(() => {
        mockTextCalls.length = 0;
        mockSaveCalls.length = 0;
        mockAutoTableCalls.length = 0;
    });

    it('includes signature block when showSignatures is true or omitted', async () => {
        await exportPsbDashboardReportPdf(createBaseOptions());

        const allText = mockTextCalls.join('\n');
        expect(allText).toContain('Dicetak di: Jombang');
        expect(allText).toContain('Koordinator Administrator PSB,');
        expect(allText).toContain('USTADZ AHMAD ZAKI');
        expect(allText).toContain('Mengetahui,');
        expect(allText).toContain('Pimpinan Pondok Pesantren');
        expect(allText).toContain('KH. ABDULLAH FAQIH');
        expect(allText).toContain('Admin Pendataan PSB');
        expect(mockSaveCalls).toHaveLength(1);
    });

    it('omits signature block completely when showSignatures is false', async () => {
        await exportPsbDashboardReportPdf({
            ...createBaseOptions(),
            showSignatures: false,
        });

        const allText = mockTextCalls.join('\n');
        expect(allText).not.toContain('Dicetak di: Jombang');
        expect(allText).not.toContain('Koordinator Administrator PSB');
        expect(allText).not.toContain('USTADZ AHMAD ZAKI');
        expect(allText).not.toContain('Mengetahui,');
        expect(allText).not.toContain('Pimpinan Pondok Pesantren');
        expect(allText).not.toContain('KH. ABDULLAH FAQIH');
        expect(allText).not.toContain('Admin Pendataan PSB');
        // Report title and footer still rendered
        expect(allText).toContain('LAPORAN EKSEKUTIF REKAPITULASI PENERIMAAN SANTRI BARU');
        expect(allText).toContain('eSantri Web by AI Projek');
        expect(mockSaveCalls).toHaveLength(1);
    });

    it('counts pendaftarHariIni using local ISO date even when tanggalDaftar is an ISO timestamp', async () => {
        const now = new Date();
        const todayLocal = getTodayIsoDateLocal(now);
        const base = createBaseOptions();
        base.pendaftarList = [
            {
                id: 1,
                namaLengkap: 'Ahmad',
                jenisKelamin: 'Laki-laki',
                jenjangId: 1,
                status: 'Diterima',
                tanggalDaftar: now.toISOString(),
            },
            {
                id: 2,
                namaLengkap: 'Budi',
                jenisKelamin: 'Laki-laki',
                jenjangId: 1,
                status: 'Baru',
                tanggalDaftar: todayLocal,
            },
        ] as unknown as Pendaftar[];

        await exportPsbDashboardReportPdf(base);

        const summaryTable = mockAutoTableCalls[0];
        expect(summaryTable.body[0][2].content).toBe('Pendaftar Hari Ini');
        expect(summaryTable.body[0][3].content).toBe('2 Orang');
    });
});

describe('exportPsbAnnouncementPdf', () => {
    beforeEach(() => {
        mockTextCalls.length = 0;
        mockSaveCalls.length = 0;
        mockAutoTableCalls.length = 0;
    });

    const createAnnouncementOptions = () => {
        const base = createBaseOptions();
        return {
            settings: base.settings,
            config: base.config,
            suratNumber: '001/SK-PSB/2026',
            viewMode: 'semua' as const,
            sortOrder: 'ranking' as const,
            candidates: [
                {
                    id: 1,
                    namaLengkap: 'Ahmad',
                    jenisKelamin: 'Laki-laki',
                    jenjangId: 1,
                    status: 'Diterima',
                    tanggalDaftar: '2026-04-01',
                },
            ] as unknown as Pendaftar[],
            notesDiterima: ['Lakukan daftar ulang'],
            notesCadangan: 'Menunggu kuota',
            notesDitolak: 'Tetap semangat',
            customAdditionalNotes: '',
            adminName: 'Ustadz Ahmad Zaki',
            adminJabatan: 'Ketua Panitia PSB',
            pimpinanName: 'KH. Abdullah Faqih',
            pimpinanJabatan: 'Pimpinan Pondok Pesantren',
            tempatCetak: 'Jombang',
        };
    };

    it('uses jenjang name for fallback registration number and renders signatures when showSignatures is true', async () => {
        await exportPsbAnnouncementPdf(createAnnouncementOptions());

        const candidateRows = mockAutoTableCalls[0]?.body;
        expect(candidateRows?.[0]?.[1]?.content).toBe('PSB-2026-MTS-0001');

        const allText = mockTextCalls.join('\n');
        expect(allText).toContain('Ditetapkan di: Jombang');
        expect(allText).toContain('Ketua Panitia PSB,');
        expect(allText).toContain('USTADZ AHMAD ZAKI');
        expect(allText).toContain('Mengetahui,');
        expect(allText).toContain('KH. ABDULLAH FAQIH');
        expect(mockSaveCalls).toHaveLength(1);
    });

    it('omits signature block when showSignatures is false', async () => {
        await exportPsbAnnouncementPdf({
            ...createAnnouncementOptions(),
            showSignatures: false,
        });

        const allText = mockTextCalls.join('\n');
        expect(allText).toContain('SURAT KEPUTUSAN PANITIA PSB');
        expect(allText).not.toContain('Ditetapkan di: Jombang');
        expect(allText).not.toContain('Ketua Panitia PSB');
        expect(allText).not.toContain('USTADZ AHMAD ZAKI');
        expect(allText).not.toContain('Mengetahui,');
        expect(allText).not.toContain('KH. ABDULLAH FAQIH');
        expect(allText).not.toContain('Admin / Panitia PSB');
        expect(mockSaveCalls).toHaveLength(1);
    });
});
