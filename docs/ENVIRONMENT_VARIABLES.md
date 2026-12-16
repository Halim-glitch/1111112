# Environment Variables — HUMERA PRO

## 1. Web Portal (`web/.env.local` / Hosting Provider Env)
Only **public** variables belong in the Vite frontend bundle (`VITE_*`):

| Variable | Value / Format | Secret? | Description |
|----------|----------------|---------|-------------|
| `VITE_SUPABASE_URL` | `https://cynzyddafxgwhezmviog.supabase.co` | No | Supabase Project API URL |
| `VITE_SUPABASE_ANON_KEY` | `sb_publishable_...` (or legacy anon key) | No | Public Supabase publishable/anon key |
| `VITE_SITE_URL` | `https://humerasoft.co.in` | No | Canonical web portal origin for password reset redirects |

Never place `SUPABASE_SERVICE_ROLE_KEY`, `LICENSE_HMAC_SECRET`, `LICENSE_SIGNING_PRIVATE_KEY_PKCS8`, or `OWNER_BOOTSTRAP_SECRET` in `VITE_*` variables.

---

## 2. Supabase Edge Function Secrets
Configure these via **Supabase Dashboard -> Edge Functions -> Secrets** or `supabase secrets set` (never commit to Git):

| Secret | Purpose |
|--------|---------|
| `LICENSE_HMAC_SECRET` | Server-only secret used for HMAC-SHA256 normalization of desktop device HWIDs |
| `LICENSE_SIGNING_PRIVATE_KEY_PKCS8` | Base64 PKCS#8 Ed25519 private key used to sign desktop verification responses & offline grace leases |
| `OWNER_BOOTSTRAP_SECRET` | One-time secret checked by `bootstrap-owner` Edge Function (`x-bootstrap-secret`) |
| `ALLOWED_ORIGINS` | Comma-separated CORS allowlist (`https://humerasoft.co.in,https://www.humerasoft.co.in,http://localhost:5173,http://localhost:3000`) |

(`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically by Supabase Edge Runtime.)

---

## 3. Desktop Application Overrides (Optional)
Defaults point securely to HTTPS production endpoints; only the **public** Ed25519 verification key (`HUMERA_LICENSE_PUBLIC_KEY_PEM`) is embedded in `license-api.js`.

| Env Var | Default | Purpose |
|---------|---------|---------|
| `HUMERA_SUPABASE_URL` | `https://cynzyddafxgwhezmviog.supabase.co` | Override Supabase base URL (must be `https://`) |
| `HUMERA_SUPABASE_ANON_KEY` | Publishable key | Override public `apikey` header |
| `HUMERA_OFFLINE_GRACE_HOURS` | `0` (server-controlled) | Cap local signed offline grace hours |
| `HUMERA_LATEST_RELEASE_URL` | `.../functions/v1/latest-release?channel=stable` | Primary updater metadata endpoint |
| `OCEAN_UPDATE_BASE` / `OCEAN_UPDATE_LATEST_URL` | R2 bucket URL | Rollback fallback release manifest |
| `HUMERA_REQUIRE_SIGNATURE` | `0` | Set to `1` to enforce Windows Authenticode signature verification |
