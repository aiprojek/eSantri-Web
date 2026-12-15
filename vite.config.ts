
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';

function pwaVersionPlugin(buildTimestamp: string): Plugin {
  return {
    name: 'pwa-version-plugin',
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      if (!fs.existsSync(distDir)) return;

      // 1. Generate version.json in dist for live version checking
      const versionData = {
        version: buildTimestamp,
        buildDate: new Date().toISOString(),
      };
      fs.writeFileSync(
        path.join(distDir, 'version.json'),
        JSON.stringify(versionData, null, 2),
        'utf8'
      );

      // 2. Inject build timestamp into dist/sw.js so the service worker bytecode
      // differs on every build, triggering immediate browser update detection
      const swDistPath = path.join(distDir, 'sw.js');
      if (fs.existsSync(swDistPath)) {
        let swContent = fs.readFileSync(swDistPath, 'utf8');
        swContent = swContent.replace(/__BUILD_TIMESTAMP__/g, buildTimestamp);
        fs.writeFileSync(swDistPath, swContent, 'utf8');
      }

      // 3. Emit dedicated dist/landing.html with tailored SEO, OpenGraph, and FAQPage JSON-LD
      // so social crawlers and search bots visiting /landing receive full landing metadata immediately
      const indexDistPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexDistPath)) {
        const landingTitle = 'eSantri Web — Sistem Manajemen Pondok Pesantren Gratis';
        const landingDesc =
          'Aplikasi manajemen pondok pesantren gratis, offline-first, dan open source. Kelola santri, PSB online, tahfizh, rapor digital, SPP, asrama & cloud sync.';
        const landingUrl = 'https://esantriweb.aiprojek01.my.id/landing';
        const faqSchema = JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: [
            {
              '@type': 'Question',
              name: 'Apakah eSantri Web benar-benar gratis digunakan oleh pondok pesantren?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'Ya. Seluruh fitur utama eSantri Web dapat digunakan secara gratis tanpa batas jumlah santri dan tanpa biaya langganan bulanan, dirilis secara terbuka di bawah lisensi GNU GPL v3.0.',
              },
            },
            {
              '@type': 'Question',
              name: 'Apakah aplikasi tetap bisa dipakai jika koneksi internet di pondok tidak stabil?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'Bisa. eSantri Web dirancang offline-first menggunakan penyimpanan lokal peramban (IndexedDB) dan dapat disinkronkan ke cloud ketika internet terhubung.',
              },
            },
            {
              '@type': 'Question',
              name: 'Bagaimana jika data ingin diakses bersama oleh bendahara, bagian akademik, dan panitia PSB?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'Anda dapat mengaktifkan Mode Multi-User dan memilih sinkronisasi real-time (Firebase, Supabase, Cloudflare D1) atau Hub & Spoke (Cloudflare R2, Dropbox, WebDAV).',
              },
            },
          ],
        });

        let landingHtml = fs.readFileSync(indexDistPath, 'utf8');
        landingHtml = landingHtml
          .replace(
            /<title>[\s\S]*?<\/title>/,
            `<title>${landingTitle}</title>`
          )
          .replace(
            /<link rel="canonical" href="[^"]*"\s*\/>/,
            `<link rel="canonical" href="${landingUrl}" />`
          )
          .replace(
            /https:\/\/esantriweb\.aiprojek01\.my\.id\/(?=")/g,
            landingUrl
          )
          .replace(
            /eSantri Web — Sistem Manajemen Pondok Pesantren Modern/g,
            landingTitle
          )
          .replace(
            /Kelola data santri, PSB online, mutaba'ah tahfizh, absensi, rapor digital, dan keuangan SPP pondok pesantren secara offline-first\./g,
            landingDesc
          )
          .replace(
            '</head>',
            `    <script type="application/ld+json" data-esantri-faq-schema="true">${faqSchema}</script>\n  </head>`
          )
          .replace(
            '<div id="root"></div>',
            '<div id="root"></div>\n    <noscript><main style="max-width:760px;margin:2rem auto;padding:1rem;font-family:sans-serif"><h1>eSantri Web — Sistem Manajemen Pondok Pesantren Gratis &amp; Open Source</h1><p>Kelola database santri, PSB online, mutaba\'ah tahfizh, absensi harian, rapor digital, keuangan SPP, asrama, dan koperasi secara offline-first dengan sinkronisasi multi-user cloud.</p><p><a href="https://esantriweb.aiprojek01.my.id/">Buka Aplikasi eSantri Web</a></p></main></noscript>'
          );

        fs.writeFileSync(path.join(distDir, 'landing.html'), landingHtml, 'utf8');
      }
    },
  };
}

const manualChunks = (id: string) => {
  if (!id.includes('node_modules')) return;

  if (id.includes('/react/') || id.includes('react-dom') || id.includes('scheduler')) {
    return 'vendor-react';
  }
  if (id.includes('/firebase/auth/')) {
    return 'vendor-firebase-auth';
  }
  if (id.includes('/firebase/firestore/lite/')) {
    return 'vendor-firebase-firestore-lite';
  }
  if (id.includes('/firebase/firestore/')) {
    return 'vendor-firebase-firestore';
  }
  if (id.includes('/firebase/storage/')) {
    return 'vendor-firebase-storage';
  }
  if (id.includes('/firebase/app/')) {
    return 'vendor-firebase-app';
  }
  if (id.includes('html2canvas')) {
    return 'vendor-html2canvas';
  }
  if (id.includes('jspdf')) {
    return 'vendor-jspdf';
  }
  if (id.includes('/xlsx/')) {
    return 'vendor-xlsx';
  }
  if (id.includes('/jszip/')) {
    return 'vendor-jszip';
  }
  if (id.includes('/recharts/') || id.includes('/d3-')) {
    return 'vendor-charts';
  }
  if (id.includes('/dexie/') || id.includes('dexie-react-hooks')) {
    return 'vendor-dexie';
  }
  if (id.includes('react-hook-form')) {
    return 'vendor-forms';
  }
  if (id.includes('react-virtuoso')) {
    return 'vendor-virtuoso';
  }
  if (id.includes('/webdav/')) {
    return 'vendor-webdav';
  }
  if (id.includes('/@supabase/')) {
    return 'vendor-supabase';
  }
  if (id.includes('/date-fns/')) {
    return 'vendor-date';
  }
  if (id.includes('/motion/')) {
    return 'vendor-motion';
  }
};

export default defineConfig(({ mode }) => {
  const isTauriMode = mode === 'tauri-production';
  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, '0');
  const buildTimestamp = `${pad(now.getDate())}${pad(now.getMonth() + 1)}${now.getFullYear()}.${pad(now.getHours())}${pad(now.getMinutes())}`;

  return {
    plugins: [react(), pwaVersionPlugin(buildTimestamp)],
    clearScreen: false,
    define: {
      __APP_VERSION__: JSON.stringify(buildTimestamp),
    },
    resolve: {
      dedupe: ['dexie', 'dexie-react-hooks', 'react', 'react-dom'],
    },
    optimizeDeps: {
      include: ['dexie', 'dexie-react-hooks'],
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      strictPort: true,
    },
    envPrefix: ['VITE_', 'TAURI_'],
    build: {
      outDir: 'dist',
      target: isTauriMode
        ? (process.env.TAURI_PLATFORM == 'windows' ? 'chrome105' : 'safari13')
        : 'es2020',
      minify: !process.env.TAURI_DEBUG ? 'esbuild' : false,
      sourcemap: !!process.env.TAURI_DEBUG,
      rollupOptions: {
        output: {
          manualChunks,
        },
      },
    },
  };
});
