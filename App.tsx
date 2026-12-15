
import React, { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import { AppProvider, useAppContext, ToastData } from './AppContext';
import { SantriProvider } from './contexts/SantriContext';
import { FinanceProvider } from './contexts/FinanceContext';
import { UIProvider, useUIToasts, useUIModals, useUIActions } from './contexts/UIContext';
import { AuthProvider } from './contexts/AuthContext';
import { SettingsProvider } from './contexts/SettingsContext';
import { FirebaseProvider } from './contexts/FirebaseContext';

import Sidebar from './components/Sidebar';
import ConfirmModal from './components/ConfirmModal';
import WelcomeModal from './components/WelcomeModal';
import UpdateNotification from './components/UpdateNotification';
import { BackupReminderModal } from './components/BackupReminderModal';
import { LoginScreen } from './components/Login'; 
import { Page, UserPermissions, SantriFilters } from './types';
import { APP_VERSION } from './version';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { GlobalErrorReportViewport } from './components/common/ErrorReportModal';
import { LoadingFallback } from './components/common/LoadingFallback';
import { E2eeUnlockBanner } from './components/common/E2eeUnlockBanner';
import { FirebaseRoleBanner } from './components/common/FirebaseRoleBanner';
import { ensureDeviceVaultHydrated } from './services/e2eeService';
import { setRecorderActivePage, setRecorderPondokSnapshot } from './services/errorRecorderService';
import { initTelemetryLifecycle } from './services/telemetryService';
import {
    getSyncProviderLabel,
    isDataSyncSupportedProvider,
    isHubSpokeProvider,
    isRealtimeProvider,
} from './services/syncProviderRegistry';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { resolveAppRouteMode } from './utils/appRoutes';
import { applyRouteSeo } from './utils/seoMetadata';

// --- Lazy Load Pages with Retry ---
const Dashboard = lazyWithRetry(() => import('./components/Dashboard'));
const SantriList = lazyWithRetry(() => import('./components/SantriList'));
const DataMaster = lazyWithRetry(() => import('./components/DataMaster'));
const Settings = lazyWithRetry(() => import('./components/Settings'));
const PortalManagement = lazyWithRetry(() => import('./components/PortalManagement'));
const Reports = lazyWithRetry(() => import('./components/Reports'));
const Finance = lazyWithRetry(() => import('./components/Finance'));
const Asrama = lazyWithRetry(() => import('./components/Asrama'));
const BukuKas = lazyWithRetry(() => import('./components/BukuKas'));
const SuratMenyurat = lazyWithRetry(() => import('./components/SuratMenyurat'));
const PSB = lazyWithRetry(() => import('./components/PSB'));
const Tentang = lazyWithRetry(() => import('./components/Tentang'));
const Akademik = lazyWithRetry(() => import('./components/Akademik'));
const Kurikulum = lazyWithRetry(() => import('./components/Kurikulum'));
const Rapor = lazyWithRetry(() => import('./components/Rapor'));
const SertifikatPiagam = lazyWithRetry(() => import('./components/SertifikatPiagam'));
const Absensi = lazyWithRetry(() => import('./components/Absensi'));
const Tahfizh = lazyWithRetry(() => import('./components/Tahfizh'));
const Sarpras = lazyWithRetry(() => import('./components/Sarpras'));
const Kalender = lazyWithRetry(() => import('./components/Kalender'));
const Perpustakaan = lazyWithRetry(() => import('./components/Perpustakaan')); 
const Kesehatan = lazyWithRetry(() => import('./components/Kesehatan')); 
const BK = lazyWithRetry(() => import('./components/BK'));
const BukuTamu = lazyWithRetry(() => import('./components/BukuTamu')); 
const Koperasi = lazyWithRetry(() => import('./components/Koperasi')); 
const PublicPortal = lazyWithRetry(() => import('./components/portal/PublicPortal').then(module => ({ default: module.PublicPortal })));
const LandingPage = lazyWithRetry(() => import('./components/landing/LandingPage').then(module => ({ default: module.LandingPage })));

const AuditLogView = lazyWithRetry(() => import('./components/AuditLogView').then(module => ({ default: module.AuditLogView })));
const WhatsAppCenter = lazyWithRetry(() => import('./components/WhatsAppCenter').then(module => ({ default: module.WhatsAppCenter })));
const AdminSyncDashboard = lazyWithRetry(() => import('./components/AdminSyncDashboard').then(module => ({ default: module.AdminSyncDashboard })));

// --- Alert Modal Component ---
interface AlertModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  onClose: () => void;
}

const AlertModal: React.FC<AlertModalProps> = ({ isOpen, title, message, onClose }) => {
  if (!isOpen) return null;

  return (
    <div 
      className="app-overlay fixed inset-0 z-[99999] flex items-center justify-center p-4" 
      style={{ zIndex: 99999 }}
      aria-modal="true" 
      role="dialog" 
      onClick={onClose}
    >
      <div className="app-modal w-full max-w-md rounded-panel" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-app-border p-5">
            <h3 className="text-lg font-semibold text-app-text">{title}</h3>
            <button onClick={onClose} type="button" className="flex h-10 w-10 items-center justify-center rounded-full border border-app-border bg-white text-app-textMuted transition-colors hover:bg-teal-50 hover:text-app-text"><i className="bi bi-x-lg text-xl"></i></button>
        </div>
        <div className="p-6">
          <p className="whitespace-pre-wrap text-sm app-text-secondary">{message}</p>
        </div>
        <div className="flex justify-end rounded-b-panel border-t border-app-border bg-slate-50/80 px-6 py-4">
          <button onClick={onClose} type="button" className="app-button-primary px-5 py-2.5">
            OK
          </button>
        </div>
      </div>
    </div>
  );
};

// --- Toast Components ---
interface ToastProps extends ToastData {
  onClose: (id: number) => void;
}

const Toast: React.FC<ToastProps> = ({ id, message, type, onClose }) => {
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsExiting(true);
    }, 4000); 

    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (isExiting) {
      const timer = setTimeout(() => {
        onClose(id);
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isExiting, id, onClose]);

  const handleClose = () => {
    setIsExiting(true);
  };

  const baseClasses = "app-panel-elevated mb-4 flex w-full max-w-xs items-center rounded-[20px] p-4 text-app-textSecondary transition-all duration-300 ease-in-out transform";
  const animationClasses = isExiting 
    ? "opacity-0 translate-x-full" 
    : "opacity-100 translate-x-0";

  const typeConfig: Record<string, { icon: string; color: string }> = {
    success: { icon: 'bi-check-circle-fill', color: 'text-app-success bg-app-success/10 border border-app-success/20' },
    error: { icon: 'bi-x-circle-fill', color: 'text-app-danger bg-app-danger/10 border border-app-danger/20' },
    warning: { icon: 'bi-exclamation-triangle-fill', color: 'text-amber-600 bg-amber-50 border border-amber-200' },
    info: { icon: 'bi-info-circle-fill', color: 'text-app-primary bg-app-primary/10 border border-app-primary/20' },
  };

  const { icon, color } = typeConfig[type] || typeConfig.info;

  return (
    <div className={`${baseClasses} ${animationClasses}`}>
      <div className={`inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg ${color}`}>
        <i className={`bi ${icon} text-lg`}></i>
      </div>
      <div className="ml-3 text-sm font-normal text-app-text">{message}</div>
      <button
        type="button"
        className="ml-auto -my-1.5 -mx-1.5 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent bg-transparent p-1.5 text-app-textMuted hover:border-app-border hover:bg-teal-50 hover:text-app-text"
        onClick={handleClose}
        aria-label="Close"
      >
        <span className="sr-only">Close</span>
        <i className="bi bi-x-lg"></i>
      </button>
    </div>
  );
};

interface ToastContainerProps {
  toasts: ToastData[];
  onClose: (id: number) => void;
}

const ToastContainer: React.FC<ToastContainerProps> = ({ toasts = [], onClose }) => {
  return (
    <div className="fixed inset-x-4 top-4 z-[260] flex flex-col items-stretch md:right-5 md:left-auto md:top-5 md:items-end">
      {toasts.map((toast) => (
        <Toast
          key={toast.id}
          {...toast}
          onClose={onClose}
        />
      ))}
    </div>
  );
};

const ToastViewport: React.FC = () => {
  const toasts = useUIToasts();
  const { removeToast } = useUIActions();
  return <ToastContainer toasts={toasts} onClose={removeToast} />;
};

const GlobalModalViewport: React.FC = () => {
  const { alertModal, confirmation } = useUIModals();
  const { hideAlert, hideConfirmation } = useUIActions();
  return (
    <>
      <AlertModal
        isOpen={alertModal.isOpen}
        title={alertModal.title}
        message={alertModal.message}
        onClose={hideAlert}
      />
      <ConfirmModal
        isOpen={confirmation.isOpen}
        title={confirmation.title}
        message={confirmation.message}
        onConfirm={confirmation.onConfirm}
        onCancel={hideConfirmation}
        confirmText={confirmation.confirmText}
        confirmColor={confirmation.confirmColor}
      />
    </>
  );
};

// --- Access Denied Component ---
const AccessDenied: React.FC = () => (
    <div className="app-panel flex h-full min-h-[60vh] flex-col items-center justify-center rounded-panel p-6 text-center animate-fade-in">
        <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full border border-app-danger/25 bg-app-danger/10 text-app-danger">
            <i className="bi bi-shield-lock-fill text-4xl"></i>
        </div>
        <h2 className="mb-2 text-2xl font-bold text-app-text">Akses Ditolak</h2>
        <p className="max-w-md app-text-secondary">
            Anda tidak memiliki izin untuk mengakses halaman ini. Silakan hubungi Administrator jika Anda memerlukan akses.
        </p>
    </div>
);

type QuickHelpSlide = {
  icon: string;
  title: string;
  body: string;
  points: string[];
  ctaLabel?: string;
};

const QUICK_HELP_SLIDES: QuickHelpSlide[] = [
  {
    icon: 'bi-compass',
    title: 'Pondasi eSantri Web (22+ Modul)',
    body: 'eSantri Web dibangun sebagai sistem operasional pondok berbasis offline-first: cepat dipakai langsung dari browser, ringan, dan tetap produktif di kondisi koneksi beragam.',
    points: [
      'Mencakup Kesiswaan, Tahfizh (dengan Mushaf Al-Qur’an & penilaian setoran), Rapor Digital Desentralisasi, Keuangan/Kas, Asrama, Koperasi, & PSB Online.',
      'Mendukung tampilan desktop, tablet, dan mobile secara konsisten.',
      'Tersedia juga opsi Installer Desktop (Windows/Linux/macOS) dan PWA.'
    ]
  },
  {
    icon: 'bi-database-check',
    title: 'Penyimpanan Mandiri & Keamanan Data',
    body: 'Database utama berjalan langsung di perangkat pengurus (IndexedDB lokal) tanpa penguncian vendor, lengkap dengan cadangan dan proteksi enkripsi.',
    points: [
      'Mode lokal memberi akses instan untuk input harian tanpa menunggu internet.',
      'Tersedia Backup/Restore JSON terenkripsi (E2EE Vault) serta ekspor Excel/PDF.',
      'Portal Wali Santri & formulir PSB Online dapat dibagikan langsung lewat tautan khusus.'
    ]
  },
  {
    icon: 'bi-cloud-arrow-up',
    title: 'Sinkronisasi Multi-User (6 Jalur Cloud)',
    body: 'Tim sekretariat, bendahara, pengampu tahfizh, dan panitia PSB dapat berkolaborasi memakai dua arsitektur sinkronisasi sesuai kesiapan infrastruktur pondok.',
    points: [
      'Mode Real-Time Live Sync: mendukung Firebase, Supabase, dan Cloudflare D1.',
      'Mode Hub & Spoke (Offline-First / Pairing Code): mendukung Cloudflare R2, Dropbox, dan WebDAV.',
      'Status sinkron & log audit aktivitas pengguna dapat dipantau langsung di aplikasi.'
    ]
  },
  {
    icon: 'bi-printer',
    title: 'Pusat Cetak, Rapor & Laporan PSB',
    body: 'Seluruh dokumen pondok—mulai dari kartu santri, syahadah, rapor custom, kuitansi SPP, hingga laporan PSB—siap dicetak ke PDF dan Excel.',
    points: [
      'Gunakan preview di dalam modal aplikasi sebagai acuan utama sebelum mencetak.',
      'Laporan PSB mendukung pemisahan halaman per jenjang serta opsi tanda tangan.',
      'Sesuaikan ukuran kertas, orientasi, dan margin di dialog print browser bila perlu.'
    ]
  },
  {
    icon: 'bi-people',
    title: 'Gratis, Open Source (GNU GPLv3) & Komunitas',
    body: 'eSantri Web bebas digunakan selamanya tanpa batas jumlah santri dan tumbuh bersama masukan pengurus pondok pesantren di Indonesia.',
    points: [
      'Kirim laporan kendala atau usulan fitur langsung melalui menu Tentang / Kirim Feedback.',
      'Tersedia grup komunitas Telegram serta konsultasi langsung dengan tim pengembang.',
      'Layanan opsional (Installer, eSantri Cloud, Migrasi Data) tersedia bila pondok membutuhkan pendampingan.'
    ]
  },
  {
    icon: 'bi-info-circle',
    title: 'Panduan Lengkap & Landing Page',
    body: 'Untuk mempelajari alur kerja harian per divisi, SOP pembagian akun multi-admin, serta FAQ lengkap, buka menu Tentang Aplikasi atau kunjungi Landing Page.',
    points: [
      'Baca Panduan interaktif per modul untuk onboarding operator baru.',
      'Cek menu Tentang untuk catatan rilis versi terbaru, uji sinkronisasi, dan dukungan proyek.',
      'Gunakan tombol Landing Page di atas untuk melihat profil ringkas eSantri Web.'
    ],
    ctaLabel: 'Buka Halaman Tentang'
  }
];

const AppContent: React.FC = () => {
    const { 
        isLoading, 
        setSantriFilters,
        backupModal,
        closeBackupModal,
        downloadBackup,
        triggerBackupCheck,
        settings, 
        currentUser,
        isAuthReady,
        showToast,
        showConfirmation,
        logout,
        triggerManualSync,
        syncStatus,
        pendingChanges,
    } = useAppContext();

    const [currentPage, setCurrentPage] = useState<Page>(Page.Dashboard);
    const [tentangTab, setTentangTab] = useState<'tentang' | 'panduan' | 'faq' | 'rilis' | 'kontak' | 'lisensi' | 'layanan'>('tentang');
    const [panduanSection, setPanduanSection] = useState<string | null>(null);
    const [isSidebarOpen, setSidebarOpen] = useState(false);
    const [showWelcomeModal, setShowWelcomeModal] = useState(false);
    const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
    const [hasNewVersion, setHasNewVersion] = useState(false);
    const [showUserMenu, setShowUserMenu] = useState(false);
    const [showSyncMenu, setShowSyncMenu] = useState(false);
    const [showQuickHelp, setShowQuickHelp] = useState(false);
    const [quickHelpIndex, setQuickHelpIndex] = useState(0);

    const canManageSync = !!(currentUser?.role === 'admin' || currentUser?.permissions?.syncAdmin);

    useEffect(() => {
        const welcomeShown = localStorage.getItem('eSantriWelcomeShown');
        if (welcomeShown !== 'true' && !settings.multiUserMode) {
            setShowWelcomeModal(true);
        }
    }, [settings.multiUserMode]);

    useEffect(() => {
        ensureDeviceVaultHydrated().catch(() => {});
    }, []);

    useEffect(() => {
        if (!isLoading) {
            triggerBackupCheck();
        }
    }, [isLoading, triggerBackupCheck]);

    useEffect(() => {
        if (!('serviceWorker' in navigator)) return;

        if (import.meta.env.DEV) {
            navigator.serviceWorker.getRegistrations()
                .then(registrations => Promise.all(registrations.map(registration => registration.unregister())))
                .catch(error => {
                    console.warn('Service Worker cleanup failed in dev mode:', error);
                });
            if ('caches' in window) {
                caches.keys().then(keys => {
                    for (const key of keys) {
                        caches.delete(key);
                    }
                });
            }
            return;
        }

        let isDisposed = false;
        let intervalId: ReturnType<typeof setInterval> | null = null;
        let cleanupTargetReg: ServiceWorkerRegistration | null = null;
        const onVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                cleanupTargetReg?.update().catch(() => {});
            }
        };
        const onWindowFocus = () => {
            cleanupTargetReg?.update().catch(() => {});
        };

        // Register with updateViaCache: 'none' to ensure browser checks server directly for sw.js updates
        navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(registration => {
            if (isDisposed) return;
            cleanupTargetReg = registration;

            // Check if there is already a waiting service worker from an earlier background download
            if (registration.waiting) {
                setWaitingWorker(registration.waiting);
            }

            registration.addEventListener('updatefound', () => {
                const newWorker = registration.installing;
                if (newWorker) {
                    newWorker.addEventListener('statechange', () => {
                        if (newWorker.state === 'installed') {
                            // Only notify if there is an active controlling worker (i.e. update, not first install)
                            if (navigator.serviceWorker.controller) {
                                setWaitingWorker(registration.waiting || newWorker);
                            }
                        }
                    });
                }
            });

            // Immediately check for updates upon registration
            registration.update().catch(() => {});

            // Check for updates when user returns to the tab
            document.addEventListener('visibilitychange', onVisibilityChange);
            window.addEventListener('focus', onWindowFocus);

            // Periodic update check every 15 minutes
            intervalId = setInterval(() => {
                registration.update().catch(() => {});
            }, 15 * 60 * 1000);
        }).catch(error => {
            console.warn('Service Worker registration failed:', error);
        });
        
        let refreshing = false;
        const handleControllerChange = () => {
            if (refreshing) return;
            window.location.reload();
            refreshing = true;
        };

        navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

        return () => {
            isDisposed = true;
            document.removeEventListener('visibilitychange', onVisibilityChange);
            window.removeEventListener('focus', onWindowFocus);
            if (intervalId) clearInterval(intervalId);
            navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
        };
    }, []);

    // Periodic live version check against version.json deployed on Cloudflare
    useEffect(() => {
        if (import.meta.env.DEV) return;

        const checkLiveVersion = async () => {
            try {
                const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
                if (res.ok) {
                    const data = await res.json();
                    if (data && data.version && data.version !== APP_VERSION && data.version !== '1.0.0-dev') {
                        console.info(`[AutoUpdate] New version detected: ${data.version} (current: ${APP_VERSION})`);
                        setHasNewVersion(true);
                    }
                }
            } catch (err) {
                // Offline or unreachable, ignore
            }
        };

        const timer = setTimeout(checkLiveVersion, 4000);
        const interval = setInterval(checkLiveVersion, 10 * 60 * 1000);

        return () => {
            clearTimeout(timer);
            clearInterval(interval);
        };
    }, []);

    useEffect(() => {
        const handleOpenPanduan = (e: any) => {
            setCurrentPage(Page.Tentang);
            setTentangTab('panduan');
            if (e.detail) {
                setPanduanSection(e.detail);
            }
        };

        const handleNavigatePage = (e: any) => {
            if (e.detail?.page) {
                setCurrentPage(e.detail.page);
                if (e.detail.tab && e.detail.page === Page.Pengaturan) {
                    setTimeout(() => {
                        window.dispatchEvent(new CustomEvent('change-settings-tab', { detail: e.detail.tab }));
                    }, 0);
                }
            }
        };

        window.addEventListener('open-panduan', handleOpenPanduan);
        window.addEventListener('navigate-page', handleNavigatePage);
        return () => {
            window.removeEventListener('open-panduan', handleOpenPanduan);
            window.removeEventListener('navigate-page', handleNavigatePage);
        };
    }, []);

    useEffect(() => {
        const handleDismissMenus = () => {
            setShowUserMenu(false);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setShowUserMenu(false);
                setShowSyncMenu(false);
                setShowQuickHelp(false);
            }
        };

        window.addEventListener('click', handleDismissMenus);
        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('click', handleDismissMenus);
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, []);

    const handleCloseWelcomeModal = () => {
        localStorage.setItem('eSantriWelcomeShown', 'true');
        setShowWelcomeModal(false);
    };

    const handleGoToGuide = () => {
        handleCloseWelcomeModal();
        setCurrentPage(Page.Tentang);
    };

    const handleNavigate = (page: Page, filters: Partial<SantriFilters> = {}) => {
        if (Object.keys(filters).length > 0) {
            setSantriFilters((prev: SantriFilters) => ({ ...prev, ...filters }));
        }
        setCurrentPage(page);
    };

    const handleSetPage = (page: Page) => {
        setCurrentPage(page);
        setSidebarOpen(false);
    };
    
    const handleUpdate = async () => {
        try {
            if (waitingWorker) {
                waitingWorker.postMessage({ type: 'SKIP_WAITING' });
            }
            // Purge Service Worker CacheStorage so the next load downloads the new assets immediately,
            // while KEEPING IndexedDB and localStorage completely safe and intact!
            if ('caches' in window) {
                const cacheNames = await caches.keys();
                await Promise.all(cacheNames.map(name => caches.delete(name)));
            }
        } catch (err) {
            console.warn('Cache cleanup before update error:', err);
        }
        window.location.reload();
    };

    const handleSyncClick = async () => {
        const config = settings.cloudSyncConfig;
        if (!config || config.provider === 'none') {
            showToast('Fitur Cloud belum aktif. Silakan hubungkan Cloud Storage di menu Pengaturan.', 'error');
            setCurrentPage(Page.Pengaturan);
            setTimeout(() => {
                window.dispatchEvent(new CustomEvent('change-settings-tab', { detail: 'cloud' }));
            }, 0);
            return;
        }

        const {
            isDataSyncSupportedProvider,
            isRealtimeProvider,
            getUnsupportedSyncProviderMessage,
        } = await import('./services/syncProviderRegistry');

        if (!isDataSyncSupportedProvider(config.provider)) {
            showToast(getUnsupportedSyncProviderMessage(config.provider), 'error');
            setCurrentPage(Page.Pengaturan);
            setTimeout(() => {
                window.dispatchEvent(new CustomEvent('change-settings-tab', { detail: 'cloud' }));
            }, 0);
            return;
        }

        if (isRealtimeProvider(config.provider)) {
            if (config.provider === 'cloudflare_d1' || config.provider === 'supabase') {
                await triggerManualSync('down', false);
            } else {
                showToast('Firebase Real-time aktif. Data disinkronkan secara otomatis.', 'info');
            }
            return;
        }

        setShowSyncMenu(true);
    };

    const executeSync = (action: 'up' | 'down' | 'admin_publish') => {
        setShowSyncMenu(false);
        let title = '';
        let message = '';
        let confirmColor = 'blue';

        if (action === 'admin_publish') {
            title = 'Publikasikan Master Data?';
            message = 'Tindakan ini akan mengirim seluruh database lokal Anda ke Cloud sebagai "Master Data" yang baru. Pastikan Anda sudah menggabungkan semua update dari staff.';
        } else if (action === 'up') {
            title = 'Kirim Perubahan?';
            message = 'Data perubahan lokal Anda akan dikirim ke Inbox Admin di Cloud.';
        } else {
            title = 'Ambil Master Data?';
            message = 'Aplikasi akan mengunduh Master Data terbaru dari Admin. Data lokal yang lebih baru tidak akan tertimpa.';
            confirmColor = 'orange';
        }

        showConfirmation(
            title,
            message,
            async () => {
                await triggerManualSync(action);
            },
            { confirmText: 'Ya, Lanjutkan', confirmColor }
        );
    };

    const handleOpenProfile = () => {
        setShowUserMenu(false);
        setCurrentPage(Page.Pengaturan);
        setTimeout(() => {
            window.dispatchEvent(new CustomEvent('change-settings-tab', { detail: 'akun' }));
        }, 0);
    };

    const handleLogout = () => {
        setShowUserMenu(false);
        if (!settings.multiUserMode) {
            showConfirmation(
                'Mode Multi-User Belum Aktif',
                'Logout belum dapat digunakan saat aplikasi masih berjalan sebagai Admin Tunggal. Aktifkan dulu mode multi-user, lalu catat kode pemulihan, pertanyaan pemulihan, dan password yang Anda buat agar akses admin tetap aman.',
                () => {
                    setCurrentPage(Page.Pengaturan);
                    setTimeout(() => {
                        window.dispatchEvent(new CustomEvent('change-settings-tab', { detail: 'akun' }));
                    }, 0);
                },
                { confirmText: 'Buka Pengaturan Akun', confirmColor: 'blue' }
            );
            return;
        }
        const isHubSpoke = isHubSpokeProvider(settings.cloudSyncConfig?.provider);
        if (isHubSpoke && pendingChanges > 0) {
            showConfirmation(
                'Masih Ada Data Belum Disetor!',
                `Anda masih memiliki ${pendingChanges} perubahan data lokal yang BELUM dikirim ke Cloud Hub. Jika Anda keluar sekarang tanpa setor data, Admin Inti belum akan menerima pembaruan Anda. Yakin tetap ingin keluar?`,
                () => { logout(); },
                { confirmText: 'Tetap Keluar', confirmColor: 'red' }
            );
            return;
        }
        showConfirmation('Logout', 'Anda yakin ingin keluar?', () => { logout(); }, { confirmText: 'Keluar', confirmColor: 'red' });
    };

    const openQuickHelp = () => {
        setQuickHelpIndex(0);
        setShowQuickHelp(true);
    };

    const closeQuickHelp = () => {
        setShowQuickHelp(false);
    };

    const renderSyncButtonLabel = () => {
        const prov = settings.cloudSyncConfig?.provider;
        if (prov && prov !== 'none' && !isDataSyncSupportedProvider(prov)) {
            return <i className="bi bi-exclamation-triangle-fill text-amber-600"></i>;
        }
        if (isRealtimeProvider(prov)) {
            if (syncStatus === 'syncing') {
                return <span className="h-4 w-4 animate-spin rounded-full border-2 border-app-textMuted border-t-transparent"></span>;
            }
            if (syncStatus === 'error') {
                return <i className="bi bi-exclamation-triangle-fill text-app-danger"></i>;
            }
            return <i className="bi bi-cloud-check-fill text-app-success"></i>;
        }
        if (syncStatus === 'syncing') {
            return <span className="h-4 w-4 animate-spin rounded-full border-2 border-app-textMuted border-t-transparent"></span>;
        }
        if (syncStatus === 'error') {
            return <i className="bi bi-exclamation-triangle-fill text-app-danger"></i>;
        }
        return <i className="bi bi-cloud-arrow-up"></i>;
    };

    const getSyncSummary = () => {
        const prov = settings.cloudSyncConfig?.provider;
        if (!prov || prov === 'none') {
            return { title: 'Cloud belum aktif', detail: 'Hubungkan penyimpanan' };
        }
        if (!isDataSyncSupportedProvider(prov)) {
            return { title: 'Penyedia segera hadir', detail: 'Belum mendukung sinkron data' };
        }
        if (isRealtimeProvider(prov)) {
            if (syncStatus === 'error') {
                return { title: `${getSyncProviderLabel(prov)} bermasalah`, detail: 'Periksa kunci atau koneksi' };
            }
            if (pendingChanges > 0) {
                return {
                    title: `${pendingChanges > 99 ? '99+' : pendingChanges} antrean`,
                    detail: `${prov === 'cloudflare_d1' ? 'D1' : prov === 'supabase' ? 'Supabase' : 'Firebase'} siap sinkron`,
                };
            }
            return {
                title:
                    prov === 'cloudflare_d1'
                        ? 'Cloudflare D1 aktif'
                        : prov === 'supabase'
                        ? 'Supabase aktif'
                        : 'Firebase aktif',
                detail: 'Sinkron otomatis',
            };
        }
        if (syncStatus === 'syncing') {
            return { title: 'Menyinkronkan', detail: 'Sedang memproses data' };
        }
        if (syncStatus === 'error') {
            return { title: 'Sync bermasalah', detail: 'Periksa koneksi cloud' };
        }
        if (pendingChanges > 0) {
            return {
                title: `${pendingChanges > 99 ? '99+' : pendingChanges} perubahan`,
                detail: 'Siap dikirim ke cloud',
            };
        }
        return { title: 'Cloud siap', detail: 'Tidak ada perubahan tertunda' };
    };

    const checkAccess = (permissionKey: keyof UserPermissions): boolean => {
        if (!currentUser) return false;
        if (currentUser.role === 'admin') return true;
        const access = currentUser.permissions[permissionKey];
        return access !== undefined ? access !== 'none' : false; 
    };

    const renderContent = () => {
        return (
            <Suspense fallback={<LoadingFallback />}>
                {(() => {
                    switch (currentPage) {
                        case Page.Dashboard:
                            return <Dashboard navigateTo={handleNavigate} />;
                        case Page.Santri:
                            return checkAccess('santri') ? <SantriList /> : <AccessDenied />;
                        case 'Absensi':
                        case Page.Absensi: 
                             return checkAccess('absensi') ? <Absensi /> : <AccessDenied />;
                        case 'Tahfizh':
                        case Page.Tahfizh: 
                             return checkAccess('tahfizh') ? <Tahfizh /> : <AccessDenied />;
                        case Page.Akademik:
                            return checkAccess('akademik') ? <Akademik /> : <AccessDenied />;
                        case Page.Kurikulum:
                            return checkAccess('akademik') ? <Kurikulum /> : <AccessDenied />;
                        case Page.Rapor:
                            return checkAccess('akademik') ? <Rapor /> : <AccessDenied />;
                        case 'Sertifikat':
                        case Page.Sertifikat:
                            return checkAccess('sertifikat') ? <SertifikatPiagam /> : <AccessDenied />;
                        case Page.Sarpras: 
                            return checkAccess('sarpras') ? <Sarpras /> : <AccessDenied />;
                        case Page.Kalender: 
                            return checkAccess('kalender') ? <Kalender /> : <AccessDenied />;
                        case Page.Perpustakaan:
                            return checkAccess('perpustakaan') ? <Perpustakaan /> : <AccessDenied />;
                        case Page.Kesehatan:
                            return checkAccess('kesehatan') ? <Kesehatan /> : <AccessDenied />;
                        case Page.BK: 
                            return checkAccess('bk') ? <BK /> : <AccessDenied />;
                        case Page.BukuTamu: 
                            return checkAccess('bukutamu') ? <BukuTamu /> : <AccessDenied />;
                        case Page.DataMaster:
                            return checkAccess('datamaster') ? <DataMaster /> : <AccessDenied />;
                        case Page.Keuangan:
                            return checkAccess('keuangan') ? <Finance /> : <AccessDenied />;
                        case Page.Keasramaan:
                            return checkAccess('keasramaan') ? <Asrama /> : <AccessDenied />;
                        case Page.BukuKas:
                            return checkAccess('bukukas') ? <BukuKas /> : <AccessDenied />;
                        case Page.Koperasi: 
                            return (checkAccess('koperasi') || checkAccess('koperasi_manajer')) ? <Koperasi /> : <AccessDenied />;
                        case Page.Surat:
                            return checkAccess('surat') ? <SuratMenyurat /> : <AccessDenied />;
                        case Page.PSB:
                            return checkAccess('psb') ? <PSB /> : <AccessDenied />;
                        case Page.Pengaturan:
                            return checkAccess('pengaturan') ? <Settings /> : <AccessDenied />;
                        case Page.PortalWali:
                            return (checkAccess('portalwali') || checkAccess('pengaturan')) ? <PortalManagement /> : <AccessDenied />;
                        case Page.Laporan:
                            return checkAccess('laporan') ? <Reports /> : <AccessDenied />;
                        case Page.AuditLog:
                            return checkAccess('auditlog') ? <AuditLogView /> : <AccessDenied />;
                        case Page.WhatsApp:
                            return checkAccess('whatsapp') ? <WhatsAppCenter /> : <AccessDenied />;
                        case Page.SyncAdmin:
                            return canManageSync ? <AdminSyncDashboard /> : <AccessDenied />;
                        case Page.Tentang:
                            return <Tentang initialTab={tentangTab} initialSection={panduanSection} />;
                        default:
                            return <Dashboard navigateTo={handleNavigate} />;
                    }
                })()}
            </Suspense>
        );
    };
    const isPortal = useMemo(() => {
        return resolveAppRouteMode(window.location) === 'portal';
    }, []);
    const latestSettingsRef = useRef(settings);

    useEffect(() => {
        latestSettingsRef.current = settings;
        if (!isLoading) {
            setRecorderPondokSnapshot(settings);
        }
    }, [settings, isLoading]);

    useEffect(() => {
        setRecorderActivePage(isPortal ? 'PublicPortal' : String(currentPage));
    }, [currentPage, isPortal]);

    useEffect(() => {
        if (isLoading || isPortal) return;
        return initTelemetryLifecycle(() => latestSettingsRef.current);
    }, [isLoading, isPortal]);

    const syncSummary = getSyncSummary();
    const currentQuickHelpSlide = QUICK_HELP_SLIDES[quickHelpIndex];

    if (isPortal) {
        return (
            <div className="app-shell min-h-screen">
                <Suspense fallback={<LoadingFallback />}>
                    <PublicPortal />
                </Suspense>
            </div>
        );
    }

    if (isLoading) {
        return (
            <div className="app-shell flex min-h-screen items-center justify-center px-4">
                <div className="app-panel-elevated rounded-panel px-10 py-12 text-center">
                    <i className="bi bi-book-half animate-pulse text-5xl text-app-primary"></i>
                    <p className="mt-4 text-xl font-semibold text-app-text">Memuat data eSantri Web...</p>
                </div>
            </div>
        );
    }

    if (settings.multiUserMode && !isAuthReady) {
        return (
            <div className="app-shell flex min-h-screen items-center justify-center px-4">
                <div className="app-panel-elevated rounded-panel px-10 py-12 text-center">
                    <i className="bi bi-shield-lock animate-pulse text-5xl text-app-primary"></i>
                    <p className="mt-4 text-xl font-semibold text-app-text">Memvalidasi sesi pengguna...</p>
                </div>
            </div>
        );
    }

    if (settings.multiUserMode && !currentUser) {
        return (
            <ErrorBoundary>
                <ToastViewport />
                <GlobalModalViewport />
                <LoginScreen />
            </ErrorBoundary>
        );
    }

    return (
        <div className="app-shell">
            <WelcomeModal 
                isOpen={showWelcomeModal}
                onClose={handleCloseWelcomeModal}
                onGoToGuide={handleGoToGuide}
            />
            {(waitingWorker || hasNewVersion) && <UpdateNotification onUpdate={handleUpdate} />}
            <ToastViewport />
            <GlobalModalViewport />
            <BackupReminderModal 
                isOpen={backupModal.isOpen} 
                onClose={closeBackupModal} 
                onBackup={downloadBackup}
                reason={backupModal.reason}
            />
            <Sidebar
                currentPage={currentPage}
                setPage={handleSetPage}
                isSidebarOpen={isSidebarOpen}
            />

            {isSidebarOpen && (
                <div 
                    className="app-overlay fixed inset-0 z-[60] md:hidden no-print"
                    onClick={() => setSidebarOpen(false)}
                ></div>
            )}

            {isSidebarOpen && (
                <button
                    type="button"
                    onClick={() => setSidebarOpen(false)}
                    className="app-button-secondary fixed right-4 top-4 z-[80] h-11 w-11 rounded-full px-0 shadow-soft md:hidden no-print"
                    aria-label="Tutup sidebar"
                >
                    <i className="bi bi-x-lg text-lg"></i>
                </button>
            )}

            <div className="min-h-screen">
                <header className="app-topbar fixed inset-x-0 top-0 z-30 border-b no-print">
                    <div className="flex w-full items-center justify-between gap-4 px-4 py-3.5 md:px-6 lg:px-8">
                        <div className="flex min-w-0 items-center gap-3">
                            <button
                                onClick={() => setSidebarOpen(!isSidebarOpen)}
                                className="app-button-secondary h-11 w-11 px-0 md:hidden"
                                aria-label={isSidebarOpen ? 'Tutup sidebar' : 'Buka sidebar'}
                            >
                                <i className="bi bi-list text-lg"></i>
                            </button>
                            <div className="hidden items-center gap-3 md:flex">
                                <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl border border-teal-100 bg-white shadow-soft">
                                    <img src="/icon.svg" alt="Logo eSantri Web" className="h-8 w-8 object-contain" />
                                </div>
                                <div className="min-w-0">
                                    <div className="text-base font-bold tracking-tight text-app-text">eSantri Web</div>
                                    <div className="text-xs app-text-muted">Sistem operasional pondok</div>
                                </div>
                            </div>
                        </div>
                        <div className="flex items-center gap-2">
                            <a
                                href="/landing"
                                onClick={(event) => {
                                    event.preventDefault();
                                    window.history.pushState({}, '', '/landing');
                                    window.dispatchEvent(new PopStateEvent('popstate'));
                                }}
                                className="hidden h-11 items-center gap-2 rounded-full border border-app-border bg-white px-3 text-sm font-semibold text-app-text shadow-soft transition-colors hover:border-teal-200 hover:bg-teal-50/60 xl:flex"
                                aria-label="Buka Landing Page eSantri Web"
                                title="Landing Page"
                            >
                                <i className="bi bi-window-sidebar text-teal-700"></i>
                                <span>Landing Page</span>
                            </a>
                            <button
                                type="button"
                                onClick={openQuickHelp}
                                className="hidden h-11 items-center gap-2 rounded-full border border-app-border bg-white px-3 text-sm font-semibold text-app-text shadow-soft transition-colors hover:border-teal-200 hover:bg-teal-50/60 md:flex"
                                aria-label="Buka Quick Help"
                                title="Quick Help"
                            >
                                <i className="bi bi-info-circle text-teal-700"></i>
                                <span>Quick Help</span>
                            </button>
                            <button
                                type="button"
                                onClick={openQuickHelp}
                                className="app-button-secondary h-11 w-11 rounded-full px-0 md:hidden"
                                aria-label="Buka Quick Help"
                                title="Quick Help"
                            >
                                <i className="bi bi-info-circle text-lg"></i>
                            </button>
                            <button
                                type="button"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    handleSyncClick();
                                }}
                                className="hidden items-center gap-3 rounded-full border border-app-border bg-white px-3 py-2 shadow-soft transition-colors hover:border-teal-200 hover:bg-teal-50/60 lg:flex"
                                aria-label="Buka menu sinkronisasi cloud"
                                title="Sinkronisasi cloud"
                            >
                                <div className="relative flex h-10 w-10 items-center justify-center rounded-full border border-teal-100 bg-teal-50 text-base text-teal-700">
                                    {renderSyncButtonLabel()}
                                    {pendingChanges > 0 && (
                                        <span className="absolute -right-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-app-warning px-1 text-[10px] font-bold text-slate-950 shadow-sm ring-2 ring-white">
                                            {pendingChanges > 99 ? '99+' : pendingChanges}
                                        </span>
                                    )}
                                </div>
                                <div className="text-left">
                                    <div className="text-sm font-semibold text-app-text">{syncSummary.title}</div>
                                    <div className="text-[11px] app-text-muted">{syncSummary.detail}</div>
                                </div>
                            </button>
                            <button
                                type="button"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    handleSyncClick();
                                }}
                                className="app-button-secondary relative h-11 w-11 rounded-full px-0 lg:hidden"
                                aria-label="Buka menu sinkronisasi cloud"
                                title="Sinkronisasi cloud"
                            >
                                {renderSyncButtonLabel()}
                                {pendingChanges > 0 && (
                                    <span className="absolute -right-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-app-warning px-1 text-[10px] font-bold text-slate-950 shadow-sm ring-2 ring-white">
                                        {pendingChanges > 99 ? '99+' : pendingChanges}
                                    </span>
                                )}
                            </button>
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        setShowUserMenu((prev) => !prev);
                                    }}
                                    className="flex h-11 w-11 items-center justify-center rounded-full border border-app-border bg-white p-0 shadow-soft transition-colors hover:border-teal-200 hover:bg-teal-50/60 md:h-auto md:w-auto md:min-h-[44px] md:justify-start md:gap-3 md:pl-3 md:pr-2 md:py-2"
                                    aria-haspopup="menu"
                                    aria-expanded={showUserMenu}
                                >
                                    <div className="hidden text-right md:block">
                                        <div className="max-w-[160px] truncate text-sm font-semibold text-app-text">
                                            {currentUser?.fullName || currentUser?.username || 'Pengguna'}
                                        </div>
                                        <div className="text-[11px] uppercase tracking-[0.14em] app-text-muted">
                                            {currentUser?.role || 'User'}
                                        </div>
                                    </div>
                                    <div className="flex h-10 w-10 items-center justify-center rounded-full border border-teal-500/20 bg-teal-600 text-sm font-bold text-white shadow-sm">
                                        {(currentUser?.fullName || currentUser?.username || 'U').charAt(0).toUpperCase()}
                                    </div>
                                </button>
                                {showUserMenu && (
                                    <div
                                        className="app-panel-elevated absolute right-0 top-[calc(100%+0.75rem)] z-[90] w-72 overflow-hidden rounded-[20px]"
                                        role="menu"
                                        onClick={(event) => event.stopPropagation()}
                                    >
                                        <div className="border-b border-app-border bg-slate-50/70 px-4 py-4">
                                            <div className="truncate text-base font-semibold text-app-text">
                                                {currentUser?.fullName || currentUser?.username}
                                            </div>
                                            <div className="mt-1 text-xs uppercase tracking-[0.14em] app-text-muted">
                                                {currentUser?.role || 'User'}
                                            </div>
                                        </div>
                                        <div className="p-2">
                                            <button
                                                type="button"
                                                onClick={handleOpenProfile}
                                                className="flex w-full items-center gap-3 rounded-[16px] px-3 py-3 text-left text-sm font-medium text-app-text transition-colors hover:bg-teal-50"
                                                role="menuitem"
                                            >
                                                <i className="bi bi-person-circle text-base text-teal-700"></i>
                                                <div>
                                                    <div>Akun</div>
                                                    <div className="text-xs font-normal app-text-muted">Ubah username dan password</div>
                                                </div>
                                            </button>
                                            <a
                                                href="/landing"
                                                onClick={(event) => {
                                                    event.preventDefault();
                                                    setShowUserMenu(false);
                                                    window.history.pushState({}, '', '/landing');
                                                    window.dispatchEvent(new PopStateEvent('popstate'));
                                                }}
                                                className="flex w-full items-center gap-3 rounded-[16px] px-3 py-3 text-left text-sm font-medium text-app-text transition-colors hover:bg-teal-50"
                                                role="menuitem"
                                            >
                                                <i className="bi bi-window-sidebar text-base text-teal-700"></i>
                                                <div>
                                                    <div>Landing Page</div>
                                                    <div className="text-xs font-normal app-text-muted">Buka halaman profil eSantri Web</div>
                                                </div>
                                            </a>
                                            <button
                                                type="button"
                                                onClick={handleLogout}
                                                className="flex w-full items-center gap-3 rounded-[16px] px-3 py-3 text-left text-sm font-medium text-app-danger transition-colors hover:bg-rose-50"
                                                role="menuitem"
                                            >
                                                <i className="bi bi-box-arrow-right text-base"></i>
                                                <span>Logout</span>
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </header>

                <main className="app-canvas min-h-screen overflow-y-auto px-4 pb-8 pt-28 md:pl-[calc(17.5rem+1.5rem)] md:pr-6 md:pt-28 lg:pr-8">
                    <div className="w-full">
                    <E2eeUnlockBanner />
                    <FirebaseRoleBanner />
                    <ErrorBoundary>
                        {renderContent()}
                    </ErrorBoundary>
                    </div>
                </main>
                </div>

            {showSyncMenu && (
                <div className="app-overlay fixed inset-0 z-[100] flex items-center justify-center p-4" onClick={() => setShowSyncMenu(false)}>
                    <div className="app-modal w-full max-w-md overflow-hidden rounded-panel animate-fade-in-down" onClick={(event) => event.stopPropagation()}>
                        <div className="flex items-center justify-between border-b border-app-border bg-slate-50/80 p-5">
                            <h3 className="flex items-center gap-2 text-lg font-bold text-app-text">
                                <i className="bi bi-cloud-check text-teal-600"></i>
                                Menu Sinkronisasi
                            </h3>
                            <button onClick={() => setShowSyncMenu(false)} className="flex h-10 w-10 items-center justify-center rounded-full border border-app-border bg-white text-app-textMuted hover:bg-teal-50 hover:text-app-text">
                                <i className="bi bi-x-lg"></i>
                            </button>
                        </div>
                        <div className="space-y-4 p-6">
                            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs">
                                <div>
                                    <span className="block font-semibold text-slate-500">Terakhir Setor (Push)</span>
                                    <span className="mt-0.5 block font-bold text-slate-800">
                                        {settings.cloudSyncConfig?.lastPushAt
                                            ? new Date(settings.cloudSyncConfig.lastPushAt).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })
                                            : settings.cloudSyncConfig?.lastSync
                                                ? new Date(settings.cloudSyncConfig.lastSync).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })
                                                : 'Belum pernah'}
                                    </span>
                                </div>
                                <div className="border-l border-slate-200 pl-2.5">
                                    <span className="block font-semibold text-slate-500">Master Diunduh (Pull)</span>
                                    <span className="mt-0.5 block font-bold text-slate-800">
                                        {settings.cloudSyncConfig?.lastPullAt
                                            ? new Date(settings.cloudSyncConfig.lastPullAt).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })
                                            : settings.cloudSyncConfig?.lastSync
                                                ? new Date(settings.cloudSyncConfig.lastSync).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })
                                                : 'Belum pernah'}
                                    </span>
                                </div>
                            </div>
                            {pendingChanges > 0 && (
                                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 p-3 text-xs text-amber-900">
                                    <i className="bi bi-exclamation-circle-fill mt-0.5 text-sm text-amber-600"></i>
                                    <div>
                                        <span className="font-bold">{pendingChanges} perubahan lokal belum disetor.</span> Data lokal Anda tetap terlindungi dan tidak akan tertimpa saat mengunduh Master Data.
                                    </div>
                                </div>
                            )}
                            {canManageSync ? (
                                <>
                                    <p className="mb-2 text-sm app-text-secondary">
                                        {currentUser?.role === 'admin' ? 'Anda login sebagai Admin (Pusat).' : 'Anda memiliki hak akses Wakil Admin.'} Kelola data master dan gabungkan perubahan dari staff.
                                    </p>
                                    <div className="grid grid-cols-1 gap-2">
                                        <button onClick={() => executeSync('admin_publish')} className="group flex w-full items-center rounded-[18px] border border-app-border bg-white p-3 text-left transition-colors hover:border-teal-200 hover:bg-teal-50/70">
                                            <div className="mr-4 flex h-10 w-10 items-center justify-center rounded-full border border-teal-200 bg-teal-50 text-teal-700"><i className="bi bi-cloud-arrow-up-fill text-xl"></i></div>
                                            <div className="flex-1">
                                                <div className="flex items-start justify-between">
                                                    <h4 className="font-bold text-app-text">Publikasikan Master</h4>
                                                    {pendingChanges > 0 && <span className="rounded-full border border-app-warning/20 bg-app-warning/15 px-1.5 text-[10px] font-bold text-app-warning">Delta: {pendingChanges}</span>}
                                                </div>
                                                <p className="text-xs app-text-muted">Kirim database lokal ke Cloud.</p>
                                            </div>
                                        </button>
                                        <button onClick={() => executeSync('down')} className="group flex w-full items-center rounded-[18px] border border-app-border bg-white p-3 text-left transition-colors hover:border-orange-200 hover:bg-orange-50/70">
                                            <div className="mr-4 flex h-10 w-10 items-center justify-center rounded-full border border-orange-200 bg-orange-50 text-orange-600"><i className="bi bi-cloud-download-fill text-xl"></i></div>
                                            <div>
                                                <h4 className="font-bold text-app-text">Ambil Data Terbaru</h4>
                                                <p className="text-xs app-text-muted">Unduh data master dari Admin lain.</p>
                                            </div>
                                        </button>
                                        <button onClick={() => { setShowSyncMenu(false); setCurrentPage(Page.SyncAdmin); }} className="group flex w-full items-center rounded-[18px] border border-app-border bg-white p-3 text-left transition-colors hover:border-emerald-200 hover:bg-emerald-50/70">
                                            <div className="mr-4 flex h-10 w-10 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-600"><i className="bi bi-inbox-fill text-xl"></i></div>
                                            <div>
                                                <h4 className="font-bold text-app-text">Kelola Inbox Staff</h4>
                                                <p className="text-xs app-text-muted">Gabungkan update data dari Staff.</p>
                                            </div>
                                        </button>
                                    </div>
                                </>
                            ) : (
                                <>
                                    <p className="mb-2 text-sm app-text-secondary">Anda login sebagai Staff. Kirim pekerjaan Anda atau ambil data terbaru dari pusat.</p>
                                    <button onClick={() => executeSync('up')} className="group flex w-full items-center rounded-[18px] border border-app-border bg-white p-4 text-left transition-colors hover:border-teal-200 hover:bg-teal-50/70">
                                        <div className="mr-4 flex h-10 w-10 items-center justify-center rounded-full border border-teal-200 bg-teal-50 text-teal-700"><i className="bi bi-send-fill text-xl"></i></div>
                                        <div className="flex-1">
                                            <div className="flex items-start justify-between">
                                                <h4 className="font-bold text-app-text">Kirim Perubahan</h4>
                                                {pendingChanges > 0 && <span className="rounded-full border border-app-warning/20 bg-app-warning/15 px-1.5 text-[10px] font-bold text-app-warning">Belum Kirim: {pendingChanges}</span>}
                                            </div>
                                            <p className="text-xs app-text-muted">Kirim data yang baru saya input ({pendingChanges} item).</p>
                                        </div>
                                    </button>
                                    <button onClick={() => executeSync('down')} className="group flex w-full items-center rounded-[18px] border border-app-border bg-white p-4 text-left transition-colors hover:border-orange-200 hover:bg-orange-50/70">
                                        <div className="mr-4 flex h-10 w-10 items-center justify-center rounded-full border border-orange-200 bg-orange-50 text-orange-600"><i className="bi bi-cloud-download-fill text-xl"></i></div>
                                        <div>
                                            <h4 className="font-bold text-app-text">Ambil Master Data</h4>
                                            <p className="text-xs app-text-muted">Ambil data gabungan terbaru dari Admin.</p>
                                        </div>
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {showQuickHelp && (
                <div className="app-overlay fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-4" onClick={closeQuickHelp}>
                    <div className="app-modal flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-panel" onClick={(event) => event.stopPropagation()}>
                        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-app-border bg-slate-50/80 px-4 py-3.5 sm:px-5 sm:py-4">
                            <div className="min-w-0">
                                <h3 className="truncate text-base font-bold text-app-text sm:text-lg">Quick Help eSantri Web</h3>
                                <p className="truncate text-xs app-text-muted">Ringkasan fitur &amp; arsitektur terbaru aplikasi</p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                                <a
                                    href="/landing"
                                    onClick={(event) => {
                                        event.preventDefault();
                                        closeQuickHelp();
                                        window.history.pushState({}, '', '/landing');
                                        window.dispatchEvent(new PopStateEvent('popstate'));
                                    }}
                                    className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-full border border-app-border bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 shadow-2xs transition-colors hover:border-teal-200 hover:bg-teal-50"
                                >
                                    <i className="bi bi-window-sidebar text-teal-700"></i>
                                    <span>Landing Page</span>
                                </a>
                                <button onClick={closeQuickHelp} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-app-border bg-white text-app-textMuted hover:bg-teal-50 hover:text-app-text" aria-label="Tutup Quick Help">
                                    <i className="bi bi-x-lg"></i>
                                </button>
                            </div>
                        </div>
                        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5 md:p-6">
                            <div className="flex items-start gap-3.5 rounded-xl border border-app-border bg-app-surface p-4 sm:gap-4">
                                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-teal-200 bg-teal-50 text-teal-700">
                                    <i className={`bi ${currentQuickHelpSlide.icon} text-xl`}></i>
                                </div>
                                <div className="min-w-0 flex-1">
                                    <h4 className="text-base font-bold text-app-text">{currentQuickHelpSlide.title}</h4>
                                    <p className="mt-1 text-sm app-text-secondary">{currentQuickHelpSlide.body}</p>
                                    {currentQuickHelpSlide.ctaLabel && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setCurrentPage(Page.Tentang);
                                                setTentangTab('panduan');
                                                setPanduanSection(null);
                                                closeQuickHelp();
                                            }}
                                            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 transition-colors hover:bg-teal-100"
                                        >
                                            <i className="bi bi-box-arrow-up-right"></i>
                                            <span>{currentQuickHelpSlide.ctaLabel}</span>
                                        </button>
                                    )}
                                </div>
                            </div>
                            <ul className="space-y-2">
                                {currentQuickHelpSlide.points.map((point, idx) => (
                                    <li key={idx} className="flex items-start gap-2 text-sm app-text-secondary">
                                        <i className="bi bi-dot mt-[2px] shrink-0 text-base text-teal-700"></i>
                                        <span>{point}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-app-border bg-slate-50/70 px-4 py-3.5 sm:px-6">
                            <div className="flex items-center gap-1.5">
                                {QUICK_HELP_SLIDES.map((_, idx) => (
                                    <button
                                        key={idx}
                                        type="button"
                                        onClick={() => setQuickHelpIndex(idx)}
                                        className={`h-2.5 rounded-full transition-all ${idx === quickHelpIndex ? 'w-6 bg-teal-600' : 'w-2.5 bg-slate-300 hover:bg-slate-400'}`}
                                        aria-label={`Ke slide ${idx + 1}`}
                                    />
                                ))}
                            </div>
                            <div className="ml-auto flex shrink-0 flex-nowrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setQuickHelpIndex((prev) => (prev - 1 + QUICK_HELP_SLIDES.length) % QUICK_HELP_SLIDES.length)}
                                    className="app-button-secondary min-h-[40px] whitespace-nowrap px-3 py-2 text-xs"
                                >
                                    <i className="bi bi-arrow-left"></i>
                                    <span>Sebelumnya</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setQuickHelpIndex((prev) => (prev + 1) % QUICK_HELP_SLIDES.length)}
                                    className="app-button-primary min-h-[40px] whitespace-nowrap px-3.5 py-2 text-xs"
                                >
                                    <span>Berikutnya</span>
                                    <i className="bi bi-arrow-right"></i>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const App: React.FC = () => {
  const [routeMode, setRouteMode] = useState(() => resolveAppRouteMode(window.location));

  useEffect(() => {
    const syncRoute = () => {
      setRouteMode(resolveAppRouteMode(window.location));
    };
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  useEffect(() => {
    setRecorderActivePage(routeMode === 'landing' ? 'LandingPage' : 'AppRoot');
    if (routeMode !== 'landing') {
      applyRouteSeo(routeMode);
    }
  }, [routeMode]);

  const handleOpenAppFromLanding = () => {
    if (window.location.pathname !== '/' || window.location.search || window.location.hash) {
      window.history.pushState({}, '', '/');
    }
    setRouteMode('app');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  if (routeMode === 'landing') {
    return (
      <ErrorBoundary>
        <Suspense fallback={<LoadingFallback />}>
          <LandingPage onOpenApp={handleOpenAppFromLanding} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <>
      <ErrorBoundary>
          <UIProvider>
              <SettingsProvider>
                  <FirebaseProvider>
                      <AuthProvider>
                          <SantriProvider>
                              <FinanceProvider>
                                  <AppProvider>
                                      <AppContent />
                                  </AppProvider>
                              </FinanceProvider>
                          </SantriProvider>
                      </AuthProvider>
                  </FirebaseProvider>
              </SettingsProvider>
          </UIProvider>
      </ErrorBoundary>
      <GlobalErrorReportViewport />
    </>
  );
};


export default App;
