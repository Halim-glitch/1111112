-- ============================================================================
-- HUMERA / SPEED PRO — Strict 30-Day (1 Month) Key Duration & Immediate Timer
-- 1. Non-owner roles (Admin, Master, Super Seller, Seller):
--    - Cannot generate keys shorter than 30 days (blocks 1d/7d/15d bypasses)
--    - Locked to 30 days unless Owner explicitly enables allow_extended_duration
--    - Key validity countdown ALWAYS starts immediately at exact generation timestamp
-- 2. Owner keeps full override capability (1-3650 days), defaulting p_starts_on_activation = false
-- ============================================================================

CREATE OR REPLACE FUNCTION public.generate_license_key(
  p_duration_days integer,
  p_assigned_to uuid DEFAULT NULL,
  p_starts_on_activation boolean DEFAULT false,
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
  v_now timestamptz := now();
  v_allow_extended boolean := false;
  v_max_days integer := 30;
  v_starts_on_activation boolean := COALESCE(p_starts_on_activation, false);
  v_assignee uuid;
  v_assignee_active boolean;
  v_assignee_block jsonb;
  v_qa public.quota_accounts%ROWTYPE;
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

  SELECT COALESCE((SELECT (value)::boolean FROM public.system_settings WHERE key = 'allow_extended_duration'), false)
  INTO v_allow_extended;
  SELECT COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'max_downline_duration_days'), 30)
  INTO v_max_days;

  IF v_allow_extended THEN
    v_max_days := LEAST(3650, GREATEST(30, v_max_days));
  ELSE
    v_max_days := 30;
  END IF;

  IF p_duration_days IS NULL OR p_duration_days <= 0 OR p_duration_days > 3650 THEN
    RAISE EXCEPTION 'INVALID_DURATION: Duration must be between 1 and 3650 days';
  END IF;

  IF v_role <> 'owner'::public.app_role THEN
    IF NOT v_allow_extended AND p_duration_days <> 30 THEN
      RAISE EXCEPTION 'INVALID_DURATION: Standard key duration is strictly locked to 30 days (1 Month). Only Owner can change duration rules.';
    END IF;
    IF p_duration_days < 30 OR p_duration_days > v_max_days THEN
      RAISE EXCEPTION 'INVALID_DURATION: Allowed duration for your role is 30 to % days.', v_max_days;
    END IF;
    -- Enforce immediate countdown at generation timestamp for all non-owner roles
    v_starts_on_activation := false;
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
  v_assignee_block := public.get_effective_block_status(v_assignee);
  IF NOT COALESCE(v_assignee_active, false) OR COALESCE((v_assignee_block->>'blocked')::boolean, false) THEN
    RAISE EXCEPTION 'FORBIDDEN: Assignee account is disabled';
  END IF;

  SELECT * INTO v_qa FROM public.quota_accounts WHERE user_id = v_actor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'QUOTA_MISSING: Quota account not found';
  END IF;

  v_available := v_qa.quota_limit - v_qa.consumed;
  IF v_available < 1 THEN
    RAISE EXCEPTION 'INSUFFICIENT_QUOTA: No available balance remaining to generate license key';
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

  IF NOT v_starts_on_activation THEN
    v_expires_at := v_now + make_interval(days => p_duration_days);
  END IF;

  UPDATE public.quota_accounts
  SET consumed = consumed + 1
  WHERE user_id = v_actor_id;

  INSERT INTO public.license_keys (
    key_prefix, full_key, key_name, created_by, assigned_to,
    status, duration_days, starts_on_activation, expires_at, max_devices, metadata
  )
  VALUES (
    v_key_prefix, v_key, v_clean_name, v_actor_id, v_assignee,
    'draft'::public.license_status, p_duration_days, v_starts_on_activation, v_expires_at,
    COALESCE(p_max_devices, 1), v_meta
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
      'starts_on_activation', v_starts_on_activation,
      'expires_at', v_expires_at,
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
    'starts_on_activation', v_starts_on_activation,
    'expires_at', v_expires_at,
    'assigned_to', v_assignee,
    'remaining_quota', v_available - 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.generate_license_key(integer, uuid, boolean, integer, jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_license_key(integer, uuid, boolean, integer, jsonb, text, text) TO authenticated, service_role;
