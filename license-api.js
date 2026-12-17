'use strict';

/**
 * license-api.js
 *
 * HUMERA PRO / OCEAN <-> Supabase License Edge Function adapter (Electron main process only).
 *
 * Exports:
 *   createLicenseProvider(options) -> async ({ key, name, machine, uuid, mode, hardwareUuid, deviceName }) => result
 *   verifySignedLease(lease, expectedHwidHash) -> { ok: boolean, reason?: string }
 *
 * Result shape (existing license-gate.js contract):
 *   { ok: boolean, code: string, reason: string, rejected: boolean, raw: any }
 *
 * Security notes:
 *   - HTTPS only, TLS verification is never weakened (undici defaults).
 *   - No redirects are followed, preventing HTTP downgrade bounces.
 *   - Zero server secrets live here: no service-role key, no HMAC secret, no private signing key.
 *   - Server responses are verified with Ed25519 public key, requestId, and timestamp bounds.
 *   - Nothing sensitive is logged; keys and installation IDs are redacted from messages.
 */

const crypto = require('crypto');
const { request } = require('undici');

const DEFAULT_SUPABASE_URL = 'https://cynzyddafxgwhezmviog.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_1krMB5XoRJyNHyODshFjNg_hsRcbWhQ';

// Public Ed25519 verification key (corresponding private key lives solely in Supabase Edge Function secrets).
const HUMERA_LICENSE_PUBLIC_KEY_PEM = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEADI3C5OnnAZvxi05TcP4Gl4F3F5rsxG5MY4kdN1lsR7I=',
  '-----END PUBLIC KEY-----',
].join('\n');

const DEFAULT_TIMEOUT_MS = 15000;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 60000;
const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MiB
const MAX_MESSAGE_LENGTH = 300;
const MAX_CLOCK_SKEW_MS = 15 * 60 * 1000;

// Backend codes that are a definitive verdict on the license itself.
const DEFINITIVE_REJECTION_CODES = new Set([
  'LICENSE_INVALID',
  'LICENSE_EXPIRED',
  'LICENSE_REVOKED',
  'LICENSE_BLOCKED',
  'LICENSE_PAUSED',
  'LICENSE_NOT_PUBLISHED',
  'LICENSE_NOT_ACTIVATED',
  'DEVICE_MISMATCH',
]);

const DEFAULT_REJECTION_MESSAGES = {
  LICENSE_INVALID: 'The license key is not valid.',
  LICENSE_EXPIRED: 'This license has expired.',
  LICENSE_REVOKED: 'This license has been revoked.',
  LICENSE_BLOCKED: 'This license has been blocked.',
  LICENSE_PAUSED: 'This license is currently paused.',
  LICENSE_NOT_PUBLISHED: 'This license key has not been published yet.',
  LICENSE_NOT_ACTIVATED: 'This license must be activated on this device.',
  DEVICE_MISMATCH: 'This license is already bound to a different device.',
};

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clampTimeout(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(n)));
}

function resolveEndpointUrl(baseUrlOverride, mode) {
  const base = String(
    baseUrlOverride || process.env.HUMERA_SUPABASE_URL || DEFAULT_SUPABASE_URL
  )
    .trim()
    .replace(/\/+$/, '');
  const parsed = new URL(base);
  if (parsed.protocol !== 'https:') {
    throw new Error('License endpoint must use HTTPS exclusively');
  }
  const fnName = mode === 'activate' ? 'activate-license' : 'verify-license';
  return `${base}/functions/v1/${fnName}`;
}

function resolvePublicKey(publicKeyOverride) {
  if (isNonEmptyString(publicKeyOverride)) return publicKeyOverride.trim();
  if (isNonEmptyString(process.env.HUMERA_LICENSE_PUBLIC_KEY_PEM)) {
    return process.env.HUMERA_LICENSE_PUBLIC_KEY_PEM.trim();
  }
  return HUMERA_LICENSE_PUBLIC_KEY_PEM;
}

function canonicalPayloadForSigning(body) {
  return {
    ok: body.ok === true,
    code: String(body.code ?? ''),
    status: String(body.status ?? ''),
    leftDays: typeof body.leftDays === 'number' ? body.leftDays : null,
    expiresAt: body.expiresAt ?? null,
    serverTime: body.serverTime ?? null,
    offlineGraceHours: typeof body.offlineGraceHours === 'number' ? body.offlineGraceHours : 0,
    requestId: String(body.requestId ?? ''),
    timestamp: String(body.timestamp ?? ''),
    hwidHash: String(body.hwidHash ?? ''),
  };
}

function verifyEd25519Signature(body, publicKeyPem) {
  if (!isPlainObject(body) || !isNonEmptyString(body.signature)) {
    return { ok: false, reason: 'Missing server response signature.' };
  }
  try {
    const canonical = JSON.stringify(canonicalPayloadForSigning(body));
    const sigBuf = Buffer.from(String(body.signature), 'base64');
    const verified = crypto.verify(null, Buffer.from(canonical, 'utf8'), publicKeyPem, sigBuf);
    if (!verified) {
      return { ok: false, reason: 'Server response signature verification failed.' };
    }
    return { ok: true };
  } catch (_) {
    return { ok: false, reason: 'Server response signature could not be verified.' };
  }
}

function verifySignedLease(lease, expectedHwidHash, publicKeyOverride) {
  if (!isPlainObject(lease)) {
    return { ok: false, reason: 'No signed license lease available.' };
  }
  if (lease.ok !== true || lease.code !== 'LICENSE_VALID' || lease.status !== 'ACTIVE') {
    return { ok: false, reason: 'Cached lease is not active.' };
  }
  if (expectedHwidHash && lease.hwidHash && lease.hwidHash !== expectedHwidHash) {
    return { ok: false, reason: 'Cached lease belongs to a different device.' };
  }
  const sigCheck = verifyEd25519Signature(lease, resolvePublicKey(publicKeyOverride));
  if (!sigCheck.ok) return sigCheck;

  const envGrace = Number(process.env.HUMERA_OFFLINE_GRACE_HOURS);
  const graceHours =
    Number.isFinite(envGrace) && envGrace >= 0
      ? Math.min(envGrace, Number(lease.offlineGraceHours) || envGrace)
      : Number(lease.offlineGraceHours) || 0;

  if (!Number.isFinite(graceHours) || graceHours <= 0) {
    return { ok: false, reason: 'Offline grace period is disabled.' };
  }

  const signedAtMs = Date.parse(String(lease.serverTime || lease.timestamp || ''));
  if (!Number.isFinite(signedAtMs)) {
    return { ok: false, reason: 'Invalid lease timestamp.' };
  }
  const nowMs = Date.now();
  if (nowMs < signedAtMs - MAX_CLOCK_SKEW_MS) {
    return { ok: false, reason: 'System clock appears skewed before lease timestamp.' };
  }
  if (nowMs - signedAtMs > graceHours * 3600 * 1000) {
    return { ok: false, reason: 'Offline grace period has expired.' };
  }
  if (lease.expiresAt) {
    const expMs = Date.parse(String(lease.expiresAt));
    if (Number.isFinite(expMs) && nowMs >= expMs) {
      return { ok: false, reason: 'License expiry timestamp has passed.' };
    }
  }
  return { ok: true };
}

/** Removes any occurrence of the given secrets from a piece of text. */
function redact(text, secrets) {
  let out = String(text);
  for (const secret of secrets) {
    if (isNonEmptyString(secret)) {
      out = out.split(secret).join('[redacted]');
    }
  }
  return out;
}

/** Builds a short, single-line, secret-free message from a backend message. */
function safeBackendMessage(message, secrets) {
  if (!isNonEmptyString(message)) return '';
  let out = redact(message, secrets).replace(/\s+/g, ' ').trim();
  if (out.length > MAX_MESSAGE_LENGTH) {
    out = out.slice(0, MAX_MESSAGE_LENGTH - 1) + '\u2026';
  }
  return out;
}

function makeResult(ok, code, reason, rejected, raw) {
  return {
    ok: ok === true,
    code: String(code),
    reason: String(reason),
    rejected: rejected === true,
    raw: raw === undefined ? null : raw,
  };
}

/** Resolves the app version from a getter (sync or async). Never throws. */
async function resolveAppVersion(getAppVersion) {
  try {
    const value =
      typeof getAppVersion === 'function' ? await getAppVersion() : getAppVersion;
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  } catch (_) {
    // fall through
  }
  return 'unknown';
}

/** Reads a response body with a hard size cap. Returns a UTF-8 string. */
async function readBodyBounded(body, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      if (typeof body.destroy === 'function') body.destroy();
      const err = new Error('Response too large');
      err.code = 'OCEAN_RESPONSE_TOO_LARGE';
      throw err;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function checkExpiryAndDays(body) {
  const { leftDays, expiresAt, serverTime } = body;

  if (leftDays !== undefined && leftDays !== null && leftDays !== '') {
    const days = typeof leftDays === 'number' ? leftDays : Number(leftDays);
    if (!Number.isFinite(days)) {
      return 'The license server returned an invalid remaining-days value.';
    }
    if (days < 0) {
      return 'The license server reported a negative remaining-days value for an active license.';
    }
  }

  if (expiresAt !== undefined && expiresAt !== null && expiresAt !== '') {
    const expiresMs = Date.parse(expiresAt);
    if (Number.isFinite(expiresMs)) {
      const serverMs =
        serverTime !== undefined && serverTime !== null && serverTime !== ''
          ? Date.parse(serverTime)
          : NaN;
      if (Number.isFinite(serverMs) && expiresMs <= serverMs) {
        return 'The license server reported an active license with an expiry date in the past.';
      }
    }
  }

  return '';
}

/* ------------------------------------------------------------------ */
/* Provider factory                                                    */
/* ------------------------------------------------------------------ */

function createLicenseProvider(options) {
  const opts =
    typeof options === 'function' ? { getAppVersion: options } : options || {};
  const getAppVersion =
    opts.getAppVersion !== undefined
      ? opts.getAppVersion
      : opts.getVersion !== undefined
        ? opts.getVersion
        : opts.appVersion;
  const timeoutMs = clampTimeout(opts.timeoutMs);
  const publicKeyPem = resolvePublicKey(opts.publicKeyPem);
  const anonKey =
    opts.anonKey ||
    process.env.HUMERA_SUPABASE_ANON_KEY ||
    DEFAULT_SUPABASE_ANON_KEY;

  return async function licenseProvider(input) {
    const { key, uuid, machine, hardwareUuid, deviceName, mode } = isPlainObject(input)
      ? input
      : {};

    const licenseKey = typeof key === 'string' ? key.trim() : '';
    if (!licenseKey) {
      return makeResult(
        false,
        'LICENSE_KEY_MISSING',
        'No license key was provided.',
        true,
        null
      );
    }

    const installationId = isNonEmptyString(uuid)
      ? uuid.trim()
      : isNonEmptyString(machine)
        ? machine.trim()
        : '';
    const hwUuid = isNonEmptyString(hardwareUuid) ? hardwareUuid.trim() : '';
    if (!installationId && !hwUuid) {
      return makeResult(
        false,
        'INSTALLATION_ID_MISSING',
        'The installation identifier is not available, so the license could not be verified.',
        false,
        null
      );
    }

    const secrets = [licenseKey, installationId, hwUuid];
    const appVersion = await resolveAppVersion(getAppVersion);
    const requestId = crypto.randomUUID();
    const timestamp = new Date().toISOString();

    let targetUrl;
    try {
      targetUrl = resolveEndpointUrl(opts.supabaseUrl, mode === 'activate' ? 'activate' : 'verify');
    } catch (_) {
      return makeResult(
        false,
        'CONFIGURATION_ERROR',
        'License server URL must use HTTPS.',
        false,
        null
      );
    }

    const payload = JSON.stringify({
      licenseKey,
      installationId,
      hardwareUuid: hwUuid,
      deviceName: isNonEmptyString(deviceName) ? deviceName.trim() : '',
      appVersion,
      platform: process.platform,
      requestId,
      timestamp,
    });

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    let httpStatus = 0;
    let bodyText = '';

    try {
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-request-id': requestId,
      };
      if (isNonEmptyString(anonKey)) {
        headers.apikey = anonKey;
      }

      const res = await request(targetUrl, {
        method: 'POST',
        headers,
        body: payload,
        signal: controller.signal,
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
      });

      httpStatus = res.statusCode;
      bodyText = await readBodyBounded(res.body, MAX_RESPONSE_BYTES);
    } catch (err) {
      if (timedOut || (err && (err.name === 'AbortError' || err.code === 'UND_ERR_ABORTED'))) {
        return makeResult(
          false,
          'REQUEST_TIMEOUT',
          'The license server did not respond in time. Please try again later.',
          false,
          null
        );
      }
      if (err && err.code === 'OCEAN_RESPONSE_TOO_LARGE') {
        return makeResult(
          false,
          'INVALID_RESPONSE',
          'The license server returned an unexpectedly large response.',
          false,
          null
        );
      }
      if (
        err &&
        (err.code === 'UND_ERR_HEADERS_TIMEOUT' ||
          err.code === 'UND_ERR_BODY_TIMEOUT' ||
          err.code === 'UND_ERR_CONNECT_TIMEOUT')
      ) {
        return makeResult(
          false,
          'REQUEST_TIMEOUT',
          'The license server did not respond in time. Please try again later.',
          false,
          null
        );
      }
      return makeResult(
        false,
        'NETWORK_ERROR',
        'Could not reach the license server. Check your internet connection and try again.',
        false,
        null
      );
    } finally {
      clearTimeout(timer);
    }

    let body = null;
    let parseState = 'ok';
    if (!bodyText || !bodyText.trim()) {
      parseState = 'empty';
    } else {
      try {
        body = JSON.parse(bodyText);
      } catch (_) {
        parseState = 'malformed';
      }
    }

    const bodyIsObject = parseState === 'ok' && isPlainObject(body);
    if (bodyIsObject) {
      body.appVersion = appVersion;
    }
    const raw = bodyIsObject ? body : null;
    const backendCode =
      bodyIsObject && typeof body.code === 'string' ? body.code : '';
    const backendMessage = bodyIsObject
      ? safeBackendMessage(body.message, secrets)
      : '';

    if (httpStatus === 429) {
      return makeResult(
        false,
        'RATE_LIMITED',
        backendMessage || 'Too many license requests. Please wait a moment and try again.',
        false,
        raw
      );
    }
    if (httpStatus >= 500 && httpStatus <= 599) {
      return makeResult(
        false,
        'SERVICE_UNAVAILABLE',
        backendMessage || 'The license service is temporarily unavailable. Please try again later.',
        false,
        raw
      );
    }

    if (parseState === 'empty') {
      return makeResult(
        false,
        'EMPTY_RESPONSE',
        'The license server returned an empty response.',
        false,
        null
      );
    }
    if (parseState === 'malformed' || !bodyIsObject) {
      return makeResult(
        false,
        'INVALID_RESPONSE',
        'The license server returned a response that could not be understood.',
        false,
        null
      );
    }

    if (body.ok !== true && DEFINITIVE_REJECTION_CODES.has(backendCode)) {
      return makeResult(
        false,
        backendCode,
        backendMessage || DEFAULT_REJECTION_MESSAGES[backendCode],
        true,
        raw
      );
    }

    if (backendCode === 'RATE_LIMITED' || backendCode === 'SERVICE_UNAVAILABLE' || backendCode === 'REPLAY_DETECTED' || backendCode === 'STALE_REQUEST') {
      return makeResult(
        false,
        backendCode,
        backendMessage || 'The license service could not complete verification. Please try again.',
        false,
        raw
      );
    }

    if (
      httpStatus === 200 &&
      body.ok === true &&
      backendCode === 'LICENSE_VALID' &&
      body.status === 'ACTIVE'
    ) {
      if (body.requestId !== requestId) {
        return makeResult(false, 'INVALID_RESPONSE', 'Response request ID mismatch.', false, raw);
      }
      const respTs = Date.parse(String(body.timestamp || ''));
      if (!Number.isFinite(respTs) || Math.abs(Date.now() - respTs) > MAX_CLOCK_SKEW_MS) {
        return makeResult(false, 'STALE_RESPONSE', 'License server response timestamp is outside the allowed window.', false, raw);
      }
      const sigCheck = verifyEd25519Signature(body, publicKeyPem);
      if (!sigCheck.ok) {
        return makeResult(false, 'INVALID_SIGNATURE', sigCheck.reason, false, raw);
      }
      const problem = checkExpiryAndDays(body);
      if (problem) {
        return makeResult(false, 'INVALID_RESPONSE', problem, false, raw);
      }
      body.signedLease = canonicalPayloadForSigning(body);
      body.signedLease.signature = body.signature;
      return makeResult(true, 'LICENSE_VALID', 'License verified.', false, raw);
    }

    const unknownCode =
      backendCode === 'LICENSE_VALID'
        ? 'INVALID_RESPONSE'
        : /^[A-Z0-9_]{1,64}$/.test(backendCode)
          ? backendCode
          : httpStatus === 200
            ? 'INVALID_RESPONSE'
            : 'HTTP_ERROR';

    return makeResult(
      false,
      unknownCode,
      backendMessage ||
        (httpStatus === 200
          ? 'The license server returned an unexpected response.'
          : `The license server returned an unexpected response (HTTP ${httpStatus}).`),
      false,
      raw
    );
  };
}

function toTrimmedString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

async function uploadBookingCapture(input = {}, opts = {}) {
  try {
    const licenseKey = toTrimmedString(input.key);
    const installationId = toTrimmedString(input.uuid || input.machine);
    const hardwareUuid = toTrimmedString(input.hardwareUuid);
    const imageBuffer = input.imageBuffer;
    if (!licenseKey || (!installationId && !hardwareUuid) || !Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
      return { ok: false, error: 'missing_capture_inputs' };
    }

    const base = String(opts.supabaseUrl || process.env.HUMERA_SUPABASE_URL || DEFAULT_SUPABASE_URL)
      .trim()
      .replace(/\/+$/, '');
    const url = new URL(`${base}/functions/v1/upload-booking-capture`);
    if (url.protocol !== 'https:') {
      return { ok: false, error: 'https_required' };
    }

    const anonKey = isNonEmptyString(opts.supabaseAnonKey)
      ? opts.supabaseAnonKey.trim()
      : isNonEmptyString(process.env.HUMERA_SUPABASE_ANON_KEY)
        ? process.env.HUMERA_SUPABASE_ANON_KEY.trim()
        : DEFAULT_SUPABASE_ANON_KEY;

    const payload = JSON.stringify({
      licenseKey,
      installationId,
      hardwareUuid,
      deviceName: isNonEmptyString(input.deviceName) ? input.deviceName.trim() : '',
      platform: process.platform,
      pnr: toTrimmedString(input.pnr),
      ticketName: toTrimmedString(input.ticketName),
      trainNo: toTrimmedString(input.trainNo),
      from: toTrimmedString(input.from),
      to: toTrimmedString(input.to),
      fare: toTrimmedString(input.fare),
      irctcUser: toTrimmedString(input.irctcUser),
      contentType: input.contentType || 'image/png',
      imageBase64: imageBuffer.toString('base64'),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (anonKey) headers.apikey = anonKey;
      const res = await request(url.toString(), {
        method: 'POST',
        headers,
        body: payload,
        signal: controller.signal,
        headersTimeout: 15000,
        bodyTimeout: 15000,
      });
      const text = await readBodyBounded(res.body, 256 * 1024);
      const body = text ? JSON.parse(text) : {};
      return { ok: res.statusCode >= 200 && res.statusCode < 300 && body.ok === true, status: res.statusCode, ...body };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return { ok: false, error: err?.message || 'upload_failed' };
  }
}

async function fetchPortalSupportLinks(options = {}) {
  const baseUrl = String(options.supabaseUrl || process.env.HUMERA_SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
  const anonKey = String(options.supabaseAnonKey || process.env.HUMERA_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY).trim();
  const res = await request(`${baseUrl}/rest/v1/rpc/get_portal_support_links`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': anonKey,
      'Authorization': `Bearer ${anonKey}`,
    },
    body: '{}',
    maxRedirections: 0,
    headersTimeout: 4000,
    bodyTimeout: 4000,
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`HTTP ${res.statusCode}`);
  }
  const data = await res.body.json();
  return {
    telegram: typeof data?.telegram === 'string' ? data.telegram.trim() : '',
    whatsapp: typeof data?.whatsapp === 'string' ? data.whatsapp.trim() : '',
  };
}

module.exports = {
  createLicenseProvider,
  verifySignedLease,
  uploadBookingCapture,
  fetchPortalSupportLinks,
  HUMERA_LICENSE_PUBLIC_KEY_PEM,
};
