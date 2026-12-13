import type { PondokSettings } from '../types';

export type BreadcrumbType = 'lifecycle' | 'navigation' | 'action' | 'network' | 'console';

export interface BreadcrumbEvent {
  id: string;
  timestamp: string;
  timeLabel: string;
  type: BreadcrumbType;
  summary: string;
}

export interface PondokTelemetrySnapshot {
  namaPonpes?: string;
  alamat?: string;
  kabupatenKota?: string;
  website?: string;
  telepon?: string;
  email?: string;
}

export interface CapturedAppError {
  id: string;
  timestamp: string;
  source: 'window_error' | 'unhandled_rejection' | 'react_error_boundary' | 'manual';
  name: string;
  message: string;
  stack: string;
  componentStack?: string;
  page: string;
  breadcrumbs: BreadcrumbEvent[];
}

type ErrorSubscriber = (captured: CapturedAppError) => void;

const MAX_BREADCRUMBS = 25;
const DEDUPE_WINDOW_MS = 15_000;

const breadcrumbs: BreadcrumbEvent[] = [];
const subscribers = new Set<ErrorSubscriber>();
const recentErrorTimestamps = new Map<string, number>();

let currentActivePage = 'Dashboard';
let listenersInstalled = false;
let lastClickSignature = '';
let lastClickAt = 0;
let telemetryCaptureSuppressionDepth = 0;
let latestPondokSnapshot: PondokTelemetrySnapshot | null = null;
let lastCapturedError: CapturedAppError | null = null;

function createEventId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // ignore
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function formatTimeLabel(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function sanitizeUrlUrlsInText(input: string): string {
  return input
    .replace(/(https?:\/\/[^\s?#)]+)\?[^\s#)]*/gi, '$1?[disaring]')
    .replace(/([?&](?:token|key|secret|auth|password|pin|sig|signature)=)[^&\s]+/gi, '$1[disaring]')
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[disaring]');
}

export function sanitizeBreadcrumbText(raw: string, maxLength = 160): string {
  const collapsed = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!collapsed) return '';
  const sanitized = sanitizeUrlUrlsInText(collapsed);
  if (sanitized.length <= maxLength) return sanitized;
  return `${sanitized.slice(0, maxLength - 3)}...`;
}

export function setRecorderActivePage(pageName: string): void {
  const clean = sanitizeBreadcrumbText(pageName, 60);
  if (!clean) return;
  if (currentActivePage !== clean) {
    currentActivePage = clean;
    recordBreadcrumb('navigation', `Membuka halaman: ${clean}`);
  }
}

export function getRecorderActivePage(): string {
  return currentActivePage;
}

export function setRecorderPondokSnapshot(settings?: Partial<PondokSettings> | PondokTelemetrySnapshot | null): void {
  if (!settings) return;
  latestPondokSnapshot = {
    namaPonpes: settings.namaPonpes || '',
    alamat: settings.alamat || '',
    kabupatenKota: settings.kabupatenKota || '',
    website: settings.website || '',
    telepon: settings.telepon || '',
    email: settings.email || '',
  };
}

export function getRecorderPondokSnapshot(): PondokTelemetrySnapshot | null {
  return latestPondokSnapshot;
}

export function withSuppressedErrorCapture<T>(fn: () => Promise<T>): Promise<T> {
  telemetryCaptureSuppressionDepth += 1;
  return fn().finally(() => {
    telemetryCaptureSuppressionDepth = Math.max(0, telemetryCaptureSuppressionDepth - 1);
  });
}

export function recordBreadcrumb(type: BreadcrumbType, rawSummary: string): void {
  const summary = sanitizeBreadcrumbText(rawSummary, 180);
  if (!summary) return;

  const now = new Date();
  const entry: BreadcrumbEvent = {
    id: createEventId('bc'),
    timestamp: now.toISOString(),
    timeLabel: formatTimeLabel(now),
    type,
    summary,
  };

  breadcrumbs.push(entry);
  if (breadcrumbs.length > MAX_BREADCRUMBS) {
    breadcrumbs.splice(0, breadcrumbs.length - MAX_BREADCRUMBS);
  }
}

export function getBreadcrumbs(): BreadcrumbEvent[] {
  return breadcrumbs.map((item) => ({ ...item }));
}

export function clearBreadcrumbs(): void {
  breadcrumbs.length = 0;
}

export function getLastCapturedError(): CapturedAppError | null {
  return lastCapturedError;
}

function isSensitiveOrInputElement(el: HTMLElement | null): boolean {
  if (!el) return true;
  if (el.closest('[data-telemetry-ignore="true"]')) return true;
  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT') {
    const inputType = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return inputType !== 'button' && inputType !== 'submit' && inputType !== 'reset';
  }
  return tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function extractSafeActionLabel(target: EventTarget | null): string | null {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return null;
  }

  const interactive = target.closest(
    'button, a, [role="button"], [role="tab"], [role="menuitem"], input[type="submit"], input[type="button"]'
  ) as HTMLElement | null;

  if (!interactive || isSensitiveOrInputElement(interactive)) {
    return null;
  }

  const explicitLabel =
    interactive.getAttribute('data-telemetry-label') ||
    interactive.getAttribute('aria-label') ||
    interactive.getAttribute('title');

  let rawLabel = explicitLabel || '';
  if (!rawLabel) {
    const tag = interactive.tagName.toUpperCase();
    if (tag === 'INPUT') {
      rawLabel = (interactive as HTMLInputElement).value || '';
    } else {
      rawLabel = interactive.textContent || '';
    }
  }

  const clean = sanitizeBreadcrumbText(rawLabel, 64);
  if (!clean) return null;
  if (/^[\d\s.,:/-]+$/.test(clean)) {
    return interactive.tagName.toUpperCase() === 'BUTTON' ? 'Tombol aksi' : null;
  }
  return clean;
}

function normalizeErrorInput(err: unknown): { name: string; message: string; stack: string } {
  if (err instanceof Error) {
    return {
      name: sanitizeBreadcrumbText(err.name || 'Error', 60) || 'Error',
      message: sanitizeBreadcrumbText(err.message || 'Terjadi kesalahan tanpa pesan.', 500),
      stack: sanitizeBreadcrumbText(err.stack || '', 1500),
    };
  }
  if (typeof err === 'string') {
    return {
      name: 'Error',
      message: sanitizeBreadcrumbText(err, 500) || 'Terjadi kesalahan aplikasi.',
      stack: '',
    };
  }
  try {
    const asObj = err as Record<string, unknown> | null;
    const msg =
      asObj && typeof asObj.message === 'string'
        ? asObj.message
        : JSON.stringify(err);
    return {
      name: (asObj && typeof asObj.name === 'string' && asObj.name) || 'UnhandledRejection',
      message: sanitizeBreadcrumbText(msg || 'Terjadi kesalahan tidak dikenal.', 500),
      stack: asObj && typeof asObj.stack === 'string' ? sanitizeBreadcrumbText(asObj.stack, 1500) : '',
    };
  } catch {
    return {
      name: 'UnknownError',
      message: 'Terjadi kesalahan yang tidak dapat dibaca.',
      stack: '',
    };
  }
}

function shouldIgnoreNoiseError(message: string): boolean {
  const lower = message.toLowerCase();
  if (!lower) return true;
  if (lower.includes('resizeobserver loop')) return true;
  return false;
}

export function captureAppError(
  err: unknown,
  source: CapturedAppError['source'] = 'window_error',
  componentStack?: string
): CapturedAppError | null {
  if (telemetryCaptureSuppressionDepth > 0) {
    return null;
  }

  const normalized = normalizeErrorInput(err);
  if (shouldIgnoreNoiseError(normalized.message)) {
    return null;
  }

  const signature = `${source}:${normalized.name}:${normalized.message}`;
  const nowMs = Date.now();
  const prevMs = recentErrorTimestamps.get(signature);
  if (prevMs && nowMs - prevMs < DEDUPE_WINDOW_MS) {
    return null;
  }
  recentErrorTimestamps.set(signature, nowMs);

  if (recentErrorTimestamps.size > 30) {
    for (const [k, ts] of recentErrorTimestamps.entries()) {
      if (nowMs - ts > DEDUPE_WINDOW_MS) {
        recentErrorTimestamps.delete(k);
      }
    }
  }

  const captured: CapturedAppError = {
    id: createEventId('err'),
    timestamp: new Date().toISOString(),
    source,
    name: normalized.name,
    message: normalized.message,
    stack: normalized.stack,
    componentStack: componentStack ? sanitizeBreadcrumbText(componentStack, 900) : undefined,
    page: currentActivePage,
    breadcrumbs: getBreadcrumbs(),
  };

  lastCapturedError = captured;
  recordBreadcrumb('console', `Error tertangkap (${source}): ${normalized.message}`);

  subscribers.forEach((callback) => {
    try {
      callback(captured);
    } catch {
      // Never let subscriber failures recurse
    }
  });

  return captured;
}

export function subscribeCapturedErrors(callback: ErrorSubscriber): () => void {
  subscribers.add(callback);
  return () => {
    subscribers.delete(callback);
  };
}

export function formatErrorReportText(
  captured: CapturedAppError,
  options?: {
    userNote?: string;
    includeBreadcrumbs?: boolean;
  }
): string {
  const lines: string[] = [
    `Halaman: ${captured.page}`,
    `Sumber: ${captured.source}`,
    `Waktu: ${captured.timestamp}`,
    `Error: ${captured.name}: ${captured.message}`,
  ];

  const userNote = sanitizeBreadcrumbText(options?.userNote || '', 400);
  if (userNote) {
    lines.push(`Catatan Pengguna: ${userNote}`);
  }

  if (options?.includeBreadcrumbs !== false && captured.breadcrumbs.length > 0) {
    lines.push('');
    lines.push('Kejadian Sebelumnya:');
    for (const bc of captured.breadcrumbs.slice(-15)) {
      lines.push(`- [${bc.timeLabel}] (${bc.type}) ${bc.summary}`);
    }
  }

  if (captured.stack) {
    lines.push('');
    lines.push('Stack Trace:');
    lines.push(captured.stack.slice(0, 1000));
  }

  if (captured.componentStack) {
    lines.push('');
    lines.push('Component Stack:');
    lines.push(captured.componentStack.slice(0, 500));
  }

  return lines.join('\n');
}

export function installGlobalErrorListeners(appVersion?: string): () => void {
  if (typeof window === 'undefined' || listenersInstalled) {
    return () => {};
  }
  listenersInstalled = true;

  recordBreadcrumb('lifecycle', `Aplikasi dimulai${appVersion ? ` (v${appVersion})` : ''}`);

  const handleWindowError = (event: ErrorEvent) => {
    const errObj = event.error || event.message || 'Window runtime error';
    captureAppError(errObj, 'window_error');
  };

  const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
    captureAppError(event.reason || 'Unhandled promise rejection', 'unhandled_rejection');
  };

  const handleDocumentClick = (event: MouseEvent) => {
    const label = extractSafeActionLabel(event.target);
    if (!label) return;
    const now = Date.now();
    if (label === lastClickSignature && now - lastClickAt < 400) {
      return;
    }
    lastClickSignature = label;
    lastClickAt = now;
    recordBreadcrumb('action', `Klik: ${label}`);
  };

  window.addEventListener('error', handleWindowError);
  window.addEventListener('unhandledrejection', handleUnhandledRejection);
  document.addEventListener('click', handleDocumentClick, true);

  return () => {
    window.removeEventListener('error', handleWindowError);
    window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    document.removeEventListener('click', handleDocumentClick, true);
    listenersInstalled = false;
  };
}
