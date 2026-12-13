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
  const raw = String(env.TELEMETRY_ALLOWED_ORIGIN || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function isOriginAllowed(origin, requestUrl, env) {
  if (!origin) return true;
  if (origin === requestUrl.origin) return true;
  if (NATIVE_ORIGINS.has(origin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;

  const extra = parseAllowedOrigins(env);
  return extra.includes(origin);
}

function buildCorsHeaders(origin, requestUrl, env) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };

  if (origin && isOriginAllowed(origin, requestUrl, env)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function jsonResponse(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers });
}

function cleanStr(val, maxLen) {
  const s = String(val ?? '').trim();
  return s.length <= maxLen ? s : s.slice(0, maxLen);
}

function isValidHttpsTarget(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeTelemetryBody(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'invalid_json_object' };
  }

  const action = cleanStr(raw.action || 'ping', 20).toLowerCase();
  if (action !== 'ping' && action !== 'feedback') {
    return { error: 'invalid_action' };
  }

  const deviceId = cleanStr(raw.device_id, 120);
  if (action === 'ping' && !deviceId) {
    return { error: 'missing_device_id' };
  }

  const base = {
    action,
    device_id: deviceId,
    device_type: cleanStr(raw.device_type || 'Unknown Device', 160),
    app_version: cleanStr(raw.app_version, 40),
    local_date: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.local_date || '')) ? String(raw.local_date) : '',
    nama_ponpes: cleanStr(raw.nama_ponpes, 200),
    alamat: cleanStr(raw.alamat, 350),
    website: cleanStr(raw.website, 200),
    kontak: cleanStr(raw.kontak, 200),
  };

  if (action === 'feedback') {
    const allowedCategories = ['Bug', 'Saran Fitur', 'Pesan'];
    const rawCat = cleanStr(raw.category || 'Pesan', 30);
    const category = allowedCategories.includes(rawCat) ? rawCat : 'Pesan';
    const message = cleanStr(raw.message, 4000);
    if (!message) {
      return { error: 'empty_message' };
    }
    return {
      payload: {
        ...base,
        category,
        message,
        contact: cleanStr(raw.contact, 160),
      },
    };
  }

  return { payload: base };
}

export async function onRequestOptions(context) {
  const requestUrl = new URL(context.request.url);
  const origin = context.request.headers.get('Origin') || '';
  const headers = buildCorsHeaders(origin, requestUrl, context.env);

  if (origin && !isOriginAllowed(origin, requestUrl, context.env)) {
    return jsonResponse({ status: 'error', message: 'origin_not_allowed' }, 403, headers);
  }
  return new Response(null, { status: 204, headers });
}

export async function onRequestGet(context) {
  const requestUrl = new URL(context.request.url);
  const origin = context.request.headers.get('Origin') || '';
  const headers = buildCorsHeaders(origin, requestUrl, context.env);

  if (origin && !isOriginAllowed(origin, requestUrl, context.env)) {
    return jsonResponse({ status: 'error', message: 'origin_not_allowed' }, 403, headers);
  }

  const workerUrl = cleanStr(context.env.TELEMETRY_WORKER_URL, 500);
  const workerSecret = cleanStr(context.env.TELEMETRY_WORKER_SECRET, 500);
  const gasUrl = cleanStr(context.env.GAS_WEBHOOK_URL, 500);

  if (requestUrl.searchParams.get('deep') !== '1') {
    return jsonResponse(
      {
        ok: true,
        service: 'esantri-telemetry-proxy',
        via: workerUrl ? 'worker' : gasUrl ? 'gas' : 'none',
      },
      200,
      headers
    );
  }

  if (!workerUrl) {
    return jsonResponse(
      {
        ok: Boolean(gasUrl),
        configured: Boolean(gasUrl),
        via: gasUrl ? 'gas' : 'none',
        hasPagesWorkerSecret: Boolean(workerSecret),
      },
      200,
      headers
    );
  }

  if (!isValidHttpsTarget(workerUrl)) {
    return jsonResponse(
      {
        ok: false,
        configured: false,
        via: 'worker',
        error: 'invalid_worker_url',
      },
      500,
      headers
    );
  }

  try {
    const deepUrl = new URL(workerUrl);
    deepUrl.searchParams.set('deep', '1');

    const workerRes = await fetch(deepUrl.toString(), {
      method: 'GET',
      headers: {
        'X-Worker-Secret': workerSecret,
      },
    });
    const workerJson = await workerRes.json().catch(() => null);

    return jsonResponse(
      {
        ok: Boolean(workerRes.ok && workerJson?.ok),
        configured: true,
        via: 'worker',
        hasPagesWorkerSecret: Boolean(workerSecret),
        workerStatus: workerRes.status,
        workerConfigured: Boolean(workerJson?.configured),
        workerRequireSecret: workerJson?.requireSecret ?? null,
        workerHasSecret: Boolean(workerJson?.hasWorkerSecret),
        workerHasGasSecret: Boolean(workerJson?.hasGasSecret),
      },
      workerRes.ok ? 200 : 502,
      headers
    );
  } catch {
    return jsonResponse(
      {
        ok: false,
        configured: true,
        via: 'worker',
        hasPagesWorkerSecret: Boolean(workerSecret),
        error: 'worker_unreachable',
      },
      502,
      headers
    );
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const requestUrl = new URL(request.url);
  const origin = request.headers.get('Origin') || '';
  const headers = buildCorsHeaders(origin, requestUrl, env);

  if (origin && !isOriginAllowed(origin, requestUrl, env)) {
    return jsonResponse({ status: 'error', message: 'origin_not_allowed' }, 403, headers);
  }

  let rawText = '';
  try {
    const contentLength = Number(request.headers.get('Content-Length') || '0');
    if (contentLength > MAX_BODY_BYTES) {
      return jsonResponse({ status: 'error', message: 'payload_too_large' }, 413, headers);
    }
    rawText = await request.text();
    if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
      return jsonResponse({ status: 'error', message: 'payload_too_large' }, 413, headers);
    }
  } catch {
    return jsonResponse({ status: 'error', message: 'invalid_body' }, 400, headers);
  }

  let parsedBody = null;
  try {
    parsedBody = rawText ? JSON.parse(rawText) : null;
  } catch {
    return jsonResponse({ status: 'error', message: 'invalid_json' }, 400, headers);
  }

  const sanitized = sanitizeTelemetryBody(parsedBody);
  if (sanitized.error) {
    return jsonResponse({ status: 'error', message: sanitized.error }, 400, headers);
  }

  const workerUrl = cleanStr(env.TELEMETRY_WORKER_URL, 500);
  const workerSecret = cleanStr(env.TELEMETRY_WORKER_SECRET, 500);
  const gasUrl = cleanStr(env.GAS_WEBHOOK_URL, 500);
  const gasSecret = cleanStr(env.GAS_SHARED_SECRET, 500);

  let targetUrl = '';
  let outboundPayload = sanitized.payload;
  const outboundHeaders = {
    'Content-Type': 'application/json',
  };

  if (workerUrl) {
    targetUrl = workerUrl;
    if (workerSecret) {
      outboundHeaders['X-Worker-Secret'] = workerSecret;
    }
  } else if (gasUrl) {
    targetUrl = gasUrl;
    if (gasSecret) {
      outboundPayload = { ...outboundPayload, secret: gasSecret };
    }
  } else {
    return jsonResponse({ status: 'error', message: 'telemetry_not_configured' }, 503, headers);
  }

  if (!isValidHttpsTarget(targetUrl)) {
    return jsonResponse({ status: 'error', message: 'invalid_upstream_url' }, 500, headers);
  }

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: 'POST',
      headers: outboundHeaders,
      body: JSON.stringify(outboundPayload),
    });

    const upstreamText = await upstreamRes.text();
    let upstreamJson = null;
    try {
      upstreamJson = upstreamText ? JSON.parse(upstreamText) : null;
    } catch {
      upstreamJson = null;
    }

    if (!upstreamJson || typeof upstreamJson !== 'object') {
      return jsonResponse(
        { status: 'error', message: 'upstream_invalid_non_json_response' },
        502,
        headers
      );
    }

    return jsonResponse(upstreamJson, upstreamRes.status, headers);
  } catch {
    return jsonResponse({ status: 'error', message: 'upstream_unreachable' }, 502, headers);
  }
}
