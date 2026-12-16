# Supabase Setup — HUMERA PRO

## 1. Connected Project Inspection

- **Organization:** `halim175435653@gmail.com's Org` (`mriitvcyovjowzpddbai`, Free tier)
- **Initial `list_projects` Result:** `[]` (no pre-existing projects in the connected org).
- **Created Project (Approved):** `humera-pro`
- **Project Reference:** `cynzyddafxgwhezmviog`
- **Region:** `ap-south-1` (Mumbai)
- **Project API URL:** `https://cynzyddafxgwhezmviog.supabase.co`
- **Status:** `ACTIVE_HEALTHY`

### Pre-Migration Inspection Findings
- **Schemas present initially:** `auth`, `extensions`, `graphql`, `graphql_public`, `public`, `realtime`, `storage`, `vault`.
- **Existing `public` tables:** None (`[]`).
- **Existing `public` / `private` enums:** None.
- **Existing Edge Functions:** None (`[]`).
- **Existing Storage buckets:** None.
- **Installed Postgres extensions used:** `pgcrypto` (`1.3` in `extensions`), `uuid-ossp` (`1.1` in `extensions`).
- **Conflicts:** None. Clean database with zero existing schema conflicts.

---

## 2. Schema & Security Architecture

### Schemas
- `public`: Exposed through PostgREST with strict Row Level Security (RLS) enabled on every table and direct mutations revoked for security-sensitive tables.
- `private`: Non-exposed schema (`REVOKE ALL ON SCHEMA private FROM anon, authenticated, PUBLIC`) storing `license_secrets`, `verification_attempts`, and `security_events`.

### Hierarchy & Roles (`public.app_role`)
```
owner
  └─ admin
       └─ master
            └─ super_seller
                 └─ seller
```
- Only one `owner` row is permitted (enforced by partial unique index).
- Public signup of `owner` is disabled; Owner creation uses the protected `bootstrap-owner` Edge Function guarded by `OWNER_BOOTSTRAP_SECRET` and single-owner checks.
- Downline creation is enforced server-side through the `provision-downline-user` Edge Function (Auth Admin API + transactional profile & quota creation) and `create_downline_user` / `set_child_quota` RPCs.

### Edge Functions
| Function | Auth (`verify_jwt`) | Purpose |
|----------|---------------------|---------|
| `bootstrap-owner` | `false` (secret header) | One-time protected Owner bootstrap |
| `provision-downline-user` | `true` | Authenticated parent creates immediate child role via Supabase Auth Admin API |
| `activate-license` | `false` (key + HWID) | Desktop license activation, HWID HMAC binding, Ed25519 signed response |
| `verify-license` | `false` (key + HWID) | Desktop license verification, replay guard, HWID mismatch audit, Ed25519 signed response |
| `latest-release` | `false` (public metadata) | Returns latest published `app_releases` metadata for web & desktop updater |
| `evidence-signed-url` | `true` | Validates branch authorization via RLS/RPC and issues short-lived Storage signed URLs |

### Storage Bucket
- Bucket name: `humera-license-evidence` (private, `public = false`, 10 MiB limit, `image/png`, `image/jpeg`, `image/webp`, `application/pdf`, `text/plain`).
- License-scoped object paths: `<license_id>/<capture_type>/<timestamp>-<filename>`.
- Access strictly through branch-scoped Storage policies and `evidence-signed-url` signed URLs.

---

## 3. Required Edge Function Secrets

Configure via Supabase Dashboard -> Edge Functions -> Secrets (never committed to Git):
- `LICENSE_HMAC_SECRET` — 32+ byte random hex/base64 secret for HMAC-SHA256 HWID hashing
- `LICENSE_SIGNING_PRIVATE_KEY_PKCS8` — Ed25519 PKCS#8 private key for signing desktop verification & offline grace payloads (corresponding public SPKI key is embedded safely in the desktop app)
- `OWNER_BOOTSTRAP_SECRET` — Secret required to call `bootstrap-owner` once
- `ALLOWED_ORIGINS` — `https://humerasoft.co.in,https://www.humerasoft.co.in,http://localhost:5173,http://localhost:3000`
