# TATKAL PRO — COMPLETE GITHUB FILE INVENTORY

## 1. Local Workspace Scan Summary (`c:\Users\HUMERA\Downloads\SOF`)
- **Total Non-`.git` Directories:** `3,609`
- **Total Non-`.git` Files:** `22,548`
- **Eligible Source & Project Files Tracked / Uploaded:** `228` (plus `2` reports added in this commit → `230`)
- **Excluded / Ignored Files (`.gitignore`):** `22,320`
- **Failed Uploads:** `0`

## 2. Tracked Project Files Breakdown by Module (`228` prior + `2` reports)
| Module / Folder | Tracked Files | Contents Covered |
|---|---:|---|
| `(root)` | 92 | Electron desktop (`main.js`, `renderer.js`, `session-manager.js`, `chrome-runner.js`, `brave-host.js`, `brave-runner.js`, `automation-runner.js`, `app-book.js`, `app-login.js`, `app-http.js`, `ticket-panel.js`, `ticket-printer.js`, `license-gate.js`, `license-api.js`, `ocean-updater.js`, `package.json`, `package-lock.json`, `.env.example`, `.gitignore`, audit reports) |
| `web/` | 60 | React + TypeScript + Vite web portal (`OwnerDashboard.tsx`, `AdminDashboard.tsx`, `MasterDashboard.tsx`, `SuperSellerDashboard.tsx`, `SellerDashboard.tsx`, `BranchDashboardView.tsx`, `UnifiedAccountModal.tsx`, `DashboardShell.tsx`, `ThemeContext.tsx`, `AuthContext.tsx`, `lib/api.ts`, `lib/types.ts`, `index.css`, `vercel.json`) |
| `supabase/` | 37 | Supabase Edge Functions (`provision-downline-user`, `verify-license`, `reset-child-password`, `cascade-delete-user`, `create-login-demo-key`, etc.), SQL migrations, schemas, `config.toml` |
| `inject/` | 12 | `content_script.js`, `content_script_beta.js`, `direct_book_boot.js`, `ewallet_direct.js`, `ipay_qr.js`, `paytm_qr.js`, `phonepe_qr.js`, `razorpay_upi.js` |
| `assets/` | 9 | Brand logos, icons, UI assets |
| `ocr/` | 6 | OCR integration scripts & assets |
| `docs/` | 6 | Repository audit, Supabase setup, migration, domain, and deployment guides |
| `tests/` | 3 | `desktop-regression.test.js`, `backend-integration.test.js`, test helpers |
| `_pdf_cmp/` | 2 | Ticket PDF comparison fixtures |
| `scripts/` | 1 | `build-updater.js` |

## 3. Environment, Configuration & Excluded Files Inventory
| Path | Count | Status | Reason |
|---|---:|---|---|
| `.env.example` | 1 | Tracked / Uploaded | Safe template (no secret values) |
| `web/.env.local` | 1 | **Excluded (`.gitignore`)** | Sensitive local Supabase/API env config — excluded so credentials are never exposed on public GitHub |
| `node_modules/` | 14,206 | **Ignored (`.gitignore`)** | Installed npm dependencies (reproducible via `package-lock.json`) |
| `web/node_modules/` | 6,805 | **Ignored (`.gitignore`)** | Installed web npm dependencies (reproducible via `web/package-lock.json`) |
| `.npm-cache/` | 1,290 | **Ignored (`.gitignore`)** | Local npm download cache |
| `dist/` (`TATKAL-PRO-Updater-2.2.1.exe`, `latest.json`) | 2 | **Ignored (`.gitignore`) / Published in Release** | Large compiled binary artifacts (`~139 MB`) — published separately on GitHub Release `v2.2.1` |
| `web/dist/` | 13 | **Ignored (`.gitignore`)** | Compiled Vite production bundle (deployed to Vercel) |
| `web/.vercel/` | 2 | **Ignored (`.gitignore`)** | Local Vercel project link metadata |
| `web/tsconfig.tsbuildinfo` | 1 | **Ignored (`.gitignore`)** | TypeScript incremental build cache |
