-- Fix promo_offer_* settings lookup (individual rows in system_settings), unique key_name, and sha256 license_secrets hash

CREATE OR REPLACE FUNCTION public.get_seller_bonus_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_quota public.quota_accounts%ROWTYPE;
  v_enabled boolean;
  v_buy_count integer;
  v_free_count integer;
  v_active_billable integer;
  v_sold_count integer;
  v_earned integer;
  v_claimed integer;
  v_claimable integer;
  v_next_rem integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR NOT v_profile.is_active THEN
    RAISE EXCEPTION 'Account is inactive or missing';
  END IF;

  IF v_profile.role <> 'seller' THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'enabled', false,
      'buy_count', 10,
      'free_count', 2,
      'sold_count', 0,
      'earned_free_total', 0,
      'claimed_free_total', 0,
      'claimable_free_keys', 0,
      'keys_to_next_bonus', 10
    );
  END IF;

  SELECT COALESCE((SELECT (value)::boolean FROM public.system_settings WHERE key = 'promo_offer_enabled'), false) INTO v_enabled;
  SELECT GREATEST(1, COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'promo_offer_buy_count'), 10)) INTO v_buy_count;
  SELECT GREATEST(0, COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'promo_offer_free_count'), 2)) INTO v_free_count;

  SELECT * INTO v_quota FROM public.quota_accounts WHERE user_id = v_uid;

  SELECT COUNT(*)::integer INTO v_active_billable
  FROM public.license_keys
  WHERE created_by = v_uid
    AND COALESCE(is_demo, false) = false
    AND COALESCE((metadata->>'is_bonus_free')::boolean, false) = false;

  v_sold_count := COALESCE(v_active_billable, 0) + COALESCE(v_quota.deleted_billable_keys, 0);
  v_earned := CASE WHEN v_enabled AND v_free_count > 0 THEN (v_sold_count / v_buy_count) * v_free_count ELSE 0 END;
  v_claimed := COALESCE(v_quota.bonus_keys_claimed, 0);
  v_claimable := GREATEST(0, v_earned - v_claimed);
  v_next_rem := v_buy_count - (v_sold_count % v_buy_count);

  RETURN jsonb_build_object(
    'eligible', true,
    'enabled', v_enabled,
    'buy_count', v_buy_count,
    'free_count', v_free_count,
    'sold_count', v_sold_count,
    'earned_free_total', v_earned,
    'claimed_free_total', v_claimed,
    'claimable_free_keys', v_claimable,
    'keys_to_next_bonus', v_next_rem
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_seller_bonus_keys()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_quota public.quota_accounts%ROWTYPE;
  v_enabled boolean;
  v_buy_count integer;
  v_free_count integer;
  v_active_billable integer;
  v_sold_count integer;
  v_earned integer;
  v_claimable integer;
  v_i integer;
  v_raw_hex text;
  v_key text;
  v_secret_hash text;
  v_now timestamptz := now();
  v_expires_at timestamptz := v_now + interval '30 days';
  v_new_id uuid;
  v_created jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR NOT v_profile.is_active THEN
    RAISE EXCEPTION 'Account is inactive or missing';
  END IF;
  IF v_profile.role <> 'seller' THEN
    RAISE EXCEPTION 'Only Seller accounts can claim the Seller Bonus offer';
  END IF;

  SELECT COALESCE((SELECT (value)::boolean FROM public.system_settings WHERE key = 'promo_offer_enabled'), false) INTO v_enabled;
  SELECT GREATEST(1, COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'promo_offer_buy_count'), 10)) INTO v_buy_count;
  SELECT GREATEST(0, COALESCE((SELECT (value #>> '{}')::integer FROM public.system_settings WHERE key = 'promo_offer_free_count'), 2)) INTO v_free_count;

  IF NOT v_enabled OR v_free_count <= 0 THEN
    RAISE EXCEPTION 'Seller bonus offer is currently disabled by Owner';
  END IF;

  SELECT * INTO v_quota FROM public.quota_accounts WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quota account not found';
  END IF;

  SELECT COUNT(*)::integer INTO v_active_billable
  FROM public.license_keys
  WHERE created_by = v_uid
    AND COALESCE(is_demo, false) = false
    AND COALESCE((metadata->>'is_bonus_free')::boolean, false) = false;

  v_sold_count := COALESCE(v_active_billable, 0) + COALESCE(v_quota.deleted_billable_keys, 0);
  v_earned := (v_sold_count / v_buy_count) * v_free_count;
  v_claimable := GREATEST(0, v_earned - COALESCE(v_quota.bonus_keys_claimed, 0));

  IF v_claimable <= 0 THEN
    RAISE EXCEPTION 'No claimable free bonus keys available yet';
  END IF;

  FOR v_i IN 1..v_claimable LOOP
    v_raw_hex := upper(encode(extensions.gen_random_bytes(4), 'hex'));
    v_key := 'BONUS-' || v_raw_hex;
    WHILE EXISTS (SELECT 1 FROM public.license_keys WHERE upper(full_key) = v_key OR upper(key_prefix) = v_key) LOOP
      v_raw_hex := upper(encode(extensions.gen_random_bytes(4), 'hex'));
      v_key := 'BONUS-' || v_raw_hex;
    END LOOP;

    v_secret_hash := encode(extensions.digest(convert_to(upper(v_key), 'utf8'), 'sha256'), 'hex');

    INSERT INTO public.license_keys (
      key_prefix, full_key, key_name, created_by, assigned_to, status,
      duration_days, starts_on_activation, published_at, expires_at,
      max_devices, is_demo, metadata
    )
    VALUES (
      v_key, v_key, 'Seller Bonus ' || v_key, v_uid, v_uid, 'published'::public.license_status,
      30, false, v_now, v_expires_at,
      1, false, jsonb_build_object('is_bonus_free', true, 'buy_count', v_buy_count, 'free_count', v_free_count)
    )
    RETURNING id INTO v_new_id;

    INSERT INTO private.license_secrets (license_id, key_hash, format_template)
    VALUES (v_new_id, v_secret_hash, v_key);

    INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
    VALUES (
      v_new_id,
      v_uid,
      'KEY_GENERATED'::public.key_log_event,
      jsonb_build_object('bonus_free_key', true, 'sold_count', v_sold_count, 'buy_count', v_buy_count, 'free_count', v_free_count)
    );

    v_created := v_created || jsonb_build_array(jsonb_build_object(
      'id', v_new_id,
      'full_key', v_key,
      'expires_at', v_expires_at
    ));
  END LOOP;

  UPDATE public.quota_accounts
  SET bonus_keys_claimed = bonus_keys_claimed + v_claimable,
      updated_at = v_now
  WHERE user_id = v_uid;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_uid,
    'SELLER_BONUS_KEYS_CLAIMED',
    'quota_accounts',
    v_uid,
    jsonb_build_object('claimed_count', v_claimable, 'sold_count', v_sold_count, 'total_bonus_claimed', v_quota.bonus_keys_claimed + v_claimable)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'claimed_count', v_claimable,
    'keys', v_created
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_seller_bonus_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_seller_bonus_keys() TO authenticated;
