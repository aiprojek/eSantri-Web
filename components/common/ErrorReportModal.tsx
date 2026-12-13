import React, { useEffect, useMemo, useState } from 'react';
import {
  formatErrorReportText,
  getRecorderPondokSnapshot,
  subscribeCapturedErrors,
  type BreadcrumbEvent,
  type CapturedAppError,
  type PondokTelemetrySnapshot,
} from '../../services/errorRecorderService';
import { extractPondokTelemetryMeta, submitFeedback } from '../../services/telemetryService';
import type { PondokSettings } from '../../types';

interface ErrorReportModalProps {
  error: CapturedAppError | null;
  onClose: () => void;
  settings?: Partial<PondokSettings> | PondokTelemetrySnapshot | null;
}

const BREADCRUMB_LABELS: Record<BreadcrumbEvent['type'], string> = {
  navigation: 'Navigasi',
  action: 'Aksi',
  lifecycle: 'Sistem',
  network: 'Jaringan',
  console: 'Log',
};

export const ErrorReportModal: React.FC<ErrorReportModalProps> = ({ error, onClose, settings }) => {
  const [userNote, setUserNote] = useState('');
  const [contact, setContact] = useState('');
  const [includeBreadcrumbs, setIncludeBreadcrumbs] = useState(true);
  const [includePondokInfo, setIncludePondokInfo] = useState(true);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [submitState, setSubmitState] = useState<{
    status: 'idle' | 'success' | 'error';
    errorCode?: string;
    message?: string;
  }>({ status: 'idle' });

  useEffect(() => {
    if (!error) return;
    setUserNote('');
    setIncludeBreadcrumbs(true);
    setIncludePondokInfo(true);
    setShowTechnicalDetails(false);
    setIsSending(false);
    setCopied(false);
    setSubmitState({ status: 'idle' });
  }, [error?.id]);

  const effectiveSettings = settings || getRecorderPondokSnapshot();
  const pondokMeta = useMemo(() => extractPondokTelemetryMeta(effectiveSettings), [effectiveSettings]);
  const hasPondokMeta = Boolean(
    pondokMeta.nama_ponpes || pondokMeta.alamat || pondokMeta.website || pondokMeta.kontak
  );

  const reportText = useMemo(() => {
    if (!error) return '';
    return formatErrorReportText(error, {
      userNote,
      includeBreadcrumbs,
    });
  }, [error, userNote, includeBreadcrumbs]);

  if (!error) return null;

  const handleCopy = async () => {
    try {
      const pondokSummary =
        includePondokInfo && hasPondokMeta
          ? `\n\nIdentitas Pondok:\n- Nama: ${pondokMeta.nama_ponpes || '-'}\n- Alamat: ${pondokMeta.alamat || '-'}\n- Website: ${pondokMeta.website || '-'}\n- Kontak: ${pondokMeta.kontak || '-'}`
          : '';
      await navigator.clipboard.writeText(`${reportText}${pondokSummary}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSending || submitState.status === 'success') return;

    setIsSending(true);
    setSubmitState({ status: 'idle' });

    const result = await submitFeedback({
      category: 'Bug',
      subject: `Auto-Report: ${error.name} (${error.page})`,
      message: reportText,
      contact: contact.trim(),
      settings: effectiveSettings,
      includePondokInfo,
    });

    setIsSending(false);
    if (result.ok) {
      setSubmitState({
        status: 'success',
        message: 'Terima kasih! Laporan error telah dikirim untuk bahan perbaikan aplikasi.',
      });
    } else {
      setSubmitState({
        status: 'error',
        errorCode: result.errorCode,
        message: result.errorMessage || 'Gagal mengirim laporan error ke server.',
      });
    }
  };

  const mailtoHref = `mailto:aiprojek01@gmail.com?subject=${encodeURIComponent(
    `[Bug Report eSantri] ${error.name} - ${error.page}`
  )}&body=${encodeURIComponent(reportText)}`;

  return (
    <div
      className="app-overlay fixed inset-0 z-[99998] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="error-report-modal-title"
      data-telemetry-ignore="true"
      onClick={onClose}
    >
      <div
        className="app-modal flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-panel bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-rose-100 bg-rose-50/70 px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-600 shadow-sm">
              <i className="bi bi-bug-fill text-lg"></i>
            </div>
            <div>
              <h3 id="error-report-modal-title" className="text-base font-bold text-slate-900">
                Terjadi Kendala Aplikasi
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Aplikasi merekam rincian error & kejadian sebelumnya. Silakan periksa data di bawah sebelum mengirim laporan untuk perbaikan ke depan.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
            aria-label="Tutup modal laporan error"
          >
            <i className="bi bi-x-lg"></i>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>
                Halaman: <strong className="text-slate-700">{error.page}</strong>
              </span>
              <span>
                Sumber: <strong className="text-slate-700">{error.source}</strong> ·{' '}
                {new Date(error.timestamp).toLocaleTimeString('id-ID')}
              </span>
            </div>
            <div className="mt-1.5 font-mono text-xs font-semibold text-rose-800 break-words">
              {error.name}: {error.message}
            </div>
            {(error.stack || error.componentStack) && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => setShowTechnicalDetails((prev) => !prev)}
                  className="text-xs font-semibold text-rose-700 underline-offset-2 hover:underline"
                >
                  {showTechnicalDetails ? 'Sembunyikan Detail Teknis' : 'Lihat Detail Teknis (Stack Trace)'}
                </button>
                {showTechnicalDetails && (
                  <pre className="mt-2 max-h-36 overflow-auto rounded-lg border border-rose-200 bg-white p-2.5 text-[11px] text-slate-700 whitespace-pre-wrap break-all">
                    {[error.stack, error.componentStack].filter(Boolean).join('\n\n')}
                  </pre>
                )}
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-bold uppercase tracking-wide text-slate-600">
                Kejadian Sebelumnya ({error.breadcrumbs.length})
              </label>
              <span className="text-[11px] text-slate-400">Input formulir & sandi tidak direkam</span>
            </div>
            <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/80 divide-y divide-slate-200/70">
              {error.breadcrumbs.length === 0 ? (
                <div className="p-3 text-xs text-slate-500">Belum ada riwayat kejadian tercatat.</div>
              ) : (
                error.breadcrumbs
                  .slice()
                  .reverse()
                  .map((bc) => (
                    <div key={bc.id} className="flex items-start gap-2.5 px-3 py-2 text-xs">
                      <span className="shrink-0 font-mono text-[11px] text-slate-400">{bc.timeLabel}</span>
                      <span className="shrink-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        {BREADCRUMB_LABELS[bc.type] || bc.type}
                      </span>
                      <span className="text-slate-700 break-words">{bc.summary}</span>
                    </div>
                  ))
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Catatan Tambahan (Opsional)
              </label>
              <textarea
                rows={2}
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                placeholder="Contoh: Error muncul saat saya menekan tombol cetak kartu..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Kontak Balik Opsional (WhatsApp / Email)
              </label>
              <input
                type="text"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="Opsional, jika bersedia dihubungi untuk konfirmasi perbaikan"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700">
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={includeBreadcrumbs}
                onChange={(e) => setIncludeBreadcrumbs(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              <span>Sertakan kronologi kejadian sebelumnya agar akar masalah lebih cepat ditemukan.</span>
            </label>
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={includePondokInfo}
                onChange={(e) => setIncludePondokInfo(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              <span>
                Sertakan profil pondok ({pondokMeta.nama_ponpes || 'belum diisi'}) dalam laporan.
                {includePondokInfo && hasPondokMeta && (
                  <span className="mt-1 block text-[11px] text-slate-500">
                    {[
                      pondokMeta.nama_ponpes && `Pondok: ${pondokMeta.nama_ponpes}`,
                      pondokMeta.alamat && `Alamat: ${pondokMeta.alamat}`,
                      pondokMeta.website && `Web: ${pondokMeta.website}`,
                      pondokMeta.kontak && `Kontak: ${pondokMeta.kontak}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
              </span>
            </label>
          </div>

          {submitState.status === 'success' && (
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
              <i className="bi bi-check-circle-fill mt-0.5 text-sm text-emerald-600"></i>
              <div>{submitState.message}</div>
            </div>
          )}

          {submitState.status === 'error' && (
            <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <div className="flex items-start gap-2">
                <i className="bi bi-exclamation-octagon-fill mt-0.5 text-sm text-rose-600"></i>
                <div>
                  <div className="font-semibold">Pengiriman laporan otomatis gagal</div>
                  <div className="mt-0.5">
                    {submitState.message}{' '}
                    {submitState.errorCode && (
                      <span className="font-mono text-[11px] text-rose-700">({submitState.errorCode})</span>
                    )}
                  </div>
                </div>
              </div>
              <div className="pt-1">
                <a
                  href={mailtoHref}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <i className="bi bi-envelope"></i>
                  Kirim Alternatif via Aplikasi Email
                </a>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <i className={`bi ${copied ? 'bi-check2 text-emerald-600' : 'bi-clipboard'}`}></i>
              {copied ? 'Tersalin!' : 'Salin Detail'}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {submitState.status === 'success' ? 'Tutup' : 'Tutup / Jangan Kirim'}
              </button>
              {submitState.status !== 'success' && (
                <button
                  type="submit"
                  disabled={isSending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSending ? (
                    <>
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent"></span>
                      Mengirim...
                    </>
                  ) : (
                    <>
                      <i className="bi bi-send-fill"></i>
                      Kirim Laporan Error
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

export const GlobalErrorReportViewport: React.FC<{
  settings?: Partial<PondokSettings> | PondokTelemetrySnapshot | null;
}> = ({ settings }) => {
  const [activeError, setActiveError] = useState<CapturedAppError | null>(null);

  useEffect(() => {
    return subscribeCapturedErrors((captured) => {
      setActiveError((prev) => prev || captured);
    });
  }, []);

  return (
    <ErrorReportModal
      error={activeError}
      onClose={() => setActiveError(null)}
      settings={settings}
    />
  );
};
