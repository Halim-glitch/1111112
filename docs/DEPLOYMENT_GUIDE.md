# Deployment Guide — HUMERA PRO

## 1. Backend Deployment (Supabase)
1. **Database Migrations:** Already applied to project `cynzyddafxgwhezmviog` (`https://cynzyddafxgwhezmviog.supabase.co`):
   - `202612160001_humera_pro_core_schema`
   - `202612160002_humera_pro_rls_and_helpers`
   - `202612160003_humera_pro_rpcs`
   - `202612160004_humera_pro_storage_and_triggers`
   - `202612160005_humera_pro_hardening`
   - `202612160006_fix_get_available_quota`
2. **Edge Functions:** Deployed and `ACTIVE`:
   - `bootstrap-owner` (`verify_jwt: false`)
   - `provision-downline-user` (`verify_jwt: true`)
   - `activate-license` (`verify_jwt: false`)
   - `verify-license` (`verify_jwt: false`)
   - `latest-release` (`verify_jwt: false`)
   - `evidence-signed-url` (`verify_jwt: true`)
3. **Configure Edge Function Secrets (Required Owner Action):**
   Set these in Supabase Dashboard -> Edge Functions -> Secrets (see `docs/ENVIRONMENT_VARIABLES.md`):
   - `LICENSE_HMAC_SECRET`
   - `LICENSE_SIGNING_PRIVATE_KEY_PKCS8` (must match the Ed25519 public key in `license-api.js`)
   - `OWNER_BOOTSTRAP_SECRET`
   - `ALLOWED_ORIGINS=https://humerasoft.co.in,https://www.humerasoft.co.in,http://localhost:5173,http://localhost:3000`
4. **Configure Auth Redirects in Supabase Dashboard:**
   - Site URL: `https://humerasoft.co.in`
   - Redirect URLs: `https://humerasoft.co.in/**`, `https://www.humerasoft.co.in/**`, `http://localhost:5173/**`, `http://localhost:3000/**`

---

## 2. Bootstrap the Single Owner Account
Run once via HTTPS after setting `OWNER_BOOTSTRAP_SECRET`:
```powershell
curl.exe -X POST "https://cynzyddafxgwhezmviog.supabase.co/functions/v1/bootstrap-owner" `
  -H "Content-Type: application/json" `
  -H "x-bootstrap-secret: <OWNER_BOOTSTRAP_SECRET>" `
  -d "{\"email\":\"owner@humerasoft.co.in\",\"password\":\"<STRONG_PASSWORD_MIN_10>\",\"fullName\":\"HUMERA PRO Owner\",\"initialQuota\":100000}"
```
- Public Owner registration is disabled; subsequent calls return `409 OWNER_EXISTS`.

---

## 3. Web Portal Deployment (`web/`)
- Root directory: `web`
- Build command: `npm run build`
- Output directory: `dist`
- Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SITE_URL=https://humerasoft.co.in`
- SPA Routing:
  - Vercel uses `web/vercel.json` (`rewrites: [{ source: "/(.*)", destination: "/index.html" }]`)
  - Cloudflare Pages / Netlify uses `web/public/_redirects` (`/* /index.html 200`)
- Direct browser refresh on `/owner`, `/admin`, `/master`, `/super-seller`, `/seller`, `/auth/callback`, and `/auth/reset-password` resolves without 404 errors.

---

## 4. Desktop Build & Release Distribution
1. Build the Windows NSIS installer from repository root:
   ```powershell
   npm run build:win
   ```
   Output installer is placed in `dist/HUMERA PRO Setup 1.1.1.exe`.
2. Compute SHA-256:
   ```powershell
   Get-FileHash "dist\HUMERA PRO Setup 1.1.1.exe" -Algorithm SHA256
   ```
3. Upload the `.exe` to GitHub Releases (`https://github.com/Halim-glitch/1111112/releases`) or trusted R2 release storage.
4. Log into `https://humerasoft.co.in` as Owner -> **Release Management**, enter the exact download URL, filename, byte size, and SHA-256, and mark `Published = true` and `Latest = true`.
5. Both the root login page (`HUMERA PRO DESKTOP SOFTWARE`) and `ocean-updater.js` immediately distribute the verified release while preserving the R2 `latest.json` fallback.
