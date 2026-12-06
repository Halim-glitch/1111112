'use strict';

/**
 * installation-id.js — HUMERA TRAVELS
 *
 * Persistent, random, per-installation identifier stored in Electron's writable
 * userData directory (never in app.asar, the install directory or the source tree).
 *
 * It is a stable LOCAL identifier only: not a license key, not proof of identity,
 * and it contains no license, hardware, MAC or fingerprint data. This module never
 * transmits it anywhere; callers (e.g. sensor-client.js) decide when to use it.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app } = require('electron');

const FILE_NAME = 'installation-id.json';
const SCHEMA_VERSION = 1;
const LOG_PREFIX = '[HUMERA InstallationId]';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** In-process cache, keyed by file path so a changed userData path is never mixed up. */
let cache = { file: '', id: '' };

function resolveFilePath() {
  const dir = app.getPath('userData');
  if (!dir || typeof dir !== 'string') {
    throw new Error('userData path unavailable');
  }
  const file = path.resolve(dir, FILE_NAME);
  if (/\.asar([\\/]|$)/i.test(file)) {
    throw new Error('refusing to use a path inside app.asar');
  }
  return file;
}

function isValidId(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * @returns {{ status: 'ok', id: string } | { status: 'missing' } |
 *           { status: 'invalid' } | { status: 'unreadable', code: string }}
 */
function readStored(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { status: 'missing' };
    return { status: 'unreadable', code: (err && err.code) || 'UNKNOWN' };
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && isValidId(parsed.installationId)) {
      return { status: 'ok', id: parsed.installationId };
    }
  } catch (_) {
    // fall through → invalid
  }
  return { status: 'invalid' };
}

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch (_) {
    // best effort only
  }
}

/** Write via temp file + fsync + atomic rename so a crash never leaves partial JSON. */
function writeAtomic(file, id) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });

  const tmp = path.join(
    dir,
    `${FILE_NAME}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  );
  const body =
    JSON.stringify(
      { version: SCHEMA_VERSION, installationId: id, createdAt: new Date().toISOString() },
      null,
      2
    ) + '\n';

  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, body, 'utf8');
    try {
      fs.fsyncSync(fd);
    } catch (_) {
      // fsync is best effort on some filesystems
    }
    fs.closeSync(fd);
    fd = null;

    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        fs.renameSync(tmp, file);
        return;
      } catch (err) {
        lastErr = err;
        // Windows: antivirus/indexers can briefly hold the target
        if (!err || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) break;
        sleepSync(30 * (attempt + 1));
      }
    }
    throw lastErr || new Error('rename failed');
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
 * Returns the stable installation ID (UUID string). Synchronous and safe to call repeatedly.
 *
 * - Existing valid ID on disk → returned unchanged (same value across restarts).
 * - No file → new crypto.randomUUID() is persisted, then returned.
 * - Corrupt file → replaced with a new persisted ID (recovery is logged).
 * - Storage unavailable (read-only disk, locked file, permissions) → a random ID is kept
 *   in memory for this session only, and nothing on disk is overwritten.
 *
 * Call it after any app.setPath('userData', …) override: a different userData
 * directory is a different installation.
 *
 * @returns {string}
 */
function getInstallationId() {
  let file = '';
  try {
    file = resolveFilePath();
  } catch (err) {
    if (!cache.id || cache.file !== '') {
      console.warn(`${LOG_PREFIX} storage location unavailable (${err.message}); using session-only ID`);
      cache = { file: '', id: crypto.randomUUID() };
    }
    return cache.id;
  }

  if (cache.id && cache.file === file) return cache.id;

  const stored = readStored(file);

  if (stored.status === 'ok') {
    cache = { file, id: stored.id };
    return stored.id;
  }

  const id = crypto.randomUUID();

  if (stored.status === 'unreadable') {
    // Do not overwrite a file we merely could not read (it may be valid but locked).
    console.warn(`${LOG_PREFIX} stored ID unreadable (${stored.code}); using session-only ID`);
    cache = { file, id };
    return id;
  }

  if (stored.status === 'invalid') {
    console.warn(`${LOG_PREFIX} stored ID was corrupt; generating a replacement`);
  }

  try {
    writeAtomic(file, id);
  } catch (err) {
    console.warn(
      `${LOG_PREFIX} could not persist ID (${(err && err.code) || 'UNKNOWN'}); using session-only ID`
    );
  }
  cache = { file, id };
  return id;
}

module.exports = { getInstallationId };
