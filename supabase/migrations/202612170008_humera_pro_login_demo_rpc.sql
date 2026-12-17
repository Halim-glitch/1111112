CREATE OR REPLACE FUNCTION public.service_create_login_demo_key(
  p_ip_address text,
  p_key text,
  p_key_hash text,
  p_duration_days integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_enabled boolean := false;
  v_days integer := 2;
  v_owner_id uuid;
  v_ip text := COALESCE(NULLIF(trim(p_ip_address), ''), 'unknown');
  v_ip_count integer := 0;
  v_global_count integer := 0;
  v_lic_id uuid;
  v_now timestamptz := now();
  v_expires_at timestamptz;
BEGIN
  SELECT COALESCE((SELECT (value #>> '{}')::boolean FROM public.system_settings WHERE key = 'login_demo_create_enabled'), true)
  INTO v_enabled;

  IF NOT v_enabled THEN
    RAISE EXCEPTION 'LOGIN_DEMO_DISABLED: Login-page demo key creation is turned OFF by Owner';
  END IF;

  IF p_key IS NULL OR length(trim(p_key)) < 6 OR length(trim(p_key)) > 10 THEN
    RAISE EXCEPTION 'INVALID_KEY: Demo key must be 6-10 characters';
  END IF;

  IF p_key_hash IS NULL OR length(trim(p_key_hash)) <> 64 THEN
    RAISE EXCEPTION 'INVALID_HASH: Valid SHA-256 hash required';
  END IF;

  -- Rate limiting per IP (max 5 / hour) and globally (max 50 / hour)
  SELECT count(*)::integer INTO v_ip_count
  FROM private.login_demo_requests
  WHERE ip_address = v_ip
    AND created_at > (v_now - interval '1 hour');

  IF v_ip_count >= 5 THEN
    RAISE EXCEPTION 'RATE_LIMITED: Too many demo keys requested from this IP. Please try again later.';
  END IF;

  SELECT count(*)::integer INTO v_global_count
  FROM private.login_demo_requests
  WHERE created_at > (v_now - interval '1 hour');

  IF v_global_count >= 50 THEN
    RAISE EXCEPTION 'RATE_LIMITED: Global demo key limit reached for this hour. Please try again later.';
  END IF;

  SELECT COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'demo_key_duration_days'), 2)
  INTO v_days;
  IF p_duration_days IS NOT NULL AND p_duration_days >= 1 AND p_duration_days <= 30 THEN
    v_days := p_duration_days;
  END IF;
  v_days := GREATEST(1, LEAST(30, v_days));
  v_expires_at := v_now + make_interval(days => v_days);

  SELECT id INTO v_owner_id
  FROM public.profiles
  WHERE role = 'owner'::public.app_role AND is_active = true
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'OWNER_MISSING: Active Owner account not found';
  END IF;

  INSERT INTO public.license_keys (
    key_prefix,
    full_key,
    key_name,
    created_by,
    assigned_to,
    status,
    duration_days,
    starts_on_activation,
    published_at,
    expires_at,
    max_devices,
    is_demo,
    metadata
  )
  VALUES (
    upper(trim(p_key)),
    upper(trim(p_key)),
    'Login Demo ' || upper(trim(p_key)),
    v_owner_id,
    v_owner_id,
    'published'::public.license_status,
    v_days,
    false,
    v_now,
    v_expires_at,
    1,
    true,
    jsonb_build_object('source', 'login_page_demo', 'ip', v_ip)
  )
  RETURNING id INTO v_lic_id;

  INSERT INTO private.license_secrets (license_id, key_hash, format_template)
  VALUES (v_lic_id, p_key_hash, 'RANDOM-8');

  INSERT INTO private.login_demo_requests (ip_address, key_prefix)
  VALUES (v_ip, upper(trim(p_key)));

  INSERT INTO public.key_logs (license_id, actor_id, event_type, ip_address, details)
  VALUES (
    v_lic_id,
    v_owner_id,
    'KEY_GENERATED'::public.key_log_event,
    v_ip,
    jsonb_build_object('source', 'login_page_demo', 'duration_days', v_days, 'is_demo', true)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_lic_id,
    'key', upper(trim(p_key)),
    'duration_days', v_days,
    'expires_at', v_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.service_create_login_demo_key(text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_create_login_demo_key(text, text, text, integer) TO service_role;
