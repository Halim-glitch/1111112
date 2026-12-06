'use strict';

/**
 * license-gate.js — HUMERA TRAVELS
 *
 * Readable Phase 1 / Phase 2 licensing compatibility module (CommonJS).
 *
 * PHASE 1 (current): the app starts locally from main.js (startLocalApp). Nothing in this
 *   module runs at import time, contacts a server, auto-activates a saved license, or polls.
 *
 * PHASE 2 (future): your own licensing website/API plugs in through setLicenseProvider().
 *   Until a provider is registered, verifyLicense() FAILS CLOSED
 *   (ok: false, reason: 'license_api_not_configured'). It never approves a key by itself.
 *
 * No license key is ever written to a log. No private keys or universal keys live here.
 * Installation identity (installation-id.js) is a separate concept from license identity.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STATE_FILE_NAME = 'license-state.json';
const STATE_VERSION = 1;
const PROVIDER_TIMEOUT_MS = 20000;
const LOG_PREFIX = '[HUMERA License]';

const CODE_NOT_CONFIGURED = 'NOT_CONFIGURED';
const REASON_NOT_CONFIGURED = 'license_api_not_configured';

/**
 * Legacy constant kept so existing `require('./license-gate').LICENSE_URL` readers do not
 * crash. The old vendor URL is intentionally NOT carried over; Phase 2 configures its own.
 */
const LICENSE_URL = '';

/** @type {null | ((req: { key: string, name: string, machine: string, uuid: string }) => Promise<object>)} */
let licenseProvider = null;

/* ───────────────────────── helpers ───────────────────────── */

function warn(message) {
  console.warn(`${LOG_PREFIX} ${message}`);
}

function toTrimmedString(value) {
  return value == null ? '' : String(value).trim();
}

/** Number or null (accepts numeric strings such as the "12" stored in UI state). */
function toLeftDays(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getUserDataDir() {
  const { app } = require('electron');
  const dir = app.getPath('userData');
  if (!dir || typeof dir !== 'string') throw new Error('userData path unavailable');
  return dir;
}

function getStateFilePath() {
  const file = path.resolve(getUserDataDir(), STATE_FILE_NAME);
  if (/\.asar([\\/]|$)/i.test(file)) {
    throw new Error('refusing to use a path inside app.asar');
  }
  return file;
}

/** Temp file + fsync + rename, so a crash never leaves a partial JSON file. */
function writeJsonAtomic(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `${STATE_FILE_NAME}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  );
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(data, null, 2) + '\n', 'utf8');
    try {
      fs.fsyncSync(fd);
    } catch (_) {
      // best effort on some filesystems
    }
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, file);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (_) {}
    }
    try {
      fs.unlinkSync(tmp);
    } catch (_) {}
    throw err;
  }
}

/** @returns {null | { key: string, name: string, leftDays: number|null }} null = no file / unusable */
function readStateFile() {
  let raw;
  try {
    raw = fs.readFileSync(getStateFilePath(), 'utf8');
  } catch (_) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) return null;
    return {
      key: toTrimmedString(parsed.key),
      name: toTrimmedString(parsed.name),
      leftDays: toLeftDays(parsed.leftDays),
    };
  } catch (_) {
    warn('license-state.json is unreadable; ignoring it');
    return null;
  }
}

function getProfileStore() {
  try {
    return require('./profile-store');
  } catch (_) {
    return null;
  }
}

function readLegacyUiState() {
  try {
    const store = getProfileStore();
    const ui = store && typeof store.getUiState === 'function' ? store.getUiState() : null;
    return isPlainObject(ui) ? ui : null;
  } catch (_) {
    return null; // profile store not initialised yet — try again on the next call
  }
}

/* ───────────────────────── machine identity ───────────────────────── */

/**
 * Shape preserved for main.js: { mac, uuid }.
 * No hardware data is read. Both fields carry the persistent installation ID
 * (`mac` is a legacy field name that the license UI displays as the machine value).
 */
async function getMachineId() {
  const { getInstallationId } = require('./installation-id');
  const id = getInstallationId();
  return { mac: id, uuid: id };
}

/* ───────────────────────── saved license ───────────────────────── */

/**
 * Shape preserved for main.js: { key, name, leftDays }.
 * Source order: license-state.json (userData) → legacy profile-store UI state (migrated once).
 * Legacy `licenceLeftDays` is confirmed by main.js; `licenceKey` / `licenceName` are the
 * inferred legacy names and are only used as a read-only fallback.
 */
function getSavedLicense() {
  const stored = readStateFile();
  if (stored) return stored;

  const ui = readLegacyUiState();
  const legacy = {
    key: toTrimmedString(ui && ui.licenceKey),
    name: toTrimmedString(ui && ui.licenceName),
    leftDays: toLeftDays(ui && ui.licenceLeftDays),
  };

  if (legacy.key || legacy.name || legacy.leftDays !== null) {
    try {
      writeJsonAtomic(getStateFilePath(), {
        version: STATE_VERSION,
        ...legacy,
        savedAt: new Date().toISOString(),
        migratedFromLegacy: true,
      });
    } catch (_) {
      warn('could not persist migrated license data; using legacy values in memory');
    }
  }
  return legacy;
}

/**
 * Persists license metadata to userData (and mirrors the two UI-state fields main.js reads
 * for the news fallback). Returns the saved { key, name, leftDays }.
 * @param {{ key?: string, name?: string, leftDays?: number|string|null, news?: any }} data
 */
function saveLicense(data = {}) {
  const saved = {
    key: toTrimmedString(data.key),
    name: toTrimmedString(data.name),
    leftDays: toLeftDays(data.leftDays),
  };
  writeJsonAtomic(getStateFilePath(), {
    version: STATE_VERSION,
    ...saved,
    savedAt: new Date().toISOString(),
  });

  try {
    const store = getProfileStore();
    if (store && typeof store.setUiState === 'function') {
      const patch = {};
      if (saved.leftDays !== null) patch.licenceLeftDays = String(saved.leftDays);
      if (data.news !== undefined) patch.licenceNews = data.news;
      if (Object.keys(patch).length) store.setUiState(patch);
    }
  } catch (_) {
    // mirroring is best effort
  }
  return saved;
}

/**
 * Clears the saved license. An empty state file is written (rather than deleted) so legacy
 * UI-state values are not migrated back in. Legacy values themselves are left untouched.
 */
function clearLicense() {
  try {
    writeJsonAtomic(getStateFilePath(), {
      version: STATE_VERSION,
      key: '',
      name: '',
      leftDays: null,
      savedAt: new Date().toISOString(),
      cleared: true,
    });
    return { ok: true };
  } catch (err) {
    warn(`could not clear saved license (${(err && err.code) || 'UNKNOWN'})`);
    return { ok: false };
  }
}

/* ───────────────────────── Phase 2 integration point ───────────────────────── */

/**
 * Registers the Phase 2 verifier (your website/API client, written in a separate file).
 *
 * Provider contract (internal to this app, NOT a server schema):
 *   async ({ key, name, machine, uuid }) => ({
 *     ok: boolean,          // must be exactly `true` to approve
 *     code?: string|number, // passed through to the UI
 *     reason?: string,
 *     rejected?: boolean,   // true = definitive denial (as opposed to a network/transient error)
 *     raw?: object          // may carry { leftDays, appVersion, News } for main.js
 *   })
 * Pass null to unregister (verifyLicense then fails closed again).
 */
function setLicenseProvider(provider) {
  if (provider !== null && typeof provider !== 'function') {
    throw new TypeError('license provider must be a function or null');
  }
  licenseProvider = provider;
}

function normalizeOutcome(outcome) {
  if (!isPlainObject(outcome)) {
    return { ok: false, code: 'BAD_PROVIDER_RESULT', reason: 'license_provider_invalid_result', raw: null };
  }
  const ok = outcome.ok === true; // strict: truthy strings/numbers do not approve
  return {
    ok,
    code: outcome.code !== undefined ? outcome.code : ok ? 'OK' : 'DENIED',
    reason: ok ? '' : toTrimmedString(outcome.reason) || 'license_denied',
    rejected: !ok && outcome.rejected === true,
    raw: isPlainObject(outcome.raw) ? outcome.raw : null,
  };
}

/**
 * Sends a verification request through the registered provider. Never throws.
 * With no provider registered it returns the fail-closed "not configured" outcome.
 */
async function fetchLicense(request = {}) {
  if (!licenseProvider) {
    return { ok: false, code: CODE_NOT_CONFIGURED, reason: REASON_NOT_CONFIGURED, rejected: false, raw: null };
  }
  let timer = null;
  try {
    const outcome = await Promise.race([
      Promise.resolve(licenseProvider(request)),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('license provider timed out')), PROVIDER_TIMEOUT_MS);
      }),
    ]);
    return normalizeOutcome(outcome);
  } catch (err) {
    // Never log err.message: a provider's message could echo the license key.
    warn(`provider error (${(err && (err.code || err.name)) || 'unknown'})`);
    return { ok: false, code: 'PROVIDER_ERROR', reason: 'license_provider_error', rejected: false, raw: null };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** True when a result is a definitive denial by the provider (not a transient failure). */
function isRejectedLicense(result) {
  return Boolean(result && result.ok === false && result.rejected === true);
}

/**
 * Preserved result shape: { ok, code, reason, machine, raw }.
 * Fails closed unless a registered provider explicitly returns ok === true.
 * @param {{ key?: string, name?: string }} [input]
 */
async function verifyLicense(input = {}) {
  const { mac, uuid } = await getMachineId();
  const machine = mac;

  if (!licenseProvider) {
    return { ok: false, code: CODE_NOT_CONFIGURED, reason: REASON_NOT_CONFIGURED, machine, raw: null };
  }

  const saved = getSavedLicense();
  const key = toTrimmedString(input && input.key) || saved.key;
  const name = input && input.name !== undefined ? toTrimmedString(input.name) : saved.name;
  if (!key) {
    return { ok: false, code: 'MISSING_KEY', reason: 'license_key_required', machine, raw: null };
  }

  const outcome = await fetchLicense({ key, name, machine, uuid });

  if (outcome.ok) {
    const raw = outcome.raw || {};
    try {
      saveLicense({ key, name, leftDays: raw.leftDays, news: raw.News });
    } catch (err) {
      warn(`license verified but could not be saved (${(err && err.code) || 'UNKNOWN'})`);
    }
  }

  return {
    ok: outcome.ok,
    code: outcome.code,
    reason: outcome.reason,
    machine,
    raw: outcome.raw,
    ...(outcome.rejected ? { rejected: true } : {}),
  };
}

/* ───────────────────────── news payload ───────────────────────── */

/**
 * Legacy helper: reads `field` from an object, JSON string, or "field=value" / "field: value"
 * text. Returns '' when not found. (Original semantics could not be recovered from the
 * obfuscated source — remove if nothing consumes it.)
 */
function parseMsgField(msg, field) {
  const name = toTrimmedString(field);
  if (msg == null || !name) return '';
  if (isPlainObject(msg)) return msg[name] == null ? '' : String(msg[name]);
  const text = String(msg);
  try {
    const parsed = JSON.parse(text);
    if (isPlainObject(parsed)) return parsed[name] == null ? '' : String(parsed[name]);
  } catch (_) {
    // not JSON — fall through to text matching
  }
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|[\\s;&|,])${escaped}\\s*[:=]\\s*([^;&|\\n\\r,]*)`, 'i').exec(text);
  return match ? match[1].trim() : '';
}

function normalizeNewsItems(news) {
  let value = news;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch (_) {
      return { extra: {}, items: [] }; // unstructured text: no safe item shape to invent
    }
  }
  let items = [];
  let extra = {};
  if (Array.isArray(value)) {
    items = value;
  } else if (isPlainObject(value)) {
    const { items: nested, ...rest } = value;
    extra = rest;
    items = Array.isArray(nested) ? nested : [];
  }
  items = items.filter((item) => item != null && item !== '');
  return { extra, items };
}

/**
 * Contract used by main.js: returns
 *   { news: { items: any[] , ...}, leftDays: number|null, appVersion: string }
 * and is safe for undefined / null / malformed input (items is always an array).
 * Item objects are passed through untouched.
 * @param {{ News?: any, news?: any, leftDays?: any, appVersion?: any } | null} [raw]
 */
function buildNewsPayload(raw) {
  const source = isPlainObject(raw) ? raw : {};
  const { extra, items } = normalizeNewsItems(source.News !== undefined ? source.News : source.news);
  return {
    news: { ...extra, items },
    leftDays: toLeftDays(source.leftDays),
    appVersion: toTrimmedString(source.appVersion),
  };
}

module.exports = {
  LICENSE_URL,
  getSavedLicense,
  saveLicense,
  clearLicense,
  isRejectedLicense,
  getMachineId,
  verifyLicense,
  fetchLicense,
  parseMsgField,
  buildNewsPayload,
  setLicenseProvider,
};
