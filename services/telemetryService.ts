import { APP_VERSION } from '../version';
import type { PondokSettings } from '../types';
import {
  getRecorderPondokSnapshot,
  setRecorderPondokSnapshot,
  withSuppressedErrorCapture,
  type PondokTelemetrySnapshot,
} from './errorRecorderService';

export const DEVICE_ID_STORAGE_KEY = 'esantri_device_id';
export const CF_ENDPOINT_OVERRIDE_KEY = 'esantri_cf_endpoint';

export type FeedbackCategory = 'Bug' | 'Saran Fitur' | 'Pesan';

export interface PondokTelemetryMeta {
  nama_ponpes: string;
  alamat: string;
  website: string;
  kontak: string;
}

export interface TelemetryResult {
  ok: boolean;
  skipped?: boolean;
  errorCode?: string;
  errorMessage?: string;
  data?: Record<string, unknown>;
}

export interface SubmitFeedbackInput {
  category: FeedbackCategory;
  subject?: string;
  message: string;
  contact?: string;
  settings?: Partial<PondokSettings> | PondokTelemetrySnapshot | null;
  includePondokInfo?: boolean;
  appVersion?: string;
}

let hasPingedThisSession = false;
let lastPingLocalDate = '';
let inFlightPingPromise: Promise<TelemetryResult> | null = null;

export function resetTelemetrySessionForTest(): void {
  hasPingedThisSession = false;
  lastPingLocalDate = '';
  inFlightPingPromise = null;
}

function generateFallbackUuid(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY)?.trim();
      if (existing) return existing;

      const created =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : generateFallbackUuid();
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
      return created;
    }
  } catch {
    // Storage disabled / private mode fallback
  }
  return generateFallbackUuid();
}

export function getLocalDateString(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as any;
  if (win.__TAURI__ || win.__TAURI_INTERNALS__) return true;
  if (window.location?.protocol === 'tauri:' || window.location?.hostname === 'tauri.localhost') {
    return true;
  }
  return typeof navigator !== 'undefined' && /Tauri/i.test(navigator.userAgent || '');
}

function isElectronRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as any;
  if (win.process?.versions?.electron) return true;
  return typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent || '');
}

function getCapacitorPlatform(): 'android' | 'ios' | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as any).Capacitor;
  if (!cap) return null;
  const isNative =
    typeof cap.isNativePlatform === 'function'
      ? Boolean(cap.isNativePlatform())
      : window.location?.protocol === 'capacitor:';
  if (!isNative) return null;
  const platform = typeof cap.getPlatform === 'function' ? String(cap.getPlatform()).toLowerCase() : '';
  if (platform === 'ios') return 'ios';
  if (platform === 'android') return 'android';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return /iPhone|iPad|iPod/i.test(ua) ? 'ios' : 'android';
}

export function isNativeRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  if (isTauriRuntime() || isElectronRuntime() || getCapacitorPlatform() !== null) {
    return true;
  }
  const proto = window.location?.protocol || '';
  return proto === 'file:' || proto === 'tauri:' || proto === 'capacitor:' || proto === 'app:';
}

function isPwaStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as any;
  if (nav?.standalone === true) return true;
  try {
    return Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches);
  } catch {
    return false;
  }
}

function detectOsOrModel(): string {
  if (typeof navigator === 'undefined') return 'Unknown Device';
  const ua = navigator.userAgent || '';
  const uaDataPlatform = (navigator as any).userAgentData?.platform;

  const androidMatch = ua.match(/Android\s+([\d.]+)/i);
  if (androidMatch) {
    const modelMatch = ua.match(/;\s*([^;)]+)\s+Build\//i);
    if (modelMatch && modelMatch[1]) {
      return `${modelMatch[1].trim()} (Android ${androidMatch[1]})`;
    }
    return `Android ${androidMatch[1]}`;
  }

  if (/iPad/i.test(ua)) return 'iPad (iOS)';
  if (/iPhone/i.test(ua)) return 'iPhone (iOS)';

  const platformStr = String(uaDataPlatform || navigator.platform || ua);
  if (/Win/i.test(platformStr) || /Windows/i.test(ua)) return 'Windows';
  if (/Mac/i.test(platformStr) || /Macintosh/i.test(ua)) return 'macOS';
  if (/CrOS/i.test(ua)) return 'ChromeOS';
  if (/Linux/i.test(platformStr) || /Linux/i.test(ua)) return 'Linux';

  return 'Unknown Device';
}

export function detectDeviceType(): string {
  const osLabel = detectOsOrModel();
  const capPlatform = getCapacitorPlatform();

  let runtimeLabel = 'Browser';
  if (isTauriRuntime()) {
    runtimeLabel = 'Desktop (Tauri)';
  } else if (isElectronRuntime()) {
    runtimeLabel = 'Desktop (Electron)';
  } else if (capPlatform === 'android') {
    runtimeLabel = 'Android App (APK)';
  } else if (capPlatform === 'ios') {
    runtimeLabel = 'iOS App';
  } else if (isPwaStandalone()) {
    runtimeLabel = 'PWA';
  }

  return `${osLabel} · ${runtimeLabel}`;
}

function isValidEndpointUrl(value: string): boolean {
  return value.startsWith('https://') || value.startsWith('http://') || value.startsWith('/');
}

export function getTelemetryEndpoint(): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      const override = localStorage.getItem(CF_ENDPOINT_OVERRIDE_KEY)?.trim() || '';
      if (override && isValidEndpointUrl(override)) {
        return override;
      }
    }
  } catch {
    // ignore storage errors
  }

  const envEndpoint = String(import.meta.env?.VITE_TELEMETRY_ENDPOINT || '').trim();
  if (envEndpoint && isValidEndpointUrl(envEndpoint)) {
    return envEndpoint;
  }

  const envWorker = String(import.meta.env?.VITE_TELEMETRY_WORKER_URL || '').trim();
  if (envWorker && isValidEndpointUrl(envWorker)) {
    return envWorker;
  }

  if (!isNativeRuntime() && typeof window !== 'undefined') {
    const proto = window.location?.protocol || '';
    if (proto === 'http:' || proto === 'https:') {
      return '/api/register';
    }
  }

  return null;
}

function cleanTextField(value: unknown, maxLen: number): string {
  const cleaned = String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length <= maxLen ? cleaned : cleaned.slice(0, maxLen);
}

export function extractPondokTelemetryMeta(
  settings?: Partial<PondokSettings> | PondokTelemetrySnapshot | null
): PondokTelemetryMeta {
  const source = settings || getRecorderPondokSnapshot();
  if (!source) {
    return { nama_ponpes: '', alamat: '', website: '', kontak: '' };
  }

  const namaPonpes = cleanTextField(source.namaPonpes, 200);
  const rawAlamat = cleanTextField(source.alamat, 280);
  const kabKota = cleanTextField(source.kabupatenKota, 100);
  let alamat = rawAlamat;
  if (kabKota && !rawAlamat.toLowerCase().includes(kabKota.toLowerCase())) {
    alamat = rawAlamat ? `${rawAlamat}, ${kabKota}` : kabKota;
  }
  alamat = cleanTextField(alamat, 350);

  const website = cleanTextField(source.website, 200);
  const telepon = cleanTextField(source.telepon, 80);
  const email = cleanTextField(source.email, 120);
  const kontak = cleanTextField([telepon, email].filter(Boolean).join(' / '), 200);

  return {
    nama_ponpes: namaPonpes,
    alamat,
    website,
    kontak,
  };
}

async function postTelemetryPayload(
  endpoint: string,
  payload: Record<string, unknown>
): Promise<TelemetryResult> {
  return withSuppressedErrorCapture(async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 15000) : null;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        keepalive: true,
        ...(controller ? { signal: controller.signal } : {}),
      });

      const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();
      const rawText = await response.text();
      let parsed: any = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      if (!parsed || typeof parsed !== 'object') {
        const isHtml = contentType.includes('text/html') || /^\s*</.test(rawText);
        return {
          ok: false,
          errorCode: isHtml ? 'invalid_non_json_response' : `http_${response.status || 'invalid_json'}`,
          errorMessage: isHtml
            ? 'Server mengembalikan halaman HTML bukan respons JSON API.'
            : `Respons server tidak valid (HTTP ${response.status}).`,
        };
      }

      if (!response.ok || parsed.status !== 'success') {
        const code = cleanTextField(parsed.message || parsed.error || `http_${response.status}`, 80) || 'server_error';
        return {
          ok: false,
          errorCode: code,
          errorMessage: `Permintaan gagal (${code}).`,
          data: parsed,
        };
      }

      return {
        ok: true,
        data: parsed,
      };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return {
          ok: false,
          errorCode: 'timeout',
          errorMessage: 'Permintaan ke server melebihi batas waktu (15 detik). Silakan gunakan tombol WhatsApp atau coba lagi.',
        };
      }
      const msg = cleanTextField(err?.message || 'Koneksi ke server gagal', 180);
      return {
        ok: false,
        errorCode: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'network_error',
        errorMessage: msg || 'Gagal menghubungi server telemetri.',
      };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  });
}

export async function sendAppOpenPing(
  settings?: Partial<PondokSettings> | PondokTelemetrySnapshot | null,
  appVersion: string = APP_VERSION
): Promise<TelemetryResult> {
  if (settings) {
    setRecorderPondokSnapshot(settings);
  }

  const today = getLocalDateString();
  if (hasPingedThisSession && lastPingLocalDate === today) {
    return { ok: true, skipped: true };
  }

  if (inFlightPingPromise) {
    return inFlightPingPromise;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      errorCode: 'offline',
      errorMessage: 'Perangkat sedang offline.',
    };
  }

  const endpoint = getTelemetryEndpoint();
  if (!endpoint) {
    return {
      ok: false,
      errorCode: 'telemetry_endpoint_not_configured',
      errorMessage: 'Endpoint telemetri belum dikonfigurasi.',
    };
  }

  const meta = extractPondokTelemetryMeta(settings);
  const payload = {
    action: 'ping',
    device_id: getDeviceId(),
    device_type: detectDeviceType(),
    app_version: cleanTextField(appVersion, 40) || '1.0.0',
    local_date: today,
    ...meta,
  };

  inFlightPingPromise = postTelemetryPayload(endpoint, payload)
    .then((result) => {
      if (result.ok) {
        hasPingedThisSession = true;
        lastPingLocalDate = today;
      }
      return result;
    })
    .finally(() => {
      inFlightPingPromise = null;
    });

  return inFlightPingPromise;
}

export function initTelemetryLifecycle(
  getSettings: () => Partial<PondokSettings> | null | undefined,
  options?: { initialDelayMs?: number }
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const delayMs = options?.initialDelayMs ?? 2500;
  let disposed = false;

  const tryPing = () => {
    if (disposed) return;
    const currentSettings = getSettings();
    if (currentSettings) {
      setRecorderPondokSnapshot(currentSettings);
    }
    const today = getLocalDateString();
    if (!hasPingedThisSession || lastPingLocalDate !== today) {
      void sendAppOpenPing(currentSettings);
    }
  };

  const initialTimer = setTimeout(tryPing, delayMs);

  const handleOnline = () => {
    tryPing();
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      tryPing();
    }
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  let capacitorListenerRemove: (() => void) | null = null;
  const capApp = (window as any).Capacitor?.Plugins?.App;
  if (capApp && typeof capApp.addListener === 'function') {
    try {
      const handle = capApp.addListener('appStateChange', (state: { isActive?: boolean }) => {
        if (state?.isActive) {
          tryPing();
        }
      });
      capacitorListenerRemove = () => {
        if (handle && typeof handle.remove === 'function') {
          void handle.remove();
        }
      };
    } catch {
      // ignore optional capacitor plugin error
    }
  }

  return () => {
    disposed = true;
    clearTimeout(initialTimer);
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    capacitorListenerRemove?.();
  };
}

export async function submitFeedback(input: SubmitFeedbackInput): Promise<TelemetryResult> {
  if (input.settings) {
    setRecorderPondokSnapshot(input.settings);
  }

  const trimmedMsg = String(input.message || '').trim();
  if (!trimmedMsg) {
    return {
      ok: false,
      errorCode: 'empty_message',
      errorMessage: 'Pesan tidak boleh kosong.',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      errorCode: 'offline',
      errorMessage: 'Tidak dapat mengirim laporan karena perangkat sedang offline.',
    };
  }

  const endpoint = getTelemetryEndpoint();
  if (!endpoint) {
    return {
      ok: false,
      errorCode: 'telemetry_endpoint_not_configured',
      errorMessage: 'Endpoint telemetri/feedback belum dikonfigurasi pada build ini.',
    };
  }

  const subject = cleanTextField(input.subject, 120);
  const fullMessage = subject ? `[${subject}] ${trimmedMsg}` : trimmedMsg;
  const boundedMessage = fullMessage.length > 4000 ? fullMessage.slice(0, 4000) : fullMessage;
  const meta =
    input.includePondokInfo === false
      ? { nama_ponpes: '', alamat: '', website: '', kontak: '' }
      : extractPondokTelemetryMeta(input.settings);

  const payload = {
    action: 'feedback',
    device_id: getDeviceId(),
    device_type: detectDeviceType(),
    app_version: cleanTextField(input.appVersion || APP_VERSION, 40) || '1.0.0',
    category: input.category || 'Pesan',
    message: boundedMessage,
    contact: cleanTextField(input.contact, 160),
    ...meta,
  };

  const result = await postTelemetryPayload(endpoint, payload);
  if (result.ok && (!hasPingedThisSession || lastPingLocalDate !== getLocalDateString())) {
    void sendAppOpenPing(input.settings, input.appVersion);
  }
  return result;
}
