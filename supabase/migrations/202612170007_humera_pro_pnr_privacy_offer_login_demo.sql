-- 1. System settings for Buy-N-Get-M Offer & Login Page Demo Key Create toggle
INSERT INTO public.system_settings (key, value, description)
VALUES
  ('promo_offer_enabled', 'false'::jsonb, 'Enable or disable the Buy N Keys Get M Free promotional offer banner'),
  ('promo_offer_buy_count', '10'::jsonb, 'Number of keys to buy to qualify for free bonus keys'),
  ('promo_offer_free_count', '2'::jsonb, 'Number of free bonus keys granted when buying N keys'),
  ('login_demo_create_enabled', 'true'::jsonb, 'Enable or disable public Demo Key Create button on Login page')
ON CONFLICT (key) DO NOTHING;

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
  v_bool boolean;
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
    'allow_extended_duration',
    'demo_keys_enabled',
    'demo_key_duration_days',
    'support_telegram_url',
    'support_whatsapp_url',
    'download_setup_url',
    'update_setup_url',
    'promo_offer_enabled',
    'promo_offer_buy_count',
    'promo_offer_free_count',
    'login_demo_create_enabled'
  ) THEN
    RAISE EXCEPTION 'INVALID_SETTING: Unknown setting key %', p_key;
  END IF;

  IF p_key = 'license_format' THEN
    v_fmt := p_value #>> '{}';
    IF length(regexp_replace(COALESCE(v_fmt, ''), '[^X]', '', 'g')) < 32 THEN
      RAISE EXCEPTION 'INVALID_FORMAT: license_format must contain at least 32 X placeholders';
    END IF;
  ELSIF p_key = 'max_downline_duration_days' THEN
    v_num := (p_value #>> '{}')::integer;
    IF v_num < 1 OR v_num > 3650 THEN
      RAISE EXCEPTION 'INVALID_SETTING: Duration must be between 1 and 3650 days';
    END IF;
  ELSIF p_key = 'demo_key_duration_days' THEN
    v_num := (p_value #>> '{}')::integer;
    IF v_num < 1 OR v_num > 30 THEN
      RAISE EXCEPTION 'INVALID_SETTING: Demo duration must be between 1 and 30 days';
    END IF;
  ELSIF p_key IN ('promo_offer_buy_count', 'promo_offer_free_count') THEN
    v_num := (p_value #>> '{}')::integer;
    IF v_num < 1 OR v_num > 10000 THEN
      RAISE EXCEPTION 'INVALID_SETTING: Offer count must be between 1 and 10000';
    END IF;
  ELSIF p_key IN ('allow_extended_duration', 'demo_keys_enabled', 'allow_seller_device_reset', 'promo_offer_enabled', 'login_demo_create_enabled') THEN
    v_bool := (p_value #>> '{}')::boolean;
    p_value := to_jsonb(v_bool);
  ELSIF p_key = 'offline_grace_hours' THEN
    v_num := (p_value #>> '{}')::integer;
    IF v_num < 0 OR v_num > 720 THEN
      RAISE EXCEPTION 'INVALID_SETTING: Offline grace hours must be between 0 and 720';
    END IF;
  ELSIF p_key IN ('support_telegram_url', 'support_whatsapp_url', 'download_setup_url', 'update_setup_url') THEN
    v_url := trim(COALESCE(p_value #>> '{}', ''));
    IF v_url <> '' AND v_url !~* '^https?://' THEN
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

-- Public login config RPC (returns only safe boolean & demo duration for Login page)
CREATE OR REPLACE FUNCTION public.get_login_public_config()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'login_demo_create_enabled', COALESCE((SELECT (value #>> '{}')::boolean FROM public.system_settings WHERE key = 'login_demo_create_enabled'), true),
    'demo_key_duration_days', GREATEST(1, LEAST(30, COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'demo_key_duration_days'), 2)))
  );
$$;

REVOKE ALL ON FUNCTION public.get_login_public_config() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_login_public_config() TO anon, authenticated;

-- 2. Private rate-limit log table for anonymous Login-page Demo Key generation
CREATE TABLE IF NOT EXISTS private.login_demo_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ip_address text NOT NULL,
  key_prefix text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS login_demo_requests_ip_idx
  ON private.login_demo_requests(ip_address, created_at DESC);

-- 3. PNR Privacy & Capture Retrieval RPCs (Owner + Admin see full PNR details; Master/SuperSeller/Seller see photos & non-PNR attribution only)
DROP POLICY IF EXISTS image_captures_select_branch ON public.image_captures;
DROP POLICY IF EXISTS image_captures_select_policy ON public.image_captures;
DROP POLICY IF EXISTS image_captures_select_owner_admin ON public.image_captures;
CREATE POLICY image_captures_select_owner_admin
  ON public.image_captures
  FOR SELECT
  TO authenticated
  USING (
    public.current_user_is_active()
    AND public.current_user_role() IN ('owner'::public.app_role, 'admin'::public.app_role)
    AND public.can_access_license(license_id)
  );

CREATE OR REPLACE FUNCTION public._scrub_capture_notes_for_non_admin(p_notes text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_obj jsonb;
BEGIN
  IF p_notes IS NULL OR length(trim(p_notes)) = 0 THEN
    RETURN NULL;
  END IF;
  BEGIN
    v_obj := p_notes::jsonb;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
  IF jsonb_typeof(v_obj) <> 'object' THEN
    RETURN NULL;
  END IF;
  -- Remove all sensitive PNR fields while preserving non-sensitive hierarchy & device attribution
  v_obj := v_obj - ARRAY['pnr', 'ticketName', 'trainNo', 'from', 'to', 'fare', 'userId'];
  RETURN v_obj::text;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_booking_success_captures()
RETURNS SETOF public.image_captures
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_can_see_pnr boolean := (v_role IN ('owner'::public.app_role, 'admin'::public.app_role));
  v_rec public.image_captures%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;

  FOR v_rec IN
    SELECT ic.*
    FROM public.image_captures ic
    WHERE ic.capture_type = 'booking_success'
      AND public.can_access_license(ic.license_id)
    ORDER BY ic.created_at DESC
    LIMIT 200
  LOOP
    IF NOT v_can_see_pnr THEN
      v_rec.notes := public._scrub_capture_notes_for_non_admin(v_rec.notes);
      v_rec.file_name := CASE
        WHEN v_rec.content_type = 'image/jpeg' THEN 'booking-capture.jpg'
        WHEN v_rec.content_type = 'image/webp' THEN 'booking-capture.webp'
        ELSE 'booking-capture.png'
      END;
      v_rec.storage_path := '';
    END IF;
    RETURN NEXT v_rec;
  END LOOP;
  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.get_booking_success_captures() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_booking_success_captures() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_license_evidence(p_license_id uuid)
RETURNS SETOF public.image_captures
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_can_see_pnr boolean := (v_role IN ('owner'::public.app_role, 'admin'::public.app_role));
  v_rec public.image_captures%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF p_license_id IS NULL OR NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;

  FOR v_rec IN
    SELECT ic.*
    FROM public.image_captures ic
    WHERE ic.license_id = p_license_id
    ORDER BY ic.created_at DESC
  LOOP
    IF NOT v_can_see_pnr THEN
      v_rec.notes := public._scrub_capture_notes_for_non_admin(v_rec.notes);
      v_rec.file_name := CASE
        WHEN v_rec.content_type = 'image/jpeg' THEN 'evidence-capture.jpg'
        WHEN v_rec.content_type = 'image/webp' THEN 'evidence-capture.webp'
        WHEN v_rec.content_type = 'application/pdf' THEN 'evidence-document.pdf'
        ELSE 'evidence-capture.png'
      END;
      v_rec.storage_path := '';
    END IF;
    RETURN NEXT v_rec;
  END LOOP;
  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.get_license_evidence(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_license_evidence(uuid) TO authenticated;
