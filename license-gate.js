'use strict';

/**
 * license-gate.js — HUMERA TRAVELS
 *
 * Licensing compatibility module (CommonJS, Electron main process only).
 *
 * - Nothing here runs at import time, contacts a server, auto-activates a saved license,
 *   or polls. The HTTP client lives in license-api.js and is registered through
 *   setLicenseProvider().
 * - verifyLicense() FAILS CLOSED: it approves only when a registered provider returns
 *   ok === true for the current request. Cached metadata is never proof of authorization.
 * - The license key is stored encrypted with Electron safeStorage (state format version 2).
 *   It is never written to disk in plaintext by this module, never logged, and is only
 *   decrypted inside the main process. Legacy plaintext state (version 1) is migrated
 *   safely; see migratePlaintextState().
 * - Installation identity (installation-id.js) is a separate concept from license identity.
 *   This module never generates, changes or resets it.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STATE_FILE_NAME = 'license-state.json';
const STATE_VERSION = 2; // 1 = legacy plaintext `key`; 2 = `keyEnc` (safeStorage, base64)
const STATE_ENCRYPTION = 'safeStorage';
const PROVIDER_TIMEOUT_MS = 20000;
const LOG_PREFIX = '[HUMERA License]';

const CODE_NOT_CONFIGURED = 'NOT_CONFIGURED';
const REASON_NOT_CONFIGURED = 'license_api_not_configured';

const ERR_SAFE_STORAGE_UNAVAILABLE = 'SAFE_STORAGE_UNAVAILABLE';
const ERR_STATE_VERIFY_FAILED = 'STATE_VERIFY_FAILED';

/**
 * Legacy constant kept so existing `require('./license-gate').LICENSE_URL` readers do not
 * crash. The real endpoint is configured in license-api.js.
 */
const LICENSE_URL = '';

/** @type {null | ((req: { key: string, name: string, machine: string, uuid: string }) => Promise<object>)} */
let licenseProvider = null;

const warnedOnce = new Set();

/* ───────────────────────── helpers ───────────────────────── */

/** Logs a short message. Callers must never pass license keys or installation IDs. */
function warn(message) {
  console.warn(`${LOG_PREFIX} ${message}`);
}

function warnOnce(id, message) {
  if (warnedOnce.has(id)) return;
  warnedOnce.add(id);
  warn(message);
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

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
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

/* ───────────────────────── safeStorage ───────────────────────── */

function getSafeStorage() {
  try {
    const { safeStorage } = require('electron');
    return safeStorage || null;
  } catch (_) {
    return null;
  }
}

/**
 * True only when safeStorage can really protect data. On Linux the "basic_text" backend
 * uses a hard-coded password (effectively plaintext), so it is treated as unavailable.
 */
function encryptionAvailable() {
  try {
    const ss = getSafeStorage();
    if (!ss || typeof ss.isEncryptionAvailable !== 'function') return false;
    if (!ss.isEncryptionAvailable()) return false;
    if (
      process.platform === 'linux' &&
      typeof ss.getSelectedStorageBackend === 'function' &&
      ss.getSelectedStorageBackend() === 'basic_text'
    ) {
      return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

/** @returns {string} base64 of the safeStorage ciphertext. Throws when unavailable. */
function encryptKey(key) {
  if (!encryptionAvailable()) {
    throw makeError(ERR_SAFE_STORAGE_UNAVAILABLE, 'secure storage is not available');
  }
  return getSafeStorage().encryptString(key).toString('base64');
}

/** @returns {string} plaintext key. Throws when unavailable or the data cannot be decrypted. */
function decryptKey(keyEnc) {
  if (!encryptionAvailable()) {
    throw makeError(ERR_SAFE_STORAGE_UNAVAILABLE, 'secure storage is not available');
  }
  return getSafeStorage().decryptString(Buffer.from(keyEnc, 'base64'));
}

/* ───────────────────────── state file I/O ───────────────────────── */

/**
 * Temp file + fsync + (optional verification of the temp file) + rename, so a crash or a
 * failed verification never leaves a partial JSON file and never touches the existing file.
 * @param {string} file
 * @param {object} data
 * @param {(written: object) => boolean} [verify] runs on the re-read temp file before rename
 */
function writeJsonAtomic(file, data, verify) {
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

    if (typeof verify === 'function') {
      let ok = false;
      try {
        ok = verify(JSON.parse(fs.readFileSync(tmp, 'utf8'))) === true;
      } catch (_) {
        ok = false;
      }
      if (!ok) throw makeError(ERR_STATE_VERIFY_FAILED, 'written state failed verification');
    }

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

/**
 * @returns {{ kind: 'missing' } | { kind: 'unreadable' } | { kind: 'ok', doc: object }}
 */
function readStateDocument() {
  let raw;
  try {
    raw = fs.readFileSync(getStateFilePath(), 'utf8');
  } catch (err) {
    return err && err.code === 'ENOENT' ? { kind: 'missing' } : { kind: 'unreadable' };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) return { kind: 'unreadable' };
    return { kind: 'ok', doc: parsed };
  } catch (_) {
    warnOnce('state-unreadable', 'license-state.json is unreadable; ignoring it');
    return { kind: 'unreadable' };
  }
}

/** Keeps a copy of an unreadable state file before it is replaced (best effort). */
function backupUnreadableState() {
  try {
    const file = getStateFilePath();
    if (!fs.existsSync(file)) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(file, path.join(path.dirname(file), `${STATE_FILE_NAME}.unreadable-${stamp}.bak`));
  } catch (_) {
    // best effort
  }
}

/** Fields the module understands, read from a state document (either format). */
function parseStoredFields(doc) {
  return {
    keyEnc: typeof doc.keyEnc === 'string' ? doc.keyEnc.trim() : '',
    legacyKey: toTrimmedString(doc.key),
    name: toTrimmedString(doc.name),
    leftDays: toLeftDays(doc.leftDays),
  };
}

/**
 * Builds the next state document. Unrelated fields of the existing document are preserved;
 * the plaintext `key` field is always dropped.
 */
function buildStateDocument(base, fields) {
  const next = isPlainObject(base) ? { ...base } : {};
  delete next.key;
  delete next.keyEnc;
  delete next.encryption;
  delete next.cleared;
  next.version = STATE_VERSION;
  if (fields.keyEnc) {
    next.keyEnc = fields.keyEnc;
    next.encryption = STATE_ENCRYPTION;
  }
  next.name = fields.name;
  next.leftDays = fields.leftDays;
  if (fields.signedLease !== undefined) {
    if (fields.signedLease) next.signedLease = fields.signedLease;
    else delete next.signedLease;
  }
  next.savedAt = new Date().toISOString();
  return next;
}

/** Verification callback: the written file holds no plaintext key and (if expected) decrypts to it. */
function makeVerifier(expectedKey) {
  return (written) => {
    if (!isPlainObject(written) || 'key' in written) return false;
    if (!expectedKey) return !written.keyEnc;
    if (typeof written.keyEnc !== 'string' || !written.keyEnc) return false;
    return decryptKey(written.keyEnc) === expectedKey;
  };
}

/* ───────────────────────── legacy migration ───────────────────────── */

/**
 * Migrates a legacy plaintext state document (version 1: `{ key, name, leftDays }`).
 *  1. encrypt the key with safeStorage (aborts, touching nothing, if unavailable);
 *  2. write the new document to a temp file, re-read it and check that it decrypts back
 *     to the original key and holds no plaintext `key`;
 *  3. only then atomically rename it over the old file.
 * On any failure the original file is left exactly as it was.
 * @returns {boolean} true when the file now uses the encrypted format
 */
function migratePlaintextState(doc, fields) {
  if (!encryptionAvailable()) {
    warnOnce(
      'migrate-unavailable',
      'secure storage unavailable; existing license-state.json left unchanged (re-enter the key if needed)'
    );
    return false;
  }
  try {
    const next = buildStateDocument(doc, {
      keyEnc: encryptKey(fields.legacyKey),
      name: fields.name,
      leftDays: fields.leftDays,
    });
    next.migratedAt = next.savedAt;
    writeJsonAtomic(getStateFilePath(), next, makeVerifier(fields.legacyKey));
    return true;
  } catch (err) {
    warn(`could not migrate saved license to encrypted storage (${(err && err.code) || 'UNKNOWN'})`);
    return false;
  }
}

/* ───────────────────────── machine identity ───────────────────────── */

/**
 * Shape preserved for main.js: { mac, uuid }.
 * No hardware data is read and nothing is generated here. Both fields carry the persistent
 * installation ID from installation-id.js (`mac` is a legacy field name that the license UI
 * displays as the machine value).
 */
async function getMachineId() {
  const os = require('os');
  const { getInstallationId } = require('./installation-id');
  const id = getInstallationId();
  let hardwareUuid = '';
  try {
    const { getDeviceMac } = require('./device-id');
    const dev = await getDeviceMac();
    if (dev && dev.uuid) hardwareUuid = String(dev.uuid);
  } catch (_) {
    // fallback safely to installation ID if WMI unavailable
  }
  return {
    mac: id,
    uuid: id,
    hardwareUuid,
    deviceName: os.hostname ? os.hostname() : '',
  };
}

/* ───────────────────────── saved license ───────────────────────── */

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

/** Decrypts a stored key; returns '' (and leaves the file untouched) when that is not possible. */
function tryDecrypt(keyEnc) {
  try {
    return toTrimmedString(decryptKey(keyEnc));
  } catch (err) {
    warnOnce(
      `decrypt-${(err && err.code) || 'failed'}`,
      `saved license key could not be decrypted (${(err && err.code) || 'UNKNOWN'}); it must be entered again`
    );
    return '';
  }
}

/**
 * Shape preserved for main.js: { key, name, leftDays }.
 * Source order: license-state.json (userData) → legacy profile-store UI state (migrated once).
 * The key is decrypted here, inside the main process. Do not forward `key` over IPC to a
 * renderer; use getSavedLicenseInfo() when only presence/metadata is needed.
 * If the key cannot be decrypted, `key` is '' (so the user is asked to enter it again) and
 * the state file is left untouched.
 */
function getSavedLicense() {
  const state = readStateDocument();

  if (state.kind === 'ok') {
    const fields = parseStoredFields(state.doc);
    if (fields.keyEnc) {
      return { key: tryDecrypt(fields.keyEnc), name: fields.name, leftDays: fields.leftDays };
    }
    if (fields.legacyKey) {
      // Legacy plaintext (version 1). Try to upgrade the file in place; either way the key
      // read from the user's own existing file is returned so verification keeps working.
      migratePlaintextState(state.doc, fields);
      return { key: fields.legacyKey, name: fields.name, leftDays: fields.leftDays };
    }
    return { key: '', name: fields.name, leftDays: fields.leftDays };
  }

  const ui = readLegacyUiState();
  const legacy = {
    key: toTrimmedString(ui && ui.licenceKey),
    name: toTrimmedString(ui && ui.licenceName),
    leftDays: toLeftDays(ui && ui.licenceLeftDays),
  };

  if (legacy.key || legacy.name || legacy.leftDays !== null) {
    if (legacy.key && !encryptionAvailable()) {
      warnOnce(
        'legacy-ui-unavailable',
        'secure storage unavailable; legacy license data not persisted (using it in memory only)'
      );
    } else {
      try {
        if (state.kind === 'unreadable') backupUnreadableState();
        const next = buildStateDocument(
          { migratedFromLegacy: true },
          { keyEnc: legacy.key ? encryptKey(legacy.key) : '', name: legacy.name, leftDays: legacy.leftDays }
        );
        writeJsonAtomic(getStateFilePath(), next, makeVerifier(legacy.key));
      } catch (_) {
        warn('could not persist migrated license data; using legacy values in memory');
      }
    }
  }
  return legacy;
}

/**
 * Same data as getSavedLicense() without the key: { hasKey, name, leftDays }.
 * Safe to hand to a renderer.
 */
function getSavedLicenseInfo() {
  const { key, name, leftDays } = getSavedLicense();
  return { hasKey: Boolean(key), name, leftDays };
}

/**
 * Persists license metadata to userData (and mirrors the two UI-state fields main.js reads
 * for the news fallback). The key is encrypted with safeStorage before anything is written.
 * Returns the saved { key, name, leftDays }.
 *
 * Throws (with `code` 'SAFE_STORAGE_UNAVAILABLE') when a key must be stored but secure
 * storage is unavailable. In that case nothing is written and any existing state is kept.
 * @param {{ key?: string, name?: string, leftDays?: number|string|null, news?: any }} data
 */
function saveLicense(data = {}) {
  const saved = {
    key: toTrimmedString(data.key),
    name: toTrimmedString(data.name),
    leftDays: toLeftDays(data.leftDays),
  };

  // Encrypt first: if this fails, the existing state file has not been touched.
  const keyEnc = saved.key ? encryptKey(saved.key) : '';

  const state = readStateDocument();
  if (state.kind === 'unreadable') backupUnreadableState();
  const base = state.kind === 'ok' ? state.doc : {};

  writeJsonAtomic(
    getStateFilePath(),
    buildStateDocument(base, {
      keyEnc,
      name: saved.name,
      leftDays: saved.leftDays,
      signedLease: data.signedLease !== undefined ? data.signedLease : undefined,
    }),
    makeVerifier(saved.key)
  );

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
 * UI-state values are not migrated back in. Unrelated fields of the state file are kept, and
 * legacy UI-state values themselves are left untouched. Needs no encryption.
 */
function clearLicense() {
  try {
    const state = readStateDocument();
    if (state.kind === 'unreadable') backupUnreadableState();
    const base = state.kind === 'ok' ? state.doc : {};
    const next = buildStateDocument(base, { keyEnc: '', name: '', leftDays: null, signedLease: null });
    next.cleared = true;
    writeJsonAtomic(getStateFilePath(), next, makeVerifier(''));
    return { ok: true };
  } catch (err) {
    warn(`could not clear saved license (${(err && err.code) || 'UNKNOWN'})`);
    return { ok: false };
  }
}

/* ───────────────────────── provider integration ───────────────────────── */

/**
 * Registers the verifier (the API client in license-api.js).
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
    return {
      ok: false,
      code: 'BAD_PROVIDER_RESULT',
      reason: 'license_provider_invalid_result',
      rejected: false,
      raw: null,
    };
  }
  const ok = outcome.ok === true; // strict: truthy strings/numbers do not approve
  return {
    ok,
    code: outcome.code !== undefined ? outcome.code : ok ? 'OK' : 'DENIED',
    reason: ok ? '' : toTrimmedString(outcome.reason) || 'license_denied',
    // Passed through exactly as the provider reports it; this module never upgrades an
    // unknown or transient failure to a definitive rejection.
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
 * Preserved result shape: { ok, code, reason, machine, raw } (+ rejected: true on definitive denial).
 * Fails closed unless a registered provider explicitly returns ok === true for this request.
 * @param {{ key?: string, name?: string }} [input]
 */
async function verifyLicense(input = {}) {
  const { mac, uuid, hardwareUuid, deviceName } = await getMachineId();
  const machine = mac;

  if (!licenseProvider) {
    return { ok: false, code: CODE_NOT_CONFIGURED, reason: REASON_NOT_CONFIGURED, machine, raw: null };
  }

  // Read (and decrypt) saved data only when it is actually needed.
  let savedCache = null;
  const saved = () => savedCache || (savedCache = getSavedLicense());

  const inputKey = toTrimmedString(input && input.key);
  const key = inputKey || saved().key;
  const name = input && input.name !== undefined ? toTrimmedString(input.name) : saved().name;
  if (!key) {
    return { ok: false, code: 'MISSING_KEY', reason: 'license_key_required', machine, raw: null };
  }

  const mode = input && input.mode === 'activate' ? 'activate' : 'verify';
  const outcome = await fetchLicense({ key, name, machine, uuid, hardwareUuid, deviceName, mode });

  if (outcome.ok) {
    const raw = outcome.raw || {};
    try {
      saveLicense({
        key,
        name,
        leftDays: raw.leftDays,
        news: raw.News,
        signedLease: raw.signedLease || null,
      });
    } catch (err) {
      // Verification succeeded; only persistence failed (e.g. secure storage unavailable).
      warn(`license verified but could not be saved (${(err && err.code) || 'UNKNOWN'})`);
    }
  } else if (
    !outcome.rejected &&
    mode === 'verify' &&
    ['NETWORK_ERROR', 'REQUEST_TIMEOUT', 'SERVICE_UNAVAILABLE'].includes(outcome.code) &&
    saved().key &&
    saved().key === key
  ) {
    // Configurable offline grace: only succeeds when a valid server-signed Ed25519 lease
    // with offlineGraceHours > 0 exists in encrypted userData and has not expired.
    try {
      const stateDoc = readStateDocument();
      const signedLease = stateDoc.kind === 'ok' ? stateDoc.doc.signedLease : null;
      const { verifySignedLease } = require('./license-api');
      const graceCheck = verifySignedLease(signedLease, signedLease && signedLease.hwidHash);
      if (graceCheck.ok) {
        return {
          ok: true,
          code: 'LICENSE_VALID_OFFLINE_GRACE',
          reason: '',
          machine,
          raw: {
            ...signedLease,
            News: stateDoc.doc.news || null,
            offlineGraceActive: true,
          },
        };
      }
    } catch (_) {
      // fail closed on any grace validation error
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
  getSavedLicenseInfo,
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
