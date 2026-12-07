import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { triggerBlobDownload } from '../utils/blobDownload';

const readRepoFile = (relPath: string): string =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

describe('RENDAH Polish, Hygiene & Reliability Fixes', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('triggerBlobDownload clicks anchor and defers URL.revokeObjectURL until delay elapses', () => {
        vi.useFakeTimers();

        const clickSpy = vi.fn();
        const removeChildSpy = vi.fn();
        const appendChildSpy = vi.fn();
        const fakeAnchor: any = {
            href: '',
            download: '',
            rel: '',
            style: {},
            parentNode: { removeChild: removeChildSpy },
            click: clickSpy,
        };

        const createObjectURLSpy = vi.fn(() => 'blob:esantri-test-url');
        const revokeObjectURLSpy = vi.fn();

        vi.stubGlobal('document', {
            createElement: vi.fn(() => fakeAnchor),
            body: { appendChild: appendChildSpy },
            documentElement: { appendChild: appendChildSpy },
        });
        vi.stubGlobal('URL', {
            createObjectURL: createObjectURLSpy,
            revokeObjectURL: revokeObjectURLSpy,
        });
        if (typeof window !== 'undefined') {
            vi.stubGlobal('window', { URL: { createObjectURL: createObjectURLSpy, revokeObjectURL: revokeObjectURLSpy } });
        }

        const blob = new Blob(['halo'], { type: 'text/plain' });
        triggerBlobDownload(blob, 'uji-unduh.txt', 1500);

        expect(createObjectURLSpy).toHaveBeenCalledWith(blob);
        expect(fakeAnchor.href).toBe('blob:esantri-test-url');
        expect(fakeAnchor.download).toBe('uji-unduh.txt');
        expect(fakeAnchor.rel).toBe('noopener');
        expect(appendChildSpy).toHaveBeenCalledWith(fakeAnchor);
        expect(clickSpy).toHaveBeenCalledTimes(1);
        expect(removeChildSpy).toHaveBeenCalledWith(fakeAnchor);

        // Must NOT revoke synchronously right after click
        expect(revokeObjectURLSpy).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1499);
        expect(revokeObjectURLSpy).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1);
        expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:esantri-test-url');
    });

    it('fixes Koperasi copy typo and AuditLogView Bootstrap icon casing typos', () => {
        const koperasiSrc = readRepoFile('components/Koperasi.tsx');
        expect(koperasiSrc.toLowerCase()).not.toContain('cooperativa');
        expect(koperasiSrc).toContain('pengaturan koperasi');

        const auditSrc = readRepoFile('components/AuditLogView.tsx');
        expect(auditSrc).toContain("'bi-lamp-fill'");
        expect(auditSrc).toContain("'bi-journal-check'");
        expect(auditSrc).not.toMatch(/\bbi-[a-z0-9-]*[A-Z]/);
    });

    it('uses explicit id-ID locale in Dashboard, TabDesainRapor, and TabMonitoringNilai date formatting', () => {
        const dashboardSrc = readRepoFile('components/Dashboard.tsx');
        const desainRaporSrc = readRepoFile('components/akademik/TabDesainRapor.tsx');
        const monitoringSrc = readRepoFile('components/akademik/TabMonitoringNilai.tsx');

        expect(dashboardSrc).not.toContain('.toLocaleDateString()');
        expect(desainRaporSrc).not.toContain('.toLocaleDateString()');
        expect(monitoringSrc).not.toContain('.toLocaleDateString()');
    });

    it('removes PII-leaking debug console.log from waService triggerAutoNotif', () => {
        const waSrc = readRepoFile('services/waService.ts');
        expect(waSrc).not.toContain('Auto-notif triggered for');
    });

    it('improves Sidebar accessibility and Finance print cleanup/Set lookup', () => {
        const sidebarSrc = readRepoFile('components/Sidebar.tsx');
        expect(sidebarSrc).toContain('PAGE_TO_GROUP_KEY');
        expect(sidebarSrc).toContain('aria-expanded={!!isExpanded}');
        expect(sidebarSrc).toContain("aria-current={currentPage === item.page ? 'page' : undefined}");

        const financeSrc = readRepoFile('components/Finance.tsx');
        expect(financeSrc).toContain("window.addEventListener('afterprint'");
        expect(financeSrc).toContain('new Set(pembayaran.tagihanIds)');
    });
});
