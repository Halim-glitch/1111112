# Domain & DNS Setup — `humerasoft.co.in`

## 1. Live DNS Inspection Findings (2026-12-16)
Direct DNS lookups via `1.1.1.1` (`nslookup -type=NS/A/MX/TXT humerasoft.co.in 1.1.1.1` and `nslookup -type=CNAME www.humerasoft.co.in 1.1.1.1`) returned **`Non-existent domain` (NXDOMAIN)**.
- **Production Status:** Domain DNS is **not yet delegated/active** publicly, and HTTPS could not be verified on `https://humerasoft.co.in` yet.
- **Required Owner Action:** Activate/point `humerasoft.co.in` nameservers at your registrar and configure the hosting provider records below while preserving any existing `MX`, `SPF` (`v=spf1`), `DKIM`, and `DMARC` records once added.

---

## 2. Canonical Domain & Redirect Architecture
- **Production Website:** `https://humerasoft.co.in`
- **Canonical Hostname:** `humerasoft.co.in`
- **Redirect:** `https://www.humerasoft.co.in` -> `https://humerasoft.co.in` (HTTP 301/308 permanent redirect)
- **Supabase API URL (Default):** `https://cynzyddafxgwhezmviog.supabase.co`

### Hosting Provider DNS Records (Choose One Hosting Provider)

#### Option A: Vercel (SPA config already included in `web/vercel.json`)
1. Add `humerasoft.co.in` (Primary) and `www.humerasoft.co.in` (Redirect to `humerasoft.co.in`) in Vercel Project -> Settings -> Domains.
2. Apply the **exact** DNS records shown by Vercel in your DNS provider (typically apex `A` record `@ -> 76.76.21.21` or Vercel-assigned anycast IP, and `CNAME www -> cname.vercel-dns.com` or project-specific CNAME shown in Vercel).
3. Wait for automatic Let's Encrypt TLS issuance.

#### Option B: Cloudflare Pages (SPA fallback already included in `web/public/_redirects`)
1. Point `humerasoft.co.in` nameservers to Cloudflare.
2. Add `humerasoft.co.in` as custom domain on Cloudflare Pages (Cloudflare sets apex CNAME flattening automatically).
3. Add a Cloudflare Redirect Rule: `Hostname equals www.humerasoft.co.in` -> Static 301 Redirect to `https://humerasoft.co.in/${1}` (preserving path/query).
4. Set SSL/TLS mode to **Full (strict)**.

> **Preserve Email & Verification Records:** Never overwrite existing `MX`, `TXT` (`v=spf1`, `_dmarc`, `*._domainkey`), or unrelated records when editing DNS.

---

## 3. Supabase Auth & CORS Configuration

### Auth URL Configuration (`supabase/config.toml` & Dashboard -> Authentication -> URL Configuration)
- **Site URL:** `https://humerasoft.co.in`
- **Additional Redirect URLs:**
  - `https://humerasoft.co.in/**`
  - `https://www.humerasoft.co.in/**`
  - `http://localhost:5173/**`
  - `http://localhost:3000/**`
- **Exact App Redirect Paths:**
  - `/auth/callback`
  - `/auth/reset-password`

### Edge Function CORS Allowlist (`supabase/functions/_shared/cors.ts`)
- Production: `https://humerasoft.co.in`, `https://www.humerasoft.co.in`
- Development: `http://localhost:5173`, `http://localhost:3000`
- Unrestricted `*` CORS is disabled.

---

## 4. Optional Custom Branded Supabase API Domain (`api.humerasoft.co.in`)
Only activate if the Supabase project is upgraded to a plan supporting Custom Domains (Pro plan + Custom Domain add-on) and approved by the Owner:
1. In Supabase Dashboard -> Project Settings -> Custom Domains, register `api.humerasoft.co.in`.
2. Add the exact `CNAME` (`api -> cynzyddafxgwhezmviog.supabase.co` or Supabase-provided target) and ownership verification `TXT` record returned by Supabase.
3. Wait for DNS verification & TLS provisioning, activate the custom domain, and update `VITE_SUPABASE_URL` / `HUMERA_SUPABASE_URL` + Auth callback URLs accordingly.
