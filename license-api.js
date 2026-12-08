'use strict';

/**
 * license-api.js
 *
 * OCEAN <-> HMR License Manager adapter (Electron main process only).
 *
 * Exports:
 *   createLicenseProvider(options) -> async ({ key, name, machine, uuid }) => result
 *
 * Result shape (existing license-gate.js contract):
 *   { ok: boolean, code: string, reason: string, rejected: boolean, raw: any }
 *
 * Security notes:
 *   - HTTPS only, TLS verification is never touched (undici defaults).
 *   - No redirects are followed, so there is no way to be bounced to plain HTTP.
 *   - No secrets live here; the PHP backend does its own hashing.
 *   - Nothing is logged. License keys and installation IDs never appear in
 *     any message produced by this module.
 */

const { request } = require('undici');

const VERIFY_URL = 'https://humera.alc.onl/api/verify_license.php';

const DEFAULT_TIMEOUT_MS = 15000;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 60000;
const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MiB
const MAX_MESSAGE_LENGTH = 300;

// Backend codes that are a definitive verdict on the license itself.
const DEFINITIVE_REJECTION_CODES = new Set([
  'LICENSE_INVALID',
  'LICENSE_EXPIRED',
  'LICENSE_REVOKED',
  'LICENSE_PAUSED',
  'DEVICE_MISMATCH'
]);

const DEFAULT_REJECTION_MESSAGES = {
  LICENSE_INVALID: 'The license key is not valid.',
  LICENSE_EXPIRED: 'This license has expired.',
  LICENSE_REVOKED: 'This license has been revoked.',
  LICENSE_PAUSED: 'This license is currently paused.',
  DEVICE_MISMATCH: 'This license is already bound to a different device.'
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
    raw: raw === undefined ? null : raw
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

/**
 * Validates expiry / remaining-days fields leniently.
 * - Missing or null values are accepted (the backend may omit them).
 * - Unparseable expiry formats are ignored rather than rejected.
 * - Only clear contradictions with `status: ACTIVE` are flagged.
 * Returns an error string, or '' when the response is acceptable.
 */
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
      // Compare against the server's own clock only; never the local clock.
      if (Number.isFinite(serverMs) && expiresMs <= serverMs) {
        return 'The license server reported an active license with an expiry date in the past.';
      }
    }
    // Unparseable expiresAt: ignore, the backend's status is authoritative.
  }

  return '';
}

/* ------------------------------------------------------------------ */
/* Provider factory                                                    */
/* ------------------------------------------------------------------ */

/**
 * @param {object|Function} [options]
 *   Either an options object or, as a shortcut, the app-version getter itself.
 * @param {Function|string} [options.getAppVersion]  () => string | Promise<string>
 *   (also accepted under the names `getVersion` or `appVersion`)
 * @param {number} [options.timeoutMs]  Request timeout, 1000-60000 (default 15000).
 * @returns {(input: {key: string, name?: string, machine?: string, uuid?: string}) => Promise<object>}
 */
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

  return async function licenseProvider(input) {
    const { key, uuid, machine } = isPlainObject(input) ? input : {};

    const licenseKey = typeof key === 'string' ? key.trim() : '';
    if (!licenseKey) {
      // No key can ever be valid; no network request is made.
      return makeResult(
        false,
        'LICENSE_KEY_MISSING',
        'No license key was provided.',
        true,
        null
      );
    }

    // Use the persistent installation UUID. `machine` is only a fallback and
    // is assumed to already be the project's persistent installation ID.
    const installationId = isNonEmptyString(uuid)
      ? uuid.trim()
      : isNonEmptyString(machine)
        ? machine.trim()
        : '';
    if (!installationId) {
      // Local configuration problem, not a verdict on the license.
      return makeResult(
        false,
        'INSTALLATION_ID_MISSING',
        'The installation identifier is not available, so the license could not be verified.',
        false,
        null
      );
    }

    const secrets = [licenseKey, installationId];
    const appVersion = await resolveAppVersion(getAppVersion);

    const payload = JSON.stringify({
      licenseKey,
      installationId,
      appVersion,
      platform: process.platform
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
      // undici does not follow redirects by default, so a 3xx is treated as a
      // temporary failure below and there is no HTTP fallback path.
      const res = await request(VERIFY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: payload,
        signal: controller.signal,
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs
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
      // Fixed message only: the underlying error text is never forwarded.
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

    // Parse the body (if any). Parsing problems are handled per status below.
    let body = null;
    let parseState = 'ok'; // 'ok' | 'empty' | 'malformed'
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
      // Local version is added for OCEAN's news/about flow; all server fields kept.
      body.appVersion = appVersion;
    }
    const raw = bodyIsObject ? body : null;
    const backendCode =
      bodyIsObject && typeof body.code === 'string' ? body.code : '';
    const backendMessage = bodyIsObject
      ? safeBackendMessage(body.message, secrets)
      : '';

    // --- Temporary failures: 429 and 5xx never count as a license verdict ---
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

    // --- Empty / malformed / non-object bodies ---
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

    // --- Definitive rejection (also honoured on 4xx, since PHP may use them) ---
    if (body.ok !== true && DEFINITIVE_REJECTION_CODES.has(backendCode)) {
      return makeResult(
        false,
        backendCode,
        backendMessage || DEFAULT_REJECTION_MESSAGES[backendCode],
        true,
        raw
      );
    }

    // --- Backend-reported temporary codes on any status ---
    if (backendCode === 'RATE_LIMITED' || backendCode === 'SERVICE_UNAVAILABLE') {
      return makeResult(
        false,
        backendCode,
        backendMessage ||
          (backendCode === 'RATE_LIMITED'
            ? 'Too many license requests. Please wait a moment and try again.'
            : 'The license service is temporarily unavailable. Please try again later.'),
        false,
        raw
      );
    }

    // --- Success path: every condition must hold ---
    if (
      httpStatus === 200 &&
      body.ok === true &&
      backendCode === 'LICENSE_VALID' &&
      body.status === 'ACTIVE'
    ) {
      const problem = checkExpiryAndDays(body);
      if (problem) {
        // Contradictory data: fail closed, but do not call it a license verdict.
        return makeResult(false, 'INVALID_RESPONSE', problem, false, raw);
      }
      return makeResult(true, 'LICENSE_VALID', 'License verified.', false, raw);
    }

    // --- Anything else (unknown code, 3xx, other 4xx, ok:true but wrong shape) ---
    // Deliberately NOT mapped to LICENSE_INVALID: unknown errors are temporary.
    // A LICENSE_VALID code that failed the approval checks above is inconsistent data,
    // so it is reported as INVALID_RESPONSE rather than echoing a misleading "valid" code.
    const unknownCode = backendCode === 'LICENSE_VALID'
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

module.exports = {
  createLicenseProvider
};
