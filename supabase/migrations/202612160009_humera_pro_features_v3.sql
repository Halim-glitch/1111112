-- ============================================================================
-- HUMERA PRO — V3 Feature & Governance Migration
-- 1. No-zero nullable role rates + user-specific isolated rates
-- 2. Custom full license keys + uniqueness check + unmasked storage (RLS-scoped)
-- 3. Block + reason propagation across downline users, keys, login, and desktop
-- 4. Owner key controls (delete, block, unblock, adjust duration) + 30-day cap
-- 5. Demo keys master toggle, duration & 10-key serial batch
-- 6. Owner-configurable Telegram & WhatsApp channel links
-- ============================================================================

-- 1. Payment rates: allow NULL (no default 0) + user-level override table
ALTER TABLE public.role_payment_rates
  ALTER COLUMN rate_per_key DROP NOT NULL,
  ALTER COLUMN rate_per_key DROP DEFAULT;

UPDATE public.role_payment_rates
SET rate_per_key = NULL
WHERE rate_per_key = 0;

UPDATE public.portal_notifications
SET is_active = false
WHERE notification_type = 'rate_update' AND target_role IS NULL AND target_user_id IS NULL;

CREATE TABLE IF NOT EXISTS public.user_payment_rates (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  rate_per_key numeric(12,2) CHECK (rate_per_key IS NULL OR rate_per_key >= 0),
  currency text NOT NULL DEFAULT 'INR',
  billing_cycle text NOT NULL DEFAULT 'per_key' CHECK (billing_cycle IN ('per_key', 'monthly', 'custom')),
  notes text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON public.user_payment_rates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_payment_rates TO authenticated;
ALTER TABLE public.user_payment_rates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_payment_rates_select_policy ON public.user_payment_rates;
CREATE POLICY user_payment_rates_select_policy ON public.user_payment_rates
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND (
      user_id = (SELECT auth.uid())
      OR public.current_user_role() = 'owner'::public.app_role
    )
  );

-- 2. Profiles block metadata & cascade support
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS blocked_reason text,
  ADD COLUMN IF NOT EXISTS blocked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS blocked_at timestamptz,
  ADD COLUMN IF NOT EXISTS cascade_blocked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Returns whether user or any ancestor up to owner is blocked
CREATE OR REPLACE FUNCTION public.get_effective_block_status(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec record;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('blocked', false, 'reason', NULL);
  END IF;

  WITH RECURSIVE anc AS (
    SELECT id, parent_id, email, role, is_active, blocked_reason, 0 AS depth
    FROM public.profiles
    WHERE id = p_user_id
    UNION ALL
    SELECT p.id, p.parent_id, p.email, p.role, p.is_active, p.blocked_reason, a.depth + 1
    FROM public.profiles p
    JOIN anc a ON p.id = a.parent_id
    WHERE a.depth < 10
  )
  SELECT id, email, role, is_active, blocked_reason, depth
  INTO v_rec
  FROM anc
  WHERE is_active = false
  ORDER BY depth DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'blocked', true,
      'reason', COALESCE(NULLIF(trim(v_rec.blocked_reason), ''), 'Account disabled by administrator.'),
      'blocked_user_id', v_rec.id,
      'blocked_user_email', v_rec.email,
      'blocked_by_ancestor', v_rec.depth > 0
    );
  END IF;

  RETURN jsonb_build_object('blocked', false, 'reason', NULL);
END;
$$;

-- Accessible to any signed-in user even when blocked so login screen can show exact block reason
CREATE OR REPLACE FUNCTION public.get_my_account_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_prof public.profiles%ROWTYPE;
  v_block jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  v_block := public.get_effective_block_status(v_uid);
  RETURN jsonb_build_object(
    'found', true,
    'id', v_prof.id,
    'email', v_prof.email,
    'role', v_prof.role,
    'is_active', v_prof.is_active AND NOT COALESCE((v_block->>'blocked')::boolean, false),
    'blocked', COALESCE((v_block->>'blocked')::boolean, NOT v_prof.is_active),
    'blocked_reason', COALESCE(v_block->>'reason', v_prof.blocked_reason)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_effective_block_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_effective_block_status(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.get_my_account_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_account_status() TO authenticated;

-- Update current_user_is_active so blocked ancestors block downline RLS access immediately too
CREATE OR REPLACE FUNCTION public.current_user_is_active()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_block jsonb;
  v_exists boolean;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND is_active = true) INTO v_exists;
  IF NOT v_exists THEN
    RETURN false;
  END IF;
  v_block := public.get_effective_block_status(v_uid);
  RETURN NOT COALESCE((v_block->>'blocked')::boolean, false);
END;
$$;

-- Upgrade deactivate_downline_user with reason + downline user & key cascade + clean unblock
CREATE OR REPLACE FUNCTION public.deactivate_downline_user(
  p_target_user_id uuid,
  p_is_active boolean DEFAULT false,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_target public.profiles%ROWTYPE;
  v_reason text := COALESCE(NULLIF(trim(p_reason), ''), 'Blocked by administrator');
  v_downline_ids uuid[];
  v_affected_users integer := 0;
  v_affected_keys integer := 0;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF p_target_user_id IS NULL OR p_target_user_id = v_actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot change your own activation status';
  END IF;
  IF NOT public.can_access_user(p_target_user_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target user is outside your branch';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target user not found';
  END IF;
  IF v_target.role = 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot deactivate the owner account';
  END IF;

  WITH RECURSIVE tree AS (
    SELECT id FROM public.profiles WHERE id = p_target_user_id
    UNION ALL
    SELECT p.id FROM public.profiles p JOIN tree t ON p.parent_id = t.id
  )
  SELECT array_agg(id) INTO v_downline_ids FROM tree;

  IF COALESCE(p_is_active, false) = false THEN
    UPDATE public.profiles
    SET is_active = false,
        blocked_reason = CASE
          WHEN id = p_target_user_id THEN v_reason
          ELSE COALESCE(NULLIF(trim(blocked_reason), ''), 'Upper account blocked: ' || v_reason)
        END,
        blocked_by = COALESCE(blocked_by, v_actor_id),
        blocked_at = COALESCE(blocked_at, now()),
        cascade_blocked_by = CASE
          WHEN id <> p_target_user_id AND is_active = true THEN p_target_user_id
          ELSE cascade_blocked_by
        END
    WHERE id = ANY(v_downline_ids);
    GET DIAGNOSTICS v_affected_users = ROW_COUNT;

    UPDATE public.license_keys
    SET status = 'blocked'::public.license_status,
        revoked_reason = 'User/Branch blocked: ' || v_reason,
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
          'pre_block_status', status::text,
          'cascade_blocked_by', p_target_user_id::text
        )
    WHERE (created_by = ANY(v_downline_ids) OR assigned_to = ANY(v_downline_ids))
      AND status IN ('draft'::public.license_status, 'published'::public.license_status, 'active'::public.license_status);
    GET DIAGNOSTICS v_affected_keys = ROW_COUNT;
  ELSE
    UPDATE public.profiles
    SET is_active = true,
        blocked_reason = NULL,
        blocked_by = NULL,
        blocked_at = NULL,
        cascade_blocked_by = NULL
    WHERE id = p_target_user_id
       OR cascade_blocked_by = p_target_user_id;
    GET DIAGNOSTICS v_affected_users = ROW_COUNT;

    UPDATE public.license_keys
    SET status = COALESCE(
          NULLIF(metadata->>'pre_block_status', '')::public.license_status,
          'published'::public.license_status
        ),
        revoked_reason = NULL,
        metadata = COALESCE(metadata, '{}'::jsonb) - 'pre_block_status' - 'cascade_blocked_by'
    WHERE status = 'blocked'::public.license_status
      AND metadata->>'cascade_blocked_by' = p_target_user_id::text;
    GET DIAGNOSTICS v_affected_keys = ROW_COUNT;
  END IF;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    CASE WHEN COALESCE(p_is_active, false) THEN 'USER_UNBLOCKED' ELSE 'USER_BLOCKED' END,
    'profile',
    p_target_user_id::text,
    jsonb_build_object(
      'reason', CASE WHEN COALESCE(p_is_active, false) THEN 'Unblocked' ELSE v_reason END,
      'affected_users', v_affected_users,
      'affected_keys', v_affected_keys
    )
  );

  RETURN jsonb_build_object(
    'id', p_target_user_id,
    'is_active', COALESCE(p_is_active, false),
    'blocked_reason', CASE WHEN COALESCE(p_is_active, false) THEN NULL ELSE v_reason END,
    'affected_users', v_affected_users,
    'affected_keys', v_affected_keys
  );
END;
$$;

-- 3. License keys: full_key column, demo metadata, immutable log FK fix
ALTER TABLE public.license_keys
  ADD COLUMN IF NOT EXISTS full_key text,
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS demo_batch_id uuid;

ALTER TABLE public.key_logs
  DROP CONSTRAINT IF EXISTS key_logs_license_id_fkey;

-- Uniqueness check supporting exact custom keys and key names
CREATE OR REPLACE FUNCTION public.check_license_key_available(
  p_custom_key text DEFAULT NULL,
  p_key_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_clean_key text := upper(trim(COALESCE(p_custom_key, '')));
  v_clean_name text := trim(COALESCE(p_key_name, ''));
  v_key_hash text;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;

  IF v_clean_key <> '' THEN
    IF v_clean_key !~ '^[A-Z0-9._-]{4,64}$' THEN
      RETURN jsonb_build_object(
        'available', false,
        'reason', 'Custom license key must be 4-64 characters (letters, numbers, ., _, - only; no spaces).'
      );
    END IF;
    v_key_hash := encode(extensions.digest(convert_to(v_clean_key, 'utf8'), 'sha256'), 'hex');
    IF EXISTS (SELECT 1 FROM private.license_secrets WHERE key_hash = v_key_hash)
       OR EXISTS (SELECT 1 FROM public.license_keys WHERE upper(trim(full_key)) = v_clean_key) THEN
      RETURN jsonb_build_object(
        'available', false,
        'reason', format('License key "%s" already exists. Please choose another key.', v_clean_key)
      );
    END IF;
  END IF;

  IF v_clean_name <> '' THEN
    IF length(v_clean_name) < 2 OR length(v_clean_name) > 40 THEN
      RETURN jsonb_build_object('available', false, 'reason', 'Key name must be between 2 and 40 characters.');
    END IF;
    IF EXISTS (SELECT 1 FROM public.license_keys WHERE lower(trim(key_name)) = lower(v_clean_name)) THEN
      RETURN jsonb_build_object(
        'available', false,
        'reason', format('A key named "%s" already exists. Please choose another name.', v_clean_name)
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('available', true);
END;
$$;

-- System settings for Demo Keys, 30-Day Cap, and Owner Support Links
INSERT INTO public.system_settings (key, value, description)
VALUES
  ('max_downline_duration_days', '30'::jsonb, 'Maximum duration in days allowed for non-Owner license keys'),
  ('demo_keys_enabled', 'true'::jsonb, 'Master switch enabling 10-key serial demo batch generation'),
  ('demo_key_duration_days', '2'::jsonb, 'Default duration in days for generated demo keys'),
  ('support_telegram_url', '"https://t.me/oceanxsoft"'::jsonb, 'Owner-configurable Telegram channel/group URL'),
  ('support_whatsapp_url', '"https://whatsapp.com/channel/0029Vb8e6GV2UPBD3QlvO70G"'::jsonb, 'Owner-configurable WhatsApp channel/group URL')
ON CONFLICT (key) DO NOTHING;

-- Upgrade update_system_setting whitelist
CREATE OR REPLACE FUNCTION public.update_system_setting(p_key text, p_value jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_fmt text;
  v_num integer;
  v_url text;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Owner role required';
  END IF;

  IF p_key NOT IN (
    'license_format',
    'offline_grace_hours',
    'allow_seller_device_reset',
    'desktop_news',
    'max_downline_duration_days',
    'demo_keys_enabled',
    'demo_key_duration_days',
    'support_telegram_url',
    'support_whatsapp_url'
  ) THEN
    RAISE EXCEPTION 'INVALID_SETTING: Unknown setting key %', p_key;
  END IF;

  IF p_key = 'license_format' THEN
    v_fmt := p_value #>> '{}';
    IF length(regexp_replace(COALESCE(v_fmt, ''), '[^X]', '', 'g')) < 32 THEN
      RAISE EXCEPTION 'INVALID_FORMAT: license_format must contain at least 32 X placeholders';
    END IF;
  ELSIF p_key IN ('max_downline_duration_days', 'demo_key_duration_days') THEN
    v_num := (p_value #>> '{}')::integer;
    IF v_num < 1 OR v_num > 365 THEN
      RAISE EXCEPTION 'INVALID_SETTING: Duration must be between 1 and 365 days';
    END IF;
  ELSIF p_key IN ('support_telegram_url', 'support_whatsapp_url') THEN
    v_url := trim(COALESCE(p_value #>> '{}', ''));
    IF v_url <> '' AND v_url !~ '^https?://' THEN
      RAISE EXCEPTION 'INVALID_URL: Link must start with https:// or http://';
    END IF;
  END IF;

  INSERT INTO public.system_settings (key, value, updated_by, updated_at)
  VALUES (p_key, p_value, v_actor_id, now())
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_by = v_actor_id,
      updated_at = now();

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (v_actor_id, 'SYSTEM_SETTING_UPDATED', 'system_setting', p_key, jsonb_build_object('value', p_value));

  RETURN jsonb_build_object('key', p_key, 'value', p_value);
END;
$$;

-- Public helper to read support links (used on login screen & desktop fallback)
CREATE OR REPLACE FUNCTION public.get_portal_support_links()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'telegram', COALESCE((SELECT value #>> '{}' FROM public.system_settings WHERE key = 'support_telegram_url'), ''),
    'whatsapp', COALESCE((SELECT value #>> '{}' FROM public.system_settings WHERE key = 'support_whatsapp_url'), '')
  );
$$;

-- Upgrade generate_license_key: custom exact key OR named/random key + 30-day cap + unmasked full_key
DROP FUNCTION IF EXISTS public.generate_license_key(integer, uuid, boolean, integer, jsonb, text);

CREATE OR REPLACE FUNCTION public.generate_license_key(
  p_duration_days integer,
  p_assigned_to uuid DEFAULT NULL,
  p_starts_on_activation boolean DEFAULT true,
  p_max_devices integer DEFAULT 1,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_key_name text DEFAULT NULL,
  p_custom_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_max_days integer := 30;
  v_assignee uuid;
  v_assignee_active boolean;
  v_qa public.quota_accounts%ROWTYPE;
  v_child_alloc integer;
  v_available integer;
  v_format text;
  v_x_count integer;
  v_hex text;
  v_hex_idx integer := 1;
  v_ch text;
  v_i integer;
  v_key text := '';
  v_key_prefix text;
  v_key_hash text;
  v_license_id uuid;
  v_expires_at timestamptz := NULL;
  v_clean_name text := NULLIF(trim(COALESCE(p_key_name, '')), '');
  v_clean_custom text := NULLIF(upper(trim(COALESCE(p_custom_key, ''))), '');
  v_slug text := '';
  v_rand_part text := '';
  v_meta jsonb := COALESCE(p_metadata, '{}'::jsonb);
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;

  SELECT COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'max_downline_duration_days'), 30)
  INTO v_max_days;
  v_max_days := LEAST(30, GREATEST(1, v_max_days));

  IF p_duration_days IS NULL OR p_duration_days <= 0 OR p_duration_days > 3650 THEN
    RAISE EXCEPTION 'INVALID_DURATION: Duration must be between 1 and 3650 days';
  END IF;
  IF v_role <> 'owner'::public.app_role AND p_duration_days > v_max_days THEN
    RAISE EXCEPTION 'INVALID_DURATION: Maximum allowed key duration for your role is % days', v_max_days;
  END IF;
  IF COALESCE(p_max_devices, 1) < 1 OR COALESCE(p_max_devices, 1) > 10 THEN
    RAISE EXCEPTION 'INVALID_MAX_DEVICES: max_devices must be between 1 and 10';
  END IF;

  IF v_clean_custom IS NOT NULL THEN
    IF v_clean_custom !~ '^[A-Z0-9._-]{4,64}$' THEN
      RAISE EXCEPTION 'INVALID_CUSTOM_KEY: Custom key must be 4-64 characters (letters, numbers, ., _, - only; no spaces)';
    END IF;
    v_key := v_clean_custom;
    v_key_hash := encode(extensions.digest(convert_to(v_key, 'utf8'), 'sha256'), 'hex');
    IF EXISTS (SELECT 1 FROM private.license_secrets WHERE key_hash = v_key_hash)
       OR EXISTS (SELECT 1 FROM public.license_keys WHERE upper(trim(full_key)) = v_key) THEN
      RAISE EXCEPTION 'DUPLICATE_LICENSE_KEY: License key "%" already exists. Please choose another key.', v_key;
    END IF;
    v_key_prefix := v_key;
    IF v_clean_name IS NULL THEN
      v_clean_name := v_key;
    END IF;
  END IF;

  IF v_clean_name IS NOT NULL THEN
    IF length(v_clean_name) < 2 OR length(v_clean_name) > 64 THEN
      RAISE EXCEPTION 'INVALID_KEY_NAME: Key name must be between 2 and 64 characters';
    END IF;
    IF EXISTS (SELECT 1 FROM public.license_keys WHERE lower(trim(key_name)) = lower(v_clean_name)) THEN
      RAISE EXCEPTION 'DUPLICATE_KEY_NAME: A key named "%" already exists. Please choose another name.', v_clean_name;
    END IF;
  END IF;

  v_assignee := COALESCE(p_assigned_to, v_actor_id);
  IF NOT public.can_access_user(v_assignee) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target assignee is outside your branch';
  END IF;
  SELECT is_active INTO v_assignee_active FROM public.profiles WHERE id = v_assignee;
  IF NOT COALESCE(v_assignee_active, false) THEN
    RAISE EXCEPTION 'FORBIDDEN: Assignee account is disabled';
  END IF;

  SELECT * INTO v_qa FROM public.quota_accounts WHERE user_id = v_actor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'QUOTA_MISSING: Quota account not found';
  END IF;

  SELECT COALESCE(SUM(cqa.quota_limit), 0)::integer
  INTO v_child_alloc
  FROM public.profiles cp
  JOIN public.quota_accounts cqa ON cqa.user_id = cp.id
  WHERE cp.parent_id = v_actor_id;

  v_available := v_qa.quota_limit - v_qa.consumed - v_child_alloc;
  IF v_available < 1 THEN
    RAISE EXCEPTION 'INSUFFICIENT_QUOTA: No available quota remaining to generate license key';
  END IF;

  SELECT COALESCE(value #>> '{}', 'HUMERA-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX')
  INTO v_format
  FROM public.system_settings
  WHERE key = 'license_format';

  IF v_format IS NULL OR length(v_format) < 32 THEN
    v_format := 'HUMERA-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX';
  END IF;

  IF v_clean_custom IS NULL THEN
    IF v_clean_name IS NOT NULL THEN
      v_slug := left(regexp_replace(upper(v_clean_name), '[^A-Z0-9]+', '', 'g'), 12);
    END IF;

    IF v_slug <> '' AND length(v_slug) >= 2 THEN
      v_rand_part := upper(encode(extensions.gen_random_bytes(8), 'hex'));
      v_key := 'HUMERA-' || v_slug || '-' || substr(v_rand_part, 1, 8) || '-' || substr(v_rand_part, 9, 8);
      v_key_prefix := v_key;
    ELSE
      v_x_count := length(regexp_replace(v_format, '[^X]', '', 'g'));
      IF v_x_count < 32 THEN
        v_format := 'HUMERA-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX';
        v_x_count := 32;
      END IF;
      v_hex := upper(encode(extensions.gen_random_bytes(((v_x_count + 1) / 2)::integer), 'hex'));
      FOR v_i IN 1..length(v_format) LOOP
        v_ch := substr(v_format, v_i, 1);
        IF v_ch = 'X' THEN
          v_key := v_key || substr(v_hex, v_hex_idx, 1);
          v_hex_idx := v_hex_idx + 1;
        ELSE
          v_key := v_key || v_ch;
        END IF;
      END LOOP;
      v_key_prefix := v_key;
    END IF;

    v_key_hash := encode(extensions.digest(convert_to(upper(v_key), 'utf8'), 'sha256'), 'hex');
  END IF;

  IF NOT COALESCE(p_starts_on_activation, true) THEN
    v_expires_at := now() + make_interval(days => p_duration_days);
  END IF;

  UPDATE public.quota_accounts
  SET consumed = consumed + 1
  WHERE user_id = v_actor_id;

  INSERT INTO public.license_keys (
    key_prefix,
    full_key,
    key_name,
    created_by,
    assigned_to,
    status,
    duration_days,
    starts_on_activation,
    expires_at,
    max_devices,
    metadata
  )
  VALUES (
    v_key_prefix,
    v_key,
    v_clean_name,
    v_actor_id,
    v_assignee,
    'draft'::public.license_status,
    p_duration_days,
    COALESCE(p_starts_on_activation, true),
    v_expires_at,
    COALESCE(p_max_devices, 1),
    v_meta
  )
  RETURNING id INTO v_license_id;

  INSERT INTO private.license_secrets (license_id, key_hash, format_template)
  VALUES (v_license_id, v_key_hash, COALESCE(v_clean_custom, v_format));

  INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
  VALUES (
    v_license_id,
    v_actor_id,
    'KEY_GENERATED'::public.key_log_event,
    jsonb_strip_nulls(jsonb_build_object(
      'key_prefix', v_key_prefix,
      'key_name', v_clean_name,
      'duration_days', p_duration_days,
      'starts_on_activation', COALESCE(p_starts_on_activation, true),
      'assigned_to', v_assignee
    ))
  );

  RETURN jsonb_build_object(
    'id', v_license_id,
    'license_key', v_key,
    'full_key', v_key,
    'key_prefix', v_key_prefix,
    'key_name', v_clean_name,
    'status', 'draft',
    'duration_days', p_duration_days,
    'starts_on_activation', COALESCE(p_starts_on_activation, true),
    'assigned_to', v_assignee,
    'remaining_quota', v_available - 1
  );
END;
$$;

-- Owner-only key controls: Unblock, Adjust Duration, Delete
CREATE OR REPLACE FUNCTION public.owner_unblock_license_key(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_lic public.license_keys%ROWTYPE;
  v_next_status public.license_status;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
  END IF;
  IF v_lic.status <> 'blocked'::public.license_status THEN
    RAISE EXCEPTION 'INVALID_STATE: Only blocked licenses can be unblocked';
  END IF;

  v_next_status := CASE
    WHEN v_lic.activated_at IS NOT NULL THEN 'active'::public.license_status
    WHEN v_lic.published_at IS NOT NULL THEN 'published'::public.license_status
    ELSE 'draft'::public.license_status
  END;

  UPDATE public.license_keys
  SET status = v_next_status,
      revoked_reason = NULL,
      metadata = (COALESCE(metadata, '{}'::jsonb) - 'pre_block_status' - 'cascade_blocked_by')
  WHERE id = p_license_id;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (v_actor_id, 'KEY_UNBLOCKED', 'license_key', p_license_id::text, jsonb_build_object('reason', COALESCE(p_reason, ''), 'restored_status', v_next_status));

  RETURN jsonb_build_object('id', p_license_id, 'status', v_next_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_adjust_license_duration(
  p_license_id uuid,
  p_new_duration_days integer,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_lic public.license_keys%ROWTYPE;
  v_new_exp timestamptz;
  v_new_status public.license_status;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;
  IF p_new_duration_days IS NULL OR p_new_duration_days < 1 OR p_new_duration_days > 3650 THEN
    RAISE EXCEPTION 'INVALID_DURATION: Duration must be between 1 and 3650 days';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
  END IF;

  v_new_exp := CASE
    WHEN v_lic.activated_at IS NOT NULL THEN v_lic.activated_at + make_interval(days => p_new_duration_days)
    WHEN NOT v_lic.starts_on_activation THEN COALESCE(v_lic.created_at, now()) + make_interval(days => p_new_duration_days)
    ELSE NULL
  END;

  v_new_status := v_lic.status;
  IF v_new_exp IS NOT NULL THEN
    IF v_new_exp <= now() AND v_lic.status = 'active'::public.license_status THEN
      v_new_status := 'expired'::public.license_status;
    ELSIF v_new_exp > now() AND v_lic.status = 'expired'::public.license_status THEN
      v_new_status := 'active'::public.license_status;
    END IF;
  END IF;

  UPDATE public.license_keys
  SET duration_days = p_new_duration_days,
      expires_at = v_new_exp,
      status = v_new_status
  WHERE id = p_license_id;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'KEY_DURATION_ADJUSTED',
    'license_key',
    p_license_id::text,
    jsonb_build_object('previous_days', v_lic.duration_days, 'new_days', p_new_duration_days, 'new_expires_at', v_new_exp, 'reason', COALESCE(p_reason, ''))
  );

  RETURN jsonb_build_object('id', p_license_id, 'duration_days', p_new_duration_days, 'expires_at', v_new_exp, 'status', v_new_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_delete_license_key(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_lic public.license_keys%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
  END IF;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'KEY_DELETED',
    'license_key',
    p_license_id::text,
    jsonb_build_object('key_prefix', v_lic.key_prefix, 'key_name', v_lic.key_name, 'reason', COALESCE(p_reason, ''))
  );

  DELETE FROM public.license_keys WHERE id = p_license_id;

  RETURN jsonb_build_object('id', p_license_id, 'deleted', true);
END;
$$;

-- Demo keys: 10 sequential/serial published keys batch
CREATE OR REPLACE FUNCTION public.generate_demo_keys_batch(
  p_batch_label text DEFAULT 'DEMO',
  p_assigned_to uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_enabled boolean := false;
  v_demo_days integer := 2;
  v_assignee uuid;
  v_assignee_active boolean;
  v_qa public.quota_accounts%ROWTYPE;
  v_child_alloc integer;
  v_available integer;
  v_batch_id uuid := gen_random_uuid();
  v_slug text;
  v_tag text;
  v_i integer;
  v_rand text;
  v_key text;
  v_key_hash text;
  v_lic_id uuid;
  v_keys jsonb := '[]'::jsonb;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;

  SELECT COALESCE((SELECT (value)::boolean FROM public.system_settings WHERE key = 'demo_keys_enabled'), false)
  INTO v_enabled;
  IF NOT v_enabled THEN
    RAISE EXCEPTION 'DEMO_DISABLED: Demo key generation is turned OFF by Owner';
  END IF;

  SELECT COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'demo_key_duration_days'), 2)
  INTO v_demo_days;
  v_demo_days := GREATEST(1, LEAST(30, v_demo_days));

  v_assignee := COALESCE(p_assigned_to, v_actor_id);
  IF NOT public.can_access_user(v_assignee) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target assignee is outside your branch';
  END IF;
  SELECT is_active INTO v_assignee_active FROM public.profiles WHERE id = v_assignee;
  IF NOT COALESCE(v_assignee_active, false) THEN
    RAISE EXCEPTION 'FORBIDDEN: Assignee account is disabled';
  END IF;

  SELECT * INTO v_qa FROM public.quota_accounts WHERE user_id = v_actor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'QUOTA_MISSING: Quota account not found';
  END IF;

  SELECT COALESCE(SUM(cqa.quota_limit), 0)::integer
  INTO v_child_alloc
  FROM public.profiles cp
  JOIN public.quota_accounts cqa ON cqa.user_id = cp.id
  WHERE cp.parent_id = v_actor_id;

  v_available := v_qa.quota_limit - v_qa.consumed - v_child_alloc;
  IF v_available < 10 THEN
    RAISE EXCEPTION 'INSUFFICIENT_QUOTA: Generating 10 serial demo keys requires at least 10 available quota (remaining: %)', v_available;
  END IF;

  v_slug := COALESCE(NULLIF(left(regexp_replace(upper(trim(COALESCE(p_batch_label, 'DEMO'))), '[^A-Z0-9]+', '', 'g'), 10), ''), 'DEMO');
  v_tag := upper(encode(extensions.gen_random_bytes(2), 'hex'));

  UPDATE public.quota_accounts
  SET consumed = consumed + 10
  WHERE user_id = v_actor_id;

  FOR v_i IN 1..10 LOOP
    v_rand := upper(encode(extensions.gen_random_bytes(4), 'hex'));
    v_key := 'HUMERA-DEMO-' || v_slug || '-' || v_tag || '-' || lpad(v_i::text, 2, '0') || '-' || v_rand;
    v_key_hash := encode(extensions.digest(convert_to(v_key, 'utf8'), 'sha256'), 'hex');

    INSERT INTO public.license_keys (
      key_prefix, full_key, key_name, created_by, assigned_to,
      status, published_at, duration_days, starts_on_activation, max_devices,
      is_demo, demo_batch_id, metadata
    )
    VALUES (
      v_key, v_key, v_slug || '-' || v_tag || '-' || lpad(v_i::text, 2, '0'),
      v_actor_id, v_assignee,
      'published'::public.license_status, now(), v_demo_days, true, 1,
      true, v_batch_id, jsonb_build_object('is_demo', true, 'serial_index', v_i, 'demo_batch_id', v_batch_id)
    )
    RETURNING id INTO v_lic_id;

    INSERT INTO private.license_secrets (license_id, key_hash, format_template)
    VALUES (v_lic_id, v_key_hash, 'DEMO-SERIAL-BATCH');

    INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
    VALUES (
      v_lic_id,
      v_actor_id,
      'KEY_GENERATED'::public.key_log_event,
      jsonb_build_object('is_demo', true, 'serial_index', v_i, 'duration_days', v_demo_days, 'full_key', v_key)
    );

    v_keys := v_keys || jsonb_build_array(jsonb_build_object(
      'id', v_lic_id,
      'serial', v_i,
      'license_key', v_key,
      'duration_days', v_demo_days
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'batch_id', v_batch_id,
    'duration_days', v_demo_days,
    'remaining_quota', v_available - 10,
    'keys', v_keys
  );
END;
$$;

-- Upgrade set_role_payment_rates (allow NULL rate + role-isolated broadcast notifications!) & add set_user_payment_rate
CREATE OR REPLACE FUNCTION public.set_role_payment_rates(
  p_rates jsonb,
  p_broadcast_notice boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_item jsonb;
  v_role public.app_role;
  v_rate numeric(12,2);
  v_currency text;
  v_cycle text;
  v_notes text;
  v_raw_rate text;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;
  IF p_rates IS NULL OR jsonb_typeof(p_rates) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_RATES: p_rates must be a JSON array';
  END IF;

  -- Disable old global or role rate notifications so only current role rates show cleanly
  UPDATE public.portal_notifications
  SET is_active = false
  WHERE notification_type = 'rate_update' AND target_user_id IS NULL AND is_active = true;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rates) LOOP
    v_role := (v_item->>'target_role')::public.app_role;
    IF v_role NOT IN ('admin', 'master', 'super_seller', 'seller') THEN
      RAISE EXCEPTION 'INVALID_ROLE: Rate role % invalid', v_role;
    END IF;
    v_raw_rate := NULLIF(trim(COALESCE(v_item->>'rate_per_key', '')), '');
    v_rate := CASE WHEN v_raw_rate IS NULL THEN NULL ELSE v_raw_rate::numeric(12,2) END;
    IF v_rate IS NOT NULL AND v_rate < 0 THEN
      RAISE EXCEPTION 'INVALID_RATE: Rate cannot be negative';
    END IF;
    v_currency := COALESCE(NULLIF(trim(v_item->>'currency'), ''), 'INR');
    v_cycle := COALESCE(NULLIF(trim(v_item->>'billing_cycle'), ''), 'per_key');
    v_notes := COALESCE(v_item->>'notes', '');

    INSERT INTO public.role_payment_rates (target_role, rate_per_key, currency, billing_cycle, notes, updated_by, updated_at)
    VALUES (v_role, v_rate, v_currency, v_cycle, v_notes, v_actor_id, now())
    ON CONFLICT (target_role) DO UPDATE
    SET rate_per_key = EXCLUDED.rate_per_key,
        currency = EXCLUDED.currency,
        billing_cycle = EXCLUDED.billing_cycle,
        notes = EXCLUDED.notes,
        updated_by = v_actor_id,
        updated_at = now();

    IF COALESCE(p_broadcast_notice, true) AND v_rate IS NOT NULL THEN
      INSERT INTO public.portal_notifications (
        title, message, notification_type, target_role, target_user_id, created_by
      )
      VALUES (
        'Payment Rate Updated',
        format('Your applicable %s rate is %s %s (%s).', initcap(replace(v_role::text, '_', ' ')), v_currency, v_rate, replace(v_cycle, '_', ' ')),
        'rate_update',
        v_role,
        NULL,
        v_actor_id
      );
    END IF;
  END LOOP;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (v_actor_id, 'PAYMENT_RATES_UPDATED', 'role_payment_rates', 'role_isolated', jsonb_build_object('rates', p_rates));

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.set_user_payment_rate(
  p_user_id uuid,
  p_rate_per_key numeric,
  p_currency text DEFAULT 'INR',
  p_billing_cycle text DEFAULT 'per_key',
  p_notes text DEFAULT '',
  p_broadcast_notice boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_target public.profiles%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND OR v_target.role = 'owner'::public.app_role THEN
    RAISE EXCEPTION 'NOT_FOUND: Target non-owner user not found';
  END IF;

  IF p_rate_per_key IS NOT NULL AND p_rate_per_key < 0 THEN
    RAISE EXCEPTION 'INVALID_RATE: Rate cannot be negative';
  END IF;

  INSERT INTO public.user_payment_rates (user_id, rate_per_key, currency, billing_cycle, notes, updated_by, updated_at)
  VALUES (p_user_id, p_rate_per_key, COALESCE(NULLIF(trim(p_currency), ''), 'INR'), COALESCE(NULLIF(trim(p_billing_cycle), ''), 'per_key'), COALESCE(p_notes, ''), v_actor_id, now())
  ON CONFLICT (user_id) DO UPDATE
  SET rate_per_key = EXCLUDED.rate_per_key,
      currency = EXCLUDED.currency,
      billing_cycle = EXCLUDED.billing_cycle,
      notes = EXCLUDED.notes,
      updated_by = v_actor_id,
      updated_at = now();

  IF COALESCE(p_broadcast_notice, true) AND p_rate_per_key IS NOT NULL THEN
    UPDATE public.portal_notifications
    SET is_active = false
    WHERE notification_type = 'rate_update' AND target_user_id = p_user_id AND is_active = true;

    INSERT INTO public.portal_notifications (
      title, message, notification_type, target_role, target_user_id, created_by
    )
    VALUES (
      'Personal Payment Rate Updated',
      format('Your account rate has been set to %s %s (%s).', COALESCE(NULLIF(trim(p_currency), ''), 'INR'), p_rate_per_key, replace(COALESCE(p_billing_cycle, 'per_key'), '_', ' ')),
      'rate_update',
      NULL,
      p_user_id,
      v_actor_id
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'user_id', p_user_id, 'rate_per_key', p_rate_per_key);
END;
$$;

-- Upgrade service_process_license_check: enforce ancestor/owner/user block reason + include support links
DROP FUNCTION IF EXISTS public.service_process_license_check(
  text, text, text, text, text, text, text, text, text, text, timestamptz
);

CREATE OR REPLACE FUNCTION public.service_process_license_check(
  p_mode text,
  p_key_hash text,
  p_hwid_hash text,
  p_legacy_hwid_hash text,
  p_device_name text,
  p_installation_id text,
  p_request_id text,
  p_ip_address text,
  p_app_version text,
  p_platform text,
  p_client_timestamp timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  v_lic public.license_keys%ROWTYPE;
  v_now timestamptz := now();
  v_offline_grace_hours integer := 0;
  v_desktop_news jsonb := '{"date":"","items":[]}'::jsonb;
  v_tg_url text := '';
  v_wa_url text := '';
  v_expires_at timestamptz;
  v_left_days integer := 0;
  v_event public.key_log_event;
  v_migrated boolean := false;
  v_creator_block jsonb;
  v_assignee_block jsonb;
  v_block_reason text;
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: Service role required';
  END IF;

  IF p_request_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM private.verification_attempts WHERE request_id = p_request_id
  ) THEN
    INSERT INTO private.security_events (event_type, severity, request_id, ip_address, details)
    VALUES ('REPLAY_ATTEMPT', 'warn', p_request_id, p_ip_address, jsonb_build_object('mode', p_mode));

    RETURN jsonb_build_object(
      'ok', false,
      'code', 'REPLAY_DETECTED',
      'reason', 'Duplicate or replayed verification request.',
      'rejected', false
    );
  END IF;

  SELECT COALESCE((SELECT (value)::integer FROM public.system_settings WHERE key = 'offline_grace_hours'), 0) INTO v_offline_grace_hours;
  SELECT COALESCE((SELECT value FROM public.system_settings WHERE key = 'desktop_news'), '{"date":"","items":[]}'::jsonb) INTO v_desktop_news;
  SELECT COALESCE((SELECT value #>> '{}' FROM public.system_settings WHERE key = 'support_telegram_url'), '') INTO v_tg_url;
  SELECT COALESCE((SELECT value #>> '{}' FROM public.system_settings WHERE key = 'support_whatsapp_url'), '') INTO v_wa_url;

  SELECT lk.* INTO v_lic
  FROM private.license_secrets ls
  JOIN public.license_keys lk ON lk.id = ls.license_id
  WHERE ls.key_hash = p_key_hash
  FOR UPDATE OF lk;

  IF NOT FOUND THEN
    INSERT INTO private.verification_attempts (
      license_id, key_prefix, request_id, hwid_hash, installation_id, ip_address, app_version, platform, outcome_code, ok, client_timestamp
    ) VALUES (
      NULL, NULL, p_request_id, p_hwid_hash, p_installation_id, p_ip_address, p_app_version, p_platform, 'LICENSE_INVALID', false, p_client_timestamp
    );
    RETURN jsonb_build_object('ok', false, 'code', 'LICENSE_INVALID', 'reason', 'The license key is not valid.', 'rejected', true);
  END IF;

  IF v_lic.status = 'revoked'::public.license_status THEN
    INSERT INTO private.verification_attempts (
      license_id, key_prefix, request_id, hwid_hash, installation_id, ip_address, app_version, platform, outcome_code, ok, client_timestamp
    ) VALUES (
      v_lic.id, v_lic.key_prefix, p_request_id, p_hwid_hash, p_installation_id, p_ip_address, p_app_version, p_platform, 'LICENSE_REVOKED', false, p_client_timestamp
    );
    RETURN jsonb_build_object('ok', false, 'code', 'LICENSE_REVOKED', 'reason', COALESCE(v_lic.revoked_reason, 'This license has been revoked.'), 'rejected', true);
  END IF;

  IF v_lic.status = 'blocked'::public.license_status THEN
    INSERT INTO private.verification_attempts (
      license_id, key_prefix, request_id, hwid_hash, installation_id, ip_address, app_version, platform, outcome_code, ok, client_timestamp
    ) VALUES (
      v_lic.id, v_lic.key_prefix, p_request_id, p_hwid_hash, p_installation_id, p_ip_address, p_app_version, p_platform, 'LICENSE_BLOCKED', false, p_client_timestamp
    );
    RETURN jsonb_build_object('ok', false, 'code', 'LICENSE_BLOCKED', 'reason', COALESCE(NULLIF(trim(v_lic.revoked_reason), ''), 'This license is currently blocked.'), 'rejected', true);
  END IF;

  v_creator_block := public.get_effective_block_status(v_lic.created_by);
  v_assignee_block := public.get_effective_block_status(v_lic.assigned_to);
  IF COALESCE((v_creator_block->>'blocked')::boolean, false) OR COALESCE((v_assignee_block->>'blocked')::boolean, false) THEN
    v_block_reason := COALESCE(v_assignee_block->>'reason', v_creator_block->>'reason', 'Issuer or branch account is blocked.');
    INSERT INTO private.verification_attempts (
      license_id, key_prefix, request_id, hwid_hash, installation_id, ip_address, app_version, platform, outcome_code, ok, client_timestamp
    ) VALUES (
      v_lic.id, v_lic.key_prefix, p_request_id, p_hwid_hash, p_installation_id, p_ip_address, p_app_version, p_platform, 'LICENSE_BLOCKED', false, p_client_timestamp
    );
    RETURN jsonb_build_object('ok', false, 'code', 'LICENSE_BLOCKED', 'reason', 'Blocked: ' || v_block_reason, 'rejected', true);
  END IF;

  IF v_lic.status = 'draft'::public.license_status THEN
    INSERT INTO private.verification_attempts (
      license_id, key_prefix, request_id, hwid_hash, installation_id, ip_address, app_version, platform, outcome_code, ok, client_timestamp
    ) VALUES (
      v_lic.id, v_lic.key_prefix, p_request_id, p_hwid_hash, p_installation_id, p_ip_address, p_app_version, p_platform, 'LICENSE_NOT_PUBLISHED', false, p_client_timestamp
    );
    RETURN jsonb_build_object('ok', false, 'code', 'LICENSE_NOT_PUBLISHED', 'reason', 'This license key has not been published yet.', 'rejected', true);
  END IF;

  IF v_lic.status = 'expired'::public.license_status OR (v_lic.expires_at IS NOT NULL AND v_lic.expires_at <= v_now) THEN
    IF v_lic.status <> 'expired'::public.license_status THEN
      UPDATE public.license_keys SET status = 'expired'::public.license_status WHERE id = v_lic.id;
      INSERT INTO public.key_logs (license_id, actor_id, event_type, ip_address, device_name, details)
      VALUES (v_lic.id, NULL, 'KEY_EXPIRED'::public.key_log_event, p_ip_address, p_device_name, jsonb_build_object('expires_at', v_lic.expires_at));
    END IF;
    INSERT INTO private.verification_attempts (
      license_id, key_prefix, request_id, hwid_hash, installation_id, ip_address, app_version, platform, outcome_code, ok, client_timestamp
    ) VALUES (
      v_lic.id, v_lic.key_prefix, p_request_id, p_hwid_hash, p_installation_id, p_ip_address, p_app_version, p_platform, 'LICENSE_EXPIRED', false, p_client_timestamp
    );
    RETURN jsonb_build_object('ok', false, 'code', 'LICENSE_EXPIRED', 'reason', 'This license has expired.', 'rejected', true);
  END IF;

  IF v_lic.hwid_hash IS NULL THEN
    IF p_mode <> 'activate' THEN
      INSERT INTO private.verification_attempts (
        license_id, key_prefix, request_id, hwid_hash, installation_id, ip_address, app_version, platform, outcome_code, ok, client_timestamp
      ) VALUES (
        v_lic.id, v_lic.key_prefix, p_request_id, p_hwid_hash, p_installation_id, p_ip_address, p_app_version, p_platform, 'LICENSE_NOT_ACTIVATED', false, p_client_timestamp
      );
      RETURN jsonb_build_object('ok', false, 'code', 'LICENSE_NOT_ACTIVATED', 'reason', 'This license must be activated before use.', 'rejected', true);
    END IF;

    v_expires_at := COALESCE(v_lic.expires_at, v_now + make_interval(days => v_lic.duration_days));
    UPDATE public.license_keys
    SET status = 'active'::public.license_status,
        activated_at = COALESCE(activated_at, v_now),
        expires_at = v_expires_at,
        hwid_hash = p_hwid_hash,
        device_name = NULLIF(trim(COALESCE(p_device_name, '')), ''),
        activation_count = activation_count + 1,
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('last_verified_at', v_now, 'last_app_version', p_app_version, 'last_platform', p_platform)
    WHERE id = v_lic.id;

    v_event := 'KEY_ACTIVATED'::public.key_log_event;
  ELSE
    IF v_lic.hwid_hash = p_hwid_hash THEN
      v_migrated := false;
    ELSIF p_legacy_hwid_hash IS NOT NULL AND v_lic.hwid_hash = p_legacy_hwid_hash THEN
      v_migrated := true;
    ELSE
      INSERT INTO public.key_logs (license_id, actor_id, event_type, ip_address, device_name, details)
      VALUES (
        v_lic.id, NULL, 'HWID_MISMATCH'::public.key_log_event, p_ip_address, p_device_name,
        jsonb_build_object('expected_device', v_lic.device_name, 'attempted_device', p_device_name)
      );
      INSERT INTO private.security_events (event_type, severity, license_id, request_id, ip_address, details)
      VALUES ('HWID_MISMATCH', 'warn', v_lic.id, p_request_id, p_ip_address, jsonb_build_object('device_name', p_device_name));
      INSERT INTO private.verification_attempts (
        license_id, key_prefix, request_id, hwid_hash, installation_id, ip_address, app_version, platform, outcome_code, ok, client_timestamp
      ) VALUES (
        v_lic.id, v_lic.key_prefix, p_request_id, p_hwid_hash, p_installation_id, p_ip_address, p_app_version, p_platform, 'DEVICE_MISMATCH', false, p_client_timestamp
      );
      RETURN jsonb_build_object('ok', false, 'code', 'DEVICE_MISMATCH', 'reason', 'This license is already bound to a different device.', 'rejected', true);
    END IF;

    v_expires_at := COALESCE(v_lic.expires_at, v_now + make_interval(days => v_lic.duration_days));
    UPDATE public.license_keys
    SET status = 'active'::public.license_status,
        activated_at = COALESCE(activated_at, v_now),
        expires_at = v_expires_at,
        hwid_hash = CASE WHEN v_migrated THEN p_hwid_hash ELSE hwid_hash END,
        device_name = COALESCE(NULLIF(trim(COALESCE(p_device_name, '')), ''), device_name),
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
          'last_verified_at', v_now,
          'last_app_version', p_app_version,
          'last_platform', p_platform,
          'legacy_hwid_migrated', CASE WHEN v_migrated THEN true ELSE COALESCE((metadata->>'legacy_hwid_migrated')::boolean, false) END
        )
    WHERE id = v_lic.id;

    IF v_migrated THEN
      UPDATE private.license_secrets SET legacy_migrated = true WHERE license_id = v_lic.id;
    END IF;

    v_event := CASE WHEN v_lic.status = 'published'::public.license_status THEN 'KEY_ACTIVATED'::public.key_log_event ELSE 'KEY_VERIFIED'::public.key_log_event END;
  END IF;

  INSERT INTO public.key_logs (license_id, actor_id, event_type, ip_address, device_name, details)
  VALUES (
    v_lic.id, NULL, v_event, p_ip_address, p_device_name,
    jsonb_build_object('mode', p_mode, 'app_version', p_app_version, 'legacy_migrated', v_migrated)
  );

  INSERT INTO private.verification_attempts (
    license_id, key_prefix, request_id, hwid_hash, installation_id, ip_address, app_version, platform, outcome_code, ok, client_timestamp
  ) VALUES (
    v_lic.id, v_lic.key_prefix, p_request_id, p_hwid_hash, p_installation_id, p_ip_address, p_app_version, p_platform, 'LICENSE_VALID', true, p_client_timestamp
  );

  v_left_days := GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_expires_at - v_now)) / 86400.0))::integer;

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'LICENSE_VALID',
    'status', 'ACTIVE',
    'license_id', v_lic.id,
    'key_prefix', v_lic.key_prefix,
    'leftDays', v_left_days,
    'expiresAt', v_expires_at,
    'serverTime', v_now,
    'offlineGraceHours', GREATEST(0, v_offline_grace_hours),
    'News', v_desktop_news,
    'supportTelegram', v_tg_url,
    'supportWhatsapp', v_wa_url
  );
END;
$$;

REVOKE ALL ON FUNCTION public.service_process_license_check(
  text, text, text, text, text, text, text, text, text, text, timestamptz
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_process_license_check(
  text, text, text, text, text, text, text, text, text, text, timestamptz
) TO service_role;

-- Update branch & owner analytics to surface blocked_reason, cascade_blocked_by, and key names/full keys
CREATE OR REPLACE FUNCTION public.get_branch_analytics(p_branch_root_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_root uuid := COALESCE(p_branch_root_id, v_actor_id);
  v_branch_users uuid[];
  v_result jsonb;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF NOT public.can_access_user(v_root) THEN
    RAISE EXCEPTION 'FORBIDDEN: Branch is outside your scope';
  END IF;

  WITH RECURSIVE branch AS (
    SELECT id, ARRAY[id] AS path FROM public.profiles WHERE id = v_root
    UNION ALL
    SELECT p.id, b.path || p.id
    FROM public.profiles p
    JOIN branch b ON p.parent_id = b.id
    WHERE NOT (p.id = ANY(b.path))
      AND array_length(b.path, 1) < 10
  )
  SELECT array_agg(id) INTO v_branch_users FROM branch;

  SELECT jsonb_build_object(
    'root_id', v_root,
    'users', jsonb_build_object(
      'total', (SELECT count(*) FROM public.profiles WHERE id = ANY(v_branch_users)),
      'active', (SELECT count(*) FROM public.profiles WHERE id = ANY(v_branch_users) AND is_active = true),
      'admin', (SELECT count(*) FROM public.profiles WHERE id = ANY(v_branch_users) AND role = 'admin'),
      'master', (SELECT count(*) FROM public.profiles WHERE id = ANY(v_branch_users) AND role = 'master'),
      'super_seller', (SELECT count(*) FROM public.profiles WHERE id = ANY(v_branch_users) AND role = 'super_seller'),
      'seller', (SELECT count(*) FROM public.profiles WHERE id = ANY(v_branch_users) AND role = 'seller')
    ),
    'quota', (
      SELECT jsonb_build_object(
        'quota_limit', COALESCE(qa.quota_limit, 0),
        'consumed', COALESCE(qa.consumed, 0),
        'child_allocated', COALESCE((
          SELECT SUM(cqa.quota_limit)::integer
          FROM public.profiles cp
          JOIN public.quota_accounts cqa ON cqa.user_id = cp.id
          WHERE cp.parent_id = v_root
        ), 0),
        'available', public.get_available_quota(v_root)
      )
      FROM public.quota_accounts qa
      WHERE qa.user_id = v_root
    ),
    'licenses', (
      SELECT jsonb_build_object(
        'total', count(*),
        'draft', count(*) FILTER (WHERE status = 'draft'),
        'published', count(*) FILTER (WHERE status = 'published'),
        'active', count(*) FILTER (WHERE status = 'active'),
        'expired', count(*) FILTER (WHERE status = 'expired'),
        'revoked', count(*) FILTER (WHERE status = 'revoked'),
        'blocked', count(*) FILTER (WHERE status = 'blocked'),
        'total_activations', COALESCE(SUM(activation_count), 0)
      )
      FROM public.license_keys
      WHERE created_by = ANY(v_branch_users) OR assigned_to = ANY(v_branch_users)
    ),
    'verification_failures', (
      SELECT count(*)
      FROM public.key_logs kl
      JOIN public.license_keys lk ON lk.id = kl.license_id
      WHERE (lk.created_by = ANY(v_branch_users) OR lk.assigned_to = ANY(v_branch_users))
        AND kl.event_type IN ('HWID_MISMATCH', 'KEY_EXPIRED', 'KEY_REVOKED', 'KEY_BLOCKED')
    ),
    'member_breakdown', COALESCE((
      SELECT jsonb_agg(row_to_json(m) ORDER BY m.role_order, m.created_at)
      FROM (
        SELECT
          p.id,
          p.email,
          p.full_name,
          p.role,
          CASE p.role
            WHEN 'owner' THEN 1
            WHEN 'admin' THEN 2
            WHEN 'master' THEN 3
            WHEN 'super_seller' THEN 4
            WHEN 'seller' THEN 5
          END AS role_order,
          p.parent_id,
          p.is_active,
          p.blocked_reason,
          p.cascade_blocked_by,
          p.created_at,
          COALESCE(qa.quota_limit, 0) AS quota_limit,
          COALESCE(qa.consumed, 0) AS consumed,
          public.get_available_quota(p.id) AS available_quota,
          (SELECT count(*) FROM public.license_keys lk WHERE lk.created_by = p.id) AS keys_generated,
          (SELECT count(*) FROM public.license_keys lk WHERE lk.assigned_to = p.id) AS keys_assigned,
          (SELECT count(*) FROM public.license_keys lk WHERE (lk.created_by = p.id OR lk.assigned_to = p.id) AND lk.status = 'active') AS active_keys
        FROM public.profiles p
        LEFT JOIN public.quota_accounts qa ON qa.user_id = p.id
        WHERE p.id = ANY(v_branch_users)
      ) m
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_owner_analytics()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_result jsonb;
BEGIN
  IF v_actor_id IS NULL OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Owner role required';
  END IF;

  SELECT jsonb_build_object(
    'users', (
      SELECT jsonb_build_object(
        'total', count(*),
        'active', count(*) FILTER (WHERE is_active = true),
        'owner', count(*) FILTER (WHERE role = 'owner'),
        'admin', count(*) FILTER (WHERE role = 'admin'),
        'master', count(*) FILTER (WHERE role = 'master'),
        'super_seller', count(*) FILTER (WHERE role = 'super_seller'),
        'seller', count(*) FILTER (WHERE role = 'seller')
      )
      FROM public.profiles
    ),
    'licenses', (
      SELECT jsonb_build_object(
        'total', count(*),
        'draft', count(*) FILTER (WHERE status = 'draft'),
        'published', count(*) FILTER (WHERE status = 'published'),
        'active', count(*) FILTER (WHERE status = 'active'),
        'expired', count(*) FILTER (WHERE status = 'expired'),
        'revoked', count(*) FILTER (WHERE status = 'revoked'),
        'blocked', count(*) FILTER (WHERE status = 'blocked'),
        'total_activations', COALESCE(SUM(activation_count), 0)
      )
      FROM public.license_keys
    ),
    'verification_failures', (
      SELECT count(*) FROM private.verification_attempts WHERE ok = false
    ),
    'verification_successes', (
      SELECT count(*) FROM private.verification_attempts WHERE ok = true
    ),
    'breakdown_by_role', COALESCE((
      SELECT jsonb_agg(row_to_json(r))
      FROM (
        SELECT
          p.role,
          count(lk.id) AS keys_generated,
          count(lk.id) FILTER (WHERE lk.status = 'active') AS active_keys,
          count(lk.id) FILTER (WHERE lk.status = 'published') AS published_keys,
          count(lk.id) FILTER (WHERE lk.status = 'draft') AS draft_keys
        FROM public.profiles p
        LEFT JOIN public.license_keys lk ON lk.created_by = p.id
        GROUP BY p.role
      ) r
    ), '[]'::jsonb),
    'breakdown_by_user', COALESCE((
      SELECT jsonb_agg(row_to_json(u) ORDER BY u.role_order, u.created_at)
      FROM (
        SELECT
          p.id,
          p.email,
          p.full_name,
          p.role,
          CASE p.role
            WHEN 'owner' THEN 1
            WHEN 'admin' THEN 2
            WHEN 'master' THEN 3
            WHEN 'super_seller' THEN 4
            WHEN 'seller' THEN 5
          END AS role_order,
          p.parent_id,
          p.is_active,
          p.blocked_reason,
          p.cascade_blocked_by,
          p.created_at,
          COALESCE(qa.quota_limit, 0) AS quota_limit,
          COALESCE(qa.consumed, 0) AS consumed,
          public.get_available_quota(p.id) AS available_quota,
          (SELECT count(*) FROM public.license_keys lk WHERE lk.created_by = p.id) AS keys_generated,
          (SELECT count(*) FROM public.license_keys lk WHERE lk.assigned_to = p.id) AS keys_assigned,
          (SELECT count(*) FROM public.license_keys lk WHERE lk.created_by = p.id AND lk.status = 'active') AS active_keys
        FROM public.profiles p
        LEFT JOIN public.quota_accounts qa ON qa.user_id = p.id
      ) u
    ), '[]'::jsonb),
    'recent_activity', COALESCE((
      SELECT jsonb_agg(row_to_json(a))
      FROM (
        SELECT kl.id, kl.license_id, COALESCE(lk.full_key, lk.key_prefix) AS key_prefix, lk.key_name, kl.actor_id, pr.email AS actor_email, kl.event_type, kl.device_name, kl.details, kl.created_at
        FROM public.key_logs kl
        LEFT JOIN public.license_keys lk ON lk.id = kl.license_id
        LEFT JOIN public.profiles pr ON pr.id = kl.actor_id
        ORDER BY kl.created_at DESC
        LIMIT 30
      ) a
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.check_license_key_available(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.generate_license_key(integer, uuid, boolean, integer, jsonb, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.owner_unblock_license_key(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.owner_adjust_license_duration(uuid, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.owner_delete_license_key(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.generate_demo_keys_batch(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_user_payment_rate(uuid, numeric, text, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_portal_support_links() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.check_license_key_available(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_license_key(integer, uuid, boolean, integer, jsonb, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_unblock_license_key(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_adjust_license_duration(uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_delete_license_key(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_demo_keys_batch(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_user_payment_rate(uuid, numeric, text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_portal_support_links() TO anon, authenticated;
