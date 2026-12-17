-- 1. Allow URL-only release publishing without requiring manual SHA-256
CREATE OR REPLACE FUNCTION public.publish_app_release(
  p_version text,
  p_release_channel text,
  p_download_url text,
  p_file_name text,
  p_file_size bigint DEFAULT NULL,
  p_sha256 text DEFAULT '',
  p_release_notes text DEFAULT '',
  p_is_latest boolean DEFAULT true,
  p_is_mandatory boolean DEFAULT false,
  p_is_published boolean DEFAULT true,
  p_min_supported_version text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_id uuid;
  v_channel text := COALESCE(NULLIF(trim(p_release_channel), ''), 'stable');
  v_sha text := lower(trim(COALESCE(p_sha256, '')));
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Owner role required';
  END IF;
  IF trim(COALESCE(p_version, '')) = '' OR trim(COALESCE(p_download_url, '')) = '' OR trim(COALESCE(p_file_name, '')) = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: version, download_url, and file_name are required';
  END IF;
  IF trim(p_download_url) !~* '^https://' THEN
    RAISE EXCEPTION 'INVALID_URL: Release download URL must use HTTPS';
  END IF;
  IF v_sha <> '' AND v_sha !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: SHA-256 must be 64 hex characters or left blank';
  END IF;

  IF COALESCE(p_is_latest, true) AND COALESCE(p_is_published, true) THEN
    UPDATE public.app_releases
    SET is_latest = false
    WHERE release_channel = v_channel
      AND is_latest = true;
  END IF;

  INSERT INTO public.app_releases (
    version, release_channel, download_url, file_name, file_size, sha256,
    release_notes, is_latest, is_mandatory, is_published, min_supported_version,
    published_by, published_at
  )
  VALUES (
    trim(p_version),
    v_channel,
    trim(p_download_url),
    trim(p_file_name),
    p_file_size,
    v_sha,
    COALESCE(p_release_notes, ''),
    COALESCE(p_is_latest, true),
    COALESCE(p_is_mandatory, false),
    COALESCE(p_is_published, true),
    NULLIF(trim(COALESCE(p_min_supported_version, '')), ''),
    v_actor_id,
    CASE WHEN COALESCE(p_is_published, true) THEN now() ELSE NULL END
  )
  ON CONFLICT (version, release_channel) DO UPDATE
  SET download_url = EXCLUDED.download_url,
      file_name = EXCLUDED.file_name,
      file_size = EXCLUDED.file_size,
      sha256 = EXCLUDED.sha256,
      release_notes = EXCLUDED.release_notes,
      is_latest = EXCLUDED.is_latest,
      is_mandatory = EXCLUDED.is_mandatory,
      is_published = EXCLUDED.is_published,
      min_supported_version = EXCLUDED.min_supported_version,
      published_by = v_actor_id,
      published_at = CASE WHEN EXCLUDED.is_published THEN COALESCE(app_releases.published_at, now()) ELSE NULL END
  RETURNING id INTO v_id;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'APP_RELEASE_PUBLISHED',
    'app_release',
    v_id::text,
    jsonb_build_object('version', trim(p_version), 'channel', v_channel, 'mandatory', p_is_mandatory, 'published', p_is_published)
  );

  RETURN jsonb_build_object('id', v_id, 'version', trim(p_version), 'channel', v_channel);
END;
$$;

-- 2. Seller-Only "Buy N Keys, Get M Free" Bonus Tracking & Transactional Claim RPC
ALTER TABLE public.quota_accounts
  ADD COLUMN IF NOT EXISTS bonus_keys_claimed integer NOT NULL DEFAULT 0 CHECK (bonus_keys_claimed >= 0);

CREATE OR REPLACE FUNCTION public.get_seller_bonus_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_enabled boolean := false;
  v_buy_count integer := 10;
  v_free_count integer := 2;
  v_sold_active integer := 0;
  v_sold_deleted integer := 0;
  v_sold_total integer := 0;
  v_claimed integer := 0;
  v_earned_total integer := 0;
  v_claimable integer := 0;
  v_next_in integer := 0;
BEGIN
  IF v_uid IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;

  IF v_role <> 'seller'::public.app_role THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'offer_enabled', false,
      'buy_count', 10,
      'free_count', 2,
      'sold_count', 0,
      'earned_free_total', 0,
      'claimed_free_total', 0,
      'claimable_free_keys', 0,
      'keys_to_next_bonus', 0
    );
  END IF;

  SELECT COALESCE((SELECT (value #>> '{}')::boolean FROM public.system_settings WHERE key = 'promo_offer_enabled'), false) INTO v_enabled;
  SELECT GREATEST(1, COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'promo_offer_buy_count'), 10)) INTO v_buy_count;
  SELECT GREATEST(1, COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'promo_offer_free_count'), 2)) INTO v_free_count;

  SELECT count(*)::integer
  INTO v_sold_active
  FROM public.license_keys
  WHERE created_by = v_uid
    AND COALESCE(is_demo, false) = false
    AND COALESCE(metadata->>'is_bonus_free', 'false') <> 'true';

  SELECT COALESCE(deleted_billable_keys, 0), COALESCE(bonus_keys_claimed, 0)
  INTO v_sold_deleted, v_claimed
  FROM public.quota_accounts
  WHERE user_id = v_uid;

  v_sold_total := COALESCE(v_sold_active, 0) + COALESCE(v_sold_deleted, 0);
  v_earned_total := (v_sold_total / v_buy_count) * v_free_count;
  v_claimable := GREATEST(0, v_earned_total - COALESCE(v_claimed, 0));
  v_next_in := v_buy_count - (v_sold_total % v_buy_count);

  RETURN jsonb_build_object(
    'eligible', true,
    'offer_enabled', v_enabled,
    'buy_count', v_buy_count,
    'free_count', v_free_count,
    'sold_count', v_sold_total,
    'earned_free_total', v_earned_total,
    'claimed_free_total', COALESCE(v_claimed, 0),
    'claimable_free_keys', v_claimable,
    'keys_to_next_bonus', v_next_in
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_seller_bonus_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_seller_bonus_status() TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_seller_bonus_keys()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_enabled boolean := false;
  v_buy_count integer := 10;
  v_free_count integer := 2;
  v_sold_active integer := 0;
  v_qa public.quota_accounts%ROWTYPE;
  v_sold_total integer := 0;
  v_earned_total integer := 0;
  v_claimable integer := 0;
  v_to_claim integer := 0;
  v_now timestamptz := now();
  v_expires_at timestamptz := v_now + interval '30 days';
  v_i integer;
  v_raw text;
  v_key text;
  v_hash text;
  v_lic_id uuid;
  v_keys jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_role <> 'seller'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Only Sellers are eligible for the Buy N Get M Free bonus scheme';
  END IF;

  SELECT COALESCE((SELECT (value #>> '{}')::boolean FROM public.system_settings WHERE key = 'promo_offer_enabled'), false) INTO v_enabled;
  IF NOT v_enabled THEN
    RAISE EXCEPTION 'OFFER_DISABLED: Promotional bonus offer is currently turned OFF by Owner';
  END IF;

  SELECT GREATEST(1, COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'promo_offer_buy_count'), 10)) INTO v_buy_count;
  SELECT GREATEST(1, COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'promo_offer_free_count'), 2)) INTO v_free_count;

  SELECT * INTO v_qa FROM public.quota_accounts WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'QUOTA_MISSING: Seller quota account not found';
  END IF;

  SELECT count(*)::integer
  INTO v_sold_active
  FROM public.license_keys
  WHERE created_by = v_uid
    AND COALESCE(is_demo, false) = false
    AND COALESCE(metadata->>'is_bonus_free', 'false') <> 'true';

  v_sold_total := COALESCE(v_sold_active, 0) + COALESCE(v_qa.deleted_billable_keys, 0);
  v_earned_total := (v_sold_total / v_buy_count) * v_free_count;
  v_claimable := GREATEST(0, v_earned_total - COALESCE(v_qa.bonus_keys_claimed, 0));

  IF v_claimable <= 0 THEN
    RAISE EXCEPTION 'BONUS_NOT_READY: Sell % more key(s) to unlock % free bonus keys',
      (v_buy_count - (v_sold_total % v_buy_count)), v_free_count;
  END IF;

  v_to_claim := LEAST(v_claimable, v_free_count);

  FOR v_i IN 1..v_to_claim LOOP
    v_raw := upper(encode(extensions.gen_random_bytes(5), 'hex'));
    v_key := 'BONUS-' || substr(v_raw, 1, 8);
    v_hash := encode(extensions.digest(convert_to(v_key, 'UTF8'), 'sha256'), 'hex');

    INSERT INTO public.license_keys (
      key_prefix, full_key, key_name, created_by, assigned_to, status,
      duration_days, starts_on_activation, published_at, expires_at,
      max_devices, is_demo, metadata
    )
    VALUES (
      v_key, v_key, 'Seller Bonus Free Key', v_uid, v_uid, 'published'::public.license_status,
      30, false, v_now, v_expires_at,
      1, false, jsonb_build_object('is_bonus_free', true, 'buy_count', v_buy_count, 'free_count', v_free_count)
    )
    RETURNING id INTO v_lic_id;

    INSERT INTO private.license_secrets (license_id, key_hash, format_template)
    VALUES (v_lic_id, v_hash, 'BONUS-XXXXXXXX');

    INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
    VALUES (
      v_lic_id, v_uid, 'KEY_GENERATED'::public.key_log_event,
      jsonb_build_object('is_bonus_free', true, 'duration_days', 30)
    );

    v_keys := v_keys || jsonb_build_array(jsonb_build_object('id', v_lic_id, 'full_key', v_key, 'expires_at', v_expires_at));
  END LOOP;

  UPDATE public.quota_accounts
  SET bonus_keys_claimed = bonus_keys_claimed + v_to_claim
  WHERE user_id = v_uid;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_uid,
    'SELLER_BONUS_CLAIMED',
    'quota_account',
    v_uid::text,
    jsonb_build_object('claimed_count', v_to_claim, 'sold_total', v_sold_total)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'claimed_count', v_to_claim,
    'remaining_claimable', GREATEST(0, v_claimable - v_to_claim),
    'keys', v_keys
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_seller_bonus_keys() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_seller_bonus_keys() TO authenticated;
