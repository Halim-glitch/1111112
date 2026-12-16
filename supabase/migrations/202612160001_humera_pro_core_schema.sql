-- 202612160001_humera_pro_core_schema.sql
-- Core schemas, enums, tables, constraints, indexes, and updated_at triggers for HUMERA PRO.

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE ALL ON SCHEMA private FROM anon;
REVOKE ALL ON SCHEMA private FROM authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'app_role') THEN
    CREATE TYPE public.app_role AS ENUM ('owner', 'admin', 'master', 'super_seller', 'seller');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'license_status') THEN
    CREATE TYPE public.license_status AS ENUM ('draft', 'published', 'active', 'expired', 'revoked', 'blocked');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'key_log_event') THEN
    CREATE TYPE public.key_log_event AS ENUM (
      'KEY_GENERATED',
      'KEY_PUBLISHED',
      'KEY_ACTIVATED',
      'KEY_VERIFIED',
      'KEY_EXPIRED',
      'KEY_REVOKED',
      'KEY_BLOCKED',
      'HWID_MISMATCH',
      'DEVICE_RESET',
      'QUOTA_UPDATED',
      'KEY_TRANSFERRED'
    );
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 1. Profiles (5-tier hierarchy)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL DEFAULT '',
  role public.app_role NOT NULL,
  parent_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_owner_parent_chk CHECK (
    (role = 'owner' AND parent_id IS NULL) OR
    (role <> 'owner' AND parent_id IS NOT NULL AND parent_id <> id)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS profiles_single_owner_uidx
  ON public.profiles ((role))
  WHERE role = 'owner';

CREATE INDEX IF NOT EXISTS profiles_parent_id_idx ON public.profiles(parent_id);
CREATE INDEX IF NOT EXISTS profiles_role_idx ON public.profiles(role);
CREATE INDEX IF NOT EXISTS profiles_is_active_idx ON public.profiles(is_active);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. Quota accounts
CREATE TABLE IF NOT EXISTS public.quota_accounts (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  quota_limit integer NOT NULL DEFAULT 0 CHECK (quota_limit >= 0),
  consumed integer NOT NULL DEFAULT 0 CHECK (consumed >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quota_accounts_consumed_chk CHECK (consumed <= quota_limit)
);

DROP TRIGGER IF EXISTS trg_quota_accounts_updated_at ON public.quota_accounts;
CREATE TRIGGER trg_quota_accounts_updated_at
  BEFORE UPDATE ON public.quota_accounts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. License keys
CREATE TABLE IF NOT EXISTS public.license_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_prefix text NOT NULL,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  assigned_to uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status public.license_status NOT NULL DEFAULT 'draft',
  duration_days integer NOT NULL CHECK (duration_days > 0 AND duration_days <= 3650),
  starts_on_activation boolean NOT NULL DEFAULT true,
  published_at timestamptz,
  activated_at timestamptz,
  expires_at timestamptz,
  hwid_hash text,
  device_name text,
  max_devices integer NOT NULL DEFAULT 1 CHECK (max_devices >= 1 AND max_devices <= 10),
  activation_count integer NOT NULL DEFAULT 0 CHECK (activation_count >= 0),
  revoked_at timestamptz,
  revoked_reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS license_keys_created_by_idx ON public.license_keys(created_by);
CREATE INDEX IF NOT EXISTS license_keys_assigned_to_idx ON public.license_keys(assigned_to);
CREATE INDEX IF NOT EXISTS license_keys_status_idx ON public.license_keys(status);
CREATE INDEX IF NOT EXISTS license_keys_hwid_hash_idx ON public.license_keys(hwid_hash);
CREATE INDEX IF NOT EXISTS license_keys_expires_at_idx ON public.license_keys(expires_at);
CREATE INDEX IF NOT EXISTS license_keys_created_at_idx ON public.license_keys(created_at DESC);

DROP TRIGGER IF EXISTS trg_license_keys_updated_at ON public.license_keys;
CREATE TRIGGER trg_license_keys_updated_at
  BEFORE UPDATE ON public.license_keys
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Key logs (immutable audit trail per license/quota event)
CREATE TABLE IF NOT EXISTS public.key_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  license_id uuid REFERENCES public.license_keys(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  event_type public.key_log_event NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address text,
  device_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS key_logs_license_id_idx ON public.key_logs(license_id, created_at DESC);
CREATE INDEX IF NOT EXISTS key_logs_actor_id_idx ON public.key_logs(actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS key_logs_event_type_idx ON public.key_logs(event_type, created_at DESC);

-- 5. Image captures (license-scoped evidence)
CREATE TABLE IF NOT EXISTS public.image_captures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id uuid NOT NULL REFERENCES public.license_keys(id) ON DELETE CASCADE,
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  content_type text NOT NULL,
  file_size bigint NOT NULL CHECK (file_size > 0 AND file_size <= 10485760),
  capture_type text NOT NULL CHECK (
    capture_type IN (
      'verification_screenshot',
      'activation_evidence',
      'failure_evidence',
      'device_record',
      'note_attachment'
    )
  ),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS image_captures_license_id_idx ON public.image_captures(license_id, created_at DESC);
CREATE INDEX IF NOT EXISTS image_captures_uploaded_by_idx ON public.image_captures(uploaded_by);

-- 6. App releases
CREATE TABLE IF NOT EXISTS public.app_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version text NOT NULL,
  release_channel text NOT NULL DEFAULT 'stable' CHECK (release_channel IN ('stable', 'beta', 'canary')),
  download_url text NOT NULL,
  file_name text NOT NULL,
  file_size bigint CHECK (file_size IS NULL OR file_size > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-fA-F0-9]{64}$'),
  release_notes text NOT NULL DEFAULT '',
  is_latest boolean NOT NULL DEFAULT false,
  is_mandatory boolean NOT NULL DEFAULT false,
  is_published boolean NOT NULL DEFAULT false,
  min_supported_version text,
  published_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS app_releases_version_channel_uidx
  ON public.app_releases(version, release_channel);

CREATE UNIQUE INDEX IF NOT EXISTS app_releases_latest_per_channel_uidx
  ON public.app_releases(release_channel)
  WHERE is_latest = true AND is_published = true;

DROP TRIGGER IF EXISTS trg_app_releases_updated_at ON public.app_releases;
CREATE TRIGGER trg_app_releases_updated_at
  BEFORE UPDATE ON public.app_releases
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 7. Quota logs
CREATE TABLE IF NOT EXISTS public.quota_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  target_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  previous_limit integer NOT NULL,
  new_limit integer NOT NULL,
  delta integer NOT NULL,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS quota_logs_target_user_idx ON public.quota_logs(target_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS quota_logs_actor_idx ON public.quota_logs(actor_id, created_at DESC);

-- 8. System audit logs
CREATE TABLE IF NOT EXISTS public.system_audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS system_audit_logs_created_at_idx ON public.system_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS system_audit_logs_actor_id_idx ON public.system_audit_logs(actor_id, created_at DESC);

-- 9. System settings (Owner-managed runtime configuration)
CREATE TABLE IF NOT EXISTS public.system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  description text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.system_settings (key, value, description)
VALUES
  ('license_format', '"HUMERA-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX"'::jsonb, 'Configurable display format template for generated license keys (minimum 32 X placeholders for 128-bit entropy)'),
  ('offline_grace_hours', '0'::jsonb, 'Configurable offline grace period in hours for desktop signed license leases (0 = strict online verification)'),
  ('allow_seller_device_reset', 'false'::jsonb, 'Whether sellers can directly execute device resets without upline approval'),
  ('desktop_news', '{"date":"","items":[]}'::jsonb, 'Desktop news banner items returned to verified clients')
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- PRIVATE SCHEMA TABLES (Never exposed via PostgREST)
-- ============================================================================

CREATE TABLE IF NOT EXISTS private.license_secrets (
  license_id uuid PRIMARY KEY REFERENCES public.license_keys(id) ON DELETE CASCADE,
  key_hash text NOT NULL UNIQUE,
  format_template text NOT NULL DEFAULT 'HUMERA-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX',
  legacy_migrated boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS private.verification_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  license_id uuid REFERENCES public.license_keys(id) ON DELETE SET NULL,
  key_prefix text,
  request_id text,
  hwid_hash text,
  installation_id text,
  ip_address text,
  app_version text,
  platform text,
  outcome_code text NOT NULL,
  ok boolean NOT NULL,
  client_timestamp timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS verification_attempts_license_idx
  ON private.verification_attempts(license_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS verification_attempts_request_id_uidx
  ON private.verification_attempts(request_id)
  WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS private.security_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type text NOT NULL,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warn', 'high', 'critical')),
  actor_id uuid,
  license_id uuid,
  request_id text,
  ip_address text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS security_events_created_at_idx
  ON private.security_events(created_at DESC);
