/**
 * Skrip Cloudflare Worker untuk Penyedia Sinkronisasi Cloudflare R2 (Fase R).
 * Arsitektur: Hub & Spoke via Cloudflare Worker + Binding R2 Bucket.
 * Menggantikan akses S3 langsung di browser demi keamanan staf & privasi data.
 *
 * Pola Keamanan (sama dengan Worker PSB):
 * - DUA KUNCI: ADMIN_KEY (akses penuh master, inbox, list, delete, stats)
 *              STAFF_KEY (hanya PUT inbox/* terbatas ukuran & ekstensi, dan GET/HEAD master/*).
 * - Perbandingan konstan-waktu (timing-safe).
 * - Fail-closed: konfigurasi kunci kurang/kembar -> 500 MISCONFIGURED_WORKER; kunci invalid -> 401 UNAUTHORIZED seragam.
 * - Kondisi atomik R2 (onlyIf etagMatches / etagDoesNotMatch) untuk menolak konflik publish (412).
 * - Rate limiter opsional melalui binding RATE_LIMITER.
 * - Versi skrip tersemat: CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION = 1.
 */

export const CURRENT_SYNC_R2_WORKER_SCRIPT_VERSION = 1;

export const SYNC_R2_WORKER_SCRIPT = `/* ============================================================================
 * CLOUDFLARE WORKER UNTUK SINKRONISASI CLOUD R2 eSANTRI (TERHARDEN v1)
 *
 * Arsitektur: Hub & Spoke (Master & Inbox)
 * Hak Akses Peran:
 *   - ADMIN : PUT/GET/DELETE semua objek valid, LIST /list, statistik /stats
 *   - STAFF : PUT HANYA ke inbox_staff/<file>.json (ukuran dibatasi),
 *             GET/HEAD HANYA ke berkas master_*.json.
 *             DITOLAK (403) untuk LIST inbox, GET/DELETE inbox, STATS, atau PUT master.
 *
 * Petunjuk Pemasangan di Cloudflare Dashboard:
 * 1. Buka R2 Object Storage > Create bucket (misal: "esantri-sync-bucket").
 *    Pastikan R2.dev Public Access NONAKTIF (privat).
 * 2. Buka Workers & Pages > Create Application > Create Worker (misal: "esantri-r2-sync").
 * 3. Hapus kode bawaan Worker, TEMPEL seluruh skrip ini, lalu klik Deploy.
 * 4. Buka tab Settings pada Worker tersebut:
 *    a) Bindings > Add > R2 Bucket Binding:
 *       - Variable name : BUCKET  (WAJIB huruf kapital "BUCKET")
 *       - R2 bucket     : pilih bucket R2 privat di langkah 1
 *    b) Variables and Secrets > Add Secret:
 *       - ADMIN_KEY : Kunci rahasia Admin (contoh: acak 32+ karakter)
 *       - STAFF_KEY : Kunci rahasia Staff (HARUS BERBEDA dari ADMIN_KEY)
 *       (Opsional) Variables teks:
 *       - MAX_OBJECT_BYTES       : Batas ukuran berkas master dalam byte (default: 52428800 = 50 MB)
 *       - MAX_INBOX_OBJECT_BYTES : Batas ukuran paket inbox staff dalam byte (default: 15728640 = 15 MB)
 *    c) (Opsional) Rate Limiting Binding:
 *       - Variable name : RATE_LIMITER
 * 5. Salin URL Worker (misal: https://esantri-r2-sync.<subdomain>.workers.dev)
 *    lalu tempel ke Pengaturan > Cloud & Sync > Cloudflare R2 di aplikasi eSantri.
 * ============================================================================ */

const SCRIPT_VERSION = 1;
const DEFAULT_MAX_OBJECT_BYTES = 50 * 1024 * 1024;       // 50 MB (aman di bawah 100 MB request body Workers Free & 128 MB isolate RAM)
const DEFAULT_MAX_INBOX_OBJECT_BYTES = 15 * 1024 * 1024; // 15 MB (aman untuk paket delta inbox staff)
const SAFE_PATH_REGEX = /^[a-zA-Z0-9_\\-\\.\\/]+$/;
const INBOX_PATH_REGEX = /^(?:eSantri_Cloud\\/)?(?:inbox|inbox_staff)\\/[a-zA-Z0-9][a-zA-Z0-9_\\-\\.]{0,180}\\.(?:json|enc\\.json|gz)$/i;
const MASTER_READ_PATH_REGEX = /^(?:eSantri_Cloud\\/)?master_[a-zA-Z0-9_\\-\\.]{1,120}\\.(?:json|enc\\.json|gz)$/i;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS, HEAD",
  "Access-Control-Allow-Headers": "Content-Type, X-Staff-Key, X-Admin-Key, X-API-Key, Authorization, If-Match, If-None-Match",
  "Access-Control-Expose-Headers": "ETag, Last-Modified, Content-Length"
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders
    }
  });
}

function unauthorizedResponse() {
  return jsonResponse({
    success: false,
    errorCode: "UNAUTHORIZED",
    error: "Unauthorized"
  }, 401);
}

function forbiddenResponse(message = "Aksi tidak diizinkan untuk peran ini") {
  return jsonResponse({
    success: false,
    errorCode: "FORBIDDEN",
    error: message
  }, 403);
}

function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a || ""));
  const bb = enc.encode(String(b || ""));
  const len = Math.max(ba.length, bb.length, 1);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    const ca = i < ba.length ? ba[i] : 0;
    const cb = i < bb.length ? bb[i] : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function extractBearerOrApiKey(request) {
  const auth = String(request.headers.get("Authorization") || "").trim();
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const xApiKey = request.headers.get("X-API-Key");
  if (xApiKey && xApiKey.trim()) return xApiKey.trim();
  return "";
}

function authenticate(request, env) {
  const adminSecret = env.ADMIN_KEY;
  const staffSecret = env.STAFF_KEY;

  if (!adminSecret || !staffSecret || typeof adminSecret !== "string" || typeof staffSecret !== "string") {
    return { role: "none", error: "MISCONFIGURED_KEYS" };
  }
  if (!adminSecret.trim() || !staffSecret.trim() || constantTimeEqual(adminSecret.trim(), staffSecret.trim())) {
    return { role: "none", error: "IDENTICAL_OR_EMPTY_KEYS" };
  }

  const adminHeader = String(request.headers.get("X-Admin-Key") || "").trim();
  const staffHeader = String(request.headers.get("X-Staff-Key") || "").trim();
  const genericToken = extractBearerOrApiKey(request);

  if (adminHeader && constantTimeEqual(adminHeader, adminSecret)) {
    return { role: "admin" };
  }
  if (staffHeader && constantTimeEqual(staffHeader, staffSecret)) {
    return { role: "staff" };
  }
  if (genericToken) {
    if (constantTimeEqual(genericToken, adminSecret)) return { role: "admin" };
    if (constantTimeEqual(genericToken, staffSecret)) return { role: "staff" };
  }

  return { role: "none" };
}

async function checkRateLimit(request, env, role) {
  if (env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === "function") {
    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
    const key = \`r2-sync:\${role}:\${clientIp}\`;
    const result = await env.RATE_LIMITER.limit({ key });
    if (result && result.success === false) {
      return jsonResponse({
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Terlalu banyak permintaan. Coba lagi sebentar."
      }, 429);
    }
  }
  return null;
}

function sanitizeAndValidatePath(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return null;
  let decoded = rawPath;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  const clean = decoded.replace(/^\\/+/, "").trim();
  if (!clean || clean.includes("..") || clean.includes("\\\\") || clean.includes("//") || clean.includes("\\0")) {
    return null;
  }
  if (!SAFE_PATH_REGEX.test(clean)) {
    return null;
  }
  return clean;
}

function getMaxBytes(env, role) {
  const rawAdminMax = Number(env.MAX_OBJECT_BYTES);
  const rawStaffMax = Number(env.MAX_INBOX_OBJECT_BYTES);
  if (role === "staff") {
    return Number.isFinite(rawStaffMax) && rawStaffMax > 0 ? rawStaffMax : DEFAULT_MAX_INBOX_OBJECT_BYTES;
  }
  return Number.isFinite(rawAdminMax) && rawAdminMax > 0 ? rawAdminMax : DEFAULT_MAX_OBJECT_BYTES;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    // 1. Endpoint status versi publik & cek koneksi (tanpa membocorkan rahasia apa pun)
    if (request.method === "GET" && pathname === "/version") {
      return jsonResponse({
        success: true,
        service: "esantri-r2-sync",
        scriptVersion: SCRIPT_VERSION
      });
    }

    // Periksa binding R2 & konfigurasi kunci (fail-closed)
    if (!env.BUCKET) {
      return jsonResponse({
        success: false,
        errorCode: "BUCKET_NOT_BOUND",
        error: "Binding R2 BUCKET belum dikonfigurasi di Cloudflare Worker."
      }, 500);
    }

    const auth = authenticate(request, env);
    if (auth.error) {
      return jsonResponse({
        success: false,
        errorCode: "MISCONFIGURED_WORKER",
        error: "Konfigurasi kunci Worker belum lengkap (ADMIN_KEY dan STAFF_KEY harus diisi dan berbeda)."
      }, 500);
    }
    if (auth.role === "none") {
      return unauthorizedResponse();
    }

    const role = auth.role;

    const rateLimitRes = await checkRateLimit(request, env, role);
    if (rateLimitRes) return rateLimitRes;

    // 2. Endpoint statistik penyimpanan (Admin only)
    if (request.method === "GET" && pathname === "/stats") {
      if (role !== "admin") {
        return forbiddenResponse("Hanya Admin yang dapat melihat statistik penyimpanan.");
      }
      try {
        let totalSize = 0;
        let count = 0;
        let cursor = undefined;
        let iterations = 0;
        do {
          const listRes = await env.BUCKET.list({ cursor, limit: 500 });
          for (const obj of listRes.objects) {
            totalSize += obj.size;
            count += 1;
          }
          cursor = listRes.truncated ? listRes.cursor : undefined;
          iterations += 1;
        } while (cursor && iterations < 10);

        return jsonResponse({
          success: true,
          used: totalSize,
          total: 10 * 1024 * 1024 * 1024, // 10 GB kuota gratis bulanan Cloudflare R2
          count
        });
      } catch (err) {
        return jsonResponse({ success: false, error: String(err && err.message ? err.message : err) }, 500);
      }
    }

    // 3. Endpoint daftar berkas (Admin only)
    if (request.method === "GET" && pathname === "/list") {
      if (role !== "admin") {
        return forbiddenResponse("Hanya Admin yang dapat membaca daftar inbox dan master.");
      }
      const rawPrefix = url.searchParams.get("prefix") || "";
      const prefix = rawPrefix === "" ? "" : sanitizeAndValidatePath(rawPrefix);
      if (prefix === null) {
        return jsonResponse({ success: false, error: "Prefix path tidak valid." }, 400);
      }

      const cursor = url.searchParams.get("cursor") || undefined;
      const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "100", 10) || 100, 1), 500);

      try {
        const listRes = await env.BUCKET.list({ prefix, cursor, limit });
        const items = listRes.objects.map(o => ({
          key: o.key,
          size: o.size,
          etag: o.httpEtag || o.etag,
          uploaded: o.uploaded.toISOString()
        }));
        return jsonResponse({
          success: true,
          objects: items,
          truncated: listRes.truncated,
          cursor: listRes.cursor
        });
      } catch (err) {
        return jsonResponse({ success: false, error: String(err && err.message ? err.message : err) }, 500);
      }
    }

    // 4. Operasi Objek: /obj/<path>
    if (pathname.startsWith("/obj/")) {
      const targetPath = sanitizeAndValidatePath(pathname.slice(5));
      if (!targetPath) {
        return jsonResponse({ success: false, error: "Format path tidak valid atau mengandung path traversal." }, 400);
      }

      // --- GET / HEAD OBJEK ---
      if (request.method === "GET" || request.method === "HEAD") {
        if (role === "staff" && !MASTER_READ_PATH_REGEX.test(targetPath)) {
          return forbiddenResponse("Staff hanya diizinkan membaca berkas master, tidak untuk inbox.");
        }

        try {
          if (request.method === "HEAD") {
            const headObj = await env.BUCKET.head(targetPath);
            if (!headObj) {
              return jsonResponse({ success: false, errorCode: "NOT_FOUND", error: "Berkas tidak ditemukan." }, 404);
            }
            const headers = new Headers({
              ...CORS_HEADERS,
              "Content-Type": headObj.httpMetadata?.contentType || "application/octet-stream",
              "Content-Length": String(headObj.size),
              "ETag": headObj.httpEtag || headObj.etag,
              "Last-Modified": headObj.uploaded.toUTCString()
            });
            return new Response(null, { status: 200, headers });
          }

          const obj = await env.BUCKET.get(targetPath);
          if (!obj) {
            return jsonResponse({ success: false, errorCode: "NOT_FOUND", error: "Berkas tidak ditemukan." }, 404);
          }

          const headers = new Headers({
            ...CORS_HEADERS,
            "Content-Type": obj.httpMetadata?.contentType || "application/octet-stream",
            "Content-Length": String(obj.size),
            "ETag": obj.httpEtag || obj.etag,
            "Last-Modified": obj.uploaded.toUTCString()
          });

          return new Response(obj.body, { status: 200, headers });
        } catch (err) {
          return jsonResponse({ success: false, error: String(err && err.message ? err.message : err) }, 500);
        }
      }

      // --- PUT OBJEK ---
      if (request.method === "PUT") {
        if (role === "staff" && !INBOX_PATH_REGEX.test(targetPath)) {
          return forbiddenResponse("Staff hanya diizinkan mengunggah berkas ke folder inbox dengan penamaan valid.");
        }

        const maxAllowedBytes = getMaxBytes(env, role);
        const contentLength = parseInt(request.headers.get("Content-Length") || "0", 10);
        if (contentLength > maxAllowedBytes) {
          return jsonResponse({
            success: false,
            errorCode: "PAYLOAD_TOO_LARGE",
            error: "Ukuran unggahan melebihi batas yang diizinkan."
          }, 413);
        }

        const ifMatch = request.headers.get("If-Match");
        const ifNoneMatch = request.headers.get("If-None-Match");

        try {
          const arrayBuf = await request.arrayBuffer();
          if (arrayBuf.byteLength > maxAllowedBytes) {
            return jsonResponse({
              success: false,
              errorCode: "PAYLOAD_TOO_LARGE",
              error: "Ukuran unggahan melebihi batas yang diizinkan."
            }, 413);
          }

          const putOptions = {
            httpMetadata: {
              contentType: request.headers.get("Content-Type") || "application/octet-stream"
            }
          };

          // Kondisi R2 native onlyIf (atomik) untuk If-Match dan If-None-Match
          if (ifMatch) {
            const cleanEtag = ifMatch.replace(/^W\\//, "").replace(/"/g, "").trim();
            if (cleanEtag === "*") {
              putOptions.onlyIf = { etagMatches: "*" };
            } else {
              putOptions.onlyIf = { etagMatches: cleanEtag };
            }
          } else if (ifNoneMatch === "*") {
            putOptions.onlyIf = { etagDoesNotMatch: "*" };
          }

          const putRes = await env.BUCKET.put(targetPath, arrayBuf, putOptions);
          if (!putRes) {
            return jsonResponse({
              success: false,
              errorCode: "PRECONDITION_FAILED",
              error: ifMatch
                ? "Master di cloud berubah, tarik dan proses inbox dulu."
                : "Berkas sudah ada di cloud."
            }, 412);
          }

          return jsonResponse({
            success: true,
            path: targetPath,
            size: putRes.size,
            etag: putRes.httpEtag || putRes.etag,
            uploaded: putRes.uploaded ? putRes.uploaded.toISOString() : new Date().toISOString()
          });
        } catch (err) {
          return jsonResponse({ success: false, error: String(err && err.message ? err.message : err) }, 500);
        }
      }

      // --- DELETE OBJEK ---
      if (request.method === "DELETE") {
        if (role !== "admin") {
          return forbiddenResponse("Hanya Admin yang dapat menghapus berkas di cloud.");
        }
        try {
          await env.BUCKET.delete(targetPath);
          return jsonResponse({ success: true, path: targetPath });
        } catch (err) {
          return jsonResponse({ success: false, error: String(err && err.message ? err.message : err) }, 500);
        }
      }

      return jsonResponse({ success: false, error: "Metode HTTP tidak didukung pada /obj" }, 405);
    }

    return jsonResponse({ success: false, error: "Endpoint tidak ditemukan" }, 404);
  }
};
`;

export {
  CURRENT_SYNC_D1_WORKER_SCRIPT_VERSION,
  SYNC_D1_SQL_SCHEMA,
  SYNC_D1_WORKER_SCRIPT,
} from './syncD1WorkerScripts';

