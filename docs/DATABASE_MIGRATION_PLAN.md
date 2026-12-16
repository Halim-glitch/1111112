# Database Migration Plan — HUMERA PRO

## Strategy
- **Non-destructive & version-controlled:** All DDL resides in `supabase/migrations/` and is applied sequentially via Supabase migrations.
- **No blind resets:** Existing production schemas (`auth`, `storage`, `extensions`, `vault`) are preserved untouched.
- **Least-privilege PostgREST exposure:** All tables in `public` have RLS enabled; `private` schema is never exposed to `anon` or `authenticated`. All security-sensitive mutations run through `SECURITY DEFINER` RPCs with explicit `search_path = public, extensions, pg_temp` and `auth.uid()` authorization checks.

---

## Migration Sequence

### `202612160001_humera_pro_core_schema.sql`
1. Create `private` schema and revoke access from `PUBLIC`, `anon`, `authenticated`.
2. Create enums:
   - `public.app_role` (`owner`, `admin`, `master`, `super_seller`, `seller`)
   - `public.license_status` (`draft`, `published`, `active`, `expired`, `revoked`, `blocked`)
   - `public.key_log_event` (`KEY_GENERATED`, `KEY_PUBLISHED`, `KEY_ACTIVATED`, `KEY_VERIFIED`, `KEY_EXPIRED`, `KEY_REVOKED`, `KEY_BLOCKED`, `HWID_MISMATCH`, `DEVICE_RESET`, `QUOTA_UPDATED`, `KEY_TRANSFERRED`)
3. Create `public` tables with foreign keys, check constraints, and indexes:
   - `public.profiles` (with single-owner partial unique index & parent/role constraint)
   - `public.quota_accounts`
   - `public.license_keys`
   - `public.key_logs`
   - `public.image_captures`
   - `public.app_releases`
   - `public.quota_logs`
   - `public.system_audit_logs`
   - `public.system_settings`
4. Create `private` tables:
   - `private.license_secrets`
   - `private.verification_attempts`
   - `private.security_events`
5. Add `updated_at` triggers.

### `202612160002_humera_pro_rls_and_helpers.sql`
1. Non-recursive hierarchy helper functions (`SECURITY DEFINER`, fixed `search_path = public, pg_temp`, revoked from `PUBLIC`, granted to `authenticated`):
   - `public.current_user_role()`
   - `public.current_user_is_active()`
   - `public.is_in_downline(ancestor_id uuid, target_id uuid)` (recursive CTE over `profiles`, cycle-safe)
   - `public.can_access_user(target_user_id uuid)`
   - `public.can_access_license(target_license_id uuid)`
   - `public.expected_child_role(parent_role public.app_role)`
2. Enable RLS on all `public` and `private` tables.
3. Revoke direct `INSERT`/`UPDATE`/`DELETE` on sensitive tables from `anon` and `authenticated`; grant `SELECT` on `public` tables only where RLS policies restrict rows to owner or downline branch.
4. Create explicit policies for `owner`, `admin`, `master`, `super_seller`, `seller`, and public published-release reads (`app_releases` where `is_published = true`).

### `202612160003_humera_pro_rpcs.sql`
Implement transactional RPC functions with row-level locking (`FOR UPDATE`), strict caller validation, and audit logging:
- `create_downline_user` (internal/service or SQL helper invoked by `provision-downline-user` Edge Function)
- `deactivate_downline_user`
- `set_child_quota` (locks parent `quota_accounts`, child `quota_accounts`, and sibling `quota_accounts` to prevent concurrent overspending)
- `adjust_owner_quota` (owner-only top-level pool management)
- `generate_license_key` (locks creator's `quota_accounts` and immediate children's `quota_accounts`, checks available quota, generates 128-bit random key using `extensions.gen_random_bytes(16)`, stores SHA-256 hash in `private.license_secrets`, inserts `license_keys` + `key_logs`)
- `publish_license_key`
- `transfer_license_key`
- `revoke_license_key`
- `block_license_key`
- `reset_device_binding`
- `get_branch_analytics`
- `get_owner_analytics`
- `get_latest_release`
- `publish_app_release` (owner-only release publishing)
- `update_system_setting` (owner-only configurable key display format / offline grace / news)

### `202612160004_humera_pro_storage_and_triggers.sql`
1. Create private bucket `humera-license-evidence` in `storage.buckets`.
2. Add Storage RLS policies on `storage.objects` checking `public.can_access_license(...)` parsed from the first path segment (`<license_id>/...`).
3. Add immutability triggers on `key_logs`, `quota_logs`, and `system_audit_logs` blocking `UPDATE`/`DELETE` even from privileged SQL mistakes unless explicit maintenance mode.

---

## Rollback & Verification
- Every migration is idempotent or wrapped in transaction blocks.
- After applying, run `supabase_mcp:get_advisors` (security & performance), verify `private` schema is inaccessible via Data API, and execute automated multi-role RLS/quota/license tests.
