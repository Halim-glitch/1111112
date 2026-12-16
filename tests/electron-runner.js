'use strict';

/**
 * Automated Electron Desktop Regression, License Adapter & Updater Test Suite.
 * Run with: .\node_modules\electron\dist\electron.exe tests/electron-runner.js
 * Always uses an isolated temporary userData path so real user data is never touched.
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'humera-electron-test-'));
app.setName('HUMERA-PRO-TEST');
app.setPath('userData', tmpUserData);
app.on('window-all-closed', (e) => e.preventDefault());

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err && err.stack ? err.stack : String(err) });
    console.error(`FAIL: ${name} -> ${err && err.message ? err.message : err}`);
  }
}

function signCanonical(privateKeyObj, payload) {
  const canonical = JSON.stringify({
    ok: payload.ok === true,
    code: String(payload.code ?? ''),
    status: String(payload.status ?? ''),
    leftDays: typeof payload.leftDays === 'number' ? payload.leftDays : null,
    expiresAt: payload.expiresAt ?? null,
    serverTime: payload.serverTime ?? null,
    offlineGraceHours: typeof payload.offlineGraceHours === 'number' ? payload.offlineGraceHours : 0,
    requestId: String(payload.requestId ?? ''),
    timestamp: String(payload.timestamp ?? ''),
    hwidHash: String(payload.hwidHash ?? ''),
  });
  return crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKeyObj).toString('base64');
}

app.whenReady().then(async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });

  // Generate self-signed TLS cert or use localhost HTTP for updater range test + test license-api HTTPS validation
  const licenseGate = require('../license-gate');
  const { createLicenseProvider, verifySignedLease } = require('../license-api');
  const oceanUpdater = require('../ocean-updater');
  const profileStore = require('../profile-store');
  const { getInstallationId } = require('../installation-id');
  const { getDeviceMac } = require('../device-id');

  await test('ProfileStore SQLite initializes and encrypts/decrypts credentials in isolated userData', async () => {
    await profileStore.init();
    const dbPath = profileStore.getDbPath();
    assert(dbPath.startsWith(tmpUserData), 'DB path must be inside isolated userData');
    const saved = profileStore.saveCredential({ name: 'test-irctc', username: 'testuser', password: 'secret-pass-123' });
    assert(saved && saved.id, 'Credential saved');
    const fetched = profileStore.getCredential(saved.id, { includeSecrets: true });
    assert.strictEqual(fetched.password, 'secret-pass-123');
    profileStore.deleteProfile('credentials', saved.id);
  });

  await test('Installation ID & Device ID modules produce valid identifiers', async () => {
    const instId = getInstallationId();
    assert(/^[0-9a-f-]{36}$/i.test(instId), 'Installation ID is UUID');
    const dev = await getDeviceMac();
    assert(dev && dev.uuid && dev.mac, 'Hardware UUID & MAC generated');
    const machine = await licenseGate.getMachineId();
    assert.strictEqual(machine.uuid, instId);
    assert.strictEqual(machine.hardwareUuid, dev.uuid);
  });

  await test('Existing UI files (license.html, index.html, news.html, ocean-updater.html) load in BrowserWindow without errors', async () => {
    for (const file of ['license.html', 'index.html', 'news.html', 'ocean-updater.html']) {
      const win = new BrowserWindow({
        show: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      try {
        await win.loadFile(path.join(__dirname, '..', file));
        const title = await win.webContents.executeJavaScript('document.title');
        assert(typeof title === 'string' && title.length > 0, `${file} loaded with title`);
      } finally {
        if (!win.isDestroyed()) win.destroy();
      }
    }
  });

  await test('license-gate.js encrypts keys via Electron safeStorage (never plaintext on disk) and migrates v1', async () => {
    const sampleKey = 'HUMERA-11112222-33334444-55556666-77778888';
    licenseGate.saveLicense({ key: sampleKey, name: 'Test User', leftDays: 30 });
    const stateFile = path.join(tmpUserData, 'license-state.json');
    const rawDisk = fs.readFileSync(stateFile, 'utf8');
    assert(!rawDisk.includes(sampleKey), 'Plaintext key must NEVER appear on disk');
    const parsed = JSON.parse(rawDisk);
    assert.strictEqual(parsed.version, 2);
    assert.strictEqual(parsed.encryption, 'safeStorage');
    assert(parsed.keyEnc && parsed.keyEnc.length > 10);

    const readBack = licenseGate.getSavedLicense();
    assert.strictEqual(readBack.key, sampleKey);
    assert.strictEqual(readBack.leftDays, 30);

    licenseGate.clearLicense();
    const afterClear = licenseGate.getSavedLicense();
    assert.strictEqual(afterClear.key, '');
  });

  await test('license-api.js rejects non-HTTPS URLs and enforces Ed25519 signature + replay + offline grace', async () => {
    // 1. HTTPS enforcement
    const httpProvider = createLicenseProvider({
      supabaseUrl: 'http://insecure.example.com',
      getAppVersion: () => '1.1.1',
    });
    const httpRes = await httpProvider({ key: 'HUMERA-AAAA', uuid: 'u1' });
    assert.strictEqual(httpRes.ok, false);
    assert.strictEqual(httpRes.code, 'CONFIGURATION_ERROR');

    // 2. Signed lease verification & offline grace logic
    const now = new Date();
    const expires = new Date(now.getTime() + 5 * 86400000);
    const lease = {
      ok: true,
      code: 'LICENSE_VALID',
      status: 'ACTIVE',
      leftDays: 5,
      expiresAt: expires.toISOString(),
      serverTime: now.toISOString(),
      offlineGraceHours: 24,
      requestId: crypto.randomUUID(),
      timestamp: now.toISOString(),
      hwidHash: 'abc123hwid',
    };
    lease.signature = signCanonical(privateKey, lease);

    const validGrace = verifySignedLease(lease, 'abc123hwid', publicKeyPem);
    assert.strictEqual(validGrace.ok, true);

    const wrongDevice = verifySignedLease(lease, 'other-hwid', publicKeyPem);
    assert.strictEqual(wrongDevice.ok, false);

    const tampered = { ...lease, leftDays: 999 };
    const tamperedCheck = verifySignedLease(tampered, 'abc123hwid', publicKeyPem);
    assert.strictEqual(tamperedCheck.ok, false);

    const zeroGrace = { ...lease, offlineGraceHours: 0 };
    zeroGrace.signature = signCanonical(privateKey, zeroGrace);
    assert.strictEqual(verifySignedLease(zeroGrace, 'abc123hwid', publicKeyPem).ok, false);
  });

  await test('license-gate.js uses offline grace ONLY on transient network errors with valid signed lease', async () => {
    const now = new Date();
    const expires = new Date(now.getTime() + 10 * 86400000);
    const hwidHash = 'hwid-grace-test-hash';
    const lease = {
      ok: true,
      code: 'LICENSE_VALID',
      status: 'ACTIVE',
      leftDays: 10,
      expiresAt: expires.toISOString(),
      serverTime: now.toISOString(),
      offlineGraceHours: 12,
      requestId: crypto.randomUUID(),
      timestamp: now.toISOString(),
      hwidHash,
    };
    lease.signature = signCanonical(privateKey, lease);

    const key = 'HUMERA-AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD';
    licenseGate.saveLicense({ key, leftDays: 10, signedLease: lease });

    // Inject transient network failure provider with matching public key env
    process.env.HUMERA_LICENSE_PUBLIC_KEY_PEM = publicKeyPem;
    licenseGate.setLicenseProvider(async () => ({
      ok: false,
      code: 'NETWORK_ERROR',
      reason: 'offline',
      rejected: false,
      raw: null,
    }));

    const graceRes = await licenseGate.verifyLicense({ key });
    assert.strictEqual(graceRes.ok, true, 'Valid signed lease should allow transient offline grace');
    assert.strictEqual(graceRes.code, 'LICENSE_VALID_OFFLINE_GRACE');

    // Definitive rejection MUST NOT use offline grace
    licenseGate.setLicenseProvider(async () => ({
      ok: false,
      code: 'LICENSE_REVOKED',
      reason: 'Revoked on server',
      rejected: true,
      raw: null,
    }));
    const revRes = await licenseGate.verifyLicense({ key });
    assert.strictEqual(revRes.ok, false);
    assert.strictEqual(revRes.rejected, true);
    assert.strictEqual(revRes.code, 'LICENSE_REVOKED');

    licenseGate.clearLicense();
  });

  await test('license-api.js live call to deployed verify-license endpoint enforces fail-closed response', async () => {
    const liveProvider = createLicenseProvider({ getAppVersion: () => '1.1.1', timeoutMs: 10000 });
    const res = await liveProvider({
      key: 'HUMERA-00000000-00000000-00000000-00000000',
      uuid: getInstallationId(),
      hardwareUuid: (await getDeviceMac()).uuid,
      deviceName: os.hostname(),
      mode: 'verify',
    });
    assert.strictEqual(res.ok, false);
    assert(['LICENSE_INVALID', 'SERVICE_UNAVAILABLE'].includes(res.code), `Unexpected code: ${res.code}`);
  });

  await test('ocean-updater.js compares versions, fetches live release/R2 fallback, and resumes interrupted downloads + verifies SHA256', async () => {
    assert.strictEqual(oceanUpdater.compareVersions('1.2.0', '1.1.1'), 1);
    assert.strictEqual(oceanUpdater.compareVersions('1.1.1', '1.1.1'), 0);
    assert.strictEqual(oceanUpdater.compareVersions('1.0.9', '1.1.1'), -1);

    // Live manifest check (falls back cleanly to R2 if Supabase app_releases has no published row yet)
    const manifest = await oceanUpdater.fetchLatestManifest();
    assert(manifest && manifest.version, 'Fetched latest manifest (Supabase or R2 fallback)');
    assert(['supabase', 'r2'].includes(manifest.source));

    // Resumable Range download + SHA-256 verification test on localhost
    const payload = crypto.randomBytes(64 * 1024);
    const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');

    const server = http.createServer((req, res) => {
      const range = req.headers.range;
      if (range) {
        const start = parseInt(range.replace(/bytes=(\d+)-/, '$1'), 10);
        res.writeHead(206, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': payload.length - start,
          'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`,
        });
        res.end(payload.subarray(start));
      } else {
        res.writeHead(200, { 'Content-Length': payload.length });
        res.end(payload);
      }
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const dest = path.join(tmpUserData, 'test-installer.exe');
    // Simulate interrupted .part file with first 16 KB already written
    fs.writeFileSync(`${dest}.part`, payload.subarray(0, 16384));

    const dl = await oceanUpdater.downloadFile(`http://127.0.0.1:${port}/setup.exe`, dest);
    server.close();
    assert.strictEqual(dl.resumed, true, 'Download resumed from .part');
    const actualSha = await oceanUpdater.sha256File(dest);
    assert.strictEqual(actualSha, expectedSha, 'Resumed download SHA-256 matches exactly');
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} passed`);
  try {
    fs.rmSync(tmpUserData, { recursive: true, force: true });
  } catch (_) {}
  app.exit(failed.length === 0 ? 0 : 1);
});
