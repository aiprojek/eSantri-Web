import { PondokSettings, PortalConfig } from '../types';
import { encodePortalKey, PORTAL_CIPHER_KEY } from '../services/portalGasService';
import { isSupabaseSecretKey } from '../services/psbCloudService';
import { buildStandalonePortalCryptoJsHelper } from '../services/e2eeService';
import { activeFirebaseConfig, isFirebaseClientConfigReady } from '../firebaseApp';
import { auth as firebaseAuth } from '../firebaseAuth';

export const THEME_PALETTES: Record<string, { primary: string; primaryDark: string; primaryLight: string; border: string; gradientFrom: string; gradientTo: string }> = {
    teal: { primary: '#0d9488', primaryDark: '#0f766e', primaryLight: '#f0fdfa', border: '#99f6e4', gradientFrom: '#0f766e', gradientTo: '#0e7490' },
    blue: { primary: '#2563eb', primaryDark: '#1d4ed8', primaryLight: '#eff6ff', border: '#bfdbfe', gradientFrom: '#1d4ed8', gradientTo: '#0284c7' },
    indigo: { primary: '#4f46e5', primaryDark: '#4338ca', primaryLight: '#eef2ff', border: '#c7d2fe', gradientFrom: '#4338ca', gradientTo: '#2563eb' },
    slate: { primary: '#334155', primaryDark: '#1e293b', primaryLight: '#f8fafc', border: '#cbd5e1', gradientFrom: '#1e293b', gradientTo: '#334155' },
    rose: { primary: '#e11d48', primaryDark: '#be123c', primaryLight: '#fff1f2', border: '#fecdd3', gradientFrom: '#be123c', gradientTo: '#db2777' },
    emerald: { primary: '#059669', primaryDark: '#047857', primaryLight: '#ecfdf5', border: '#a7f3d0', gradientFrom: '#047857', gradientTo: '#0d9488' },
    cyan: { primary: '#0891b2', primaryDark: '#0e7490', primaryLight: '#ecfeff', border: '#a5f3fc', gradientFrom: '#0e7490', gradientTo: '#0284c7' },
};

export const generateStandalonePortalHtml = (settings: PondokSettings, portalConfig: PortalConfig): string => {
    const portalId = (portalConfig.portalId || 'default-portal').trim();
    const gasEndpoint = (portalConfig.gasEndpoint || '').trim();
    const gasPublicKey = (portalConfig.gasPublicKey || portalConfig.gasApiKey || '').trim();
    const rawSupabaseKey = (portalConfig.supabaseAnonKey || '').trim();
    if (portalConfig.provider === 'supabase' && isSupabaseSecretKey(rawSupabaseKey)) {
        throw new Error('Dilarang memasukkan sb_secret_ key ke HTML Mandiri! Gunakan Publishable / Anon Public Key.');
    }
    const safeSupabaseAnonKey = isSupabaseSecretKey(rawSupabaseKey) ? '' : rawSupabaseKey;
    const firebaseDocId = (settings.cloudSyncConfig?.firebasePairedTenantId || firebaseAuth?.currentUser?.uid || portalId).trim();
    const embeddedFirebaseConfig = isFirebaseClientConfigReady && portalConfig.provider === 'firebase'
        ? {
            projectId: activeFirebaseConfig.projectId,
            apiKey: activeFirebaseConfig.apiKey,
            databaseId: activeFirebaseConfig.firestoreDatabaseId || '(default)',
        }
        : null;

    // Enkripsi kredensial GAS menjadi string tersamar (ep2_...) - hanya PUBLIC_KEY, tidak pernah ADMIN_KEY
    const encryptedVault = encodePortalKey(gasEndpoint, portalId, gasPublicKey);
    const cipherKeyBytes = Array.from(new TextEncoder().encode(PORTAL_CIPHER_KEY));

    const themeKey = portalConfig.theme || 'teal';
    const palette = THEME_PALETTES[themeKey] || THEME_PALETTES.teal;

    const initialPublicSettings = {
        namaYayasan: settings.namaYayasan || '',
        namaPonpes: settings.namaPonpes || 'Pondok Pesantren',
        alamat: settings.alamat || '',
        telepon: settings.telepon || '',
        logoPonpesUrl: settings.logoPonpesUrl || '',
        tahunAjaranAktif: settings.tahunAjaranAktif || '',
        semesterAktif: settings.semesterAktif || 'Ganjil',
        jenjang: settings.jenjang || [],
        kelas: settings.kelas || [],
        rombel: settings.rombel || [],
        portalConfig: {
            portalRequirePin: Boolean(portalConfig.portalRequirePin),
            theme: portalConfig.theme || 'teal',
            showFinance: portalConfig.showFinance !== false,
            showAcademic: portalConfig.showAcademic !== false,
            showAttendance: portalConfig.showAttendance !== false,
            showTahfizh: portalConfig.showTahfizh !== false,
            showHealth: portalConfig.showHealth !== false,
            showLibrary: portalConfig.showLibrary !== false,
            welcomeMessage: portalConfig.welcomeMessage || 'Selamat Datang di Portal Wali Santri',
            announcement: portalConfig.announcement || '',
            announcementPosts: portalConfig.announcementPosts || [],
            contacts: portalConfig.contacts || [],
            customLinks: portalConfig.customLinks || [],
        },
    };

    const safeInitialJson = JSON.stringify(initialPublicSettings).replace(/</g, '\\u003c');

    return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Portal Wali Santri - ${(settings.namaPonpes || 'eSantri').replace(/"/g, '&quot;')}</title>
  <meta name="description" content="Portal informasi resmi wali santri ${(settings.namaPonpes || '').replace(/"/g, '&quot;')} - Keuangan, Akademik, Presensi, Tahfizh, Kesehatan & Perpustakaan." />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css" />
  <style>
    :root {
      --p-color: ${palette.primary};
      --p-dark: ${palette.primaryDark};
      --p-light: ${palette.primaryLight};
      --p-border: ${palette.border};
      --p-grad-from: ${palette.gradientFrom};
      --p-grad-to: ${palette.gradientTo};
    }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body {
      min-height: 100vh;
      background: linear-gradient(135deg, #f8fafc 0%, #ecfeff 50%, var(--p-light) 100%);
      color: #1e293b;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .portal-shell {
      width: 100%;
      max-width: 480px;
      background: #ffffff;
      border-radius: 24px;
      border: 1px solid var(--p-border);
      box-shadow: 0 20px 50px -12px rgba(15, 23, 42, 0.14);
      padding: 28px 24px;
      transition: max-width 0.25s ease;
    }
    .portal-shell.is-dashboard { max-width: 960px; padding: 24px; }
    .logo-wrap {
      width: 72px; height: 72px; border-radius: 50%; margin: 0 auto 12px;
      display: flex; align-items: center; justify-content: center;
      background: var(--p-color); color: #fff; font-size: 28px; font-weight: 800;
      overflow: hidden; border: none;
    }
    .logo-wrap img { width: 100%; height: 100%; object-fit: contain; background: #fff; padding: 4px; border: none; outline: none; }
    .eyebrow { color: #d97706; font-size: 11px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; margin: 4px 0 6px; }
    .title { font-size: 22px; font-weight: 800; color: #0f172a; line-height: 1.25; }
    .subtitle { font-size: 13px; color: #64748b; line-height: 1.5; }
    .form-group { text-align: left; margin-bottom: 16px; }
    .form-label { display: block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #475569; margin-bottom: 6px; }
    .form-input {
      width: 100%; padding: 11px 14px; font-size: 14px; border-radius: 12px;
      border: 1px solid #cbd5e1; outline: none; transition: border-color 0.2s, box-shadow 0.2s;
    }
    .form-input:focus { border-color: var(--p-color); box-shadow: 0 0 0 3px var(--p-border); }
    .btn-primary {
      width: 100%; padding: 12px 18px; border: none; border-radius: 12px;
      background: var(--p-color); color: #fff; font-size: 14px; font-weight: 700;
      cursor: pointer; transition: background 0.2s, transform 0.1s;
      display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    }
    .btn-primary:hover { background: var(--p-dark); }
    .btn-primary:disabled { opacity: 0.65; cursor: not-allowed; }
    .notice-box {
      margin-top: 12px; padding: 10px 14px; border-radius: 10px; font-size: 12px;
      background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; text-align: center;
    }
    .hero-banner {
      background: linear-gradient(135deg, var(--p-grad-from), var(--p-grad-to));
      color: #fff; border-radius: 18px; padding: 20px; text-align: left;
      display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px;
    }
    .kpi-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 16px; }
    @media (min-width: 768px) { .kpi-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    .kpi-card {
      background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 14px; text-align: left;
      box-shadow: 0 1px 3px rgba(0,0,0,0.03); min-width: 0;
    }
    .kpi-label { font-size: 11px; color: #64748b; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .kpi-val { font-size: 17px; font-weight: 800; color: #0f172a; margin-top: 4px; word-break: break-word; }
    .tab-bar {
      display: flex; gap: 8px; overflow-x: auto; padding: 10px; margin-top: 16px;
      background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px;
      scrollbar-width: none; -ms-overflow-style: none; -webkit-overflow-scrolling: touch;
    }
    .tab-bar::-webkit-scrollbar { display: none; }
    .tab-btn {
      flex-shrink: 0; padding: 8px 14px; border-radius: 10px; font-size: 12px; font-weight: 700;
      border: 1px solid #e2e8f0; background: #fff; color: #475569; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px; transition: all 0.15s; white-space: nowrap;
    }
    .tab-btn.active { background: var(--p-color); color: #fff; border-color: var(--p-color); }
    .panel-card {
      margin-top: 14px; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px;
      padding: 18px; text-align: left;
    }
    .panel-head {
      display: flex; flex-direction: column; align-items: flex-start; gap: 4px;
      border-bottom: 1px solid #f1f5f9; padding-bottom: 10px; margin-bottom: 12px;
    }
    @media (min-width: 640px) {
      .panel-head { flex-direction: row; align-items: center; justify-content: space-between; }
    }
    .rapor-summary-head {
      display: flex; flex-direction: column; align-items: flex-start; gap: 6px;
      border-bottom: 1px solid var(--p-border); padding-bottom: 8px; margin-bottom: 8px;
    }
    @media (min-width: 640px) {
      .rapor-summary-head { flex-direction: row; align-items: center; justify-content: space-between; }
    }
    .badge {
      display: inline-flex; align-items: center; gap: 4px; padding: 3px 9px;
      border-radius: 999px; font-size: 11px; font-weight: 700;
    }
    .table-clean { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
    .table-clean th { background: #f8fafc; color: #475569; font-weight: 700; text-align: left; padding: 9px 10px; border-bottom: 1px solid #e2e8f0; }
    .table-clean td { padding: 9px 10px; border-bottom: 1px solid #f1f5f9; color: #334155; }
    .chip-link {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px;
      border-radius: 999px; font-size: 11px; font-weight: 600; text-decoration: none;
      background: var(--p-light); color: var(--p-dark); border: 1px solid var(--p-border); max-width: 100%;
    }
    .chip-link span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .info-grid { display: grid; grid-template-columns: 1fr; gap: 10px; }
    @media (min-width: 640px) { .info-grid { grid-template-columns: repeat(2, 1fr); } }
    .info-item { padding: 10px 12px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; min-width: 0; }
    .info-item-label { font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 700; }
    .info-item-val { font-size: 13px; font-weight: 700; color: #0f172a; margin-top: 2px; word-break: break-word; }

    @media (max-width: 520px) {
      body { padding: 8px; }
      .portal-shell { padding: 20px 14px; border-radius: 18px; }
      .portal-shell.is-dashboard { padding: 14px 10px; border-radius: 18px; }
      .hero-banner { flex-direction: column; align-items: stretch; gap: 10px; padding: 15px 12px; border-radius: 14px; }
      .hero-banner #btn-logout { align-self: flex-start; }
      .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 8px; margin-top: 10px; }
      .kpi-card { padding: 10px 8px; border-radius: 12px; }
      .kpi-val { font-size: 14px; }
      .tab-bar { padding: 6px; gap: 6px; border-radius: 12px; margin-top: 10px; }
      .tab-btn { padding: 6px 10px; font-size: 11px; }
      .panel-card { padding: 14px 10px; border-radius: 14px; margin-top: 10px; }
      .table-clean th, .table-clean td { padding: 7px 6px; font-size: 11px; }
      .title { font-size: 18px; }
      .subtitle { font-size: 12px; }
      .form-input { padding: 9px 12px; font-size: 13px; }
      .btn-primary { padding: 10px 14px; font-size: 13px; }
    }
  </style>
</head>
<body>
  <div id="app" class="portal-shell"></div>

  <script>
${buildStandalonePortalCryptoJsHelper()}
    (function() {
      const __PORTAL_META__ = ${JSON.stringify({
          provider: portalConfig.provider || 'gas',
          portalId: portalId,
          firebaseDocId: firebaseDocId,
          firebaseConfig: embeddedFirebaseConfig,
          cloudflareWorkerUrl: portalConfig.cloudflareWorkerUrl || '',
          supabaseUrl: portalConfig.supabaseUrl || '',
          supabaseAnonKey: safeSupabaseAnonKey,
          supabaseTable: portalConfig.supabaseTable || 'portal_data',
          e2eePortal: Boolean(settings.e2eeConfig?.enabled && settings.e2eeConfig?.modules?.portal),
          portalRequirePin: Boolean(portalConfig.portalRequirePin),
      })};
      const __PORTAL_VAULT__ = "${encryptedVault}";
      const __KEY_BYTES__ = ${JSON.stringify(cipherKeyBytes)};
      let state = {
        settings: ${safeInitialJson},
        updatedAt: "",
        santriSummaryFallback: [],
        loggedInSantri: null,
        activeTab: "keuangan",
        nisInput: localStorage.getItem("esantri_saved_nis") || "",
        dobInput: "",
        pinInput: "",
        rememberNis: true,
        isLoggingIn: false,
        loginNotice: "",
        syncStatus: "Memuat pembaruan..."
      };

      const PALETTES = ${JSON.stringify(THEME_PALETTES)};

      function applyTheme(themeId) {
        const p = PALETTES[themeId] || PALETTES.teal;
        const r = document.documentElement.style;
        r.setProperty('--p-color', p.primary);
        r.setProperty('--p-dark', p.primaryDark);
        r.setProperty('--p-light', p.primaryLight);
        r.setProperty('--p-border', p.border);
        r.setProperty('--p-grad-from', p.gradientFrom);
        r.setProperty('--p-grad-to', p.gradientTo);
      }

      function unlockVault(cipher) {
        try {
          if (!cipher || !cipher.startsWith("ep2_")) return null;
          let b64 = cipher.slice(4).replace(/-/g, "+").replace(/_/g, "/");
          while (b64.length % 4 !== 0) b64 += "=";
          const bin = atob(b64);
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) {
            out[i] = bin.charCodeAt(i) ^ __KEY_BYTES__[i % __KEY_BYTES__.length] ^ ((i * 31) & 0xff);
          }
          return JSON.parse(new TextDecoder().decode(out));
        } catch (e) {
          return null;
        }
      }

      function esc(str) {
        return String(str == null ? "" : str)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      }

      function formatRp(num) {
        return "Rp " + Number(num || 0).toLocaleString("id-ID");
      }

      function normalizeUrl(raw, icon) {
        const v = String(raw || "").trim();
        if (!v) return "#";
        const l = v.toLowerCase();
        if (l.startsWith("http://") || l.startsWith("https://") || l.startsWith("mailto:") || l.startsWith("tel:")) return v;
        if (l.startsWith("wa.me/") || l.startsWith("t.me/")) return "https://" + v;
        if (v.includes("@") && !v.includes(" ")) return "mailto:" + v;
        const digits = v.replace(/\\D/g, "");
        if (icon === "bi-whatsapp" && digits.length >= 8) {
          return "https://wa.me/" + (digits.startsWith("0") ? "62" + digits.slice(1) : digits);
        }
        if (icon === "bi-telephone" && digits.length >= 8) return "tel:" + digits;
        return "https://" + v;
      }

      function decodeFirestoreVal(v) {
        if (!v || typeof v !== "object") return v;
        if ("stringValue" in v) return v.stringValue;
        if ("integerValue" in v) return Number(v.integerValue);
        if ("doubleValue" in v) return Number(v.doubleValue);
        if ("booleanValue" in v) return Boolean(v.booleanValue);
        if ("nullValue" in v) return null;
        if ("timestampValue" in v) return v.timestampValue;
        if ("arrayValue" in v) {
          var arr = (v.arrayValue && v.arrayValue.values) || [];
          return arr.map(decodeFirestoreVal);
        }
        if ("mapValue" in v) {
          var obj = {};
          var fields = (v.mapValue && v.mapValue.fields) || {};
          Object.keys(fields).forEach(function(k) { obj[k] = decodeFirestoreVal(fields[k]); });
          return obj;
        }
        return v;
      }

      function decodeFirestoreDoc(raw) {
        if (!raw || !raw.fields) return null;
        var out = {};
        Object.keys(raw.fields).forEach(function(k) {
          out[k] = decodeFirestoreVal(raw.fields[k]);
        });
        return out;
      }

      function firestoreRestDocUrl(path) {
        var fb = __PORTAL_META__.firebaseConfig;
        if (!fb || !fb.projectId || !fb.apiKey) return "";
        var dbId = fb.databaseId || "(default)";
        return "https://firestore.googleapis.com/v1/projects/" + encodeURIComponent(fb.projectId) +
          "/databases/" + encodeURIComponent(dbId) + "/documents/" + path + "?key=" + encodeURIComponent(fb.apiKey);
      }

      async function initPortal() {
        // 0. Firebase Firestore Public Document
        if (__PORTAL_META__.provider === "firebase" && __PORTAL_META__.firebaseConfig) {
          try {
            var fbDocId = __PORTAL_META__.firebaseDocId || __PORTAL_META__.portalId;
            var fbUrl = firestoreRestDocUrl("publicPortals/" + encodeURIComponent(fbDocId));
            if (fbUrl) {
              var resFb = await fetch(fbUrl);
              if (resFb.ok) {
                var rawFb = await resFb.json();
                var decodedFb = decodeFirestoreDoc(rawFb);
                if (decodedFb && (decodedFb.settings || decodedFb.namaPonpes)) {
                  state.settings = decodedFb.settings || decodedFb;
                  if (Array.isArray(decodedFb.santriSummary) && decodedFb.santriSummary.length > 0) {
                    state.santriSummaryFallback = decodedFb.santriSummary;
                  }
                  state.updatedAt = (decodedFb.metadata && decodedFb.metadata.updatedAt) || "";
                  state.syncStatus = "Terhubung (Firebase)";
                  if (state.settings.portalConfig && state.settings.portalConfig.theme) {
                    applyTheme(state.settings.portalConfig.theme);
                  }
                  render();
                  return;
                }
              }
            }
          } catch (eFb) {
            console.warn("Firebase init failed:", eFb);
          }
        }

        function buildSbHeaders(apiKey, extraHeaders) {
          var h = extraHeaders ? Object.assign({}, extraHeaders) : {};
          var k = String(apiKey || "").trim();
          if (k) {
            h["apikey"] = k;
            if (k.indexOf("eyJ") === 0) {
              h["Authorization"] = "Bearer " + k;
            }
          }
          return h;
        }

        // 1. Cloudflare Worker
        if (__PORTAL_META__.provider === "cloudflare" && __PORTAL_META__.cloudflareWorkerUrl) {
          try {
            const cfUrl = __PORTAL_META__.cloudflareWorkerUrl.replace(/\/+$/, "");
            const res = await fetch(cfUrl + "?action=getPortalPublicInfo&portalId=" + encodeURIComponent(__PORTAL_META__.portalId));
            if (res.ok) {
              const json = await res.json();
              if (json && json.settings) {
                state.settings = json.settings;
                state.updatedAt = json.updatedAt || json.syncedAt || "";
                state.syncStatus = "Terhubung (Cloudflare Worker)";
                if (state.settings.portalConfig && state.settings.portalConfig.theme) {
                  applyTheme(state.settings.portalConfig.theme);
                }
                render();
                return;
              }
            }
          } catch (e) {
            console.warn("Cloudflare init failed:", e);
          }
        }

        // 2. Supabase (prioritaskan RPC v2 get_portal_public_info, fallback ke legacy v1)
        if (__PORTAL_META__.provider === "supabase" && __PORTAL_META__.supabaseUrl && __PORTAL_META__.supabaseAnonKey) {
          try {
            const sbUrl = __PORTAL_META__.supabaseUrl.replace(/\/+$/, "");
            const sbKey = __PORTAL_META__.supabaseAnonKey;
            let tryLegacySb = false;
            const rpcRes = await fetch(sbUrl + "/rest/v1/rpc/get_portal_public_info", {
              method: "POST",
              headers: buildSbHeaders(sbKey, { "Content-Type": "application/json" }),
              body: JSON.stringify({ p_portal_id: __PORTAL_META__.portalId })
            });
            if (rpcRes.ok) {
              const rpcJson = await rpcRes.json();
              if (rpcJson && rpcJson.success && rpcJson.settings) {
                state.settings = rpcJson.settings;
                state.updatedAt = rpcJson.updatedAt || "";
                state.syncStatus = "Terhubung (Supabase v2)";
                if (state.settings.portalConfig && state.settings.portalConfig.theme) {
                  applyTheme(state.settings.portalConfig.theme);
                }
                render();
                return;
              }
            } else {
              const errRpcTxt = await rpcRes.text().catch(function() { return ""; });
              if (rpcRes.status === 404 || errRpcTxt.indexOf("PGRST202") !== -1) {
                tryLegacySb = true;
              }
            }
            if (tryLegacySb) {
              const tbl = __PORTAL_META__.supabaseTable || "portal_data";
              const res = await fetch(sbUrl + "/rest/v1/" + tbl + "?portal_id=eq." + encodeURIComponent(__PORTAL_META__.portalId) + "&select=payload,updated_at", {
                headers: buildSbHeaders(sbKey)
              });
              if (res.ok) {
                const rows = await res.json();
                if (Array.isArray(rows) && rows[0] && rows[0].payload) {
                  state.settings = rows[0].payload.settings || state.settings;
                  state.santriSummaryFallback = rows[0].payload.santriSummary || [];
                  state.updatedAt = rows[0].updated_at || "";
                  state.syncStatus = "Terhubung (Supabase)";
                  if (state.settings.portalConfig && state.settings.portalConfig.theme) {
                    applyTheme(state.settings.portalConfig.theme);
                  }
                  render();
                  return;
                }
              }
            }
          } catch (e) {
            console.warn("Supabase init failed:", e);
          }
        }

        // 3. Google Apps Script
        const creds = unlockVault(__PORTAL_VAULT__);
        if (!creds || !creds.g) {
          state.syncStatus = "Mode Mandiri";
          render();
          return;
        }
        try {
          const urlV2 = new URL(creds.g);
          urlV2.searchParams.set("action", "getPortalPublicInfo");
          urlV2.searchParams.set("portalId", creds.p);
          if (creds.t) urlV2.searchParams.set("apiKey", creds.t);
          const res = await fetch(urlV2.toString());
          const json = await res.json();
          if (json && json.success && json.data && json.data.settings) {
            state.settings = json.data.settings;
            state.updatedAt = json.updatedAt || (json.data.metadata && json.data.metadata.updatedAt) || "";
            state.syncStatus = "Terhubung (GAS)";
            if (state.settings.portalConfig && state.settings.portalConfig.theme) {
              applyTheme(state.settings.portalConfig.theme);
            }
            render();
            return;
          }
          // Fallback GAS v1
          const urlV1 = new URL(creds.g);
          urlV1.searchParams.set("action", "getPortalConfig");
          urlV1.searchParams.set("portalId", creds.p);
          if (creds.t) urlV1.searchParams.set("apiKey", creds.t);
          const res1 = await fetch(urlV1.toString());
          const json1 = await res1.json();
          if (json1 && json1.success && json1.data) {
            state.settings = json1.data.settings || json1.data;
            state.santriSummaryFallback = json1.data.santriSummary || [];
            state.updatedAt = (json1.data.metadata && json1.data.metadata.updatedAt) || "";
            state.syncStatus = "Terhubung (GAS)";
            if (state.settings.portalConfig && state.settings.portalConfig.theme) {
              applyTheme(state.settings.portalConfig.theme);
            }
          }
        } catch (err) {
          state.syncStatus = "Siap";
        }
        render();
      }

      function getRlStorageKey() {
        return "esantri_portal_login_rl_" + String(__PORTAL_META__.portalId || "default");
      }
      function readLoginBackoff() {
        try {
          var raw = sessionStorage.getItem(getRlStorageKey());
          if (!raw) return { fails: 0, until: 0 };
          var p = JSON.parse(raw);
          return { fails: Number(p && p.fails) || 0, until: Number(p && p.until) || 0 };
        } catch (e) {
          return { fails: 0, until: 0 };
        }
      }
      function recordLoginBackoffFailure() {
        var cur = readLoginBackoff();
        var nextFails = cur.fails + 1;
        var delaySeconds = nextFails <= 1 ? 0 : nextFails === 2 ? 2 : nextFails === 3 ? 5 : nextFails === 4 ? 15 : 30;
        var until = delaySeconds > 0 ? Date.now() + delaySeconds * 1000 : 0;
        try {
          sessionStorage.setItem(getRlStorageKey(), JSON.stringify({ fails: nextFails, until: until }));
        } catch (e) {}
        return { fails: nextFails, delaySeconds: delaySeconds, until: until };
      }
      function clearLoginBackoff() {
        try { sessionStorage.removeItem(getRlStorageKey()); } catch (e) {}
      }

      async function handleLogin(e) {
        e.preventDefault();
        var backoff = readLoginBackoff();
        if (backoff.until > Date.now()) {
          var waitSec = Math.max(1, Math.ceil((backoff.until - Date.now()) / 1000));
          state.loginNotice = "Terlalu banyak percobaan login gagal. Silakan tunggu " + waitSec + " detik sebelum mencoba lagi.";
          render();
          return;
        }

        var cryptoApi = window.__esantriPortalCrypto;
        var nisRaw = (state.nisInput || "").trim();
        var dobRaw = (state.dobInput || "").trim();
        var pinRaw = (state.pinInput || "").trim();
        var nis = cryptoApi ? cryptoApi.normalizeNis(nisRaw) : nisRaw.replace(/\\s+/g, "").toLowerCase();
        var dob = cryptoApi ? cryptoApi.normalizeDob(dobRaw) : dobRaw.slice(0, 10);
        var pinNorm = cryptoApi && cryptoApi.normalizePin ? cryptoApi.normalizePin(pinRaw) : pinRaw.replace(/\\s+/g, "").trim();
        var requirePin = Boolean((state.settings && state.settings.portalConfig && state.settings.portalConfig.portalRequirePin) || __PORTAL_META__.portalRequirePin);
        if (!nis || !dob || (requirePin && !pinNorm)) {
          state.loginNotice = requirePin
            ? "Silakan isi NIS, Tanggal Lahir, dan PIN Portal santri terlebih dahulu."
            : "Silakan isi NIS dan Tanggal Lahir santri terlebih dahulu.";
          render();
          return;
        }
        state.isLoggingIn = true;
        state.loginNotice = "";
        render();

        try {
          var pid = __PORTAL_META__.portalId || "default";
          var authHashes = [];
          var pinAuthHash = "";
          try {
            if (cryptoApi) {
              authHashes = cryptoApi.deriveAuthHashes
                ? await cryptoApi.deriveAuthHashes(pid, nisRaw, dobRaw, pinNorm)
                : [await cryptoApi.deriveAuthHash(pid, nisRaw, dobRaw, pinNorm)];
              if (pinNorm && cryptoApi.derivePinVerifyHash) {
                pinAuthHash = await cryptoApi.derivePinVerifyHash(pid, nisRaw, pinNorm);
              }
            }
          } catch (hashErr) {
            console.warn("AuthHash derivation warning:", hashErr);
          }

          async function maybeDecrypt(rec, targetPid) {
            if (!rec) return null;
            if (rec.__e2eePortal === 1 && cryptoApi) {
              return await cryptoApi.decryptRecord(rec, targetPid, nisRaw, dobRaw, pinNorm);
            }
            if (rec.pinAuthHash && rec.pinAuthHash !== pinAuthHash) {
              return null;
            }
            return rec;
          }

          // 1. Cloudflare Worker Login (kirim POST; tidak pernah kirim plaintext nis+dob via query string URL)
          if (__PORTAL_META__.provider === "cloudflare" && __PORTAL_META__.cloudflareWorkerUrl) {
            var cfUrl = __PORTAL_META__.cloudflareWorkerUrl.replace(/\\/+$/, "");
            var cfAttempts = authHashes.map(function(h) { return { n: h, d: "e2ee" }; });
            if (!__PORTAL_META__.e2eePortal) {
              cfAttempts.push({ n: nis, d: dob });
            }
            for (var ci = 0; ci < cfAttempts.length; ci++) {
              var att = cfAttempts[ci];
              var resCf = await fetch(cfUrl + "?action=loginSantri&portalId=" + encodeURIComponent(pid), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "loginSantri",
                  portalId: pid,
                  nis: att.n,
                  dob: att.d,
                  pinAuthHash: pinAuthHash || undefined
                })
              });
              if (resCf.status === 429) {
                throw new Error("Terlalu banyak percobaan login gagal. Silakan tunggu beberapa menit.");
              }
              if (resCf.ok) {
                var jsonCf = await resCf.json();
                var candidateCf = (jsonCf && jsonCf.data && jsonCf.data.santri) || (jsonCf && jsonCf.santri);
                if (jsonCf && jsonCf.success && candidateCf) {
                  var decCf = await maybeDecrypt(candidateCf, pid);
                  if (decCf) {
                    clearLoginBackoff();
                    if (state.rememberNis) localStorage.setItem("esantri_saved_nis", state.nisInput);
                    state.loggedInSantri = decCf;
                    state.isLoggingIn = false;
                    render();
                    return;
                  }
                }
              }
            }
          }

          // 2. GAS Login (POST body; kompatibel GET hanya untuk authHash dob=e2ee; tidak pernah query GET plaintext nis+dob)
          var creds = unlockVault(__PORTAL_VAULT__);
          if (creds && creds.g) {
            var gasPid = creds.p || pid;
            var gasHashes = authHashes;
            var gasPinAuthHash = pinAuthHash;
            if (cryptoApi && gasPid !== pid) {
              try {
                gasHashes = cryptoApi.deriveAuthHashes
                  ? await cryptoApi.deriveAuthHashes(gasPid, nisRaw, dobRaw, pinNorm)
                  : [await cryptoApi.deriveAuthHash(gasPid, nisRaw, dobRaw, pinNorm)];
                if (pinNorm && cryptoApi.derivePinVerifyHash) {
                  gasPinAuthHash = await cryptoApi.derivePinVerifyHash(gasPid, nisRaw, pinNorm);
                }
              } catch (e2) {}
            }
            var gasAttempts = gasHashes.map(function(h) { return { n: h, d: "e2ee", e2ee: true }; });
            if (!__PORTAL_META__.e2eePortal) {
              gasAttempts.push({ n: nis, d: dob, e2ee: false });
            }
            for (var gi = 0; gi < gasAttempts.length; gi++) {
              var ga = gasAttempts[gi];
              var json = null;
              try {
                var resPost = await fetch(creds.g, {
                  method: "POST",
                  headers: { "Content-Type": "text/plain;charset=utf-8" },
                  body: JSON.stringify({
                    action: "loginSantri",
                    portalId: gasPid,
                    apiKey: creds.t || undefined,
                    nis: ga.n,
                    dob: ga.d,
                    pinAuthHash: gasPinAuthHash || undefined
                  })
                });
                if (resPost.ok) json = await resPost.json();
              } catch (postErr) {
                json = null;
              }
              if (ga.e2ee && (!json || (json.success === false && String(json.message || "").indexOf("Action POST tidak valid") !== -1))) {
                var url = new URL(creds.g);
                url.searchParams.set("action", "loginSantri");
                url.searchParams.set("portalId", gasPid);
                url.searchParams.set("nis", ga.n);
                url.searchParams.set("dob", "e2ee");
                if (creds.t) url.searchParams.set("apiKey", creds.t);
                var res = await fetch(url.toString());
                if (res.ok) json = await res.json();
              }
              if (json && json.success && json.data && json.data.santri) {
                var decGas = await maybeDecrypt(json.data.santri, gasPid);
                if (decGas) {
                  clearLoginBackoff();
                  if (state.rememberNis) localStorage.setItem("esantri_saved_nis", state.nisInput);
                  state.loggedInSantri = decGas;
                  state.isLoggingIn = false;
                  render();
                  return;
                }
              }
            }
          }

          // 2b. Firebase Firestore Isolated Entry Lookup (tanpa bulk list)
          if (__PORTAL_META__.provider === "firebase" && __PORTAL_META__.firebaseConfig && cryptoApi && cryptoApi.deriveFirebaseEntryIds) {
            var fbTargetId = __PORTAL_META__.firebaseDocId || pid;
            var entryIds = await cryptoApi.deriveFirebaseEntryIds(pid, nisRaw, dobRaw, pinNorm);
            for (var fi = 0; fi < entryIds.length; fi++) {
              var entryUrl = firestoreRestDocUrl("publicPortals/" + encodeURIComponent(fbTargetId) + "/entries/" + encodeURIComponent(entryIds[fi]));
              if (!entryUrl) continue;
              try {
                var resEntry = await fetch(entryUrl);
                if (resEntry.ok) {
                  var rawEntry = await resEntry.json();
                  var decodedEntry = decodeFirestoreDoc(rawEntry);
                  if (decodedEntry) {
                    var decFb = await maybeDecrypt(decodedEntry, pid);
                    if (decFb) {
                      clearLoginBackoff();
                      if (state.rememberNis) localStorage.setItem("esantri_saved_nis", state.nisInput);
                      state.loggedInSantri = decFb;
                      state.isLoggingIn = false;
                      render();
                      return;
                    }
                  }
                }
              } catch (fbEntryErr) {}
            }
          }

          // 2c. Supabase v2 Server-Side RPC Login (tanpa bulk list)
          if (__PORTAL_META__.provider === "supabase" && __PORTAL_META__.supabaseUrl && __PORTAL_META__.supabaseAnonKey) {
            var sbUrlLogin = __PORTAL_META__.supabaseUrl.replace(/\\/+$/, "");
            var sbKeyLogin = String(__PORTAL_META__.supabaseAnonKey || "").trim();
            var sbHdrs = { "apikey": sbKeyLogin, "Content-Type": "application/json" };
            if (sbKeyLogin.indexOf("eyJ") === 0) sbHdrs["Authorization"] = "Bearer " + sbKeyLogin;
            var sbAttempts = authHashes.map(function(h) { return { n: h, d: "e2ee" }; });
            if (!__PORTAL_META__.e2eePortal) {
              sbAttempts.push({ n: nis, d: dob });
            }
            for (var si = 0; si < sbAttempts.length; si++) {
              var sa = sbAttempts[si];
              var resSbLogin = await fetch(sbUrlLogin + "/rest/v1/rpc/login_santri_portal", {
                method: "POST",
                headers: sbHdrs,
                body: JSON.stringify({
                  p_portal_id: pid,
                  p_nis: sa.n,
                  p_dob: sa.d,
                  p_pin_auth_hash: pinAuthHash || ""
                })
              });
              if (resSbLogin.status === 429) {
                throw new Error("Terlalu banyak percobaan login gagal. Silakan tunggu beberapa menit.");
              }
              if (!resSbLogin.ok) {
                var sbErrTxt = await resSbLogin.text().catch(function() { return ""; });
                if (sbErrTxt.indexOf("Terlalu banyak") !== -1) {
                  throw new Error("Terlalu banyak percobaan login gagal. Silakan tunggu beberapa menit.");
                }
                if (resSbLogin.status === 404 || sbErrTxt.indexOf("PGRST202") !== -1) {
                  break;
                }
                continue;
              }
              var jsonSbLogin = await resSbLogin.json();
              if (jsonSbLogin && jsonSbLogin.success && jsonSbLogin.santri) {
                var decSb = await maybeDecrypt(jsonSbLogin.santri, pid);
                if (decSb) {
                  clearLoginBackoff();
                  if (state.rememberNis) localStorage.setItem("esantri_saved_nis", state.nisInput);
                  state.loggedInSantri = decSb;
                  state.isLoggingIn = false;
                  render();
                  return;
                }
              }
            }
          }

          // 3. Fallback jika data santri tersemat (Standalone / Supabase v1 / GAS v1 / Legacy Firebase)
          var matched = (state.santriSummaryFallback || []).find(function(s) {
            if (s && s.__e2eePortal === 1) {
              return authHashes.indexOf(s.nis) !== -1;
            }
            var sNis = cryptoApi ? cryptoApi.normalizeNis(s.nis) : String(s.nis || "").replace(/\\s+/g, "").toLowerCase();
            var sDob = cryptoApi ? cryptoApi.normalizeDob(s.tanggalLahir) : String(s.tanggalLahir || "").slice(0, 10);
            if (sNis !== nis || sDob !== dob) return false;
            if (s.pinAuthHash && s.pinAuthHash !== pinAuthHash) return false;
            return true;
          });
          var decMatched = matched ? await maybeDecrypt(matched, pid) : null;
          if (decMatched) {
            clearLoginBackoff();
            if (state.rememberNis) localStorage.setItem("esantri_saved_nis", state.nisInput);
            state.loggedInSantri = decMatched;
          } else {
            var failState = recordLoginBackoffFailure();
            state.loginNotice = failState.delaySeconds > 0
              ? "Data tidak ditemukan atau kredensial tidak sesuai. Silakan tunggu " + failState.delaySeconds + " detik sebelum mencoba lagi."
              : "Data tidak ditemukan atau kredensial tidak sesuai.";
          }
        } catch (err) {
          recordLoginBackoffFailure();
          var errMsg = (err && err.message) ? String(err.message) : "";
          state.loginNotice = errMsg.indexOf("Terlalu banyak") !== -1
            ? errMsg
            : "Data tidak ditemukan atau kredensial tidak sesuai.";
        }
        state.isLoggingIn = false;
        render();
      }

      function renderAnnouncements(cfg) {
        let posts = (cfg.announcementPosts || []).filter(function(p) { return p && p.isPublished && (p.title || p.content); });
        if (posts.length === 0 && cfg.announcement && cfg.announcement.trim()) {
          posts = [{ id: "1", title: "Pengumuman Pondok", content: cfg.announcement.trim(), publishedAt: "" }];
        }
        if (posts.length === 0) return "";
        return '<div class="panel-card" style="background: var(--p-light); border-color: var(--p-border);">' +
          '<div style="font-size:12px;font-weight:800;color:var(--p-dark);margin-bottom:8px;display:flex;align-items:center;gap:6px;">' +
            '<i class="bi bi-megaphone-fill"></i> Pengumuman Resmi Pondok' +
          '</div>' +
          posts.slice(0, 3).map(function(p) {
            return '<div style="background:#fff;border:1px solid var(--p-border);border-radius:10px;padding:10px 12px;margin-top:6px;">' +
              '<div style="font-size:12px;font-weight:700;color:#0f172a;">' + esc(p.title || "Pengumuman") + '</div>' +
              '<div style="font-size:12px;color:#475569;white-space:pre-wrap;margin-top:3px;line-height:1.45;">' + esc(p.content) + '</div>' +
            '</div>';
          }).join("") +
        '</div>';
      }

      function renderActiveFeature(s, cfg) {
        const tab = state.activeTab;
        if (tab === "keuangan") {
          const bills = s.daftarTunggakan || [];
          const payments = s.pembayaranTerakhir || [];
          const mutations = s.mutasiTabungan || [];
          const totalUnpaid = s.totalTunggakan != null ? s.totalTunggakan : (s.tunggakanBulanIni || 0);
          return '<div class="panel-card">' +
            '<div class="panel-head">' +
              '<div>' +
                '<div style="font-size:13px;font-weight:800;color:#0f172a;display:flex;align-items:center;gap:6px;">' +
                  '<i class="bi bi-wallet2" style="color:var(--p-color);"></i> Rincian Tagihan &amp; Keuangan' +
                '</div>' +
                '<div style="font-size:11px;color:#64748b;margin-top:2px;">Daftar kewajiban pembayaran dan tabungan santri</div>' +
              '</div>' +
              '<span class="badge" style="background:' + (totalUnpaid > 0 ? '#fef2f2;color:#b91c1c' : '#ecfdf5;color:#047857') + ';">' +
                '<i class="bi ' + (totalUnpaid > 0 ? 'bi-exclamation-circle-fill' : 'bi-check-circle-fill') + '"></i> ' +
                (totalUnpaid > 0 ? bills.length + ' Tagihan Aktif' : 'Semua Lunas') +
              '</span>' +
            '</div>' +
            (bills.length > 0 ? (
              '<div style="margin-top:14px;">' +
                '<div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:6px;">Rincian Tagihan Belum Lunas</div>' +
                '<div style="overflow-x:auto;"><table class="table-clean">' +
                  '<thead><tr><th>Deskripsi Tagihan</th><th>Periode</th><th style="text-align:right;">Nominal</th></tr></thead>' +
                  '<tbody>' + bills.map(function(b) {
                    const cicilNote = b.sudahDicicil ? ' <span style="font-size:10px;color:#059669;">(Dicicil ' + formatRp(b.sudahDicicil) + ')</span>' : '';
                    return '<tr><td style="font-weight:600;">' + esc(b.deskripsi) + cicilNote + '</td><td>' + esc(b.bulan + '/' + b.tahun) + '</td><td style="text-align:right;font-weight:700;color:#dc2626;">' + formatRp(b.nominal) + '</td></tr>';
                  }).join("") + '</tbody>' +
                '</table></div>' +
              '</div>'
            ) : '') +
            (payments.length > 0 ? (
              '<div style="margin-top:16px;">' +
                '<div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:6px;">5 Riwayat Pembayaran Terakhir</div>' +
                '<div style="overflow-x:auto;"><table class="table-clean">' +
                  '<thead><tr><th>Tanggal</th><th>Metode</th><th>Catatan</th><th style="text-align:right;">Jumlah</th></tr></thead>' +
                  '<tbody>' + payments.map(function(p) {
                    return '<tr><td>' + esc(p.tanggal) + '</td><td>' + esc(p.metode) + '</td><td>' + esc(p.catatan || "-") + '</td><td style="text-align:right;font-weight:700;color:#059669;">' + formatRp(p.jumlah) + '</td></tr>';
                  }).join("") + '</tbody>' +
                '</table></div>' +
              '</div>'
            ) : '') +
            (mutations.length > 0 ? (
              '<div style="margin-top:16px;">' +
                '<div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:6px;">Mutasi Tabungan / Uang Saku Terakhir (Saldo: ' + formatRp(s.saldoTabungan) + ')</div>' +
                '<div style="overflow-x:auto;"><table class="table-clean">' +
                  '<thead><tr><th>Tanggal</th><th>Jenis</th><th>Keterangan</th><th style="text-align:right;">Nominal</th></tr></thead>' +
                  '<tbody>' + mutations.map(function(m) {
                    return '<tr><td>' + esc(m.tanggal) + '</td><td>' + esc(m.jenis) + '</td><td>' + esc(m.keterangan) + '</td><td style="text-align:right;font-weight:700;color:' + (m.jenis === 'Deposit' ? '#059669' : '#d97706') + ';">' + (m.jenis === 'Deposit' ? '+' : '-') + formatRp(m.jumlah) + '</td></tr>';
                  }).join("") + '</tbody>' +
                '</table></div>' +
              '</div>'
            ) : '') +
          '</div>';
        }

        if (tab === "akademik") {
          const rapor = s.raporTerakhir || null;
          const catatan = s.catatanPembinaan || [];
          return '<div class="panel-card">' +
            '<div class="panel-head">' +
              '<div>' +
                '<div style="font-size:13px;font-weight:800;color:#0f172a;display:flex;align-items:center;gap:6px;">' +
                  '<i class="bi bi-mortarboard-fill" style="color:var(--p-color);"></i> Informasi Akademik &amp; Keasramaan' +
                '</div>' +
                '<div style="font-size:11px;color:#64748b;margin-top:2px;">Data jenjang, kelas, kamar asrama, dan rapor santri</div>' +
              '</div>' +
              '<span class="badge" style="background:#ecfdf5;color:#047857;align-self:flex-start;">' +
                '<i class="bi bi-check-circle-fill"></i> ' + esc(s.statusSantri || "Aktif Mukim") +
              '</span>' +
            '</div>' +
            '<div class="info-grid">' +
              '<div class="info-item"><div class="info-item-label">Jenjang / Marhalah</div><div class="info-item-val">' + esc(s.jenjangNama || "-") + '</div></div>' +
              '<div class="info-item"><div class="info-item-label">Kelas & Rombel</div><div class="info-item-val">' + esc((s.kelasNama || "-") + " • " + (s.rombelNama || "-")) + '</div></div>' +
              '<div class="info-item"><div class="info-item-label">Wali Kelas</div><div class="info-item-val">' + esc(s.waliKelasNama || "-") + '</div></div>' +
              '<div class="info-item"><div class="info-item-label">Gedung & Kamar Asrama</div><div class="info-item-val">' + esc((s.asramaNama || "-") + " / " + (s.kamarNama || "-")) + '</div></div>' +
              '<div class="info-item"><div class="info-item-label">Musyrif / Pembina Kamar</div><div class="info-item-val">' + esc(s.musyrifNama || "-") + '</div></div>' +
              '<div class="info-item"><div class="info-item-label">Status Santri</div><div class="info-item-val">' + esc(s.statusSantri || "Aktif") + '</div></div>' +
            '</div>' +
            (rapor ? (
              '<div style="margin-top:16px;padding:12px;border-radius:12px;background:var(--p-light);border:1px solid var(--p-border);">' +
                '<div class="rapor-summary-head">' +
                  '<div>' +
                    '<div style="font-size:12px;font-weight:800;color:var(--p-dark);display:flex;align-items:center;gap:6px;">' +
                      '<i class="bi bi-mortarboard"></i> Ringkasan Rapor Terakhir (' + esc(rapor.semester) + ' - ' + esc(rapor.tahunAjaran) + ')' +
                    '</div>' +
                    '<div style="font-size:11px;color:#64748b;margin-top:2px;">Evaluasi capaian belajar &amp; nilai santri</div>' +
                    (rapor.keputusan ? '<div style="font-size:11px;font-weight:600;color:var(--p-dark);margin-top:2px;">Status: ' + esc(rapor.keputusan) + '</div>' : '') +
                  '</div>' +
                  '<span class="badge" style="background:var(--p-color);color:#fff;align-self:flex-start;">Rata-rata: ' + esc((rapor.hasNumericScores === false || (!rapor.rataRata && (!rapor.mapel || rapor.mapel.length === 0))) ? '-' : rapor.rataRata) + '</span>' +
                '</div>' +
                (rapor.mapel && rapor.mapel.length > 0 ? (
                  '<div style="overflow-x:auto;background:#fff;border-radius:8px;border:1px solid #e2e8f0;"><table class="table-clean">' +
                    '<thead><tr><th>Mata Pelajaran</th><th style="text-align:right;">Nilai</th><th>Predikat</th></tr></thead>' +
                    '<tbody>' + rapor.mapel.map(function(m) {
                      return '<tr><td style="font-weight:600;">' + esc(m.nama) + '</td><td style="text-align:right;font-weight:700;color:var(--p-dark);">' + esc(m.nilai) + '</td><td>' + esc(m.predikat || "-") + '</td></tr>';
                    }).join("") + '</tbody>' +
                  '</table></div>'
                ) : '') +
                (rapor.catatanWaliKelas ? '<div style="margin-top:8px;font-size:11px;color:#475569;font-style:italic;">Catatan Wali Kelas: "' + esc(rapor.catatanWaliKelas) + '"</div>' : '') +
              '</div>'
            ) : '') +
            (catatan.length > 0 ? (
              '<div style="margin-top:16px;">' +
                '<div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:6px;">Catatan Prestasi & Pembinaan Santri</div>' +
                '<div style="overflow-x:auto;"><table class="table-clean">' +
                  '<thead><tr><th>Tanggal</th><th>Kategori</th><th>Deskripsi</th><th>Tindak Lanjut / Keterangan</th></tr></thead>' +
                  '<tbody>' + catatan.map(function(c) {
                    const isPres = c.kategori === 'Prestasi';
                    return '<tr><td>' + esc(c.tanggal) + '</td><td><span class="badge" style="background:' + (isPres ? '#ecfdf5;color:#047857' : '#fffbeb;color:#b45309') + ';">' + esc(c.kategori) + '</span></td><td style="font-weight:600;">' + esc(c.deskripsi) + '</td><td>' + esc(c.tindakLanjut || "-") + '</td></tr>';
                  }).join("") + '</tbody>' +
                '</table></div>' +
              '</div>'
            ) : '') +
          '</div>';
        }

        if (tab === "presensi") {
          const r = s.rekapBulanIni || { hadir: 0, sakit: 0, izin: 0, alpha: 0, bulanLabel: "Bulan Ini" };
          return '<div class="panel-card">' +
            '<div class="panel-head">' +
              '<div>' +
                '<div style="font-size:13px;font-weight:800;color:#0f172a;display:flex;align-items:center;gap:6px;">' +
                  '<i class="bi bi-calendar-check-fill" style="color:var(--p-color);"></i> Kehadiran &amp; Rekap Presensi' +
                '</div>' +
                '<div style="font-size:11px;color:#64748b;margin-top:2px;">Rekapitulasi kehadiran bulan ' + esc(r.bulanLabel || "berjalan") + '</div>' +
              '</div>' +
              '<span class="badge" style="background:#ecfdf5;color:#047857;">' +
                '<i class="bi bi-check-circle-fill"></i> Kehadiran Baik' +
              '</span>' +
            '</div>' +
            '<div class="kpi-grid" style="margin-top:0;">' +
              '<div class="kpi-card" style="background:#ecfdf5;border-color:#a7f3d0;"><div class="kpi-label" style="color:#047857;">Hadir (H)</div><div class="kpi-val" style="color:#065f46;">' + Number(r.hadir || 0) + ' Hari</div></div>' +
              '<div class="kpi-card" style="background:#eff6ff;border-color:#bfdbfe;"><div class="kpi-label" style="color:#1d4ed8;">Sakit (S)</div><div class="kpi-val" style="color:#1e40af;">' + Number(r.sakit || 0) + ' Hari</div></div>' +
              '<div class="kpi-card" style="background:#fffbeb;border-color:#fde68a;"><div class="kpi-label" style="color:#b45309;">Izin (I)</div><div class="kpi-val" style="color:#92400e;">' + Number(r.izin || 0) + ' Hari</div></div>' +
              '<div class="kpi-card" style="background:#fef2f2;border-color:#fecaca;"><div class="kpi-label" style="color:#b91c1c;">Alpha (A)</div><div class="kpi-val" style="color:#991b1b;">' + Number(r.alpha || 0) + ' Hari</div></div>' +
            '</div>' +
          '</div>';
        }

        if (tab === "tahfizh") {
          const list = s.riwayatTahfizh || (s.tahfizhTerakhir ? [s.tahfizhTerakhir] : []);
          return '<div class="panel-card">' +
            '<div class="panel-head">' +
              '<div>' +
                '<div style="font-size:13px;font-weight:800;color:#0f172a;display:flex;align-items:center;gap:6px;">' +
                  '<i class="bi bi-journal-bookmark-fill" style="color:var(--p-color);"></i> Perkembangan Tahfizh Al-Qur\'an' +
                '</div>' +
                '<div style="font-size:11px;color:#64748b;margin-top:2px;">Riwayat setoran hafalan ziyadah &amp; muroja\'ah</div>' +
              '</div>' +
              '<div style="display:flex;gap:6px;">' +
                (s.totalJuzHafalan ? '<span class="badge" style="background:#ecfdf5;color:#047857;">Capaian: ' + esc(s.totalJuzHafalan) + ' Juz</span>' : '') +
                (s.targetJuz ? '<span class="badge" style="background:var(--p-light);color:var(--p-dark);">Target: ' + esc(s.targetJuz) + ' Juz</span>' : '') +
              '</div>' +
            '</div>' +
            (list.length > 0 ? (
              '<div style="overflow-x:auto;"><table class="table-clean">' +
                '<thead><tr><th>Tanggal</th><th>Tipe</th><th>Surah & Ayat</th><th>Predikat</th></tr></thead>' +
                '<tbody>' + list.map(function(t) {
                  return '<tr><td>' + esc(t.tanggal) + '</td><td><span class="badge" style="background:#f1f5f9;color:#334155;">' + esc(t.tipe) + '</span></td><td style="font-weight:600;">' + esc(t.surah + " (" + t.ayat + ")") + '</td><td>' + esc(t.predikat || "-") + '</td></tr>';
                }).join("") + '</tbody>' +
              '</table></div>'
            ) : '<div style="font-size:12px;color:#64748b;text-align:center;padding:12px;font-style:italic;">Belum ada riwayat setoran tahfizh yang tercatat.</div>') +
          '</div>';
        }

        if (tab === "kesehatan") {
          const list = s.riwayatKesehatan || (s.kesehatanTerakhir ? [s.kesehatanTerakhir] : []);
          return '<div class="panel-card">' +
            '<div class="panel-head">' +
              '<div>' +
                '<div style="font-size:13px;font-weight:800;color:#0f172a;display:flex;align-items:center;gap:6px;">' +
                  '<i class="bi bi-heart-pulse-fill" style="color:#e11d48;"></i> Rekam Kesehatan Poskestren' +
                '</div>' +
                '<div style="font-size:11px;color:#64748b;margin-top:2px;">Riwayat pemeriksaan dan tindakan perawatan santri</div>' +
              '</div>' +
              '<span class="badge" style="background:#ecfdf5;color:#047857;">' +
                '<i class="bi bi-shield-check"></i> Kondisi Sehat' +
              '</span>' +
            '</div>' +
            (list.length > 0 ? (
              '<div style="overflow-x:auto;"><table class="table-clean">' +
                '<thead><tr><th>Tanggal</th><th>Keluhan / Diagnosa</th><th>Tindakan</th><th>Status</th></tr></thead>' +
                '<tbody>' + list.map(function(k) {
                  return '<tr><td>' + esc(k.tanggal) + '</td><td style="font-weight:600;">' + esc((k.diagnosa || k.keluhan || "-")) + '</td><td>' + esc(k.tindakan || "-") + '</td><td><span class="badge" style="background:#fff1f2;color:#be123c;">' + esc(k.status) + '</span></td></tr>';
                }).join("") + '</tbody>' +
              '</table></div>'
            ) : '<div style="font-size:12px;color:#047857;text-align:center;padding:12px;font-weight:600;">Alhamdulillah, santri dalam kondisi sehat wal afiat.</div>') +
          '</div>';
        }

        if (tab === "perpus") {
          const books = s.daftarPinjamanBuku || [];
          return '<div class="panel-card">' +
            '<div class="panel-head">' +
              '<div>' +
                '<div style="font-size:13px;font-weight:800;color:#0f172a;display:flex;align-items:center;gap:6px;">' +
                  '<i class="bi bi-book-fill" style="color:var(--p-color);"></i> Sirkulasi Pinjaman Perpustakaan' +
                '</div>' +
                '<div style="font-size:11px;color:#64748b;margin-top:2px;">Daftar buku dan kitab yang sedang dipinjam santri</div>' +
              '</div>' +
              '<span class="badge" style="background:#f1f5f9;color:#475569;">' +
                Number(s.pinjamanBukuAktif || 0) + ' Buku Aktif' +
              '</span>' +
            '</div>' +
            (books.length > 0 ? (
              '<div style="overflow-x:auto;"><table class="table-clean">' +
                '<thead><tr><th>Kode</th><th>Judul Buku / Kitab</th><th>Tgl Pinjam</th><th>Batas Kembali</th></tr></thead>' +
                '<tbody>' + books.map(function(b) {
                  return '<tr><td>' + esc(b.kodeBuku) + '</td><td style="font-weight:600;">' + esc(b.judul) + '</td><td>' + esc(b.tanggalPinjam) + '</td><td>' + esc(b.tanggalKembaliSeharusnya) + '</td></tr>';
                }).join("") + '</tbody>' +
              '</table></div>'
            ) : '<div style="font-size:12px;color:#64748b;text-align:center;padding:12px;font-style:italic;">Tidak ada pinjaman buku perpustakaan yang sedang aktif.</div>') +
          '</div>';
        }
        return "";
      }

      function render() {
        const root = document.getElementById("app");
        if (!root) return;
        const cfg = (state.settings && state.settings.portalConfig) || {};
        const contacts = cfg.contacts || [];
        const links = cfg.customLinks || [];
        const logoHtml = state.settings.logoPonpesUrl
          ? '<div class="logo-wrap"><img src="' + esc(state.settings.logoPonpesUrl) + '" alt="Logo" referrerpolicy="no-referrer" /></div>'
          : '<div class="logo-wrap">' + esc((state.settings.namaPonpes || "E").charAt(0)) + '</div>';

        if (!state.loggedInSantri) {
          var hasCryptoSubtle = Boolean(window.crypto && window.crypto.subtle);
          var hasEncryptedSummary = (state.santriSummaryFallback || []).some(function(s) { return s && s.__e2eePortal === 1; });
          var needsCryptoWarning = !hasCryptoSubtle && (__PORTAL_META__.e2eePortal || hasEncryptedSummary);
          root.className = "portal-shell";
          root.innerHTML =
            '<div style="text-align:center;margin-bottom:20px;">' +
              logoHtml +
              '<div class="title">' + esc(state.settings.namaPonpes || "Pondok Pesantren") + '</div>' +
              '<div class="eyebrow">Portal Resmi Wali Santri</div>' +
              '<div class="subtitle">' + esc(cfg.welcomeMessage || "Selamat Datang di Portal Wali Santri") + '</div>' +
            '</div>' +
            (needsCryptoWarning ? (
              '<div style="margin-bottom:14px;padding:10px 12px;border-radius:12px;background:#fffbeb;border:1px solid #fcd34d;color:#92400e;font-size:12px;line-height:1.45;">' +
                '<strong><i class="bi bi-exclamation-triangle-fill"></i> Peringatan Koneksi Browser:</strong> Portal ini memakai enkripsi E2EE, namun Web Crypto API tidak aktif pada alamat HTTP non-aman. Silakan buka Portal melalui <strong>HTTPS</strong> atau Google Apps Script resmi.' +
              '</div>'
            ) : '') +
            '<form id="portal-login-form">' +
              '<div class="form-group">' +
                '<label class="form-label">NIS / Nomor Induk Santri</label>' +
                '<input id="inp-nis" type="text" class="form-input" placeholder="Contoh: 2024001" value="' + esc(state.nisInput) + '" required />' +
              '</div>' +
              '<div class="form-group">' +
                '<label class="form-label">Tanggal Lahir Santri (dd/mm/yyyy)</label>' +
                '<div style="position:relative;display:flex;align-items:center;">' +
                  '<input id="inp-dob-display" type="text" inputmode="numeric" maxlength="10" autocomplete="off" class="form-input" style="padding-right:40px;" placeholder="dd/mm/yyyy" value="' + esc(isoToDmy(state.dobInput)) + '" required />' +
                  '<div style="position:absolute;top:0;bottom:0;right:0;width:38px;display:flex;align-items:center;justify-content:center;overflow:hidden;" title="Pilih tanggal dari kalender">' +
                    '<span style="pointer-events:none;color:#64748b;font-size:14px;"><i class="bi bi-calendar3"></i></span>' +
                    '<input id="inp-dob" type="date" tabindex="-1" aria-hidden="true" value="' + esc(state.dobInput) + '" style="position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;" />' +
                  '</div>' +
                '</div>' +
              '</div>' +
              '<div class="form-group">' +
                '<label class="form-label">PIN Portal Santri ' + (cfg.portalRequirePin || __PORTAL_META__.portalRequirePin ? '(Wajib)' : '(Opsional)') + '</label>' +
                '<input id="inp-pin" type="password" inputmode="numeric" maxlength="12" class="form-input" placeholder="Masukkan 6 digit PIN dari Pondok" value="' + esc(state.pinInput) + '" ' + ((cfg.portalRequirePin || __PORTAL_META__.portalRequirePin) ? 'required' : '') + ' />' +
              '</div>' +
              '<button type="submit" class="btn-primary" ' + (state.isLoggingIn ? 'disabled' : '') + '>' +
                '<i class="bi bi-shield-lock-fill"></i> ' + (state.isLoggingIn ? 'Memverifikasi Data...' : 'Masuk Portal Wali') +
              '</button>' +
              (state.loginNotice ? '<div class="notice-box">' + esc(state.loginNotice) + '</div>' : '') +
            '</form>' +
            (contacts.length > 0 ? (
              '<div style="margin-top:22px;padding-top:16px;border-top:1px solid #f1f5f9;text-align:center;">' +
                '<div style="font-size:11px;color:#64748b;margin-bottom:10px;">Butuh bantuan? Hubungi pengurus pondok:</div>' +
                '<div style="display:flex;flex-wrap:wrap;justify-content:center;gap:8px;">' +
                  contacts.map(function(c) {
                    return '<a class="chip-link" target="_blank" rel="noreferrer" href="' + esc(normalizeUrl(c.value, c.icon)) + '">' +
                      '<i class="bi ' + esc(c.icon || "bi-whatsapp") + '"></i><span>' + esc(c.label || "Kontak") + '</span></a>';
                  }).join("") +
                '</div>' +
              '</div>'
            ) : '') +
            '<div style="margin-top:20px;padding-top:12px;border-top:1px solid #f1f5f9;text-align:center;font-size:11px;color:#94a3b8;">' +
              'Terhubung Aman (Encrypted Bridge) • eSantri Web' +
            '</div>';

          function isoToDmy(iso) {
            var m = String(iso || "").trim().match(/^(\\d{4})-(\\d{2})-(\\d{2})/);
            return m ? (m[3] + "/" + m[2] + "/" + m[1]) : "";
          }
          function dmyToIso(raw) {
            var t = String(raw || "").trim();
            var im = t.match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
            if (im) return t;
            var dm = t.match(/^(\\d{1,2})[/\\-.](\\d{1,2})[/\\-.](\\d{4})$/);
            if (!dm) return "";
            var d = Number(dm[1]), mo = Number(dm[2]), y = Number(dm[3]);
            var dt = new Date(y, mo - 1, d);
            if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return "";
            return String(y).padStart(4, "0") + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0");
          }
          function maskDmy(raw) {
            var t = String(raw || "").trim();
            var im = t.match(/^(\\d{4})-(\\d{2})-(\\d{2})/);
            if (im) return im[3] + "/" + im[2] + "/" + im[1];
            var digits = t.replace(/\\D/g, "").slice(0, 8);
            if (digits.length <= 2) return digits;
            if (digits.length <= 4) return digits.slice(0, 2) + "/" + digits.slice(2);
            return digits.slice(0, 2) + "/" + digits.slice(2, 4) + "/" + digits.slice(4);
          }

          const form = document.getElementById("portal-login-form");
          const inpNis = document.getElementById("inp-nis");
          const inpDobDisplay = document.getElementById("inp-dob-display");
          const inpDob = document.getElementById("inp-dob");
          const inpPin = document.getElementById("inp-pin");
          if (inpNis) inpNis.addEventListener("input", function(ev) { state.nisInput = ev.target.value; });
          if (inpDobDisplay) {
            inpDobDisplay.addEventListener("input", function(ev) {
              var masked = maskDmy(ev.target.value);
              if (ev.target.value !== masked) ev.target.value = masked;
              if (!masked) { state.dobInput = ""; if (inpDob) inpDob.value = ""; inpDobDisplay.setCustomValidity(""); return; }
              if (masked.length === 10) {
                var iso = dmyToIso(masked);
                if (!iso) { inpDobDisplay.setCustomValidity("Tanggal tidak valid. Gunakan format dd/mm/yyyy."); state.dobInput = ""; }
                else { inpDobDisplay.setCustomValidity(""); state.dobInput = iso; if (inpDob) inpDob.value = iso; }
              } else { inpDobDisplay.setCustomValidity(""); }
            });
            inpDobDisplay.addEventListener("blur", function() {
              if (inpDobDisplay.value && inpDobDisplay.value.length < 10) {
                inpDobDisplay.setCustomValidity("Lengkapi tanggal lahir dengan format dd/mm/yyyy.");
              }
            });
          }
          if (inpDob) {
            inpDob.addEventListener("change", function(ev) {
              state.dobInput = ev.target.value;
              if (inpDobDisplay) { inpDobDisplay.value = isoToDmy(ev.target.value); inpDobDisplay.setCustomValidity(""); }
            });
            inpDob.addEventListener("click", function() {
              try { if (typeof inpDob.showPicker === "function") inpDob.showPicker(); } catch (_) {}
            });
          }
          if (inpPin) inpPin.addEventListener("input", function(ev) { state.pinInput = ev.target.value; });
          if (form) form.addEventListener("submit", handleLogin);
          return;
        }

        // Dashboard View
        root.className = "portal-shell is-dashboard";
        const s = state.loggedInSantri;
        const totalUnpaid = s.totalTunggakan != null ? s.totalTunggakan : (s.tunggakanBulanIni || 0);
        const tabs = [];
        if (cfg.showFinance !== false) tabs.push({ key: "keuangan", label: "Keuangan", icon: "bi-cash-stack" });
        if (cfg.showAcademic !== false) tabs.push({ key: "akademik", label: "Akademik & Asrama", icon: "bi-mortarboard" });
        if (cfg.showAttendance !== false) tabs.push({ key: "presensi", label: "Presensi", icon: "bi-calendar-check" });
        if (cfg.showTahfizh !== false) tabs.push({ key: "tahfizh", label: "Tahfizh", icon: "bi-book" });
        if (cfg.showHealth !== false) tabs.push({ key: "kesehatan", label: "Kesehatan", icon: "bi-heart-pulse" });
        if (cfg.showLibrary !== false) tabs.push({ key: "perpus", label: "Perpustakaan", icon: "bi-journal-bookmark" });

        root.innerHTML =
          '<div class="hero-banner" style="display:flex;flex-direction:column;gap:12px;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid rgba(255,255,255,0.2);padding-bottom:10px;">' +
              '<span class="badge" style="background:rgba(255,255,255,0.2);color:#fff;"><i class="bi bi-check-circle-fill"></i> ' + esc(s.statusSantri || "Aktif") + '</span>' +
              '<button id="btn-logout" style="background:rgba(255,255,255,0.16);border:1px solid rgba(255,255,255,0.3);color:#fff;padding:6px 12px;border-radius:10px;font-size:11px;font-weight:700;cursor:pointer;">' +
                '<i class="bi bi-box-arrow-right"></i> Keluar' +
              '</button>' +
            '</div>' +
            '<div style="display:flex;align-items:flex-start;gap:12px;">' +
              '<div style="width:48px;height:48px;border-radius:50%;background:#fff;color:#0f172a;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:16px;flex-shrink:0;box-shadow:0 2px 6px rgba(0,0,0,0.15);">' +
                esc((s.namaLengkap || "SN").slice(0, 2).toUpperCase()) +
              '</div>' +
              '<div style="min-width:0;flex:1;">' +
                '<div style="font-size:20px;font-weight:800;word-break:break-word;line-height:1.2;">' + esc(s.namaLengkap) + '</div>' +
                '<div style="font-size:12px;opacity:0.9;margin-top:4px;word-break:break-word;">NIS: <strong>' + esc(s.nis) + '</strong> • Wali: <strong>' + esc(s.namaWali || "-") + '</strong></div>' +
              '</div>' +
            '</div>' +
            '<div style="display:flex;flex-wrap:wrap;gap:6px;padding-top:2px;">' +
              '<span class="badge" style="background:rgba(0,0,0,0.2);color:#fff;font-weight:500;"><i class="bi bi-mortarboard-fill" style="color:#fde047;"></i> ' + esc((s.jenjangNama || "") + " • " + (s.kelasNama || "") + " (" + (s.rombelNama || "") + ")") + '</span>' +
              (s.kamarNama ? '<span class="badge" style="background:rgba(0,0,0,0.2);color:#fff;font-weight:500;"><i class="bi bi-house-heart-fill" style="color:#6ee7b7;"></i> Kamar: ' + esc(s.kamarNama + (s.asramaNama ? " (" + s.asramaNama + ")" : "")) + '</span>' : '') +
              (s.waliKelasNama ? '<span class="badge" style="background:rgba(0,0,0,0.2);color:#fff;font-weight:500;"><i class="bi bi-person-badge-fill" style="color:#93c5fd;"></i> Wali: ' + esc(s.waliKelasNama) + '</span>' : '') +
            '</div>' +
          '</div>' +
          '<div class="kpi-grid">' +
            '<div class="kpi-card"><div class="kpi-label">Total Tunggakan</div><div class="kpi-val" style="color:' + (totalUnpaid > 0 ? '#dc2626' : '#059669') + ';">' + formatRp(totalUnpaid) + '</div></div>' +
            '<div class="kpi-card"><div class="kpi-label">Saldo Tabungan</div><div class="kpi-val">' + formatRp(s.saldoTabungan) + '</div></div>' +
            '<div class="kpi-card"><div class="kpi-label">Presensi Hari Ini</div><div class="kpi-val">' + esc(s.attendanceToday || "Belum Absen") + '</div></div>' +
            '<div class="kpi-card"><div class="kpi-label">Target &amp; Tahfizh</div><div class="kpi-val" style="color:var(--p-color);">' + esc(s.targetJuz ? 'Target ' + s.targetJuz + ' Juz' : (s.totalJuzHafalan ? s.totalJuzHafalan + ' Juz' : (s.tahfizhTerakhir ? s.tahfizhTerakhir.surah : 'Tahfizh Qur\'an'))) + '</div></div>' +
          '</div>' +
          renderAnnouncements(cfg) +
          '<div class="tab-bar">' +
            tabs.map(function(t) {
              return '<button type="button" data-tab="' + t.key + '" class="tab-btn ' + (state.activeTab === t.key ? 'active' : '') + '">' +
                '<i class="bi ' + t.icon + '"></i> ' + esc(t.label) +
              '</button>';
            }).join("") +
          '</div>' +
          renderActiveFeature(s, cfg) +
          (links.length > 0 ? (
            '<div class="panel-card">' +
              '<div style="font-size:12px;font-weight:800;color:#334155;margin-bottom:8px;">Tautan & Dokumen Penting</div>' +
              '<div class="info-grid">' +
                links.map(function(l) {
                  return '<a target="_blank" rel="noreferrer" href="' + esc(normalizeUrl(l.url)) + '" style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-radius:10px;border:1px solid #e2e8f0;background:#f8fafc;color:#1e293b;text-decoration:none;font-size:12px;font-weight:600;">' +
                    '<span>' + esc(l.label || "Link") + '</span><i class="bi bi-box-arrow-up-right"></i></a>';
                }).join("") +
              '</div>' +
            '</div>'
          ) : '') +
          '<div style="margin-top:20px;padding-top:12px;border-top:1px solid #f1f5f9;text-align:center;font-size:11px;color:#94a3b8;">' +
            'Portal Resmi ' + esc(state.settings.namaPonpes) + ' • Didukung oleh eSantri Web' +
          '</div>';

        const btnLogout = document.getElementById("btn-logout");
        if (btnLogout) {
          btnLogout.addEventListener("click", function() {
            state.loggedInSantri = null;
            state.dobInput = "";
            state.pinInput = "";
            render();
          });
        }

        const tabBtns = root.querySelectorAll("[data-tab]");
        tabBtns.forEach(function(btn) {
          btn.addEventListener("click", function() {
            state.activeTab = btn.getAttribute("data-tab") || "keuangan";
            render();
          });
        });
      }

      initPortal();
    })();
  </script>
</body>
</html>`;
};

export const downloadStandalonePortalHtml = (settings: PondokSettings): void => {
    const portalConfig: PortalConfig = settings.portalConfig || {
        enabled: true,
        provider: 'gas',
        portalId: 'default-portal',
        gasEndpoint: '',
        gasApiKey: '',
        theme: 'teal',
        showFinance: true,
        showAcademic: true,
        showAttendance: true,
        showTahfizh: true,
        showHealth: true,
        showLibrary: true,
        welcomeMessage: 'Selamat Datang di Portal Wali Santri',
        announcement: '',
        announcementPosts: [],
        contacts: [],
        customLinks: [],
        baseUrl: ''
    };
    const htmlContent = generateStandalonePortalHtml(settings, portalConfig);
    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'index.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
};

