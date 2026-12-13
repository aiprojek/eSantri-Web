const MAX_BODY_BYTES = 32768;

const NATIVE_ORIGINS = new Set([
  'https://localhost',
  'capacitor://localhost',
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'app://-',
  'file://',
  'null',
]);

function parseAllowedOrigins(env) {
  const raw = String(env.ALLOWED_ORIGINS || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function isOriginAllowed(origin, env) {
  if (!origin) return true;
  if (NATIVE_ORIGINS.has(origin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  return parseAllowedOrigins(env).includes(origin);
}

function corsHeaders(origin, env, allowCors) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };

  if (allowCors && origin && isOriginAllowed(origin, env)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Worker-Secret';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function jsonOut(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers });
}

function cleanStr(val, maxLen) {
  const s = String(val ?? '').trim();
  return s.length <= maxLen ? s : s.slice(0, maxLen);
}

function constantTimeEquals(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (!strA || strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i += 1) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

function isValidGasUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname.endsWith('google.com');
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const requireSecret = String(env.REQUIRE_WORKER_SECRET ?? 'true').toLowerCase() !== 'false';
    const headers = corsHeaders(origin, env, !requireSecret);

    if (request.method === 'OPTIONS') {
      if (requireSecret) {
        return jsonOut({ status: 'error', message: 'direct_browser_cors_disabled' }, 403, headers);
      }
      if (origin && !isOriginAllowed(origin, env)) {
        return jsonOut({ status: 'error', message: 'origin_not_allowed' }, 403, headers);
      }
      return new Response(null, { status: 204, headers });
    }

    if (requireSecret) {
      const providedSecret = cleanStr(request.headers.get('X-Worker-Secret'), 500);
      const expectedSecret = cleanStr(env.WORKER_SHARED_SECRET, 500);
      if (!expectedSecret || !constantTimeEquals(providedSecret, expectedSecret)) {
        return jsonOut({ status: 'error', message: 'unauthorized_worker_caller' }, 403, headers);
      }
    } else if (origin && !isOriginAllowed(origin, env)) {
      return jsonOut({ status: 'error', message: 'origin_not_allowed' }, 403, headers);
    }

    const gasWebhookUrl = cleanStr(env.GAS_WEBHOOK_URL, 1000);
    const gasSharedSecret = cleanStr(env.GAS_SHARED_SECRET, 500);

    if (request.method === 'GET') {
      const isDeep = url.searchParams.get('deep') === '1';
      return jsonOut(
        {
          ok: Boolean(gasWebhookUrl && isValidGasUrl(gasWebhookUrl)),
          configured: Boolean(gasWebhookUrl),
          requireSecret,
          hasWorkerSecret: Boolean(cleanStr(env.WORKER_SHARED_SECRET, 500)),
          hasGasSecret: Boolean(gasSharedSecret),
          mode: isDeep ? 'deep' : 'health',
        },
        200,
        headers
      );
    }

    if (request.method !== 'POST') {
      return jsonOut({ status: 'error', message: 'method_not_allowed' }, 405, headers);
    }

    if (!gasWebhookUrl || !isValidGasUrl(gasWebhookUrl)) {
      return jsonOut({ status: 'error', message: 'gas_webhook_not_configured' }, 503, headers);
    }

    let rawText = '';
    try {
      const contentLength = Number(request.headers.get('Content-Length') || '0');
      if (contentLength > MAX_BODY_BYTES) {
        return jsonOut({ status: 'error', message: 'payload_too_large' }, 413, headers);
      }
      rawText = await request.text();
      if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
        return jsonOut({ status: 'error', message: 'payload_too_large' }, 413, headers);
      }
    } catch {
      return jsonOut({ status: 'error', message: 'invalid_body' }, 400, headers);
    }

    let body = null;
    try {
      body = rawText ? JSON.parse(rawText) : null;
    } catch {
      return jsonOut({ status: 'error', message: 'invalid_json' }, 400, headers);
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonOut({ status: 'error', message: 'invalid_json_object' }, 400, headers);
    }

    const action = cleanStr(body.action || 'ping', 20).toLowerCase();
    if (action !== 'ping' && action !== 'feedback') {
      return jsonOut({ status: 'error', message: 'invalid_action' }, 400, headers);
    }

    const forwardPayload = {
      action,
      device_id: cleanStr(body.device_id, 120),
      device_type: cleanStr(body.device_type || 'Unknown Device', 160),
      app_version: cleanStr(body.app_version, 40),
      local_date: /^\d{4}-\d{2}-\d{2}$/.test(String(body.local_date || '')) ? String(body.local_date) : '',
      nama_ponpes: cleanStr(body.nama_ponpes, 200),
      alamat: cleanStr(body.alamat, 350),
      website: cleanStr(body.website, 200),
      kontak: cleanStr(body.kontak, 200),
      category: cleanStr(body.category || 'Pesan', 30),
      message: cleanStr(body.message, 4000),
      contact: cleanStr(body.contact, 160),
      secret: gasSharedSecret,
    };

    try {
      const gasRes = await fetch(gasWebhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(forwardPayload),
      });

      const gasContentType = (gasRes.headers.get('content-type') || '').toLowerCase();
      const gasText = await gasRes.text();

      let gasJson = null;
      try {
        gasJson = gasText ? JSON.parse(gasText) : null;
      } catch {
        gasJson = null;
      }

      if (!gasJson || typeof gasJson !== 'object') {
        const looksHtml = gasContentType.includes('text/html') || /^\s*</.test(gasText);
        return jsonOut(
          {
            status: 'error',
            message: looksHtml ? 'gas_auth_required_or_html_response' : 'gas_invalid_non_json_response',
          },
          502,
          headers
        );
      }

      if (gasJson.status === 'error' && gasJson.message === 'unauthorized') {
        return jsonOut(gasJson, 502, headers);
      }

      return jsonOut(gasJson, gasRes.ok ? 200 : 502, headers);
    } catch {
      return jsonOut({ status: 'error', message: 'gas_unreachable' }, 502, headers);
    }
  },
};
