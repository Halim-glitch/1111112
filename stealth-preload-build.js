/**
 * Writes a stealth-only preload (no Ocean globals) for session.registerPreloadScript.
 * Called once at app ready — must exist before any IRCTC window opens.
 *
 * Pure filesystem / source-generation module (no Electron import). The CALLER decides the
 * writable location (main.js: <userData>/stealth/preload-stealth.generated.js) and passes
 * it in; this module never writes inside the application directory or app.asar.
 *
 * Contract:  writeStealthPreload(outputPath: string): string
 *   - outputPath must be an absolute path outside app.asar
 *   - creates parent directories, writes atomically (temp file + rename)
 *   - returns the absolute path actually written (path.resolve(outputPath))
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getStealthInjectSource } = require('./stealth');

/** Absolute path of the most recent successful writeStealthPreload() call ('' until then). */
let lastWrittenPath = '';

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch (_) {
    // best effort only
  }
}

function describeFsError(action, target, err) {
  const code = (err && err.code) || 'UNKNOWN';
  const msg = (err && err.message) || String(err);
  return new Error(`stealth preload: cannot ${action} "${target}" (${code}): ${msg}`);
}

/** Validates the caller-supplied output path and returns its resolved absolute form. */
function resolveOutputPath(outputPath) {
  if (typeof outputPath !== 'string' || !outputPath.trim()) {
    throw new TypeError(
      'stealth preload: writeStealthPreload(outputPath) requires an absolute output path string'
    );
  }
  if (!path.isAbsolute(outputPath)) {
    throw new TypeError(
      `stealth preload: output path must be absolute (got "${outputPath}")`
    );
  }
  const resolved = path.resolve(outputPath);
  if (/\.asar([\\/]|$)/i.test(resolved)) {
    throw new Error(
      `stealth preload: refusing to write inside app.asar ("${resolved}") — use a writable ` +
        'location such as app.getPath("userData")'
    );
  }
  return resolved;
}

/** Temp file in the same directory + fsync + rename: never leaves a partial preload. */
function writeFileAtomic(target, contents) {
  const dir = path.dirname(target);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    throw describeFsError('create directory', dir, err);
  }

  let existing = null;
  try {
    existing = fs.statSync(target);
  } catch (_) {
    // does not exist yet — normal on first run
  }
  if (existing && existing.isDirectory()) {
    throw new Error(`stealth preload: output path "${target}" is a directory`);
  }

  const tmp = path.join(
    dir,
    `${path.basename(target)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  );
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx');
    fs.writeFileSync(fd, contents, 'utf8');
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
        fs.renameSync(tmp, target);
        return;
      } catch (err) {
        lastErr = err;
        // Windows: antivirus / indexer may briefly hold the destination
        if (!err || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) break;
        sleepSync(30 * (attempt + 1));
      }
    }
    throw describeFsError('move generated file into place at', target, lastErr);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (_) {}
    }
    try {
      fs.unlinkSync(tmp);
    } catch (_) {}
    if (err && /^stealth preload:/.test(err.message || '')) throw err;
    throw describeFsError('write', tmp, err);
  }
}

function writeStealthPreload(outputPath) {
  const target = resolveOutputPath(outputPath);
  const source = getStealthInjectSource();
  if (typeof source !== 'string' || !source) {
    throw new Error('stealth preload: getStealthInjectSource() returned no source');
  }
  const code = `/**
 * AUTO-GENERATED — stealth only. Do not edit.
 * Runs in every frame of the IRCTC partition before page scripts.
 */
(function () {
  const SOURCE = ${JSON.stringify(source)};
  function inject() {
    try {
      if (!document.documentElement) return false;
      const s = document.createElement('script');
      s.textContent = SOURCE;
      document.documentElement.appendChild(s);
      s.remove();
      return true;
    } catch (e) {
      return false;
    }
  }
  if (inject()) return;
  var n = 0;
  var id = setInterval(function () {
    n += 1;
    if (inject() || n > 500) clearInterval(id);
  }, 0);
})();
`;
  writeFileAtomic(target, code);
  if (!fs.existsSync(target)) {
    throw new Error(`stealth preload: file missing after write: "${target}"`);
  }
  lastWrittenPath = target;
  return target;
}

/**
 * Path of the generated preload for registerPreloadScript.
 *   getStealthPreloadPath()            -> path from the last writeStealthPreload() call;
 *                                         throws if none has succeeded yet (no hidden default
 *                                         location exists any more).
 *   getStealthPreloadPath(outputPath)  -> ensures the file exists at that explicit absolute
 *                                         path (writing it if missing) and returns it.
 */
function getStealthPreloadPath(outputPath) {
  if (outputPath !== undefined) {
    const target = resolveOutputPath(outputPath);
    return fs.existsSync(target) ? target : writeStealthPreload(target);
  }
  if (!lastWrittenPath || !fs.existsSync(lastWrittenPath)) {
    throw new Error(
      'stealth preload: not generated yet — call writeStealthPreload(outputPath) first ' +
        '(main.js does this at app ready, under userData)'
    );
  }
  return lastWrittenPath;
}

module.exports = {
  writeStealthPreload,
  getStealthPreloadPath,
};

/**
 * @deprecated Legacy export. Previously a fixed path under __dirname (inside app.asar when
 * packaged). It now reflects the last path passed to writeStealthPreload() ('' before that).
 * Read it at use time (`builder.OUT`); destructuring at require time yields ''.
 */
Object.defineProperty(module.exports, 'OUT', {
  enumerable: true,
  get: () => lastWrittenPath,
});
