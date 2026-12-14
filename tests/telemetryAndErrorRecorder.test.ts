import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  captureAppError,
  clearBreadcrumbs,
  formatErrorReportText,
  getBreadcrumbs,
  recordBreadcrumb,
  sanitizeBreadcrumbText,
  setRecorderActivePage,
  subscribeCapturedErrors,
  withSuppressedErrorCapture,
} from '../services/errorRecorderService';
import {
  CF_ENDPOINT_OVERRIDE_KEY,
  extractPondokTelemetryMeta,
  getTelemetryEndpoint,
  resetTelemetrySessionForTest,
  sendAppOpenPing,
  submitFeedback,
} from '../services/telemetryService';

// @ts-expect-error JS Cloudflare handler
import * as pagesRegister from '../functions/api/register.js';
// @ts-expect-error JS Cloudflare Worker
import telemetryWorker from '../workers/telemetry-worker.js';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('errorRecorderService', () => {
  beforeEach(() => {
    clearBreadcrumbs();
  });

  it('records sanitized navigation and activity breadcrumbs up to ring buffer limit', () => {
    setRecorderActivePage('Santri');
    for (let i = 0; i < 30; i += 1) {
      recordBreadcrumb('action', `Klik tombol item ${i}`);
    }

    const trail = getBreadcrumbs();
    expect(trail).toHaveLength(25);
    expect(trail[trail.length - 1].summary).toBe('Klik tombol item 29');
  });

  it('strips sensitive query params and bearer tokens from breadcrumbs', () => {
    const clean = sanitizeBreadcrumbText(
      'Fetch https://example.com/portal?token=secret123&pin=999 failed with Bearer abcdef123456'
    );
    expect(clean).not.toContain('secret123');
    expect(clean).not.toContain('abcdef123456');
    expect(clean).toContain('https://example.com/portal?[disaring]');
    expect(clean).toContain('Bearer [disaring]');
  });

  it('captures errors with breadcrumbs, deduplicates rapid repeats, and formats reports', () => {
    setRecorderActivePage('PSB');
    recordBreadcrumb('action', 'Klik: Cetak Kartu PSB');

    const capturedEvents: string[] = [];
    const unsubscribe = subscribeCapturedErrors((err) => {
      capturedEvents.push(err.message);
    });

    const first = captureAppError(new Error('Gagal cetak kartu https://foo.bar/test?secret=123'), 'window_error');
    const duplicate = captureAppError(new Error('Gagal cetak kartu https://foo.bar/test?secret=123'), 'window_error');

    unsubscribe();

    expect(first).not.toBeNull();
    expect(duplicate).toBeNull();
    expect(capturedEvents).toHaveLength(1);
    expect(first!.page).toBe('PSB');
    expect(first!.message).toContain('?[disaring]');
    expect(first!.breadcrumbs.some((b) => b.summary.includes('Klik: Cetak Kartu PSB'))).toBe(true);

    const formatted = formatErrorReportText(first!, {
      userNote: 'Sedang memilih kertas A5',
      includeBreadcrumbs: true,
    });
    expect(formatted).toContain('Halaman: PSB');
    expect(formatted).toContain('Catatan Pengguna: Sedang memilih kertas A5');
    expect(formatted).toContain('Kejadian Sebelumnya:');
    expect(formatted).toContain('Klik: Cetak Kartu PSB');
  });

  it('suppresses recursive error capture while telemetry requests run', async () => {
    let suppressedResult: unknown = 'not-run';
    await withSuppressedErrorCapture(async () => {
      suppressedResult = captureAppError(new Error('Telemetry network failure'), 'unhandled_rejection');
    });
    expect(suppressedResult).toBeNull();
  });
});

describe('telemetryService', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetTelemetrySessionForTest();
    clearBreadcrumbs();
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.stubGlobal('window', {
      location: {
        protocol: 'https:',
        hostname: 'esantri.pages.dev',
        origin: 'https://esantri.pages.dev',
      },
    });
    vi.stubGlobal('navigator', {
      onLine: true,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      platform: 'Win32',
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('extracts pesantren metadata cleanly without duplicating kabupaten/kota', () => {
    const meta1 = extractPondokTelemetryMeta({
      namaPonpes: "Pondok Pesantren Al Ittiba'",
      alamat: 'Jl. Merdeka No. 10, Sumpiuh',
      kabupatenKota: 'Banyumas',
      website: 'https://alittiba.ponpes.id',
      telepon: '08123456789',
      email: 'info@alittiba.id',
    });
    expect(meta1).toEqual({
      nama_ponpes: "Pondok Pesantren Al Ittiba'",
      alamat: 'Jl. Merdeka No. 10, Sumpiuh, Banyumas',
      website: 'https://alittiba.ponpes.id',
      kontak: '08123456789 / info@alittiba.id',
    });

    const meta2 = extractPondokTelemetryMeta({
      namaPonpes: 'PP Darussalam',
      alamat: 'Jl. Raya Banyumas',
      kabupatenKota: 'Banyumas',
      website: '',
      telepon: '0855111222',
      email: '',
    });
    expect(meta2.alamat).toBe('Jl. Raya Banyumas');
    expect(meta2.kontak).toBe('0855111222');
  });

  it('resolves endpoint based on web vs native runtime and localStorage override', () => {
    expect(getTelemetryEndpoint()).toBe('/api/register');

    (globalThis as any).window.__TAURI_INTERNALS__ = {};
    expect(getTelemetryEndpoint()).toBeNull();

    (globalThis as any).localStorage.setItem(CF_ENDPOINT_OVERRIDE_KEY, 'https://custom.esantri.my.id/api/register');
    expect(getTelemetryEndpoint()).toBe('https://custom.esantri.my.id/api/register');
  });

  it('marks session pinged only on valid JSON success and sends pesantren fields', async () => {
    const sentPayloads: any[] = [];
    let shouldSucceed = false;

    globalThis.fetch = vi.fn(async (_url, init) => {
      sentPayloads.push(JSON.parse(String(init?.body || '{}')));
      if (!shouldSucceed) {
        return new Response('<html>not api</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response(JSON.stringify({ status: 'success', action: 'ping' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as any;

    const sampleSettings = {
      namaPonpes: 'PP Al-Ittiba',
      alamat: 'Sumpiuh',
      kabupatenKota: 'Banyumas',
      website: 'https://alittiba.id',
      telepon: '0811111',
      email: 'admin@alittiba.id',
    };

    const failAttempt = await sendAppOpenPing(sampleSettings, '13122026.0700');
    expect(failAttempt.ok).toBe(false);
    expect(failAttempt.errorCode).toBe('invalid_non_json_response');

    shouldSucceed = true;
    const okAttempt = await sendAppOpenPing(sampleSettings, '13122026.0700');
    expect(okAttempt.ok).toBe(true);
    expect(okAttempt.skipped).toBeUndefined();

    const secondInSameSession = await sendAppOpenPing(sampleSettings, '13122026.0700');
    expect(secondInSameSession.ok).toBe(true);
    expect(secondInSameSession.skipped).toBe(true);

    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[1]).toMatchObject({
      action: 'ping',
      nama_ponpes: 'PP Al-Ittiba',
      alamat: 'Sumpiuh, Banyumas',
      website: 'https://alittiba.id',
      kontak: '0811111 / admin@alittiba.id',
      app_version: '13122026.0700',
    });
  });

  it('submits feedback with pesantren profile and triggers follow-up session ping', async () => {
    const sentPayloads: any[] = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      sentPayloads.push(parsed);
      return new Response(JSON.stringify({ status: 'success', action: parsed.action }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as any;

    const res = await submitFeedback({
      category: 'Bug',
      subject: 'Cetak A5',
      message: 'Margin kanan terpotong sedikit',
      contact: '0812999888',
      settings: {
        namaPonpes: 'PP Al-Hikmah',
        alamat: 'Sirampog',
        website: 'https://alhikmah.id',
        telepon: '02891234',
      },
      appVersion: '13122026.0700',
    });

    await new Promise((r) => setTimeout(r, 10));

    expect(res.ok).toBe(true);
    expect(sentPayloads[0]).toMatchObject({
      action: 'feedback',
      category: 'Bug',
      message: '[Cetak A5] Margin kanan terpotong sedikit',
      contact: '0812999888',
      nama_ponpes: 'PP Al-Hikmah',
      alamat: 'Sirampog',
      website: 'https://alhikmah.id',
      kontak: '02891234',
    });
    expect(sentPayloads[1]?.action).toBe('ping');
  });
});

describe('PWA /api bypass & Cloudflare proxy security', () => {
  it('excludes /api/* paths in sw.js and public/sw.js', () => {
    const swContent = fs.readFileSync(path.resolve(process.cwd(), 'sw.js'), 'utf8');
    const publicSwContent = fs.readFileSync(path.resolve(process.cwd(), 'public', 'sw.js'), 'utf8');
    expect(swContent).toContain("url.pathname.startsWith('/api/')");
    expect(publicSwContent).toContain("url.pathname.startsWith('/api/')");
  });

  it('forwards pesantren fields through Pages Function -> Worker -> GAS with secrets', async () => {
    const gasPayloads: any[] = [];
    const originalFetch = globalThis.fetch;

    const workerEnv = {
      REQUIRE_WORKER_SECRET: 'true',
      WORKER_SHARED_SECRET: 'worker-secret-xyz',
      GAS_WEBHOOK_URL: 'https://script.google.com/macros/s/abc/exec',
      GAS_SHARED_SECRET: 'gas-secret-123',
      ALLOWED_ORIGINS: 'https://esantri.pages.dev',
    };

    const pagesEnv = {
      TELEMETRY_WORKER_URL: 'https://esantri-telemetry.example.workers.dev',
      TELEMETRY_WORKER_SECRET: 'worker-secret-xyz',
    };

    globalThis.fetch = vi.fn(async (url, init) => {
      const target = String(url);
      if (target.startsWith('https://esantri-telemetry.example.workers.dev')) {
        return telemetryWorker.fetch(new Request(target, init), workerEnv);
      }
      if (target.startsWith('https://script.google.com/')) {
        gasPayloads.push(JSON.parse(String(init?.body || '{}')));
        return new Response(JSON.stringify({ status: 'success', action: 'ping' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${target}`);
    }) as any;

    try {
      const unauthorizedWorkerRes = await telemetryWorker.fetch(
        new Request('https://esantri-telemetry.example.workers.dev', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'ping', device_id: 'dev-1' }),
        }),
        workerEnv
      );
      expect(unauthorizedWorkerRes.status).toBe(403);

      const pagesReq = new Request('https://esantri.pages.dev/api/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://tauri.localhost',
        },
        body: JSON.stringify({
          action: 'ping',
          device_id: 'uuid-test-1',
          device_type: 'Windows · Desktop (Tauri)',
          app_version: '13122026.0700',
          local_date: '2026-12-13',
          nama_ponpes: 'PP An-Nur',
          alamat: 'Bantul, Yogyakarta',
          website: 'https://annur.id',
          kontak: '08123456',
        }),
      });

      const pagesRes = await pagesRegister.onRequestPost({ request: pagesReq, env: pagesEnv });
      expect(pagesRes.status).toBe(200);
      expect(pagesRes.headers.get('Access-Control-Allow-Origin')).toBe('http://tauri.localhost');
      const pagesJson = await pagesRes.json();
      expect(pagesJson.status).toBe('success');

      expect(gasPayloads).toHaveLength(1);
      expect(gasPayloads[0]).toMatchObject({
        action: 'ping',
        device_id: 'uuid-test-1',
        nama_ponpes: 'PP An-Nur',
        alamat: 'Bantul, Yogyakarta',
        website: 'https://annur.id',
        kontak: '08123456',
        secret: 'gas-secret-123',
      });

      const badOriginRes = await pagesRegister.onRequestPost({
        request: new Request('https://esantri.pages.dev/api/register', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://evil.example.com',
          },
          body: JSON.stringify({ action: 'ping', device_id: 'dev-2' }),
        }),
        env: pagesEnv,
      });
      expect(badOriginRes.status).toBe(403);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
