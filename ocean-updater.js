/**
 * TATKAL PRO UPDATER — Supabase app_releases primary + R2 fallback (installed NSIS only).
 * Portable builds are skipped.
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const R2_BASE = (
  process.env.OCEAN_UPDATE_BASE ||
  'https://pub-7b076185109e49bd9ada1ae4250141fd.r2.dev'
).replace(/\/+$/, '');

const LATEST_URL =
  process.env.OCEAN_UPDATE_LATEST_URL || `${R2_BASE}/latest.json`;

const SUPABASE_LATEST_RELEASE_URL =
  process.env.HUMERA_LATEST_RELEASE_URL ||
  'https://cynzyddafxgwhezmviog.supabase.co/functions/v1/latest-release?channel=stable';

/** @type {import('electron').BrowserWindow | null} */
let updaterWindow = null;
let updateBusy = false;

function getAppIconPath() {
  const candidates = [
    path.join(__dirname, 'build', 'icon.ico'),
    path.join(__dirname, 'icon.ico'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch (_) {}
  }
  return undefined;
}

/** electron-builder portable sets these */
function isPortableBuild() {
  if (process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE) {
    return true;
  }
  try {
    const exe = process.execPath || '';
    if (/portable/i.test(exe)) return true;
  } catch (_) {}
  return false;
}

function isInstalledBuild() {
  if (!app.isPackaged) return false;
  if (isPortableBuild()) return false;
  return true;
}

function parseVersion(v) {
  const s = String(v || '0')
    .trim()
    .replace(/^v/i, '');
  const parts = s.split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  while (parts.length < 3) parts.push(0);
  return parts.slice(0, 4);
}

/** @returns {number} 1 if a>b, -1 if a<b, 0 equal */
function compareVersions(a, b) {
  const aa = parseVersion(a);
  const bb = parseVersion(b);
  const n = Math.max(aa.length, bb.length);
  for (let i = 0; i < n; i++) {
    const x = aa[i] || 0;
    const y = bb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function fetchText(url, timeoutMs = 20000, redirectsLeft = 4) {
  return new Promise((resolve, reject) => {
    const lib = String(url).startsWith('https') ? https : http;
    const req = lib.get(
      url,
      {
        timeout: timeoutMs,
        headers: {
          'Cache-Control': 'no-cache, no-store, max-age=0',
          Pragma: 'no-cache',
        },
      },
      (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) {
          reject(new Error('Too many redirects'));
          return;
        }
        const nextUrl = new URL(res.headers.location, url).toString();
        fetchText(nextUrl, timeoutMs, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('timeout'));
    });
  });
}

/**
 * Resumable download: writes to `<destPath>.part`, resumes via HTTP Range on interrupted
 * transfers, and atomically renames to `destPath` upon completion.
 */
function normalizeDirectDownloadUrl(rawUrl) {
  const u = new URL(String(rawUrl).trim());
  // Convert Google Drive /file/d/<ID>/view links to direct binary download URL
  if (u.hostname === 'drive.google.com') {
    const m = u.pathname.match(/\/file\/d\/([^/]+)/);
    if (m && m[1]) {
      return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(m[1])}&export=download&confirm=t`;
    }
    const idParam = u.searchParams.get('id');
    if (idParam) {
      return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(idParam)}&export=download&confirm=t`;
    }
  }
  return u.toString();
}

function downloadFile(url, destPath, onProgress, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const resolvedUrl = normalizeDirectDownloadUrl(url);
    const partPath = `${destPath}.part`;
    let existingSize = 0;
    try {
      if (fs.existsSync(partPath)) {
        existingSize = fs.statSync(partPath).size || 0;
      }
    } catch (_) {
      existingSize = 0;
    }

    const parsed = new URL(resolvedUrl);
    if (parsed.protocol !== 'https:' && parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
      reject(new Error('Update download URL must use HTTPS'));
      return;
    }

    const lib = parsed.protocol === 'https:' ? https : http;
    const headers = {
      'User-Agent': 'TATKAL-PRO-Updater/1.1',
      ...(existingSize > 0 ? { Range: `bytes=${existingSize}-` } : {}),
    };
    let file = null;
    let settled = false;

    const fail = (err, keepPart = true) => {
      if (settled) return;
      settled = true;
      try {
        if (file) file.close();
      } catch (_) {}
      if (!keepPart) {
        try {
          fs.unlinkSync(partPath);
        } catch (_) {}
      }
      reject(err);
    };

    const req = lib.get(resolvedUrl, { timeout: 120000, headers }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) {
          fail(new Error('Too many redirects'), false);
          return;
        }
        const nextUrl = new URL(res.headers.location, resolvedUrl).toString();
        downloadFile(nextUrl, destPath, onProgress, redirectsLeft - 1).then(resolve, reject);
        return;
      }

      // If server returns 416 Range Not Satisfiable, clear stale .part and restart cleanly.
      if (res.statusCode === 416 && existingSize > 0) {
        res.resume();
        try {
          fs.unlinkSync(partPath);
        } catch (_) {}
        downloadFile(resolvedUrl, destPath, onProgress, redirectsLeft).then(resolve, reject);
        return;
      }

      if (res.statusCode !== 200 && res.statusCode !== 206) {
        res.resume();
        fail(new Error(`Download failed with HTTP ${res.statusCode}`), false);
        return;
      }

      const contentType = String(res.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
        res.resume();
        fail(
          new Error(
            'Update URL returned a web page (HTML) instead of a direct .exe installer. Please use a direct .exe download link (such as GitHub Releases or R2).'
          ),
          false
        );
        return;
      }

      const isPartial = res.statusCode === 206 && existingSize > 0;
      const offset = isPartial ? existingSize : 0;
      const contentLen = parseInt(res.headers['content-length'] || '0', 10) || 0;
      const total = contentLen > 0 ? offset + contentLen : 0;
      let received = offset;

      file = fs.createWriteStream(partPath, { flags: isPartial ? 'a' : 'w' });
      file.on('error', (err) => fail(err, true));

      res.on('data', (chunk) => {
        received += chunk.length;
        if (typeof onProgress === 'function') {
          const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
          onProgress({ received, total, percent: pct, resumed: isPartial });
        }
      });

      res.on('error', (err) => fail(err, true));
      res.pipe(file);

      file.on('finish', () => {
        file.close(() => {
          if (settled) return;
          try {
            if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
            fs.renameSync(partPath, destPath);
            settled = true;
            resolve({ path: destPath, bytes: received, resumed: isPartial });
          } catch (renameErr) {
            fail(renameErr, true);
          }
        });
      });
    });

    req.on('error', (err) => fail(err, true));
    req.on('timeout', () => {
      req.destroy();
      fail(new Error('download timeout'), true);
    });
  });
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (d) => hash.update(d));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

function verifyAuthenticodeSignature(filePath) {
  if (process.platform !== 'win32') {
    return Promise.resolve({ supported: false, valid: true, status: 'NotSupported' });
  }
  return new Promise((resolve) => {
    const escaped = String(filePath).replace(/'/g, "''");
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-AuthenticodeSignature -FilePath '${escaped}').Status`,
      ],
      { windowsHide: true, timeout: 10000, encoding: 'utf8' },
      (err, stdout) => {
        if (err) {
          resolve({ supported: true, valid: false, status: 'CheckError' });
          return;
        }
        const status = String(stdout || '').trim();
        resolve({
          supported: true,
          valid: status === 'Valid',
          status: status || 'Unknown',
        });
      }
    );
  });
}

function sendToUpdater(channel, payload) {
  try {
    if (updaterWindow && !updaterWindow.isDestroyed()) {
      updaterWindow.webContents.send(channel, payload);
    }
  } catch (_) {}
}

function createUpdaterWindow() {
  if (updaterWindow && !updaterWindow.isDestroyed()) {
    updaterWindow.focus();
    return updaterWindow;
  }
  const icon = getAppIconPath();
  updaterWindow = new BrowserWindow({
    width: 420,
    height: 280,
    resizable: false,
    maximizable: false,
    minimizable: false,
    show: false,
    autoHideMenuBar: true,
    title: 'TATKAL PRO',
    backgroundColor: '#0b1220',
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-updater.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  updaterWindow.once('ready-to-show', () => {
    if (updaterWindow && !updaterWindow.isDestroyed()) updaterWindow.show();
  });
  updaterWindow.on('closed', () => {
    updaterWindow = null;
  });
  updaterWindow.loadFile(path.join(__dirname, 'ocean-updater.html'));
  return updaterWindow;
}

async function fetchSupabaseReleaseManifest() {
  const endpoint = new URL(SUPABASE_LATEST_RELEASE_URL);
  endpoint.searchParams.set('_ts', String(Date.now()));
  const raw = await fetchText(endpoint.toString(), 10000);
  const payload = JSON.parse(raw);
  const rel = payload && payload.release;
  if (!rel || !rel.is_published || !rel.version || !rel.download_url) {
    return null;
  }
  const parsedUrl = new URL(String(rel.download_url).trim());
  if (parsedUrl.protocol !== 'https:') {
    throw new Error('Published release URL must use HTTPS');
  }
  return {
    source: 'supabase',
    version: String(rel.version).trim(),
    releaseChannel: String(rel.release_channel || 'stable').trim(),
    url: parsedUrl.toString(),
    fileName: String(rel.file_name || '').trim(),
    sha256: String(rel.sha256 || '').trim().toLowerCase(),
    notes: String(rel.release_notes || '').trim(),
    isMandatory: Boolean(rel.is_mandatory),
    minSupportedVersion: rel.min_supported_version ? String(rel.min_supported_version).trim() : null,
    publishedAt: rel.published_at || null,
  };
}

async function fetchR2ReleaseManifest() {
  const endpoint = new URL(LATEST_URL);
  endpoint.searchParams.set('_ts', String(Date.now()));
  const raw = await fetchText(endpoint.toString());
  const data = JSON.parse(raw);
  if (!data || !data.version) throw new Error('latest.json invalid');
  let url = String(data.url || '').trim();
  if (!url && data.file) {
    const file = String(data.file).replace(/^\/+/, '');
    url = `${R2_BASE}/${file.split('/').map(encodeURIComponent).join('/')}`;
  }
  if (!url) throw new Error('latest.json missing url/file');
  return {
    source: 'r2',
    version: String(data.version).trim(),
    releaseChannel: 'stable',
    url,
    fileName: String(data.file || '').trim(),
    sha256: String(data.sha256 || '').trim().toLowerCase(),
    notes: String(data.notes || '').trim(),
    isMandatory: Boolean(data.is_mandatory),
    minSupportedVersion: data.min_supported_version ? String(data.min_supported_version).trim() : null,
    publishedAt: data.published_at || null,
  };
}

async function fetchLatestManifest() {
  try {
    const supa = await fetchSupabaseReleaseManifest();
    if (supa) return supa;
  } catch (err) {
    console.warn('[TATKAL UPDATER] Supabase release metadata unavailable, falling back to R2:', err?.message || err);
  }
  return fetchR2ReleaseManifest();
}

function resolveInstalledExePath() {
  const dir = path.dirname(process.execPath);
  const candidates = [
    path.join(dir, 'TATKAL PRO.exe'),
    path.join(dir, 'SPEED PRO.exe'),
    path.join(dir, 'HUMERA PRO.exe'),
    path.join(dir, 'HUMERA TRAVELS.exe'),
    path.join(dir, 'OCEAN.exe'),
    process.execPath,
    path.join(dir, 'OCEAN Form Fill.exe'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch (_) {}
  }
  return process.execPath;
}

function writeAndRunInstaller(setupPath) {
  const tmpDir = app.getPath('temp');
  const batPath = path.join(tmpDir, `ocean-update-run-${Date.now()}.cmd`);
  const exePath = resolveInstalledExePath();
  const setupEsc = setupPath.replace(/"/g, '');
  const exeEsc = exePath.replace(/"/g, '');
  const bat = [
    '@echo off',
    'setlocal',
    'timeout /t 2 /nobreak >nul',
    `"${setupEsc}" /S`,
    'timeout /t 2 /nobreak >nul',
    `start "" "${exeEsc}"`,
    `del "%~f0"`,
    '',
  ].join('\r\n');
  fs.writeFileSync(batPath, bat, 'utf8');
  spawn('cmd.exe', ['/c', batPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
}

/**
 * Check Supabase app_releases (with R2 fallback) for newer Setup.
 */
async function checkForUpdate() {
  if (!isInstalledBuild()) {
    return {
      update: false,
      skipped: true,
      reason: isPortableBuild() ? 'portable' : 'dev',
      current: app.getVersion(),
    };
  }
  const latest = await fetchLatestManifest();
  const current = app.getVersion();
  const newer = compareVersions(latest.version, current) > 0;
  const belowMinimum = Boolean(
    latest.minSupportedVersion && compareVersions(current, latest.minSupportedVersion) < 0
  );
  const mandatory = Boolean(latest.isMandatory || belowMinimum);
  return {
    update: newer || belowMinimum,
    mandatory,
    minSupportedVersion: latest.minSupportedVersion,
    releaseChannel: latest.releaseChannel,
    source: latest.source,
    current,
    latest: latest.version,
    url: latest.url,
    sha256: latest.sha256,
    notes: latest.notes,
    skipped: false,
  };
}

async function runUpdateFlow(manifest) {
  if (updateBusy) return { ok: false, error: 'busy' };
  updateBusy = true;
  try {
    const expectedSha = String(manifest.sha256 || '').trim().toLowerCase();
    if (expectedSha && !/^[a-f0-9]{64}$/i.test(expectedSha)) {
      throw new Error('Invalid SHA-256 format on release — update aborted');
    }

    createUpdaterWindow();
    await new Promise((r) => setTimeout(r, 400));

    sendToUpdater('updater:state', {
      phase: 'download',
      current: app.getVersion(),
      latest: manifest.version,
      notes: manifest.notes || '',
      percent: 0,
      message: 'Downloading update…',
    });

    const tmpDir = path.join(app.getPath('temp'), 'ocean-updater');
    fs.mkdirSync(tmpDir, { recursive: true });
    const dest = path.join(tmpDir, `TATKAL-PRO-Setup-${manifest.version}.exe`);

    await downloadFile(manifest.url, dest, ({ percent, received, total }) => {
      sendToUpdater('updater:progress', {
        percent,
        received,
        total,
        message: total
          ? `Downloading… ${percent}%`
          : `Downloading… ${(received / (1024 * 1024)).toFixed(1)} MB`,
      });
    });

    sendToUpdater('updater:state', {
      phase: 'verify',
      percent: 100,
      message: expectedSha ? 'Verifying SHA-256 & installer…' : 'Verifying downloaded installer…',
    });

    if (expectedSha) {
      const hash = await sha256File(dest);
      if (hash !== expectedSha) {
        try {
          fs.unlinkSync(dest);
        } catch (_) {}
        throw new Error('SHA256 mismatch — update aborted');
      }
    } else {
      // Verify file is a real Windows PE executable ('MZ') and non-trivial size
      const stat = fs.statSync(dest);
      const fd = fs.openSync(dest, 'r');
      const hdr = Buffer.alloc(64);
      const bytesRead = fs.readSync(fd, hdr, 0, 64, 0);
      fs.closeSync(fd);
      const magic = hdr.slice(0, 2).toString('ascii');
      const preview = hdr.slice(0, bytesRead).toString('utf8').trimStart().toLowerCase();
      if (magic !== 'MZ' || stat.size < 1024 * 1024) {
        try {
          fs.unlinkSync(dest);
        } catch (_) {}
        try {
          fs.unlinkSync(`${dest}.part`);
        } catch (_) {}
        if (preview.startsWith('<!doctype') || preview.startsWith('<html') || preview.startsWith('{')) {
          throw new Error(
            'Update URL returned an HTML/JSON page instead of a direct .exe installer. Please use a direct .exe download link.'
          );
        }
        throw new Error(
          `Downloaded file is not a valid Windows installer (.exe) [size=${stat.size} bytes, header=${magic || 'unknown'}]`
        );
      }
    }

    const sig = await verifyAuthenticodeSignature(dest);
    if (process.env.HUMERA_REQUIRE_SIGNATURE === '1' && sig.supported && !sig.valid) {
      throw new Error(`Digital signature verification failed (${sig.status})`);
    }

    sendToUpdater('updater:state', {
      phase: 'install',
      percent: 100,
      message: 'Installing… app will restart',
    });

    await new Promise((r) => setTimeout(r, 600));
    writeAndRunInstaller(dest);

    sendToUpdater('updater:state', {
      phase: 'done',
      percent: 100,
      message: 'Restarting…',
    });

    setTimeout(() => {
      app.quit();
    }, 800);

    return { ok: true };
  } catch (e) {
    const msg = e?.message || String(e);
    sendToUpdater('updater:state', {
      phase: 'error',
      percent: 0,
      message: msg,
    });
    updateBusy = false;
    return { ok: false, error: msg };
  }
}

async function checkAndOfferUpdate() {
  try {
    if (!isInstalledBuild()) {
      console.log('[TATKAL UPDATER] skip —', isPortableBuild() ? 'portable' : 'not packaged');
      return { update: false, skipped: true };
    }
    const info = await checkForUpdate();
    console.log('[TATKAL UPDATER]', info);
    if (!info.update) return info;

    const manifest = {
      version: info.latest,
      url: info.url,
      sha256: info.sha256,
      notes: info.notes,
      source: info.source,
    };
    const flow = await runUpdateFlow(manifest);
    if (!flow.ok && info.mandatory) {
      return { ...info, started: false, mandatoryBlocked: true, error: flow.error };
    }
    return { ...info, started: !!flow.ok };
  } catch (e) {
    console.warn('[TATKAL UPDATER] check failed', e?.message || e);
    return { update: false, error: e?.message || String(e) };
  }
}

function registerUpdaterIpc() {
  ipcMain.handle('updater:get-info', () => ({
    current: app.getVersion(),
    r2Base: R2_BASE,
    latestUrl: LATEST_URL,
    supabaseLatestUrl: SUPABASE_LATEST_RELEASE_URL,
    portable: isPortableBuild(),
    installed: isInstalledBuild(),
  }));

  ipcMain.handle('updater:check', async () => {
    try {
      return await checkForUpdate();
    } catch (e) {
      return { update: false, error: e?.message || String(e) };
    }
  });

  ipcMain.handle('updater:start', async (_e, payload) => {
    const version = payload?.version;
    const url = payload?.url;
    if (!version || !url) return { ok: false, error: 'missing version/url' };
    return runUpdateFlow({
      version,
      url,
      sha256: payload?.sha256 || '',
      notes: payload?.notes || '',
    });
  });

  ipcMain.handle('updater:close', () => {
    if (updaterWindow && !updaterWindow.isDestroyed()) updaterWindow.close();
    return { ok: true };
  });
}

module.exports = {
  R2_BASE,
  LATEST_URL,
  SUPABASE_LATEST_RELEASE_URL,
  compareVersions,
  downloadFile,
  sha256File,
  verifyAuthenticodeSignature,
  fetchLatestManifest,
  isPortableBuild,
  isInstalledBuild,
  checkForUpdate,
  checkAndOfferUpdate,
  registerUpdaterIpc,
  createUpdaterWindow,
};
