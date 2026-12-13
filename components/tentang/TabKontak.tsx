import React, { useMemo, useState } from 'react';
import { useAppContext } from '../../AppContext';
import { getBreadcrumbs } from '../../services/errorRecorderService';
import {
  extractPondokTelemetryMeta,
  submitFeedback,
  type FeedbackCategory,
} from '../../services/telemetryService';

export const TabKontak: React.FC = () => {
  const { settings, showToast } = useAppContext();

  const [category, setCategory] = useState<FeedbackCategory>('Bug');
  const [contactInfo, setContactInfo] = useState('');
  const [contactSubject, setContactSubject] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [includePondokInfo, setIncludePondokInfo] = useState(true);
  const [includeActivityTrail, setIncludeActivityTrail] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<{
    type: 'idle' | 'success' | 'error';
    message?: string;
    errorCode?: string;
  }>({ type: 'idle' });

  const pondokMeta = useMemo(() => extractPondokTelemetryMeta(settings), [settings]);
  const recentBreadcrumbs = useMemo(() => getBreadcrumbs(), [category, contactMessage]);

  const mailtoBody = useMemo(() => {
    const pondokLines = includePondokInfo
      ? `\n\nProfil Pondok:\n- Nama: ${pondokMeta.nama_ponpes || '-'}\n- Alamat: ${pondokMeta.alamat || '-'}\n- Web: ${pondokMeta.website || '-'}\n- Kontak: ${pondokMeta.kontak || '-'}`
      : '';
    return `Kategori: ${category}\nKontak Balik: ${contactInfo || '-'}\n\n${contactMessage}${pondokLines}`;
  }, [category, contactInfo, contactMessage, includePondokInfo, pondokMeta]);

  const mailtoLink = `mailto:aiprojek01@gmail.com?subject=${encodeURIComponent(
    `[${category}] ${contactSubject || 'Masukan eSantri Web'}`
  )}&body=${encodeURIComponent(mailtoBody)}`;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedMessage = contactMessage.trim();
    if (!trimmedMessage) {
      setSubmitStatus({
        type: 'error',
        errorCode: 'empty_message',
        message: 'Silakan tulis isi pesan atau laporan terlebih dahulu.',
      });
      return;
    }

    setIsSubmitting(true);
    setSubmitStatus({ type: 'idle' });

    let finalMessage = trimmedMessage;
    if (category === 'Bug' && includeActivityTrail && recentBreadcrumbs.length > 0) {
      const trailLines = recentBreadcrumbs
        .slice(-10)
        .map((bc) => `- [${bc.timeLabel}] (${bc.type}) ${bc.summary}`)
        .join('\n');
      finalMessage = `${trimmedMessage}\n\nAktivitas Terakhir:\n${trailLines}`;
    }

    const result = await submitFeedback({
      category,
      subject: contactSubject.trim() || category,
      message: finalMessage,
      contact: contactInfo.trim(),
      settings,
      includePondokInfo,
    });

    setIsSubmitting(false);

    if (result.ok) {
      setContactSubject('');
      setContactMessage('');
      setSubmitStatus({
        type: 'success',
        message: 'Terima kasih! Pesan/laporan Anda berhasil dikirim ke pengembang.',
      });
      showToast('Pesan berhasil dikirim ke pengembang.', 'success');
    } else {
      setSubmitStatus({
        type: 'error',
        errorCode: result.errorCode,
        message: result.errorMessage || 'Gagal mengirim pesan ke server.',
      });
    }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
      <div className="md:col-span-2">
        <h3 className="text-xl font-bold text-gray-800 mb-2 flex items-center gap-2">
          <i className="bi bi-envelope-paper-fill text-teal-600"></i> Kirim Saran & Laporan Bug
        </h3>
        <p className="text-gray-600 mb-6 text-sm">
          Punya pertanyaan, saran fitur, atau ingin melaporkan kendala aplikasi? Kirim langsung dari formulir ini tanpa perlu akun GitHub atau membuka aplikasi email.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Kategori</label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                  <i className="bi bi-tag-fill"></i>
                </div>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                  className="w-full border border-gray-300 rounded-lg pl-10 pr-3 p-2.5 focus:ring-teal-500 focus:border-teal-500 bg-gray-50 focus:bg-white transition-colors"
                >
                  <option value="Bug">Bug / Kendala Aplikasi</option>
                  <option value="Saran Fitur">Saran Fitur</option>
                  <option value="Pesan">Pesan / Pertanyaan Umum</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Kontak Balik <span className="text-xs font-normal text-gray-400">(Opsional)</span>
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                  <i className="bi bi-person-lines-fill"></i>
                </div>
                <input
                  type="text"
                  value={contactInfo}
                  onChange={(e) => setContactInfo(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg pl-10 p-2.5 focus:ring-teal-500 focus:border-teal-500 bg-gray-50 focus:bg-white transition-colors"
                  placeholder="Email / WhatsApp / Telegram"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Subjek</label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                <i className="bi bi-chat-quote-fill"></i>
              </div>
              <input
                type="text"
                value={contactSubject}
                onChange={(e) => setContactSubject(e.target.value)}
                className="w-full border border-gray-300 rounded-lg pl-10 p-2.5 focus:ring-teal-500 focus:border-teal-500 bg-gray-50 focus:bg-white transition-colors"
                placeholder="Ringkasan topik atau fitur terkait"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Pesan</label>
            <textarea
              rows={5}
              value={contactMessage}
              onChange={(e) => setContactMessage(e.target.value)}
              className="w-full border border-gray-300 rounded-lg p-3 focus:ring-teal-500 focus:border-teal-500 bg-gray-50 focus:bg-white transition-colors resize-y"
              placeholder="Tuliskan detail bug, langkah kejadian, atau saran fitur di sini..."
            ></textarea>
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-xs text-slate-700">
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={includePondokInfo}
                onChange={(e) => setIncludePondokInfo(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              <span>
                Sertakan profil pondok ({pondokMeta.nama_ponpes || 'Nama pondok belum diisi'}) beserta alamat, website, dan kontak pondok.
              </span>
            </label>

            {category === 'Bug' && recentBreadcrumbs.length > 0 && (
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  checked={includeActivityTrail}
                  onChange={(e) => setIncludeActivityTrail(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <span>
                  Lampirkan {Math.min(recentBreadcrumbs.length, 10)} catatan aktivitas terakhir untuk mempermudah penelusuran bug.
                </span>
              </label>
            )}
          </div>

          {submitStatus.type === 'success' && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800">
              <i className="bi bi-check-circle-fill mt-0.5 text-emerald-600"></i>
              <div>{submitStatus.message}</div>
            </div>
          )}

          {submitStatus.type === 'error' && (
            <div className="space-y-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
              <div className="flex items-start gap-2.5">
                <i className="bi bi-exclamation-triangle-fill mt-0.5 text-red-600"></i>
                <div>
                  <div className="font-semibold">Pesan belum dapat dikirim langsung</div>
                  <div className="text-xs mt-0.5">
                    {submitStatus.message}{' '}
                    {submitStatus.errorCode && (
                      <span className="font-mono text-red-700">[{submitStatus.errorCode}]</span>
                    )}
                  </div>
                </div>
              </div>
              <div>
                <a
                  href={mailtoLink}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 transition-colors"
                >
                  <i className="bi bi-envelope-fill"></i>
                  Buka Aplikasi Email (Alternatif)
                </a>
              </div>
            </div>
          )}

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting || !contactMessage.trim()}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 text-white bg-teal-600 rounded-lg hover:bg-teal-700 transition-all shadow-sm hover:shadow-md font-medium w-full sm:w-auto disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"></span>
                  Mengirim...
                </>
              ) : (
                <>
                  <i className="bi bi-send-fill"></i>
                  Kirim Saran & Laporan Bug
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      <div className="md:col-span-1 border-l pl-0 md:pl-8 border-gray-200 mt-6 md:mt-0">
        <h3 className="text-lg font-bold text-gray-800 mb-4">Saluran Lain</h3>
        <div className="space-y-3">
          <a href="https://t.me/aiprojek_community/32" target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 p-3 rounded-lg border border-gray-200 hover:bg-blue-50 hover:border-blue-200 transition-colors group">
            <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center text-blue-500 group-hover:bg-blue-200 group-hover:text-blue-600 transition-colors">
              <i className="bi bi-telegram text-xl"></i>
            </div>
            <div>
              <div className="font-semibold text-gray-800 group-hover:text-blue-700">Telegram</div>
              <div className="text-xs text-gray-500">Gabung Diskusi Komunitas</div>
            </div>
          </a>

          <a href="https://github.com/aiprojek/eSantri-Web/issues" target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 p-3 rounded-lg border border-gray-200 hover:bg-gray-100 hover:border-gray-300 transition-colors group">
            <div className="w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center text-gray-700 group-hover:bg-gray-200 group-hover:text-black transition-colors">
              <i className="bi bi-github text-xl"></i>
            </div>
            <div>
              <div className="font-semibold text-gray-800">GitHub Issues</div>
              <div className="text-xs text-gray-500">Laporkan Bug / Request Fitur</div>
            </div>
          </a>

          <a href="mailto:aiprojek01@gmail.com" className="flex items-center gap-3 p-3 rounded-lg border border-gray-200 hover:bg-red-50 hover:border-red-200 transition-colors group">
            <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center text-red-500 group-hover:bg-red-200 group-hover:text-red-600 transition-colors">
              <i className="bi bi-envelope-fill text-xl"></i>
            </div>
            <div>
              <div className="font-semibold text-gray-800 group-hover:text-red-700">Email Langsung</div>
              <div className="text-xs text-gray-500">aiprojek01@gmail.com</div>
            </div>
          </a>
        </div>

        <div className="mt-8 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
          <h4 className="font-bold text-yellow-800 text-sm mb-1"><i className="bi bi-cup-hot-fill mr-1"></i> Dukung Kami</h4>
          <p className="text-xs text-yellow-700 mb-3">
            Aplikasi ini gratis dan open source. Jika bermanfaat, Anda bisa mentraktir kami kopi.
          </p>
          <a href="https://lynk.id/aiprojek/s/bvBJvdA" target="_blank" rel="noopener noreferrer" className="block w-full py-2 bg-yellow-500 hover:bg-yellow-600 text-white text-center rounded text-sm font-bold transition-colors">
            Traktir Kopi
          </a>
        </div>
      </div>
    </div>
  );
};
