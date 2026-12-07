import { exportSyncRoleMatrix } from './firebaseRolePolicy';

/**
 * Skrip Skema SQL & Cloudflare Worker untuk Penyedia Sinkronisasi Cloudflare D1 (Fase D).
 * Arsitektur: Real-Time Record-Store berbasis urutan kursor monotonik `server_seq`.
 *
 * Pola Keamanan (identik dengan standar PSB & R2 eSantri):
 * - Pola Identitas Terpisah: OWNER_KEY (Worker Secret, kendali admin & manajemen anggota)
 *   vs Member Keys per perangkat/operator disimpan hanya sebagai hash SHA-256 pada tabel `members`.
 * - Fail-closed: binding DB atau OWNER_KEY kosong -> 500; kunci salah / dicabut -> 401 UNAUTHORIZED seragam.
 * - Perbandingan konstan-waktu (constantTimeEqual).
 * - Matriks izin Role × Tabel × Operasi diekspor langsung dari `services/firebaseRolePolicy.ts`.
 * - Rate limiter opsional melalui binding `RATE_LIMITER`.
 */

export const CURRENT_SYNC_D1_WORKER_SCRIPT_VERSION = 1;

export const SYNC_D1_SQL_SCHEMA = `-- Skema Database Cloudflare D1 untuk Sinkronisasi Real-Time eSantri-Web (v1)
-- Tempel dan jalankan di Cloudflare Dashboard > Workers & Pages > D1 SQL Database > Console

CREATE TABLE IF NOT EXISTS records (
  tenant_id TEXT NOT NULL DEFAULT 'default',
  tbl TEXT NOT NULL,
  rec_id TEXT NOT NULL,
  data TEXT NOT NULL,
  server_seq INTEGER NOT NULL,
  last_modified INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, tbl, rec_id)
);

CREATE INDEX IF NOT EXISTS idx_records_tenant_seq ON records (tenant_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_records_tenant_tbl ON records (tenant_id, tbl);

CREATE TABLE IF NOT EXISTS tenant_seq (
  tenant_id TEXT PRIMARY KEY,
  last_seq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS members (
  member_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  key_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'staff', 'viewer')),
  label TEXT,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_members_tenant ON members (tenant_id);
`;

const EMBEDDED_ROLE_MATRIX_JSON = JSON.stringify(exportSyncRoleMatrix().roles);

export const SYNC_D1_WORKER_SCRIPT = `/* ============================================================================
 * CLOUDFLARE WORKER UNTUK SINKRONISASI REAL-TIME D1 eSANTRI (TERHARDEN v1)
 *
 * Arsitektur: Record-Store Real-Time dengan kursor server_seq monotonik & LWW atomik.
 * Batas D1 & Workers Free yang dijaga skrip ini:
 *   - D1 max string/BLOB/row    : 2.000.000 bytes (2 MB) -> batas aman record 1.500.000 bytes
 *   - D1 max bound params/query : 100                   -> seluruh query & chunking < 90 params
 *   - D1 max SQL statement      : 100.000 bytes         -> tiap statement batch ringkas
 *   - Workers Free CPU/request  : 10 ms                 -> maks 50 record/batch, limit pull <= 200
 *
 * Petunjuk Pemasangan di Cloudflare Dashboard:
 * 1. Buka Workers & Pages > D1 SQL Database > Create database (misal: "esantri-sync-db").
 * 2. Jalankan SYNC_D1_SQL_SCHEMA pada tab Console database tersebut.
 * 3. Buat Worker baru (misal: "esantri-d1-sync"), tempel skrip ini, lalu Deploy.
 * 4. Settings > Bindings > Add > D1 Database:
 *       - Variable name : DB   (WAJIB huruf kapital "DB")
 *       - D1 database   : pilih database dari langkah 1
 * 5. Settings > Variables and Secrets > Add Secret:
 *       - OWNER_KEY     : Kunci rahasia Pemilik Utama (acak minimal 32 karakter; JANGAN dibagikan!)
 *    (Opsional) Rate Limiting Binding:
 *       - Variable name : RATE_LIMITER
 *    (Opsional) Variables teks:
 *       - MAX_BODY_BYTES    (default: 2097152 = 2 MB)
 *       - MAX_BATCH_RECORDS (default: 50)
 *       - MAX_RECORD_BYTES  (default: 1500000 = 1.5 MB)
 *       - MAX_PULL_LIMIT    (default: 200)
 * 6. Salin URL Worker ke Pengaturan > Sync Cloud > Cloudflare D1 di aplikasi eSantri,
 *    lalu tambahkan Kunci Anggota (Member Key) untuk Admin/Staff/Viewer dari panel D1.
 * ============================================================================ */

const SCRIPT_VERSION = 1;
const PROTOCOL_VERSION = 1;
const DEFAULT_MAX_BODY_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_BATCH_RECORDS = 50;
const DEFAULT_MAX_RECORD_BYTES = 1500000;
const DEFAULT_MAX_PULL_LIMIT = 200;
const PRE_READ_CHUNK_SIZE = 80; // aman di bawah batas 100 bound params D1 (80 + 2 <= 82 params)

const ROLE_MATRIX = ${EMBEDDED_ROLE_MATRIX_JSON};

const VALID_MEMBER_ROLES = new Set(["admin", "staff", "viewer"]);
const SAFE_ID_REGEX = /^[a-zA-Z0-9_\\-:.]{1,128}$/;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Owner-Key, X-Member-Key, X-API-Key, Authorization",
  "Access-Control-Expose-Headers": "Date, Content-Length"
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

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input || ""));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomHex(byteLength) {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return Array.from(buf).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function extractTokenHeaders(request) {
  const ownerHeader = String(request.headers.get("X-Owner-Key") || "").trim();
  const memberHeader = String(request.headers.get("X-Member-Key") || "").trim();
  const xApiKey = String(request.headers.get("X-API-Key") || "").trim();
  const auth = String(request.headers.get("Authorization") || "").trim();
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  return { ownerHeader, memberHeader, generic: memberHeader || bearer || xApiKey };
}

const MIN_OWNER_KEY_LENGTH = 16;

async function authenticate(request, env) {
  const ownerSecret = typeof env.OWNER_KEY === "string" ? env.OWNER_KEY.trim() : "";
  if (!ownerSecret || ownerSecret.length < MIN_OWNER_KEY_LENGTH) {
    return { error: "MISCONFIGURED_OWNER_KEY" };
  }

  const { ownerHeader, generic } = extractTokenHeaders(request);
  const candidateOwner = ownerHeader || (!request.headers.get("X-Member-Key") ? generic : "");

  if (candidateOwner && constantTimeEqual(candidateOwner, ownerSecret)) {
    return {
      authenticated: true,
      isOwner: true,
      role: "owner",
      memberId: "owner",
      label: "Owner Utama",
      tenantId: null
    };
  }

  const memberToken = request.headers.get("X-Member-Key")
    ? String(request.headers.get("X-Member-Key")).trim()
    : generic;

  if (!memberToken) {
    return { authenticated: false };
  }

  const keyHash = await sha256Hex(memberToken);
  const row = await env.DB.prepare(
    "SELECT member_id, tenant_id, key_hash, role, label, revoked_at FROM members WHERE key_hash = ? LIMIT 1"
  )
    .bind(keyHash)
    .first();

  if (!row || row.revoked_at !== null && row.revoked_at !== undefined) {
    return { authenticated: false };
  }
  if (!constantTimeEqual(row.key_hash, keyHash)) {
    return { authenticated: false };
  }
  if (!VALID_MEMBER_ROLES.has(row.role)) {
    return { authenticated: false };
  }

  return {
    authenticated: true,
    isOwner: false,
    role: row.role,
    memberId: row.member_id,
    label: row.label || row.role,
    tenantId: row.tenant_id || "default"
  };
}

function resolveTenant(requestedTenant, auth) {
  const raw = typeof requestedTenant === "string" ? requestedTenant.trim() : "";
  const candidate = raw || (auth.tenantId || "default");
  if (!SAFE_ID_REGEX.test(candidate)) {
    return { error: "Format tenant ID tidak valid." };
  }
  if (!auth.isOwner && auth.tenantId && candidate !== auth.tenantId) {
    return { forbidden: "Kunci anggota tidak berlaku untuk tenant ini." };
  }
  return { tenantId: candidate };
}

async function checkRateLimit(request, env, actorId) {
  if (env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === "function") {
    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
    const key = \`d1-sync:\${actorId}:\${clientIp}\`;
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

function getPositiveIntEnv(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function parseDataJson(rawText) {
  try {
    return JSON.parse(rawText);
  } catch {
    return rawText;
  }
}

function formatDbRowEnvelope(row) {
  return {
    id: !isNaN(Number(row.rec_id)) && row.tbl !== "settings" && row.tbl !== "auditLogs" && row.tbl !== "digitalAssets" && String(Number(row.rec_id)) === String(row.rec_id)
      ? Number(row.rec_id)
      : row.rec_id,
    table: row.tbl,
    data: parseDataJson(row.data),
    serverSeq: Number(row.server_seq),
    lastModified: Number(row.last_modified),
    deleted: Boolean(row.deleted)
  };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    if (request.method === "GET" && pathname === "/version") {
      return jsonResponse({
        success: true,
        service: "esantri-d1-sync",
        scriptVersion: SCRIPT_VERSION,
        protocolVersion: PROTOCOL_VERSION
      });
    }

    if (!env.DB) {
      return jsonResponse({
        success: false,
        errorCode: "DB_NOT_BOUND",
        error: "Binding D1 Database (DB) belum dikonfigurasi di Cloudflare Worker."
      }, 500);
    }

    const auth = await authenticate(request, env);
    if (auth.error) {
      return jsonResponse({
        success: false,
        errorCode: "MISCONFIGURED_WORKER",
        error: "Konfigurasi rahasia OWNER_KEY di Cloudflare Worker belum diisi."
      }, 500);
    }
    if (!auth.authenticated) {
      return unauthorizedResponse();
    }

    const rateLimitRes = await checkRateLimit(request, env, auth.memberId);
    if (rateLimitRes) return rateLimitRes;

    // 1. Cek identitas & peran pemegang kunci saat ini
    if (request.method === "GET" && pathname === "/whoami") {
      const tRes = resolveTenant(url.searchParams.get("tenant") || "", auth);
      if (tRes.error) return jsonResponse({ success: false, error: tRes.error }, 400);
      if (tRes.forbidden) return forbiddenResponse(tRes.forbidden);
      return jsonResponse({
        success: true,
        isOwner: auth.isOwner,
        memberId: auth.memberId,
        role: auth.role,
        label: auth.label,
        tenantId: tRes.tenantId,
        serverTime: Date.now()
      });
    }

    // 2. Manajemen Anggota (Khusus OWNER_KEY)
    if (pathname === "/members" || pathname === "/members/role" || pathname === "/members/revoke") {
      if (!auth.isOwner) {
        return forbiddenResponse("Hanya Pemilik Utama (OWNER_KEY) yang dapat mengelola anggota & kunci akses.");
      }

      if (request.method === "GET" && pathname === "/members") {
        const tRes = resolveTenant(url.searchParams.get("tenant") || "", auth);
        if (tRes.error) return jsonResponse({ success: false, error: tRes.error }, 400);
        const rowsRes = await env.DB.prepare(
          "SELECT member_id, tenant_id, role, label, created_at, revoked_at FROM members WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 200"
        )
          .bind(tRes.tenantId)
          .all();
        const members = (rowsRes.results || []).map((r) => ({
          memberId: r.member_id,
          tenantId: r.tenant_id,
          role: r.role,
          label: r.label || "",
          createdAt: Number(r.created_at),
          revokedAt: r.revoked_at !== null && r.revoked_at !== undefined ? Number(r.revoked_at) : null
        }));
        return jsonResponse({ success: true, members, serverTime: Date.now() });
      }

      if (request.method === "POST" && pathname === "/members") {
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ success: false, error: "Payload JSON tidak valid." }, 400);
        }
        const tRes = resolveTenant(body?.tenant || "", auth);
        if (tRes.error) return jsonResponse({ success: false, error: tRes.error }, 400);
        const role = String(body?.role || "").trim();
        if (!VALID_MEMBER_ROLES.has(role)) {
          return jsonResponse({ success: false, error: "Role anggota harus admin, staff, atau viewer." }, 400);
        }
        const label = String(body?.label || "").trim().slice(0, 80);
        const memberId = "mem_" + randomHex(8);
        const rawKey = "esd1_" + randomHex(24);
        const keyHash = await sha256Hex(rawKey);
        const createdAt = Date.now();

        await env.DB.prepare(
          "INSERT INTO members (member_id, tenant_id, key_hash, role, label, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, NULL)"
        )
          .bind(memberId, tRes.tenantId, keyHash, role, label, createdAt)
          .run();

        return jsonResponse({
          success: true,
          member: { memberId, tenantId: tRes.tenantId, role, label, createdAt, revokedAt: null },
          memberKey: rawKey,
          serverTime: Date.now()
        }, 201);
      }

      if (request.method === "POST" && pathname === "/members/role") {
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ success: false, error: "Payload JSON tidak valid." }, 400);
        }
        const memberId = String(body?.memberId || "").trim();
        const role = String(body?.role || "").trim();
        const tRes = resolveTenant(body?.tenant || "", auth);
        if (tRes.error) return jsonResponse({ success: false, error: tRes.error }, 400);
        if (!memberId || !VALID_MEMBER_ROLES.has(role)) {
          return jsonResponse({ success: false, error: "memberId dan role valid wajib diisi." }, 400);
        }
        const upd = await env.DB.prepare(
          "UPDATE members SET role = ? WHERE member_id = ? AND tenant_id = ? AND revoked_at IS NULL"
        )
          .bind(role, memberId, tRes.tenantId)
          .run();
        if (!upd?.meta?.changes) {
          return jsonResponse({ success: false, errorCode: "NOT_FOUND", error: "Anggota aktif tidak ditemukan." }, 404);
        }
        return jsonResponse({ success: true, memberId, role, serverTime: Date.now() });
      }

      if (request.method === "POST" && pathname === "/members/revoke") {
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ success: false, error: "Payload JSON tidak valid." }, 400);
        }
        const memberId = String(body?.memberId || "").trim();
        const tRes = resolveTenant(body?.tenant || "", auth);
        if (tRes.error) return jsonResponse({ success: false, error: tRes.error }, 400);
        if (!memberId) {
          return jsonResponse({ success: false, error: "memberId wajib diisi." }, 400);
        }
        const revokedAt = Date.now();
        const upd = await env.DB.prepare(
          "UPDATE members SET revoked_at = ? WHERE member_id = ? AND tenant_id = ? AND revoked_at IS NULL"
        )
          .bind(revokedAt, memberId, tRes.tenantId)
          .run();
        if (!upd?.meta?.changes) {
          return jsonResponse({ success: false, errorCode: "NOT_FOUND", error: "Anggota aktif tidak ditemukan." }, 404);
        }
        return jsonResponse({ success: true, memberId, revokedAt, serverTime: Date.now() });
      }
    }

    // 3. Pull inkremental berpaginasi berdasar server_seq monotonik
    if (request.method === "GET" && pathname === "/changes") {
      const tRes = resolveTenant(url.searchParams.get("tenant") || "", auth);
      if (tRes.error) return jsonResponse({ success: false, error: tRes.error }, 400);
      if (tRes.forbidden) return forbiddenResponse(tRes.forbidden);

      const sinceRaw = Number(url.searchParams.get("since") || "0");
      const since = Number.isFinite(sinceRaw) && sinceRaw >= 0 ? Math.floor(sinceRaw) : 0;
      const maxPullLimit = getPositiveIntEnv(env.MAX_PULL_LIMIT, DEFAULT_MAX_PULL_LIMIT);
      const reqLimit = Number(url.searchParams.get("limit") || "100");
      const limit = Math.min(Math.max(Number.isFinite(reqLimit) && reqLimit > 0 ? Math.floor(reqLimit) : 100, 1), maxPullLimit);

      const rowsRes = await env.DB.prepare(
        "SELECT rec_id, tbl, data, server_seq, last_modified, deleted FROM records WHERE tenant_id = ? AND server_seq > ? ORDER BY server_seq ASC LIMIT ?"
      )
        .bind(tRes.tenantId, since, limit + 1)
        .all();

      const rawRows = rowsRes.results || [];
      const hasMore = rawRows.length > limit;
      const pageRows = hasMore ? rawRows.slice(0, limit) : rawRows;
      // Kursor maju sampai server_seq terakhir pada halaman yang dipindai meski ada baris yang tersaring oleh role
      const nextCursor = pageRows.length > 0 ? Number(pageRows[pageRows.length - 1].server_seq) : since;

      const rolePerms = ROLE_MATRIX[auth.role] || {};
      const visibleRecords = [];
      for (const row of pageRows) {
        const perm = rolePerms[row.tbl];
        if (!perm || !perm.read) continue;
        visibleRecords.push(formatDbRowEnvelope(row));
      }

      return jsonResponse({
        success: true,
        records: visibleRecords,
        nextCursor,
        hasMore,
        serverTime: Date.now()
      });
    }

    // 4. Push Batch Atomik dengan Validasi Peran + LWW + Monotonic server_seq
    if (request.method === "POST" && pathname === "/batch") {
      const maxBodyBytes = getPositiveIntEnv(env.MAX_BODY_BYTES, DEFAULT_MAX_BODY_BYTES);
      const maxBatchRecords = getPositiveIntEnv(env.MAX_BATCH_RECORDS, DEFAULT_MAX_BATCH_RECORDS);
      const maxRecordBytes = getPositiveIntEnv(env.MAX_RECORD_BYTES, DEFAULT_MAX_RECORD_BYTES);

      const contentLength = Number(request.headers.get("Content-Length") || "0");
      if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
        return jsonResponse({
          success: false,
          errorCode: "PAYLOAD_TOO_LARGE",
          error: "Ukuran body batch melebihi batas yang diizinkan."
        }, 413);
      }

      let rawBodyText;
      try {
        const buf = await request.arrayBuffer();
        if (buf.byteLength > maxBodyBytes) {
          return jsonResponse({
            success: false,
            errorCode: "PAYLOAD_TOO_LARGE",
            error: "Ukuran body batch melebihi batas yang diizinkan."
          }, 413);
        }
        rawBodyText = new TextDecoder().decode(buf);
      } catch {
        return jsonResponse({ success: false, error: "Gagal membaca body permintaan." }, 400);
      }

      let body;
      try {
        body = JSON.parse(rawBodyText);
      } catch {
        return jsonResponse({ success: false, error: "Payload JSON tidak valid." }, 400);
      }

      const tRes = resolveTenant(body?.tenant || "", auth);
      if (tRes.error) return jsonResponse({ success: false, error: tRes.error }, 400);
      if (tRes.forbidden) return forbiddenResponse(tRes.forbidden);
      const tenantId = tRes.tenantId;

      if (!Array.isArray(body?.records)) {
        return jsonResponse({ success: false, error: "Field records harus berupa array." }, 400);
      }
      if (body.records.length > maxBatchRecords) {
        return jsonResponse({
          success: false,
          errorCode: "BATCH_TOO_LARGE",
          error: \`Maksimal \${maxBatchRecords} record per permintaan batch.\`
        }, 400);
      }

      const items = body.records;
      if (items.length === 0) {
        return jsonResponse({ success: true, results: [], serverTime: Date.now() });
      }

      // 4a. Kumpulkan kunci unik untuk pre-read dalam chunk <= 80 parameter (batas D1 = 100)
      const idsByTable = new Map();
      for (const item of items) {
        const tbl = typeof item?.table === "string" ? item.table.trim() : "";
        const recId = item?.id !== undefined && item?.id !== null ? String(item.id) : "";
        if (!tbl || !recId) continue;
        if (!idsByTable.has(tbl)) idsByTable.set(tbl, new Set());
        idsByTable.get(tbl).add(recId);
      }

      const existingMap = new Map();
      for (const [tbl, idSet] of idsByTable.entries()) {
        if (!ROLE_MATRIX[auth.role]?.[tbl]) continue;
        const idList = Array.from(idSet);
        for (let i = 0; i < idList.length; i += PRE_READ_CHUNK_SIZE) {
          const chunk = idList.slice(i, i + PRE_READ_CHUNK_SIZE);
          const placeholders = chunk.map(() => "?").join(", ");
          const sql = \`SELECT tbl, rec_id, data, server_seq, last_modified, deleted FROM records WHERE tenant_id = ? AND tbl = ? AND rec_id IN (\${placeholders})\`;
          const res = await env.DB.prepare(sql).bind(tenantId, tbl, ...chunk).all();
          for (const row of res.results || []) {
            existingMap.set(\`\${row.tbl}::\${row.rec_id}\`, row);
          }
        }
      }

      const rolePerms = ROLE_MATRIX[auth.role] || {};
      const results = new Array(items.length);
      const candidates = [];
      const textEncoder = new TextEncoder();

      // 4b. Evaluasi izin + validasi + LWW tiap record
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const tbl = typeof item?.table === "string" ? item.table.trim() : "";
        const rawId = item?.id;
        const recId = rawId !== undefined && rawId !== null ? String(rawId).trim() : "";
        const lastModified = Number(item?.lastModified);
        const deleted = item?.deleted ? 1 : 0;

        if (!tbl || !recId || !Number.isFinite(lastModified) || lastModified < 0) {
          results[i] = {
            status: "rejected",
            table: tbl || "unknown",
            id: rawId ?? "",
            reason: "validation_error"
          };
          continue;
        }

        const perm = rolePerms[tbl];
        if (!perm) {
          // Tabel tidak terdaftar di ROLE_MATRIX -> tolak fail-closed
          results[i] = {
            status: "rejected",
            table: tbl,
            id: rawId,
            reason: "permission_denied"
          };
          continue;
        }

        const dataJson = typeof item.data === "string" ? item.data : JSON.stringify(item.data ?? {});
        if (textEncoder.encode(dataJson).byteLength > maxRecordBytes) {
          results[i] = {
            status: "rejected",
            table: tbl,
            id: rawId,
            reason: "validation_error"
          };
          continue;
        }

        const mapKey = \`\${tbl}::\${recId}\`;
        const existing = existingMap.get(mapKey);

        // Cek hak operasi (delete vs update vs create)
        const opAllowed = deleted
          ? perm.delete
          : existing
          ? perm.update
          : perm.create;

        if (!opAllowed) {
          results[i] = {
            status: "rejected",
            table: tbl,
            id: rawId,
            reason: "permission_denied"
          };
          continue;
        }

        if (existing) {
          const exTime = Number(existing.last_modified);
          if (lastModified < exTime) {
            results[i] = {
              status: "rejected",
              table: tbl,
              id: rawId,
              reason: "version_conflict",
              currentRecord: formatDbRowEnvelope(existing)
            };
            continue;
          }
          if (lastModified === exTime) {
            if (existing.data === dataJson && Number(existing.deleted) === deleted) {
              results[i] = {
                status: "accepted",
                table: tbl,
                id: rawId,
                serverSeq: Number(existing.server_seq)
              };
              continue;
            }
            if (dataJson < existing.data) {
              results[i] = {
                status: "rejected",
                table: tbl,
                id: rawId,
                reason: "version_conflict",
                currentRecord: formatDbRowEnvelope(existing)
              };
              continue;
            }
          }
        }

        // Lolos pra-cek; masukkan ke antrean batch atomik
        candidates.push({
          index: i,
          tbl,
          rawId,
          recId,
          dataJson,
          lastModified: Math.floor(lastModified),
          deleted,
          mapKey
        });
      }

      // Deduplikasi kandidat duplikat dalam satu batch agar pemenang LWW terakhir dalam payload dipakai
      const dedupByKey = new Map();
      const supersededIndices = new Set();
      for (const c of candidates) {
        const prev = dedupByKey.get(c.mapKey);
        if (!prev) {
          dedupByKey.set(c.mapKey, c);
        } else if (
          c.lastModified > prev.lastModified ||
          (c.lastModified === prev.lastModified && c.dataJson >= prev.dataJson)
        ) {
          supersededIndices.add(prev.index);
          dedupByKey.set(c.mapKey, c);
        } else {
          supersededIndices.add(c.index);
        }
      }

      const activeCandidates = Array.from(dedupByKey.values());
      if (activeCandidates.length > 0) {
        const nowMs = Date.now();
        const stmts = [];
        for (const c of activeCandidates) {
          stmts.push(
            env.DB.prepare(
              "INSERT INTO tenant_seq (tenant_id, last_seq) VALUES (?, 1) ON CONFLICT(tenant_id) DO UPDATE SET last_seq = last_seq + 1"
            ).bind(tenantId)
          );
          stmts.push(
            env.DB.prepare(
              "INSERT INTO records (tenant_id, tbl, rec_id, data, server_seq, last_modified, deleted, updated_by, updated_at) " +
              "VALUES (?, ?, ?, ?, (SELECT last_seq FROM tenant_seq WHERE tenant_id = ?), ?, ?, ?, ?) " +
              "ON CONFLICT(tenant_id, tbl, rec_id) DO UPDATE SET " +
              "data = excluded.data, server_seq = excluded.server_seq, last_modified = excluded.last_modified, " +
              "deleted = excluded.deleted, updated_by = excluded.updated_by, updated_at = excluded.updated_at " +
              "WHERE excluded.last_modified > records.last_modified OR (excluded.last_modified = records.last_modified AND excluded.data > records.data)"
            ).bind(
              tenantId,
              c.tbl,
              c.recId,
              c.dataJson,
              tenantId,
              c.lastModified,
              c.deleted,
              auth.memberId,
              nowMs
            )
          );
        }

        await env.DB.batch(stmts);

        // Baca kondisi akhir dari kandidat aktif untuk memastikan server_seq & mendeteksi race LWW
        const finalMap = new Map();
        const verifyByTbl = new Map();
        for (const c of activeCandidates) {
          if (!verifyByTbl.has(c.tbl)) verifyByTbl.set(c.tbl, []);
          verifyByTbl.get(c.tbl).push(c.recId);
        }
        for (const [tbl, idList] of verifyByTbl.entries()) {
          for (let i = 0; i < idList.length; i += PRE_READ_CHUNK_SIZE) {
            const chunk = idList.slice(i, i + PRE_READ_CHUNK_SIZE);
            const placeholders = chunk.map(() => "?").join(", ");
            const sql = \`SELECT tbl, rec_id, data, server_seq, last_modified, deleted FROM records WHERE tenant_id = ? AND tbl = ? AND rec_id IN (\${placeholders})\`;
            const res = await env.DB.prepare(sql).bind(tenantId, tbl, ...chunk).all();
            for (const row of res.results || []) {
              finalMap.set(\`\${row.tbl}::\${row.rec_id}\`, row);
            }
          }
        }

        for (const c of activeCandidates) {
          const finalRow = finalMap.get(c.mapKey);
          if (
            finalRow &&
            Number(finalRow.last_modified) === c.lastModified &&
            finalRow.data === c.dataJson &&
            Number(finalRow.deleted) === c.deleted
          ) {
            results[c.index] = {
              status: "accepted",
              table: c.tbl,
              id: c.rawId,
              serverSeq: Number(finalRow.server_seq)
            };
          } else {
            results[c.index] = {
              status: "rejected",
              table: c.tbl,
              id: c.rawId,
              reason: "version_conflict",
              currentRecord: finalRow ? formatDbRowEnvelope(finalRow) : undefined
            };
          }
        }

        for (const idx of supersededIndices) {
          const item = items[idx];
          const winner = dedupByKey.get(\`\${String(item.table).trim()}::\${String(item.id).trim()}\`);
          const finalRow = winner ? finalMap.get(winner.mapKey) : undefined;
          results[idx] = {
            status: "rejected",
            table: String(item.table).trim(),
            id: item.id,
            reason: "version_conflict",
            currentRecord: finalRow ? formatDbRowEnvelope(finalRow) : undefined
          };
        }
      }

      return jsonResponse({
        success: true,
        results,
        serverTime: Date.now()
      });
    }

    return jsonResponse({ success: false, error: "Endpoint tidak ditemukan" }, 404);
  }
};
`;
