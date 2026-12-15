import React, { useEffect, useRef, useState } from 'react';
import { FEATURE_DATA } from '../../data/features';
import { submitFeedback, type FeedbackCategory } from '../../services/telemetryService';
import {
  HeroWorkspaceMockup,
  PsbShowcaseMockup,
  TahfizhMushafMockup,
} from './LandingUiMockups';

interface LandingPageProps {
  onOpenApp: () => void;
}

const LANDING_METRICS = [
  { value: '22+ Modul', label: 'Operasional pondok terpadu dari santri hingga keuangan' },
  { value: 'Rp 0 / Bulan', label: 'Bebas dipakai selamanya di bawah lisensi GNU GPLv3' },
  { value: 'Offline-First', label: 'Data lokal tetap berjalan cepat tanpa ketergantungan internet' },
  { value: '6 Jalur Cloud', label: 'Real-Time (Firebase, Supabase, D1) & Hub-Spoke (R2, Dropbox, WebDAV)' },
];

const LANDING_CAPABILITY_PILLARS = [
  {
    index: '01.',
    title: 'Client-First dengan Cadangan Mandiri',
    desc: 'Database operasional tersimpan langsung di perangkat pengelola pondok. Ekspor cadangan JSON terenkripsi maupun Excel dapat dilakukan kapan saja tanpa penguncian vendor.',
  },
  {
    index: '02.',
    title: 'Sinkronisasi Multi-User Fleksibel',
    desc: 'Tim sekretariat, bendahara, dan pengasuh dapat bekerja serentak menggunakan mode real-time (Firebase, Supabase, Cloudflare D1) atau skema hub-and-spoke via Cloudflare R2, Dropbox, dan WebDAV.',
  },
  {
    index: '03.',
    title: 'Portal Wali & Pendaftaran Online (PSB)',
    desc: 'Bagikan tautan formulir PSB kustom dan pantauan wali santri langsung dari sistem tanpa perlu menyewa server hosting tambahan.',
  },
];

const LANDING_SERVICES = [
  {
    title: 'Installer Desktop Native',
    price: 'Rp 150rb',
    unit: 'donasi',
    summary: 'Paket instalasi siap pakai untuk Windows, Linux, dan macOS dengan ikon desktop terisolasi dari browser.',
    points: ['Tanpa setup Node.js atau terminal', 'Shortcut langsung di Desktop / Start Menu', 'Termasuk pembaruan versi aplikasi'],
    waText: 'Halo Admin, saya ingin donasi untuk mendapatkan file Installer Desktop (Windows/Linux/Mac).',
    cta: 'Pesan Installer',
    featured: false,
  },
  {
    title: 'eSantri Cloud (Managed)',
    price: 'Rp 750rb',
    unit: 'per tahun',
    summary: 'Penyiapan aplikasi online siap pakai dengan domain pesantren dan pendampingan koneksi cloud storage.',
    points: ['Domain resmi nama-pesantren.my.id', 'Bantuan setup sinkronisasi multi-user', 'Prioritas konsultasi teknis via WhatsApp'],
    waText: 'Halo Admin, saya tertarik dengan paket eSantri Cloud.',
    cta: 'Konsultasi Cloud',
    featured: true,
  },
  {
    title: 'Jasa Setup & Migrasi Data',
    price: 'Rp 350rb',
    unit: 'sekali bayar',
    summary: 'Pendampingan jarak jauh untuk instalasi awal, impor data santri dari Excel lama, dan pengaturan kop surat.',
    points: ['Impor massal data santri & tagihan', 'Penyesuaian logo serta kop dokumen', 'Sesi pelatihan operator via Video Call'],
    waText: 'Halo Admin, saya butuh bantuan Setup dan Migrasi Data.',
    cta: 'Jadwalkan Setup',
    featured: false,
  },
  {
    title: 'Custom & White Label',
    price: 'Negosiasi',
    unit: 'sesuai kebutuhan',
    summary: 'Penyesuaian desain rapor, format kartu santri, tata letak surat khusus, atau penghapusan credit title.',
    points: ['Identitas visual penuh milik pesantren', 'Penyesuaian format laporan lembaga', 'Pelatihan khusus tim pengelola'],
    waText: 'Halo Admin, saya ingin konsultasi custom branding eSantri.',
    cta: 'Diskusi Kebutuhan',
    featured: false,
  },
];

const LANDING_FAQS = [
  {
    q: 'Apakah eSantri Web benar-benar gratis digunakan oleh pondok pesantren?',
    a: 'Ya. Seluruh fitur utama eSantri Web dapat digunakan secara gratis tanpa batas jumlah santri dan tanpa biaya langganan bulanan, dirilis secara terbuka di bawah lisensi GNU GPL v3.0.',
  },
  {
    q: 'Apakah aplikasi tetap bisa dipakai jika koneksi internet di pondok tidak stabil?',
    a: 'Bisa. eSantri Web dirancang offline-first menggunakan penyimpanan lokal peramban (IndexedDB). Pengurus tetap bisa menginput absensi, pembayaran SPP, atau tahfizh saat offline, lalu menyinkronkan ke cloud ketika internet kembali terhubung.',
  },
  {
    q: 'Bagaimana jika data ingin diakses bersama oleh bendahara, bagian akademik, dan panitia PSB?',
    a: 'Anda dapat mengaktifkan Mode Multi-User di menu Pengaturan dan memilih jalur sinkronisasi sesuai kesiapan tim—mulai dari sinkron real-time (Firebase, Supabase, Cloudflare D1) hingga pertukaran data terpusat via Cloudflare R2, Dropbox, atau WebDAV.',
  },
  {
    q: 'Apakah data santri aman dan bisa dipindahkan ke komputer lain?',
    a: 'Data tersimpan langsung di perangkat Anda atau di akun penyimpanan cloud milik pesantren sendiri. Tersedia fitur Backup & Restore file terenkripsi maupun ekspor Excel/PDF kapan saja.',
  },
  {
    q: 'Apakah tersedia layanan bantuan instalasi atau penyesuaian format rapor/surat?',
    a: 'Tersedia layanan pendampingan opsional bagi pesantren yang membutuhkan installer desktop siap klik, domain siap pakai, migrasi Excel awal, atau custom format dokumen tanpa mengurangi fitur versi gratis.',
  },
];

const WHATSAPP_ADMIN_BASE = 'https://wa.me/6281225879494';

export const LandingPage: React.FC<LandingPageProps> = ({ onOpenApp }) => {
  const [activeCategoryId, setActiveCategoryId] = useState<string>(FEATURE_DATA[0]?.id || 'akademik');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [waPopupOpen, setWaPopupOpen] = useState(false);
  const [waBubbleDismissed, setWaBubbleDismissed] = useState(false);
  const [waHasInteracted, setWaHasInteracted] = useState(false);
  const [waReplyText, setWaReplyText] = useState('');
  const [waReplyError, setWaReplyError] = useState('');
  const waReplyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Inquiry form state
  const [pondokName, setPondokName] = useState('');
  const [contactValue, setContactValue] = useState('');
  const [topic, setTopic] = useState<'Pesan' | 'Saran Fitur' | 'Bug'>('Pesan');
  const [messageBody, setMessageBody] = useState('');
  const [formStatus, setFormStatus] = useState<{ type: 'idle' | 'error' | 'success'; text: string }>({
    type: 'idle',
    text: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'eSantri Web — Sistem Manajemen Pondok Pesantren Modern, Gratis & Open Source';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      setShowBackToTop(window.scrollY > 320);
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    if (waPopupOpen) {
      const timer = window.setTimeout(() => {
        waReplyInputRef.current?.focus();
      }, 80);
      return () => window.clearTimeout(timer);
    }
  }, [waPopupOpen]);

  const activeCategoryIndex = Math.max(
    0,
    FEATURE_DATA.findIndex((cat) => cat.id === activeCategoryId)
  );
  const activeCategory = FEATURE_DATA[activeCategoryIndex] || FEATURE_DATA[0];

  const handleSelectCategory = (categoryId: string) => {
    setActiveCategoryId(categoryId);
    const container = tabListRef.current;
    const button = tabButtonRefs.current[categoryId];
    if (!container || !button) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const targetLeft =
      button.offsetLeft - container.clientWidth / 2 + button.clientWidth / 2;

    if (typeof container.scrollTo === 'function') {
      container.scrollTo({
        left: Math.max(0, targetLeft),
        behavior: prefersReduced ? 'auto' : 'smooth',
      });
    }
  };

  const handleNavOpenApp = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    setMobileMenuOpen(false);
    onOpenApp();
  };

  const handleBackToTop = () => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReduced ? 'auto' : 'smooth',
    });
    if (window.location.hash && window.history?.replaceState) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  const handleToggleWaPopup = () => {
    setWaHasInteracted(true);
    setWaReplyError('');
    setWaPopupOpen((prev) => !prev);
  };

  const handleOpenWaPopupFromBubble = () => {
    setWaHasInteracted(true);
    setWaReplyError('');
    setWaPopupOpen(true);
  };

  const waPopupRedirectUrl = `${WHATSAPP_ADMIN_BASE}?text=${encodeURIComponent(
    `Assalamu'alaikum Admin eSantri Web,\n\n${waReplyText.trim()}`
  )}`;

  const handleSendWaReplyClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!waReplyText.trim()) {
      e.preventDefault();
      setWaReplyError('Tuliskan jawaban atau pertanyaan Anda terlebih dahulu sebelum mengirim ke WhatsApp.');
      waReplyInputRef.current?.focus();
      return;
    }
    setWaReplyError('');
    window.setTimeout(() => {
      setWaReplyText('');
      setWaPopupOpen(false);
    }, 150);
  };

  const handleSmoothScroll = (e: React.MouseEvent<HTMLAnchorElement>, targetId: string) => {
    e.preventDefault();
    setMobileMenuOpen(false);
    const targetEl = document.getElementById(targetId);
    if (!targetEl) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    targetEl.scrollIntoView({
      behavior: prefersReduced ? 'auto' : 'smooth',
      block: 'start',
    });
    if (window.history?.replaceState) {
      window.history.replaceState(null, '', `#${targetId}`);
    }
  };

  const handleInquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = pondokName.trim();
    const cleanContact = contactValue.trim();
    const cleanMessage = messageBody.trim();

    if (!cleanName) {
      setFormStatus({ type: 'error', text: 'Mohon isi nama Anda atau nama pondok pesantren.' });
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const phoneDigits = cleanContact.replace(/[^0-9]/g, '');
    if (!cleanContact || (!emailRegex.test(cleanContact) && phoneDigits.length < 9)) {
      setFormStatus({
        type: 'error',
        text: 'Masukkan alamat email yang valid atau nomor WhatsApp minimal 9 digit.',
      });
      return;
    }

    if (cleanMessage.length < 10) {
      setFormStatus({
        type: 'error',
        text: 'Tuliskan pesan atau pertanyaan minimal 10 karakter agar tim kami dapat merespons dengan tepat.',
      });
      return;
    }

    setIsSubmitting(true);
    setFormStatus({ type: 'idle', text: '' });

    const feedbackCategory: FeedbackCategory = topic;
    const composedSubject = `[Landing] ${cleanName}`;
    const composedMessage = `Asal Pesantren / Pengirim: ${cleanName}\nKontak: ${cleanContact}\n\n${cleanMessage}`;

    const result = await submitFeedback({
      category: feedbackCategory,
      subject: composedSubject,
      message: composedMessage,
      contact: cleanContact,
      settings: null,
      includePondokInfo: false,
    });

    setIsSubmitting(false);

    if (result.ok) {
      setPondokName('');
      setContactValue('');
      setMessageBody('');
      setFormStatus({
        type: 'success',
        text: 'Pesan Anda telah terkirim ke tim pengembang eSantri Web. Kami akan menghubungi Anda melalui kontak yang dicantumkan.',
      });
    } else {
      setFormStatus({
        type: 'error',
        text:
          result.errorMessage ||
          'Pengiriman otomatis sedang tidak terjangkau. Anda dapat langsung menghubungi kami melalui WhatsApp atau email di samping.',
      });
    }
  };

  const whatsappDirectInquiryUrl = `${WHATSAPP_ADMIN_BASE}?text=${encodeURIComponent(
    `Assalamu'alaikum Admin eSantri Web, saya ${pondokName.trim() || 'pengelola pesantren'} ingin berkonsultasi mengenai eSantri Web.${
      messageBody.trim() ? `\n\nCatatan: ${messageBody.trim()}` : ''
    }`
  )}`;

  return (
    <div
      className="min-h-screen bg-[#f8fafc] text-slate-900 selection:bg-teal-700/15 selection:text-slate-900"
      style={{ fontFamily: "'DM Sans', 'IBM Plex Sans', 'Segoe UI', sans-serif" }}
    >
      {/* 1. TOP BAR CONTRACT: 3 Zones separated by gap-8 */}
      <header className="sticky top-0 z-40 border-b border-slate-200/90 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          {/* Zone 1: Brand Wordmark (single clean element) */}
          <a
            href="/landing"
            className="whitespace-nowrap shrink-0 text-lg font-bold tracking-tight text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
            style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif" }}
          >
            eSantri Web
          </a>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600" aria-label="Navigasi Utama">
            <a
              href="#fitur"
              onClick={(e) => handleSmoothScroll(e, 'fitur')}
              className="whitespace-nowrap shrink-0 py-1 underline-offset-4 transition-colors duration-150 hover:text-slate-950 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
            >
              Fitur
            </a>
            <a
              href="#arsitektur"
              onClick={(e) => handleSmoothScroll(e, 'arsitektur')}
              className="whitespace-nowrap shrink-0 py-1 underline-offset-4 transition-colors duration-150 hover:text-slate-950 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
            >
              Arsitektur
            </a>
            <a
              href="#layanan"
              onClick={(e) => handleSmoothScroll(e, 'layanan')}
              className="whitespace-nowrap shrink-0 py-1 underline-offset-4 transition-colors duration-150 hover:text-slate-950 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
            >
              Layanan
            </a>
            <a
              href="#faq"
              onClick={(e) => handleSmoothScroll(e, 'faq')}
              className="whitespace-nowrap shrink-0 py-1 underline-offset-4 transition-colors duration-150 hover:text-slate-950 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
            >
              FAQ
            </a>
            <a
              href="#kontak"
              onClick={(e) => handleSmoothScroll(e, 'kontak')}
              className="whitespace-nowrap shrink-0 py-1 underline-offset-4 transition-colors duration-150 hover:text-slate-950 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
            >
              Kontak
            </a>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center gap-3 shrink-0">
            <a
              href="/"
              onClick={handleNavOpenApp}
              className="inline-flex min-h-[40px] items-center justify-center whitespace-nowrap shrink-0 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2"
            >
              Buka Aplikasi
            </a>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
              aria-label={mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
              aria-expanded={mobileMenuOpen}
            >
              <i className={`bi ${mobileMenuOpen ? 'bi-x-lg' : 'bi-list'} text-lg`} aria-hidden="true"></i>
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-3 md:hidden">
            <nav className="flex flex-col gap-1 text-sm font-medium text-slate-700" aria-label="Navigasi Mobile">
              {[
                { id: 'fitur', label: 'Fitur' },
                { id: 'arsitektur', label: 'Arsitektur' },
                { id: 'layanan', label: 'Layanan' },
                { id: 'faq', label: 'FAQ' },
                { id: 'kontak', label: 'Kontak' },
              ].map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  onClick={(e) => handleSmoothScroll(e, item.id)}
                  className="flex min-h-[44px] items-center rounded-lg px-3 transition-colors hover:bg-slate-100 hover:text-slate-950"
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </div>
        )}
      </header>

      <main>
        {/* 2. HERO SECTION (Proposition + Single Dominant 16:9 Visual) */}
        <section className="border-b border-slate-200 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
            <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-10">
              {/* Hero Left Copy */}
              <div className="flex flex-col justify-center lg:col-span-5">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-slate-500">
                  <span>Gratis & Open Source</span>
                  <span aria-hidden="true">·</span>
                  <span>Lisensi GNU GPLv3</span>
                  <span aria-hidden="true">·</span>
                  <span>Offline-First & Cloud Sync</span>
                </div>

                <h1
                  className="mt-4 max-w-2xl font-bold tracking-tight text-slate-950"
                  style={{
                    fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif",
                    fontSize: 'clamp(2.1rem, 3.4vw, 3.1rem)',
                    lineHeight: 1.12,
                    textWrap: 'balance',
                  }}
                >
                  Sistem Manajemen Pondok Pesantren yang Cepat, Mandiri, dan Terpadu.
                </h1>

                <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg">
                  Kelola database santri, mutaba&apos;ah tahfizh, absensi harian, rapor digital, keuangan SPP, asrama, koperasi, hingga pendaftaran santri baru (PSB) langsung dari peramban tanpa biaya langganan server wajib.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <a
                    href="/"
                    onClick={handleNavOpenApp}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-teal-700 px-6 py-3 text-sm font-semibold text-white transition-colors duration-150 hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2"
                  >
                    <span>Buka Aplikasi Sekarang</span>
                    <i className="bi bi-arrow-right" aria-hidden="true"></i>
                  </a>
                  <a
                    href="#fitur"
                    onClick={(e) => handleSmoothScroll(e, 'fitur')}
                    className="inline-flex min-h-[48px] items-center justify-center whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 transition-colors duration-150 hover:border-slate-400 hover:bg-slate-50 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
                  >
                    Jelajahi Modul Operasional
                  </a>
                </div>
              </div>

              {/* Hero Right Interactive App UI Mockup */}
              <div className="lg:col-span-7">
                <HeroWorkspaceMockup />
              </div>
            </div>

            {/* Full-Width 4-Column Proof Strip */}
            <div className="mt-14 grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-2 lg:grid-cols-4">
              {LANDING_METRICS.map((metric) => (
                <div key={metric.value} className="bg-slate-50/90 p-6">
                  <div
                    className="text-2xl font-bold tracking-tight text-slate-950 tabular-nums"
                    style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif" }}
                  >
                    {metric.value}
                  </div>
                  <p className="mt-1.5 text-sm leading-snug text-slate-600">{metric.label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 3. MECHANISM / CAPABILITIES (#fitur): Asymmetric Showcase + Interactive Module Explorer */}
        <section id="fitur" className="scroll-mt-20 mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold tracking-wide text-teal-800">Kapabilitas Operasional</p>
            <h2
              className="mt-2 text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl"
              style={{
                fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif",
                textWrap: 'balance',
              }}
            >
              Satu Lingkungan Kerja untuk Seluruh Divisi Pondok
            </h2>
            <p className="mt-4 text-base leading-relaxed text-slate-600">
              Dirancang mengikuti alur kerja harian pengurus pesantren di Indonesia—mulai dari penerimaan santri baru, kegiatan belajar di kelas, hingga pembukuan kas lembaga.
            </p>
          </div>

          {/* Asymmetric 2-Column Showcase (7 + 5) */}
          <div className="mt-12 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-stretch">
            <article className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-7">
              <div className="border-b border-slate-200 bg-[#eef8f6] p-3 sm:p-4">
                <PsbShowcaseMockup />
              </div>
              <div className="flex flex-1 flex-col justify-between p-6 sm:p-8">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>PSB &amp; Administrasi</span>
                    <span aria-hidden="true">·</span>
                    <span>Integrasi Google Sheet &amp; WhatsApp</span>
                  </div>
                  <h3
                    className="mt-2.5 text-xl font-bold tracking-tight text-slate-950"
                    style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif" }}
                  >
                    Penerimaan Santri Baru Online hingga Migrasi Otomatis ke Data Induk
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-slate-600">
                    Susun formulir pendaftaran kustom per jenjang, verifikasi berkas fisik maupun unggahan cloud, cetak kartu peserta ujian, terbitkan surat pengumuman kelulusan PDF, dan migrasikan santri yang diterima langsung ke buku induk tanpa input ulang.
                  </p>
                </div>
                <div className="mt-6 border-t border-slate-100 pt-4 text-xs font-medium text-slate-600">
                  Mencakup pembuat formulir HTML mandiri, nomor registrasi otomatis, dan rekap keuangan daftar ulang.
                </div>
              </div>
            </article>

            <article className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-5">
              <div className="border-b border-slate-200 bg-[#eef8f6] p-3 sm:p-4">
                <TahfizhMushafMockup />
              </div>
              <div className="flex flex-1 flex-col justify-between p-6 sm:p-8">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>Pendidikan &amp; Tahfizh</span>
                    <span aria-hidden="true">·</span>
                    <span>Multi-Jenjang &amp; Rombel</span>
                  </div>
                  <h3
                    className="mt-2.5 text-xl font-bold tracking-tight text-slate-950"
                    style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif" }}
                  >
                    Pantauan Hafalan Santri &amp; Rapor Digital Desentralisasi
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-slate-600">
                    Catat setoran ziyadah dan muroja&apos;ah per santri, susun jadwal pelajaran anti-bentrok guru, serta kirim formulir nilai HTML ke pengampu untuk digabungkan menjadi rapor resmi pondok.
                  </p>
                </div>
                <div className="mt-6 border-t border-slate-100 pt-4 text-xs font-medium text-slate-600">
                  Lengkap dengan perpustakaan, kalender hijriah/nasional, dan cetak sertifikat massal.
                </div>
              </div>
            </article>
          </div>

          {/* Interactive Module Explorer backed by FEATURE_DATA */}
          <div className="mt-12 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h3
                  className="text-xl font-bold tracking-tight text-slate-950"
                  style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif" }}
                >
                  Jelajahi Modul Lengkap eSantri Web
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Pilih bidang operasional untuk meninjau kemampuan masing-masing modul.
                </p>
              </div>

              <div className="relative min-w-0 max-w-full lg:shrink-0">
                <div
                  ref={tabListRef}
                  className="no-scrollbar flex w-full max-w-full flex-nowrap items-center gap-1 overflow-x-auto scroll-smooth snap-x snap-mandatory rounded-lg bg-slate-100 p-1 lg:w-auto lg:overflow-visible"
                  role="tablist"
                  aria-label="Kategori Modul eSantri Web"
                >
                  {FEATURE_DATA.map((cat) => {
                    const isActive = cat.id === activeCategory.id;
                    return (
                      <button
                        key={cat.id}
                        ref={(el) => {
                          tabButtonRefs.current[cat.id] = el;
                        }}
                        id={`module-tab-${cat.id}`}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-controls={`module-panel-${cat.id}`}
                        onClick={() => handleSelectCategory(cat.id)}
                        className={`snap-start min-h-[40px] whitespace-nowrap shrink-0 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${
                          isActive
                            ? 'bg-white text-slate-950 shadow-sm'
                            : 'text-slate-600 hover:text-slate-950'
                        }`}
                      >
                        {cat.title}
                      </button>
                    );
                  })}
                </div>
                <div
                  className="pointer-events-none absolute inset-y-1 right-1 w-6 rounded-r-md bg-gradient-to-l from-slate-100/90 to-transparent md:hidden"
                  aria-hidden="true"
                />
              </div>
            </div>

            <div
              id={`module-panel-${activeCategory.id}`}
              role="tabpanel"
              aria-labelledby={`module-tab-${activeCategory.id}`}
              className="mt-6 grid grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-2 lg:grid-cols-3"
            >
              {activeCategory.items.map((item, idx) => (
                <div key={item.title} className="border-b border-slate-100 pb-5 last:border-b-0 md:border-b-0 md:pb-0">
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-xs font-semibold text-teal-800 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}.
                    </span>
                    <h4 className="text-sm font-semibold text-slate-950">{item.title}</h4>
                  </div>
                  <p className="mt-1.5 pl-7 text-sm leading-relaxed text-slate-600">{item.desc}</p>
                </div>
              ))}
            </div>

            <div className="mt-6 flex items-center justify-between gap-3 border-t border-slate-100 pt-4 md:hidden">
              <button
                type="button"
                disabled={activeCategoryIndex === 0}
                onClick={() => {
                  const prevCategory = FEATURE_DATA[activeCategoryIndex - 1];
                  if (prevCategory) handleSelectCategory(prevCategory.id);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
              >
                <i className="bi bi-chevron-left" aria-hidden="true"></i>
                <span>Sebelumnya</span>
              </button>

              <span className="text-xs font-medium text-slate-500 tabular-nums">
                {activeCategoryIndex + 1} / {FEATURE_DATA.length}
              </span>

              <button
                type="button"
                disabled={activeCategoryIndex >= FEATURE_DATA.length - 1}
                onClick={() => {
                  const nextCategory = FEATURE_DATA[activeCategoryIndex + 1];
                  if (nextCategory) handleSelectCategory(nextCategory.id);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
              >
                <span>Berikutnya</span>
                <i className="bi bi-chevron-right" aria-hidden="true"></i>
              </button>
            </div>
          </div>
        </section>

        {/* 4. ARCHITECTURE & PROOF (#arsitektur) */}
        <section id="arsitektur" className="scroll-mt-20 border-y border-slate-200 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <p className="text-xs font-semibold tracking-wide text-teal-800">Arsitektur &amp; Kontrol Data</p>
                <h2
                  className="mt-2 text-3xl font-bold tracking-tight text-slate-950"
                  style={{
                    fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif",
                    textWrap: 'balance',
                  }}
                >
                  Data Pesantren Tetap di Tangan Pengurus
                </h2>
                <p className="mt-4 text-base leading-relaxed text-slate-600">
                  Berbeda dari aplikasi cloud tertutup yang memaksa langganan bulanan agar data tetap bisa dibuka, eSantri Web menempatkan perangkat pesantren sebagai pemilik utama data.
                </p>

                <div className="mt-8 space-y-3 border-t border-slate-200 pt-6 text-sm text-slate-700">
                  <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
                    <span className="font-medium text-slate-900">Penyimpanan Inti</span>
                    <span className="text-right text-slate-600">IndexedDB Lokal (Offline-First)</span>
                  </div>
                  <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
                    <span className="font-medium text-slate-900">Sinkron Real-Time</span>
                    <span className="text-right text-slate-600">Firebase · Supabase · Cloudflare D1</span>
                  </div>
                  <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
                    <span className="font-medium text-slate-900">Sinkron Hub-Spoke</span>
                    <span className="text-right text-slate-600">Cloudflare R2 · Dropbox · WebDAV</span>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <span className="font-medium text-slate-900">Format Portabilitas</span>
                    <span className="text-right text-slate-600">Backup Terenkripsi · Excel · PDF</span>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7">
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/60">
                  {LANDING_CAPABILITY_PILLARS.map((pillar) => (
                    <div key={pillar.index} className="p-6 sm:p-8">
                      <div className="flex items-baseline gap-3">
                        <span className="text-sm font-bold text-teal-800 tabular-nums">{pillar.index}</span>
                        <h3
                          className="text-lg font-bold tracking-tight text-slate-950"
                          style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif" }}
                        >
                          {pillar.title}
                        </h3>
                      </div>
                      <p className="mt-2.5 pl-8 text-sm leading-relaxed text-slate-600">{pillar.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 5. OPTIONAL SERVICES (#layanan) */}
        <section id="layanan" className="scroll-mt-20 mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold tracking-wide text-teal-800">Layanan Pendampingan Opsional</p>
              <h2
                className="mt-2 text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl"
                style={{
                  fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif",
                  textWrap: 'balance',
                }}
              >
                Gratis Dipakai Mandiri, Tersedia Bantuan Saat Dibutuhkan
              </h2>
            </div>
            <p className="max-w-md text-sm leading-relaxed text-slate-600">
              Aplikasi utama 100% gratis tanpa batasan fitur. Paket berikut bersifat opsional bagi pondok yang membutuhkan installer desktop, hosting domain resmi, atau jasa migrasi awal.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2">
            {LANDING_SERVICES.map((srv) => (
              <div
                key={srv.title}
                className={`flex flex-col justify-between rounded-xl border bg-white p-6 sm:p-8 ${
                  srv.featured ? 'border-teal-700' : 'border-slate-200'
                }`}
              >
                <div>
                  <div className="flex items-baseline justify-between gap-4">
                    <h3
                      className="text-lg font-bold text-slate-950"
                      style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif" }}
                    >
                      {srv.title}
                    </h3>
                    {srv.featured && (
                      <span className="text-xs font-semibold text-teal-800">Direkomendasikan</span>
                    )}
                  </div>

                  <div className="mt-3 flex items-baseline gap-1.5">
                    <span
                      className="text-2xl font-bold tracking-tight text-slate-950 tabular-nums"
                      style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif" }}
                    >
                      {srv.price}
                    </span>
                    <span className="text-xs text-slate-500">/ {srv.unit}</span>
                  </div>

                  <p className="mt-3 text-sm leading-relaxed text-slate-600">{srv.summary}</p>

                  <ul className="mt-5 space-y-2 border-t border-slate-100 pt-5 text-sm text-slate-700">
                    {srv.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-2">
                        <span className="text-slate-400" aria-hidden="true">—</span>
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-7 pt-2">
                  <a
                    href={`${WHATSAPP_ADMIN_BASE}?text=${encodeURIComponent(srv.waText)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${
                      srv.featured
                        ? 'bg-teal-700 text-white hover:bg-teal-800'
                        : 'border border-slate-300 bg-white text-slate-800 hover:border-slate-400 hover:bg-slate-50'
                    }`}
                  >
                    <i className="bi bi-whatsapp" aria-hidden="true"></i>
                    <span>{srv.cta}</span>
                  </a>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 6. FAQ & INTERACTIVE CONTACT (#faq & #kontak) */}
        <section id="faq" className="scroll-mt-20 border-t border-slate-200 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
            <div className="grid grid-cols-1 gap-14 lg:grid-cols-12">
              {/* FAQ Column */}
              <div className="lg:col-span-6">
                <p className="text-xs font-semibold tracking-wide text-teal-800">Pertanyaan Umum</p>
                <h2
                  className="mt-2 text-3xl font-bold tracking-tight text-slate-950"
                  style={{
                    fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif",
                    textWrap: 'balance',
                  }}
                >
                  Hal yang Sering Ditanyakan Pengelola Pondok
                </h2>

                <div className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
                  {LANDING_FAQS.map((faq, idx) => {
                    const isOpen = openFaqIdx === idx;
                    return (
                      <div key={faq.q} className="py-4">
                        <button
                          type="button"
                          onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                          className="flex min-h-[44px] w-full items-center justify-between gap-4 text-left text-sm font-semibold text-slate-950 transition-colors hover:text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 sm:text-base"
                          aria-expanded={isOpen}
                        >
                          <span>{faq.q}</span>
                          <i
                            className={`bi ${isOpen ? 'bi-dash-lg' : 'bi-plus-lg'} shrink-0 text-slate-500`}
                            aria-hidden="true"
                          ></i>
                        </button>
                        {isOpen && (
                          <p className="mt-2.5 pr-6 text-sm leading-relaxed text-slate-600">{faq.a}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Inquiry Form Column */}
              <div id="kontak" className="scroll-mt-20 lg:col-span-6">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-6 sm:p-8">
                  <p className="text-xs font-semibold tracking-wide text-teal-800">Hubungi Tim Pengembang</p>
                  <h2
                    className="mt-2 text-2xl font-bold tracking-tight text-slate-950"
                    style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif" }}
                  >
                    Konsultasi Penerapan di Pesantren Anda
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    Kirim pertanyaan terkait alur kerja pondok, migrasi data santri, atau setup sinkronisasi tim.
                  </p>

                  <form onSubmit={handleInquirySubmit} className="mt-6 space-y-4" noValidate>
                    <div>
                      <label htmlFor="landing-pondok" className="block text-xs font-semibold text-slate-700">
                        Nama Pengirim / Nama Pondok Pesantren
                      </label>
                      <input
                        id="landing-pondok"
                        type="text"
                        value={pondokName}
                        onChange={(e) => setPondokName(e.target.value)}
                        placeholder="Misal: Ustadz Ahmad — PP Al-Hikmah"
                        className="mt-1.5 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="landing-contact" className="block text-xs font-semibold text-slate-700">
                          Email atau Nomor WhatsApp
                        </label>
                        <input
                          id="landing-contact"
                          type="text"
                          value={contactValue}
                          onChange={(e) => setContactValue(e.target.value)}
                          placeholder="0812xxxx / email@ponpes.id"
                          className="mt-1.5 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                        />
                      </div>

                      <div>
                        <label htmlFor="landing-topic" className="block text-xs font-semibold text-slate-700">
                          Topik Kebutuhan
                        </label>
                        <select
                          id="landing-topic"
                          value={topic}
                          onChange={(e) => setTopic(e.target.value as 'Pesan' | 'Saran Fitur' | 'Bug')}
                          className="mt-1.5 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                        >
                          <option value="Pesan">Konsultasi Implementasi &amp; Layanan</option>
                          <option value="Saran Fitur">Permintaan Fitur Khusus</option>
                          <option value="Bug">Laporan Kendala Teknis</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="landing-message" className="block text-xs font-semibold text-slate-700">
                        Pesan / Kebutuhan Pondok
                      </label>
                      <textarea
                        id="landing-message"
                        rows={4}
                        value={messageBody}
                        onChange={(e) => setMessageBody(e.target.value)}
                        placeholder="Jelaskan jumlah santri perkiraan, modul prioritas, atau kendala yang ingin didiskusikan..."
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white p-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                      ></textarea>
                    </div>

                    {formStatus.type !== 'idle' && (
                      <div
                        role={formStatus.type === 'error' ? 'alert' : 'status'}
                        className={`rounded-lg border px-4 py-3 text-sm ${
                          formStatus.type === 'success'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            : 'border-rose-300 bg-rose-50 text-rose-900'
                        }`}
                      >
                        <div className="font-semibold">
                          {formStatus.type === 'success' ? 'Pesan Terkirim' : 'Periksa Kembali Isian'}
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed">{formStatus.text}</p>
                      </div>
                    )}

                    <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">
                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
                      >
                        {isSubmitting ? 'Mengirim Pesan...' : 'Kirim Pesan'}
                      </button>

                      <a
                        href={whatsappDirectInquiryUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
                      >
                        <i className="bi bi-whatsapp text-teal-700" aria-hidden="true"></i>
                        <span>Chat WhatsApp Langsung</span>
                      </a>
                    </div>
                  </form>

                  <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-200 pt-5 text-xs text-slate-600">
                    <a
                      href="https://github.com/aiprojek/eSantri-Web"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium hover:text-slate-950 hover:underline"
                    >
                      <i className="bi bi-github" aria-hidden="true"></i>
                      <span>GitHub</span>
                    </a>
                    <a
                      href="https://t.me/aiprojek_community/32"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium hover:text-slate-950 hover:underline"
                    >
                      <i className="bi bi-telegram" aria-hidden="true"></i>
                      <span>Komunitas Telegram</span>
                    </a>
                    <a
                      href="mailto:aiprojek01@gmail.com"
                      className="inline-flex items-center gap-1.5 font-medium hover:text-slate-950 hover:underline"
                    >
                      <i className="bi bi-envelope" aria-hidden="true"></i>
                      <span>aiprojek01@gmail.com</span>
                    </a>
                    <a
                      href="https://lynk.id/aiprojek/s/bvBJvdA"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium hover:text-slate-950 hover:underline"
                    >
                      <i className="bi bi-cup-hot" aria-hidden="true"></i>
                      <span>Dukung Proyek</span>
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* 7. QUIET FOOTER */}
      <footer className="border-t border-slate-200 bg-[#f8fafc]">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
          <div>
            <div
              className="text-base font-bold text-slate-950"
              style={{ fontFamily: "'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif" }}
            >
              eSantri Web
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Dikembangkan oleh{' '}
              <a
                href="https://aiprojek01.my.id"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-teal-800 hover:underline"
              >
                AI Projek
              </a>{' '}
              · Lisensi{' '}
              <a
                href="https://www.gnu.org/licenses/gpl-3.0.html"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-teal-800 hover:underline"
              >
                GNU GPL v3.0
              </a>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-slate-600">
            <a href="#fitur" onClick={(e) => handleSmoothScroll(e, 'fitur')} className="hover:text-slate-950 hover:underline">
              Fitur
            </a>
            <a href="#arsitektur" onClick={(e) => handleSmoothScroll(e, 'arsitektur')} className="hover:text-slate-950 hover:underline">
              Arsitektur
            </a>
            <a href="#layanan" onClick={(e) => handleSmoothScroll(e, 'layanan')} className="hover:text-slate-950 hover:underline">
              Layanan
            </a>
            <a href="#faq" onClick={(e) => handleSmoothScroll(e, 'faq')} className="hover:text-slate-950 hover:underline">
              FAQ
            </a>
            <a href="/" onClick={handleNavOpenApp} className="font-semibold text-teal-800 hover:underline">
              Masuk ke Aplikasi
            </a>
          </div>
        </div>
      </footer>
      {/* 8. FLOATING ACTION BUTTONS: BACK TO TOP & ANIMATED WHATSAPP ADMIN POPUP */}
      <div className="fixed bottom-5 right-5 z-50 flex flex-col items-end gap-3 sm:bottom-6 sm:right-6">
        {/* Pop-up Pesan Admin */}
        {waPopupOpen && (
          <div
            role="dialog"
            aria-label="Balas pesan Admin eSantri Web"
            className="flex max-h-[calc(100dvh-7.5rem)] w-[calc(100vw-2.5rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          >
            <div className="flex shrink-0 items-center justify-between gap-3 bg-[#0f766e] px-4 py-3 text-white">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white">
                  <i className="bi bi-headset text-lg" aria-hidden="true"></i>
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold">Admin eSantri Web</div>
                  <div className="truncate text-[11px] text-teal-100">Konsultasi langsung dengan Admin</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWaPopupOpen(false)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-teal-100 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                aria-label="Tutup jendela pesan Admin"
              >
                <i className="bi bi-x-lg text-sm" aria-hidden="true"></i>
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto bg-[#eef6f4] p-3.5">
              {/* Incoming Admin Message Bubble */}
              <div className="max-w-[92%] rounded-2xl rounded-tl-sm border border-teal-100 bg-white p-3 shadow-sm">
                <div className="text-[11px] font-bold text-teal-800">Admin eSantri Web</div>
                <p className="mt-1 text-xs leading-relaxed text-slate-700">
                  Assalamu&apos;alaikum warahmatullahi wabarakatuh. Ada yang ingin didiskusikan seputar penggunaan, setup multi-user cloud, atau layanan pondok? Balas pesan ini untuk terhubung langsung ke WhatsApp kami.
                </p>
                <div className="mt-1 text-right text-[10px] text-slate-400">Baru saja</div>
              </div>

              {/* Quick Starter Prompts */}
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Cara pakai eSantri Web di pondok',
                  'Konsultasi sync Multi-User Cloud',
                  'Tanya paket eSantri Cloud',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setWaReplyText(preset);
                      setWaReplyError('');
                      waReplyInputRef.current?.focus();
                    }}
                    className="rounded-full border border-teal-200 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-800 transition-colors hover:border-teal-400 hover:bg-teal-50"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="shrink-0 border-t border-slate-200 bg-white p-3.5">
              <label htmlFor="wa-popup-reply" className="sr-only">
                Tulis jawaban Anda untuk Admin eSantri Web
              </label>
              <textarea
                ref={waReplyInputRef}
                id="wa-popup-reply"
                rows={2}
                value={waReplyText}
                onChange={(e) => {
                  setWaReplyText(e.target.value);
                  if (waReplyError) setWaReplyError('');
                }}
                placeholder="Tulis jawaban atau pertanyaan Anda di sini..."
                className="w-full resize-none rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-700/20"
              />
              {waReplyError && (
                <p role="alert" className="mt-1.5 text-[11px] font-medium text-rose-600">
                  {waReplyError}
                </p>
              )}
              <a
                href={waPopupRedirectUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleSendWaReplyClick}
                className="mt-2 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#16a34a] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#15803d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16a34a] focus-visible:ring-offset-2"
              >
                <i className="bi bi-whatsapp text-sm" aria-hidden="true"></i>
                <span>Kirim Jawaban</span>
                <i className="bi bi-send-fill text-[11px]" aria-hidden="true"></i>
              </a>
            </div>
          </div>
        )}

        {/* FAB Back to Top (hidden when chat modal is open to save vertical space) */}
        {!waPopupOpen && (
          <button
            type="button"
            onClick={handleBackToTop}
            aria-label="Kembali ke atas halaman"
            title="Kembali ke atas"
            className={`inline-flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white/95 text-slate-700 shadow-lg backdrop-blur transition-all duration-200 hover:-translate-y-0.5 hover:border-teal-600 hover:bg-teal-50 hover:text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${
              showBackToTop
                ? 'pointer-events-auto translate-y-0 opacity-100'
                : 'pointer-events-none translate-y-3 opacity-0'
            }`}
          >
            <i className="bi bi-arrow-up text-lg" aria-hidden="true"></i>
          </button>
        )}

        {/* Animated Teaser Bubble + WA FAB Row */}
        <div className="flex items-end gap-2.5">
          {!waPopupOpen && !waBubbleDismissed && (
            <div className="relative flex max-w-[235px] items-start gap-2 rounded-2xl rounded-br-sm border border-teal-200 bg-white p-3 shadow-xl transition-transform duration-200 hover:-translate-y-0.5">
              <button
                type="button"
                onClick={handleOpenWaPopupFromBubble}
                className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 rounded"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-teal-800">
                  <i className="bi bi-chat-dots-fill text-emerald-600" aria-hidden="true"></i>
                  <span>Pesan dari Admin</span>
                </div>
                <p className="mt-0.5 text-xs leading-snug text-slate-700">
                  Ada pertanyaan soal eSantri Web? Klik untuk balas langsung ke WA.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setWaBubbleDismissed(true)}
                aria-label="Tutup gelembung sapaan"
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
              >
                <i className="bi bi-x text-sm" aria-hidden="true"></i>
              </button>
            </div>
          )}

          <div className="relative">
            {!waPopupOpen && !waHasInteracted && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full bg-emerald-500/45 animate-ping motion-reduce:animate-none"
              />
            )}
            <button
              type="button"
              onClick={handleToggleWaPopup}
              aria-label={waPopupOpen ? 'Tutup popup WhatsApp Admin' : 'Hubungi Admin via WhatsApp'}
              aria-expanded={waPopupOpen}
              className="relative inline-flex h-14 w-14 items-center justify-center rounded-full bg-[#16a34a] text-white shadow-xl transition-transform duration-200 hover:scale-105 hover:bg-[#15803d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16a34a] focus-visible:ring-offset-2"
            >
              <i className={`bi ${waPopupOpen ? 'bi-x-lg text-xl' : 'bi-whatsapp text-2xl'}`} aria-hidden="true"></i>
              {!waPopupOpen && !waHasInteracted && (
                <span className="absolute -right-0.5 -top-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-rose-600 text-[10px] font-bold text-white animate-bounce motion-reduce:animate-none">
                  1
                </span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LandingPage;
