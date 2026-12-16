# Repository Audit — OCEAN / HUMERA Desktop & HUMERA PRO Integration

**Repository:** `https://github.com/Halim-glitch/1111112` (default branch: `main`, inspected at commit `b6a23b8`)  
**Workspace:** `c:\Users\HUMERA\Downloads\SOF`  
**Audit Date:** 2026-12-16

---

## 1. Repository Structure

The repository is an **Electron desktop application** (`name: "ocean-electron"`, `productName: "OCEAN"`, `version: "1.1.1"`) with no web portal, no `package-lock.json` committed initially, and no `devDependencies` or `scripts` in `package.json`.

### Root Files & Directories
- **Build / Config:** `package.json`, `.npmrc`, `activate.ps1`, `icon.ico`, `r2-latest.example.json`
- **Main Process & Core Entry:** `main.js` (2,280 lines), `window-layout.js`
- **Main UI & Preloads:** `index.html` (664 lines), `renderer.js` (2,436 lines), `styles.css` (2,705 lines), `preload-ui.js`
- **Licensing & Identity:** `license-api.js` (436 lines), `license-gate.js` (674 lines), `license.js` (obfuscated), `license.html` (148 lines), `preload-license.js` (obfuscated), `device-id.js` (123 lines), `installation-id.js` (187 lines)
- **News / Announcements Gate:** `news.html` (354 lines), `news.js` (168 lines), `preload-news.js`
- **Updater:** `ocean-updater.js` (449 lines), `ocean-updater-ui.js` (52 lines), `ocean-updater.html` (146 lines), `preload-updater.js` (16 lines)
- **Local Data & Support:** `profile-store.js` (1,123 lines, `sql.js` SQLite), `profile-bridge.js`, `booking-history.js`, `support-links.js`, `stationlist.json`, `stations.js`
- **Automation / Browser / Booking Engines:** `session-manager.js`, `automation-runner.js`, `chrome-finder.js`, `chrome-runner.js`, `brave-finder.js`, `brave-host.js`, `brave-runner.js`, `direct-booking-host.js`, `direct-host.html`, `preload-direct-host.js`, `preload-irctc.js`, `preload-results.js`, `preload-ticket-panel.js`, `preload-test-phonepe.js`, `ticket-panel.html`, `ticket-panel.js`, `ticket-print-logos.js`, `ticket-printer.js`, `results.html`, `train-results.js`, `train-service.js`, `ocean-success.js`, `input-engine.js`, `irctc-network.js`, `sensor-client.js`, `test-phonepe-start.html`, `test-phonepe-start.js`
- **App / Payment / Proxy Modules:** `app-book.js`, `app-crypto.js`, `app-device.js`, `app-ewallet.js`, `app-http.js`, `app-ipay-qr.js`, `app-login.js`, `app-pair-session.js`, `app-proxy.js`, `app-razorpay-upi.js`, `proxy-session.js`, `proxy-tunnel.js`, `proxy-util.js`
- **Stealth & OCR:** `stealth.js`, `stealth-consistency.js`, `stealth-launch-args.js`, `stealth-preload-build.js`, `preload-stealth.generated.js`, `erail-ocr-bridge.js`, `erail-ocr.html`, `ocr/` (ONNX Runtime WASM + `erail_captcha_ocr.js`)
- **Injection Scripts:** `inject/` (`booking_direct.js`, `chrome-shim.js`, `content_script.js`, `content_script_beta.js`, `direct_book_boot.js`, `ewallet_direct.js`, `ipay_qr.js`, `paytm_qr.js`, `phonepe_qr.js`, `qr_flow_filelog.js`, `razorpay_upi.js`, `token-injector.js`)
- **Assets:** `_pdf_cmp/` (`ocean_p0.png`, `star_p0.png`)

---

## 2. Desktop Application Architecture

1. **Process Model (`main.js`):**
   - Registers the license provider (`license-api.js` -> `licenseGate.setLicenseProvider(...)`) at module load.
   - On `app.whenReady()`:
     - Sets app name to `HUMERA TRAVELS` (`main.js:1224`).
     - Syncs installed Chrome version (`stealth.js`), generates userData stealth preload, sets fallback UA.
     - Initializes SQLite database via `profile-store.js` (`userData/ocean-data/ocean.sqlite` using `sql.js` WASM + AES-256-GCM field encryption with `.ocean-key`).
     - Configures `session-manager.js`.
     - Registers updater IPC (`oceanUpdater.registerUpdaterIpc()`) and runs `oceanUpdater.checkAndOfferUpdate()` *before* opening license or main UI.
     - Runs `runLicenseGate()` (fail-closed startup verification).
   - **Window Flow:**
     - If update available (packaged NSIS only): `ocean-updater.html` downloads, SHA-256 verifies, runs `/S` NSIS installer via temp `.cmd`, and quits.
     - Startup license gate: opens `license.html` if no saved key or if definitively rejected; otherwise verifies saved key online.
     - On valid verification: `openNewsOrMain(result.raw)` displays `news.html` if `News` items exist, else opens `openMainApp()` (`controlWindow` loading `index.html?view=toolbar`).
     - Operational windows: bottom toolbar (`index.html`), modal shell (`book`, `tickets`, `tokens`, `login`, `payment`, `proxy`, `about`, `history`), ticket pair panels (`ticket-panel.html`), train results (`results.html`), direct booking host (`direct-host.html`), and hidden Erail OCR (`erail-ocr.html`).

2. **UI Branding State:**
   - `package.json`: `"name": "ocean-electron"`, `"productName": "OCEAN"`, `"version": "1.1.1"`.
   - `main.js`, `index.html`, `license-gate.js`, `installation-id.js`: use `HUMERA TRAVELS` / `OCEAN`.
   - `license.html`, `ocean-updater.html`, `news.html`: use `OCEAN`.
   - Installed local reference build observed at `%LOCALAPPDATA%\Programs\humera-travels\HUMERA TRAVELS.exe`.

---

## 3. Current License Lifecycle

1. **Provider Registration (`main.js:38-42`):**
   `licenseGate.setLicenseProvider(createLicenseProvider({ getAppVersion: () => app.getVersion() }))`
2. **Identity (`installation-id.js` & `device-id.js`):**
   - `installation-id.js` generates and persists a random UUID v4 in `<userData>/installation-id.json` (`SCHEMA_VERSION = 1`).
   - `device-id.js` computes a Windows hardware fingerprint (`Win32_ComputerSystemProduct.UUID` -> `"UUID >> <uuid>"` -> MD5 -> dashed hex `XXXX-XXXX-...`).
   - **Important observation:** `license-gate.js` `getMachineId()` currently delegates *only* to `installation-id.js` (`return { mac: id, uuid: id }`) and does **not** invoke `device-id.js`.
3. **Local Encrypted Persistence (`license-gate.js`):**
   - Stores `{ version: 2, keyEnc, encryption: 'safeStorage', name, leftDays, savedAt }` in `<userData>/license-state.json` via atomic temp-file + fsync + verify + rename.
   - Migrates legacy v1 plaintext `key` or legacy `profile-store` UI state (`licenceKey`, `licenceName`, `licenceLeftDays`) into `safeStorage`-encrypted `keyEnc`.
   - `clearLicense()` writes `{ cleared: true, keyEnc: '' }` to prevent legacy re-migration.
4. **Network Verification (`license-api.js`):**
   - `POST https://humera.alc.onl/api/verify_license.php` via `undici.request` (HTTPS, no redirects followed, 1 MiB response cap, 15s default timeout).
   - Request payload: `{ licenseKey, installationId, appVersion, platform }`.
   - Expected provider contract returned to `license-gate.js`:
     `{ ok: boolean, code: string, reason: string, rejected: boolean, raw: object | null }`.
   - Definitive rejection codes (`rejected: true`): `LICENSE_INVALID`, `LICENSE_EXPIRED`, `LICENSE_REVOKED`, `LICENSE_PAUSED`, `DEVICE_MISMATCH`.
   - Success requires: `httpStatus === 200 && body.ok === true && body.code === 'LICENSE_VALID' && body.status === 'ACTIVE'`, plus `checkExpiryAndDays(body)` passing.
5. **Startup & Runtime Re-verification (`main.js`):**
   - Fail-closed: `verifyLicense()` runs at startup; transient network errors prompt `Retry` / `Quit` dialog (never unlock offline).
   - About modal / brand dropdown triggers `license:get-about` (cached metadata) or `license:refresh-about` (live re-verify; definitive rejection defers lock via `handleDefinitiveRejection()` if booking runs are active, then locks and opens `license.html`).
   - `license.js` & `preload-license.js` are obfuscated and invoke `license:bootstrap`, `license:activate`, `license:quit`.

---

## 4. Current Updater Lifecycle

1. **Source (`ocean-updater.js`):**
   - `R2_BASE`: `process.env.OCEAN_UPDATE_BASE || 'https://pub-7b076185109e49bd9ada1ae4250141fd.r2.dev'`
   - `LATEST_URL`: `process.env.OCEAN_UPDATE_LATEST_URL || '${R2_BASE}/latest.json'`
2. **Guards:**
   - `isInstalledBuild()` returns `false` when `!app.isPackaged` or when `isPortableBuild()` is true (`PORTABLE_EXECUTABLE_DIR` / `PORTABLE_EXECUTABLE_FILE` / `portable` in `execPath`).
3. **Update Flow:**
   - Fetches `latest.json` (`{ version, url?, file?, sha256?, notes? }`).
   - Compares semver (`compareVersions(latest.version, current) > 0`).
   - Opens `ocean-updater.html` (`preload-updater.js` + `ocean-updater-ui.js`).
   - Downloads installer `.exe` to `<temp>/ocean-updater/OCEAN-Setup-<version>.exe` with progress IPC events (`updater:progress`, `updater:state`).
   - Verifies `sha256` if provided (`sha256File(dest) === manifest.sha256`).
   - Writes `<temp>/ocean-update-run-<ts>.cmd` to wait 2s, run `"<setup>" /S`, wait 2s, relaunch installed exe (`OCEAN.exe` / `process.execPath` / `OCEAN Form Fill.exe`), and self-delete, then calls `app.quit()`.
4. **Gaps vs Requirements:**
   - No Supabase `app_releases` support yet.
   - No `min_supported_version` / `is_mandatory` enforcement.
   - No interrupted download resume (uses plain `fs.createWriteStream` and deletes on error).
   - `resolveInstalledExePath()` does not explicitly include `HUMERA TRAVELS.exe` / `HUMERA PRO.exe` fallback before `process.execPath` (though `process.execPath` covers it).
   - No Authenticode digital signature check on Windows.

---

## 5. Existing Security Mechanisms

| Area | Current Implementation | Assessment |
|------|------------------------|------------|
| License key at rest | Electron `safeStorage` (`keyEnc` base64) in `license-state.json` v2 | Strong OS-backed encryption on Windows DPAPI; fails closed if unavailable. |
| Atomic state writes | Temp file (`0o600`), `fsync`, decrypt verification, `renameSync` | Prevents partial writes or accidental plaintext downgrade. |
| Renderer isolation | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` across windows | Good Electron security posture. |
| IPC authorization | `isLicenseWindowSender`, `isAppUiSender` check `webContents` & top-level frame | Prevents arbitrary frames from invoking license IPCs. |
| CSP | Strict `default-src 'self'` CSP in `license.html`, `index.html`, `news.html`, `ocean-updater.html` | Prevents inline script / external origin injection. |
| Secret redaction | `license-api.js` redacts `licenseKey` and `installationId` from server error strings | Prevents accidental key leakage in UI/logs. |
| Hardware / device ID | `installation-id.js` random UUID + unused `device-id.js` WMI MD5 | **Gap:** MD5 WMI UUID is unkeyed and currently unused by `license-gate.js`; no server-side HMAC or signed response verification. |
| Local DB | `sql.js` with AES-256-GCM for IRCTC passwords and payment cards/VPA | Key `.ocean-key` stored alongside DB in `userData/ocean-data/`. |

---

## 6. Existing Dependencies

From `package.json`:
- `proxy-chain`: `^2.7.1`
- `puppeteer-core`: `^24.43.1`
- `rebrowser-puppeteer-core`: `^24.8.1`
- `sql.js`: `^1.14.1`
- `undici`: `^8.10.0`

**Missing from `package.json`:**
- `electron` (must be added or available for local desktop execution and testing; app mentions Electron 43 in `main.js:1233`)
- `electron-builder` (needed if building NSIS/portable `.exe` installers from source)
- No test runner or web portal dependencies exist yet.

---

## 7. Integration Risks

1. **Obfuscated License UI (`license.js`, `preload-license.js`):**
   - Must preserve the exact IPC channel names (`license:bootstrap`, `license:activate`, `license:quit`) and response shapes (`{ ok, code, reason, machine, hasNews, ... }`) so existing UI continues working seamlessly.
2. **Legacy Device Binding Migration (`installation-id.js` vs `device-id.js`):**
   - Existing `license-api.js` sends `installationId` (random UUID), while `device-id.js` exists for WMI hardware UUID. Sending both `installationId` and normalized `hardwareUuid` / `deviceName` allows server-side HMAC normalization and seamless migration for existing activated devices without breaking current installations.
3. **Offline Grace vs Fail-Closed Startup:**
   - `license-gate.js` currently strictly fails closed on any non-`ok` response. Adding configurable offline grace must use **server-signed verification tokens** (verified with embedded public verification key / HMAC-bound or Ed25519 signature — never trusting unsigned local timestamps or plaintext keys, and keeping private signing keys strictly on the server!). Using Ed25519 asymmetric signing (private key on Supabase Edge Function, public key in desktop app) ensures zero signing secrets live on the desktop while enabling cryptographic verification of online responses and signed offline grace leases.
4. **Missing `electron` / `electron-builder` in `package.json`:**
   - Cannot run `electron .` until `electron` is installed as a `devDependency` (or resolved safely).
5. **Supabase Project Discovery:**
   - Initial MCP inspection of `halim175435653@gmail.com's Org` (`mriitvcyovjowzpddbai`) returned `projects: []`. We must confirm whether to create the project or connect the expected Supabase project before applying migrations.
6. **Updater Rollback Safety:**
   - Removing R2 before Supabase `app_releases` is populated and tested would break updates for existing clients; Supabase `app_releases` must be primary with R2 retained as fallback.

---

## 8. Exact Proposed Files to Create

### Documentation & Config
- `docs/REPOSITORY_AUDIT.md` (this file)
- `docs/SUPABASE_SETUP.md`
- `docs/DATABASE_MIGRATION_PLAN.md`
- `docs/DOMAIN_SETUP.md`
- `docs/DEPLOYMENT_GUIDE.md`
- `docs/ENVIRONMENT_VARIABLES.md`
- `.env.example`

### Supabase Backend (`supabase/`)
- `supabase/config.toml`
- `supabase/migrations/202612160001_humera_pro_core_schema.sql` (schemas, enums, tables, indexes, constraints)
- `supabase/migrations/202612160002_humera_pro_rls_and_helpers.sql` (hierarchy helpers, strict RLS policies)
- `supabase/migrations/202612160003_humera_pro_rpcs.sql` (transactional RPCs for users, quotas, keys, logs, analytics, releases)
- `supabase/migrations/202612160004_humera_pro_storage_and_triggers.sql` (`humera-license-evidence` bucket, Storage RLS, triggers)
- `supabase/functions/_shared/` (`cors.ts`, `supabaseAdmin.ts`, `crypto.ts`, `auth.ts`)
- `supabase/functions/bootstrap-owner/index.ts`
- `supabase/functions/provision-downline-user/index.ts`
- `supabase/functions/activate-license/index.ts`
- `supabase/functions/verify-license/index.ts`
- `supabase/functions/latest-release/index.ts`
- `supabase/functions/evidence-signed-url/index.ts`

### Web Portal (`web/` — React + Vite + TypeScript, HUMERA PRO branding)
- `web/package.json`, `web/vite.config.ts`, `web/tsconfig.json`, `web/index.html`, `web/vercel.json` (or SPA rewrite config)
- `web/src/main.tsx`, `web/src/App.tsx`, `web/src/index.css`
- `web/src/lib/supabase.ts`, `web/src/lib/types.ts`, `web/src/lib/api.ts`
- `web/src/context/AuthContext.tsx`
- `web/src/components/` (`CyberGlassLayout.tsx`, `SoftwareDownloadSection.tsx`, `ProtectedRoute.tsx`, `HierarchyTree.tsx`, `LicenseTable.tsx`, `QuotaModal.tsx`, `EvidenceModal.tsx`, `KeyLogsModal.tsx`)
- `web/src/pages/LoginPage.tsx` (root `/`, unified login + HUMERA PRO DESKTOP SOFTWARE section)
- `web/src/pages/AuthCallbackPage.tsx`, `web/src/pages/ResetPasswordPage.tsx`
- `web/src/pages/OwnerDashboard.tsx` (`/owner`)
- `web/src/pages/AdminDashboard.tsx` (`/admin`)
- `web/src/pages/MasterDashboard.tsx` (`/master`)
- `web/src/pages/SuperSellerDashboard.tsx` (`/super-seller`)
- `web/src/pages/SellerDashboard.tsx` (`/seller`)

### Desktop Integration & Tests
- `scripts/verify-desktop.js` (non-destructive desktop smoke & license/updater tests)
- `tests/` (comprehensive integration & RLS/quota/license/auth test suite)

---

## 9. Exact Existing Files Requiring Modification

- `package.json`: Add `devDependencies` (`electron`, `electron-builder`), `scripts` (`start`, `build:win`, `test:desktop`), and `build` (NSIS installer config) while preserving existing `dependencies`, `main`, `version`, and operational settings.
- `license-api.js`: Replace legacy PHP endpoint (`humera.alc.onl/api/verify_license.php`) with Supabase Edge Function endpoints (`activate-license` / `verify-license`), add signed-response verification + replay protection (timestamp/requestId/Ed25519 signature) + normalized HWID payload while keeping the exact `{ ok, code, reason, rejected, raw }` provider contract.
- `license-gate.js`: Preserve `safeStorage` v2 encrypted state, add optional signed offline-grace token verification (configurable, disabled/bounded by server policy) and pass hardware UUID/device metadata alongside `installationId` without breaking `getSavedLicense()` / `verifyLicense()` signatures.
- `ocean-updater.js`: Retain R2 update mechanism as fallback, add Supabase `app_releases` retrieval (`latest-release` / REST query), `min_supported_version` & `is_mandatory` handling, interrupted download recovery (range/temp-part resume + SHA-256 verification), and Windows Authenticode signature verification where available.
- `main.js`: Wire hardware UUID / device name cleanly into `licenseGate` options, support mandatory update prompts / `updater:check` integration without breaking existing `runLicenseGate()` or operational windows.

---

## 10. Compatibility Plan

1. **Preserve Electron Operational Modules:** No destructive edits to `renderer.js`, `profile-store.js`, `session-manager.js`, `chrome-runner.js`, `brave-runner.js`, `direct-booking-host.js`, `inject/*`, `ocr/*`, or `app-*.js`.
2. **Preserve `license-api.js` Provider Contract:** `createLicenseProvider(options)` continues returning `{ ok, code, reason, rejected, raw }`, with `raw` retaining `leftDays`, `appVersion`, `News` compatibility.
3. **Preserve `license-gate.js` Encryption & Migration:** `license-state.json` v2 (`safeStorage`) and legacy v1/SQLite migration remain intact; license keys are never stored in plaintext.
4. **Dual-Identity Device Migration:** Desktop sends both `installationId` (existing UUID) and normalized `hardwareUuid` (from `device-id.js`) + `deviceName`; server normalizes via HMAC-SHA256 and supports binding migration for legacy installations.
5. **Dual-Source Updater:** `ocean-updater.js` queries Supabase `app_releases` first and falls back to `R2_BASE/latest.json` if Supabase release metadata is unavailable, preserving R2 rollback capability.
