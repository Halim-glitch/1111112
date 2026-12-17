-- ============================================================================
-- HUMERA PRO — Hierarchy Wallet Transfers & Role-Scoped Key/Bulk Controls
-- 1. Key blocking authority (blocked_by_user_id, blocked_by_role) & Owner-only
--    unblock for Owner-blocked keys (Admin can block/unblock/delete Admin-branch keys;
--    Master/Super Seller/Seller cannot unblock blocked keys).
-- 2. Admin block/unblock of branch users (Master, Super Seller, Seller) with mandatory reason.
-- 3. Owner bulk multi-select RPCs for users (block/unblock) & keys (block/unblock/delete).
-- 4. Direct Wallet Balance Transfer accounting (Owner->Admin->Master->Super Seller->Seller):
--    sending 10 keys from 100 immediately leaves 90 remaining for sender and credits +10 to receiver.
-- ============================================================================

-- 1. License key blocking attribution columns
ALTER TABLE public.license_keys
  ADD COLUMN IF NOT EXISTS blocked_by_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS blocked_by_role public.app_role,
  ADD COLUMN IF NOT EXISTS blocked_at timestamptz;

UPDATE public.license_keys lk
SET blocked_by_role = COALESCE(
      lk.blocked_by_role,
      (SELECT p.role FROM public.profiles p WHERE p.id = COALESCE(lk.blocked_by_user_id, NULLIF(lk.metadata->>'cascade_blocked_by', '')::uuid)),
      'owner'::public.app_role
    ),
    blocked_at = COALESCE(lk.blocked_at, lk.updated_at, now())
WHERE lk.status = 'blocked'::public.license_status
  AND lk.blocked_by_role IS NULL;

-- 2. Quota wallet transfer column + one-time clean wallet normalization
ALTER TABLE public.quota_accounts
  ADD COLUMN IF NOT EXISTS allocated_out integer NOT NULL DEFAULT 0 CHECK (allocated_out >= 0);

DO $$
BEGIN
  -- Only migrate existing pooled accounts once (if column had not been backfilled yet)
  IF NOT EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'wallet_balance_migrated') THEN
    UPDATE public.quota_accounts qa
    SET allocated_out = COALESCE((
          SELECT SUM(cqa.quota_limit)::integer
          FROM public.profiles cp
          JOIN public.quota_accounts cqa ON cqa.user_id = cp.id
          WHERE cp.parent_id = qa.user_id
        ), 0),
        quota_limit = qa.consumed + GREATEST(
          0,
          qa.quota_limit - qa.consumed - COALESCE((
            SELECT SUM(cqa.quota_limit)::integer
            FROM public.profiles cp
            JOIN public.quota_accounts cqa ON cqa.user_id = cp.id
            WHERE cp.parent_id = qa.user_id
          ), 0)
        );

    INSERT INTO public.system_settings (key, value, description)
    VALUES ('wallet_balance_migrated', 'true'::jsonb, 'Internal flag marking migration to direct wallet balance transfers')
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- Redefine get_available_quota cleanly for Direct Wallet Balance
CREATE OR REPLACE FUNCTION public.get_available_quota(p_user_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT GREATEST(
    0,
    COALESCE((SELECT qa.quota_limit - qa.consumed FROM public.quota_accounts qa WHERE qa.user_id = p_user_id), 0)
  );
$$;

-- Upgrade create_downline_user: deducts initial quota from parent's wallet cleanly
CREATE OR REPLACE FUNCTION public.create_downline_user(
  p_user_id uuid,
  p_email text,
  p_full_name text DEFAULT '',
  p_initial_quota integer DEFAULT 0,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_caller_uid uuid := (SELECT auth.uid());
  v_actor_id uuid;
  v_actor public.profiles%ROWTYPE;
  v_child_role public.app_role;
  v_parent_qa public.quota_accounts%ROWTYPE;
  v_available integer;
  v_email text := lower(trim(COALESCE(p_email, '')));
  v_name text := trim(COALESCE(p_full_name, ''));
  v_quota integer := COALESCE(p_initial_quota, 0);
BEGIN
  IF v_caller_uid IS NOT NULL THEN
    v_actor_id := v_caller_uid;
  ELSE
    v_actor_id := p_actor_id;
  END IF;

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Missing caller identity';
  END IF;
  IF p_user_id IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: User ID and email are required';
  END IF;
  IF v_quota < 0 THEN
    RAISE EXCEPTION 'INVALID_QUOTA: Initial quota cannot be negative';
  END IF;

  SELECT * INTO v_actor FROM public.profiles WHERE id = v_actor_id;
  IF NOT FOUND OR NOT v_actor.is_active THEN
    RAISE EXCEPTION 'FORBIDDEN: Caller profile is missing or disabled';
  END IF;

  v_child_role := public.expected_child_role(v_actor.role);
  IF v_child_role IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: Role % cannot create downline users', v_actor.role;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'INVALID_USER: Auth user does not exist';
  END IF;

  SELECT * INTO v_parent_qa
  FROM public.quota_accounts
  WHERE user_id = v_actor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QUOTA_MISSING: Parent quota account not found';
  END IF;

  v_available := v_parent_qa.quota_limit - v_parent_qa.consumed;
  IF v_quota > v_available THEN
    RAISE EXCEPTION 'INSUFFICIENT_QUOTA: Requested % exceeds available balance %', v_quota, v_available;
  END IF;

  IF v_quota > 0 THEN
    UPDATE public.quota_accounts
    SET quota_limit = quota_limit - v_quota,
        allocated_out = allocated_out + v_quota
    WHERE user_id = v_actor_id;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role, parent_id, is_active)
  VALUES (p_user_id, v_email, v_name, v_child_role, v_actor_id, true);

  INSERT INTO public.quota_accounts (user_id, quota_limit, consumed, allocated_out)
  VALUES (p_user_id, v_quota, 0, 0);

  IF v_quota > 0 THEN
    INSERT INTO public.quota_logs (target_user_id, actor_id, previous_limit, new_limit, delta, reason)
    VALUES
      (p_user_id, v_actor_id, 0, v_quota, v_quota, 'Initial key balance received on account creation'),
      (v_actor_id, v_actor_id, v_parent_qa.quota_limit, v_parent_qa.quota_limit - v_quota, -v_quota, format('Sent %s keys to new user %s', v_quota, v_email));

    INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
    VALUES (
      NULL,
      v_actor_id,
      'QUOTA_UPDATED'::public.key_log_event,
      jsonb_build_object('target_user_id', p_user_id, 'previous_limit', 0, 'new_limit', v_quota, 'sender_remaining', v_available - v_quota)
    );
  END IF;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'USER_CREATED',
    'profile',
    p_user_id::text,
    jsonb_build_object('email', v_email, 'role', v_child_role, 'parent_id', v_actor_id, 'initial_quota', v_quota)
  );

  RETURN jsonb_build_object(
    'id', p_user_id,
    'email', v_email,
    'full_name', v_name,
    'role', v_child_role,
    'parent_id', v_actor_id,
    'quota_limit', v_quota
  );
END;
$$;

-- New: direct wallet balance transfer / reclaim to any downline user in caller's branch
CREATE OR REPLACE FUNCTION public.transfer_quota_balance(
  p_target_user_id uuid,
  p_amount integer,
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
  v_sender_qa public.quota_accounts%ROWTYPE;
  v_target_qa public.quota_accounts%ROWTYPE;
  v_first_lock uuid;
  v_second_lock uuid;
  v_sender_avail integer;
  v_target_avail integer;
  v_clean_reason text := COALESCE(NULLIF(trim(p_reason), ''), CASE WHEN p_amount >= 0 THEN 'Balance transfer to downline' ELSE 'Unused balance reclaimed' END);
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF p_target_user_id IS NULL OR p_target_user_id = v_actor_id THEN
    RAISE EXCEPTION 'INVALID_INPUT: Valid downline recipient required';
  END IF;
  IF p_amount IS NULL OR p_amount = 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Transfer amount must be non-zero';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Recipient user not found';
  END IF;
  IF NOT public.can_access_user(p_target_user_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Recipient is outside your downline branch';
  END IF;

  IF v_actor_id::text < p_target_user_id::text THEN
    v_first_lock := v_actor_id;
    v_second_lock := p_target_user_id;
  ELSE
    v_first_lock := p_target_user_id;
    v_second_lock := v_actor_id;
  END IF;

  PERFORM 1 FROM public.quota_accounts WHERE user_id = v_first_lock FOR UPDATE;
  PERFORM 1 FROM public.quota_accounts WHERE user_id = v_second_lock FOR UPDATE;

  SELECT * INTO v_sender_qa FROM public.quota_accounts WHERE user_id = v_actor_id;
  SELECT * INTO v_target_qa FROM public.quota_accounts WHERE user_id = p_target_user_id;

  IF v_sender_qa.user_id IS NULL OR v_target_qa.user_id IS NULL THEN
    RAISE EXCEPTION 'QUOTA_MISSING: Quota account missing for sender or recipient';
  END IF;

  v_sender_avail := v_sender_qa.quota_limit - v_sender_qa.consumed;
  v_target_avail := v_target_qa.quota_limit - v_target_qa.consumed;

  IF p_amount > 0 THEN
    IF NOT v_target.is_active THEN
      RAISE EXCEPTION 'FORBIDDEN: Cannot transfer keys to a blocked account';
    END IF;
    IF p_amount > v_sender_avail THEN
      RAISE EXCEPTION 'INSUFFICIENT_QUOTA: Cannot send % keys; your available balance is %', p_amount, v_sender_avail;
    END IF;
  ELSE
    IF abs(p_amount) > v_target_avail THEN
      RAISE EXCEPTION 'QUOTA_BELOW_USED: Cannot reclaim % keys; recipient only has % unused balance', abs(p_amount), v_target_avail;
    END IF;
  END IF;

  UPDATE public.quota_accounts
  SET quota_limit = quota_limit - p_amount,
      allocated_out = GREATEST(0, allocated_out + p_amount)
  WHERE user_id = v_actor_id;

  UPDATE public.quota_accounts
  SET quota_limit = quota_limit + p_amount
  WHERE user_id = p_target_user_id;

  INSERT INTO public.quota_logs (target_user_id, actor_id, previous_limit, new_limit, delta, reason)
  VALUES
    (p_target_user_id, v_actor_id, v_target_qa.quota_limit, v_target_qa.quota_limit + p_amount, p_amount, v_clean_reason),
    (v_actor_id, v_actor_id, v_sender_qa.quota_limit, v_sender_qa.quota_limit - p_amount, -p_amount, format('%s (%s)', v_clean_reason, v_target.email));

  INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
  VALUES (
    NULL,
    v_actor_id,
    'QUOTA_UPDATED'::public.key_log_event,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'target_email', v_target.email,
      'amount', p_amount,
      'sender_available_after', v_sender_avail - p_amount,
      'recipient_available_after', v_target_avail + p_amount,
      'reason', v_clean_reason
    )
  );

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'QUOTA_BALANCE_TRANSFERRED',
    'quota_account',
    p_target_user_id::text,
    jsonb_build_object(
      'recipient_email', v_target.email,
      'amount', p_amount,
      'sender_remaining_available', v_sender_avail - p_amount,
      'recipient_new_available', v_target_avail + p_amount,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'target_user_id', p_target_user_id,
    'amount', p_amount,
    'sender_available', v_sender_avail - p_amount,
    'recipient_limit', v_target_qa.quota_limit + p_amount,
    'recipient_available', v_target_avail + p_amount
  );
END;
$$;

-- Keep set_child_quota working identically via the same deduction accounting
CREATE OR REPLACE FUNCTION public.set_child_quota(
  p_child_id uuid,
  p_new_limit integer,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_child_qa public.quota_accounts%ROWTYPE;
  v_delta integer;
  v_res jsonb;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF p_new_limit IS NULL OR p_new_limit < 0 THEN
    RAISE EXCEPTION 'INVALID_QUOTA: Quota limit must be >= 0';
  END IF;

  SELECT * INTO v_child_qa FROM public.quota_accounts WHERE user_id = p_child_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Child quota account not found';
  END IF;

  v_delta := p_new_limit - v_child_qa.quota_limit;
  IF v_delta = 0 THEN
    RETURN jsonb_build_object(
      'user_id', p_child_id,
      'previous_limit', v_child_qa.quota_limit,
      'new_limit', p_new_limit,
      'delta', 0
    );
  END IF;

  v_res := public.transfer_quota_balance(p_child_id, v_delta, COALESCE(p_reason, 'Quota adjusted'));
  RETURN jsonb_build_object(
    'user_id', p_child_id,
    'previous_limit', v_child_qa.quota_limit,
    'new_limit', p_new_limit,
    'delta', v_delta,
    'parent_available', (v_res->>'sender_available')::integer
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.adjust_owner_quota(
  p_new_limit integer,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_qa public.quota_accounts%ROWTYPE;
  v_delta integer;
BEGIN
  IF v_actor_id IS NULL OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Owner role required';
  END IF;
  IF p_new_limit IS NULL OR p_new_limit < 0 THEN
    RAISE EXCEPTION 'INVALID_QUOTA: Quota limit must be >= 0';
  END IF;

  SELECT * INTO v_qa FROM public.quota_accounts WHERE user_id = v_actor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'QUOTA_MISSING: Owner quota account not found';
  END IF;

  IF p_new_limit < v_qa.consumed THEN
    RAISE EXCEPTION 'QUOTA_BELOW_USED: Limit % is below consumed (%)', p_new_limit, v_qa.consumed;
  END IF;

  v_delta := p_new_limit - v_qa.quota_limit;

  UPDATE public.quota_accounts
  SET quota_limit = p_new_limit
  WHERE user_id = v_actor_id;

  INSERT INTO public.quota_logs (target_user_id, actor_id, previous_limit, new_limit, delta, reason)
  VALUES (v_actor_id, v_actor_id, v_qa.quota_limit, p_new_limit, v_delta, COALESCE(p_reason, 'Owner wallet balance adjusted'));

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (v_actor_id, 'OWNER_QUOTA_ADJUSTED', 'quota_account', v_actor_id::text, jsonb_build_object('previous_limit', v_qa.quota_limit, 'new_limit', p_new_limit));

  RETURN jsonb_build_object('user_id', v_actor_id, 'previous_limit', v_qa.quota_limit, 'new_limit', p_new_limit, 'available', p_new_limit - v_qa.consumed);
END;
$$;

-- Update generate_license_key & generate_demo_keys_batch to use direct wallet balance (quota_limit - consumed)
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

  IF NOT COALESCE(p_starts_on_activation, true) THEN
    v_expires_at := now() + make_interval(days => p_duration_days);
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
    'draft'::public.license_status, p_duration_days, COALESCE(p_starts_on_activation, true), v_expires_at,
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

  v_available := v_qa.quota_limit - v_qa.consumed;
  IF v_available < 10 THEN
    RAISE EXCEPTION 'INSUFFICIENT_QUOTA: Generating 10 serial demo keys requires at least 10 available balance (remaining: %)', v_available;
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

-- 3. Upgrade User & Key Blocking / Unblocking / Deleting Authority
--    * deactivate_downline_user: mandatory reason on block; Admin cannot unblock Owner-blocked user.
--    * block_license_key: saves blocked_by_user_id + blocked_by_role + pre_block_status; lower tier cannot override Owner lock.
--    * unblock_license_key: Owner can unblock any blocked key; Admin can unblock Admin/non-Owner-blocked keys in their branch;
--      Master / Super Seller / Seller cannot unblock any blocked key.
--    * delete_license_key: Owner can delete any key; Admin can delete non-Owner-blocked keys in Admin's branch.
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
  v_actor_role public.app_role := public.current_user_role();
  v_target public.profiles%ROWTYPE;
  v_blocker_role public.app_role;
  v_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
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
  IF v_actor_role = 'seller'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Sellers cannot block or unblock user accounts';
  END IF;
  IF NOT public.can_access_user(p_target_user_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target user is outside your branch';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target user not found';
  END IF;
  IF v_target.role = 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot block or modify the owner account';
  END IF;

  IF COALESCE(p_is_active, false) = false THEN
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'REASON_REQUIRED: Please enter a block reason';
    END IF;
  ELSE
    IF v_target.blocked_by IS NOT NULL THEN
      SELECT role INTO v_blocker_role FROM public.profiles WHERE id = v_target.blocked_by;
      IF v_blocker_role = 'owner'::public.app_role AND v_actor_role <> 'owner'::public.app_role THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the Owner can unblock an account blocked by the Owner';
      END IF;
    END IF;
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
        blocked_by = v_actor_id,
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
        blocked_by_user_id = v_actor_id,
        blocked_by_role = v_actor_role,
        blocked_at = now(),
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
        blocked_by_user_id = NULL,
        blocked_by_role = NULL,
        blocked_at = NULL,
        metadata = COALESCE(metadata, '{}'::jsonb) - 'pre_block_status' - 'cascade_blocked_by'
    WHERE status = 'blocked'::public.license_status
      AND metadata->>'cascade_blocked_by' = p_target_user_id::text
      AND (v_actor_role = 'owner'::public.app_role OR blocked_by_role IS DISTINCT FROM 'owner'::public.app_role);
    GET DIAGNOSTICS v_affected_keys = ROW_COUNT;
  END IF;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    CASE WHEN COALESCE(p_is_active, false) THEN 'USER_UNBLOCKED' ELSE 'USER_BLOCKED' END,
    'profile',
    p_target_user_id::text,
    jsonb_build_object(
      'reason', CASE WHEN COALESCE(p_is_active, false) THEN COALESCE(v_reason, 'Unblocked') ELSE v_reason END,
      'actor_role', v_actor_role,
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

CREATE OR REPLACE FUNCTION public.block_license_key(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_lic public.license_keys%ROWTYPE;
  v_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_role = 'seller'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Sellers cannot block license keys';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Please enter a block reason';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
  END IF;
  IF v_lic.status = 'blocked'::public.license_status AND v_lic.blocked_by_role = 'owner'::public.app_role AND v_role <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: This key is already locked by the Owner';
  END IF;

  UPDATE public.license_keys
  SET status = 'blocked'::public.license_status,
      revoked_reason = v_reason,
      blocked_by_user_id = v_actor_id,
      blocked_by_role = v_role,
      blocked_at = now(),
      metadata = CASE
        WHEN status <> 'blocked'::public.license_status
          THEN COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('pre_block_status', status::text)
        ELSE COALESCE(metadata, '{}'::jsonb)
      END
  WHERE id = p_license_id;

  INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
  VALUES (p_license_id, v_actor_id, 'KEY_BLOCKED'::public.key_log_event, jsonb_build_object('reason', v_reason, 'blocked_by_role', v_role));

  RETURN jsonb_build_object('id', p_license_id, 'status', 'blocked', 'revoked_reason', v_reason, 'blocked_by_role', v_role);
END;
$$;

CREATE OR REPLACE FUNCTION public.unblock_license_key(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_lic public.license_keys%ROWTYPE;
  v_next_status public.license_status;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_role NOT IN ('owner'::public.app_role, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only Owner (or Admin for Admin-blocked keys) can unblock a blocked license key';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
  END IF;
  IF v_lic.status <> 'blocked'::public.license_status THEN
    RAISE EXCEPTION 'INVALID_STATE: Only blocked licenses can be unblocked';
  END IF;

  IF v_role <> 'owner'::public.app_role THEN
    IF v_lic.blocked_by_role = 'owner'::public.app_role THEN
      RAISE EXCEPTION 'FORBIDDEN: Only the Owner can unblock an Owner-blocked license key';
    END IF;
    IF v_lic.blocked_by_user_id IS DISTINCT FROM v_actor_id AND v_lic.blocked_by_role <> 'admin'::public.app_role THEN
      RAISE EXCEPTION 'FORBIDDEN: Admin can only unblock keys blocked within Admin authority';
    END IF;
  END IF;

  v_next_status := COALESCE(
    NULLIF(v_lic.metadata->>'pre_block_status', '')::public.license_status,
    CASE
      WHEN v_lic.activated_at IS NOT NULL THEN 'active'::public.license_status
      WHEN v_lic.published_at IS NOT NULL THEN 'published'::public.license_status
      ELSE 'draft'::public.license_status
    END
  );

  UPDATE public.license_keys
  SET status = v_next_status,
      revoked_reason = NULL,
      blocked_by_user_id = NULL,
      blocked_by_role = NULL,
      blocked_at = NULL,
      metadata = (COALESCE(metadata, '{}'::jsonb) - 'pre_block_status' - 'cascade_blocked_by')
  WHERE id = p_license_id;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'KEY_UNBLOCKED',
    'license_key',
    p_license_id::text,
    jsonb_build_object('reason', COALESCE(p_reason, ''), 'actor_role', v_role, 'restored_status', v_next_status)
  );

  RETURN jsonb_build_object('id', p_license_id, 'status', v_next_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_unblock_license_key(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;
  RETURN public.unblock_license_key(p_license_id, p_reason);
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_license_key(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_lic public.license_keys%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_role NOT IN ('owner'::public.app_role, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only Owner or Admin can delete license keys';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
  END IF;

  IF v_role <> 'owner'::public.app_role
     AND v_lic.status = 'blocked'::public.license_status
     AND v_lic.blocked_by_role = 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the Owner can delete an Owner-blocked license key';
  END IF;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'KEY_DELETED',
    'license_key',
    p_license_id::text,
    jsonb_build_object(
      'key_prefix', v_lic.key_prefix,
      'full_key', v_lic.full_key,
      'key_name', v_lic.key_name,
      'actor_role', v_role,
      'reason', COALESCE(p_reason, '')
    )
  );

  DELETE FROM public.license_keys WHERE id = p_license_id;

  RETURN jsonb_build_object('id', p_license_id, 'deleted', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_delete_license_key(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;
  RETURN public.delete_license_key(p_license_id, p_reason);
END;
$$;

-- 4. Owner Multi-Select Bulk Controls
CREATE OR REPLACE FUNCTION public.owner_bulk_update_users(
  p_user_ids uuid[],
  p_action text,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_uid uuid;
  v_processed integer := 0;
  v_skipped integer := 0;
  v_action text := lower(trim(COALESCE(p_action, '')));
  v_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
  v_res jsonb;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;
  IF v_action NOT IN ('block', 'unblock') THEN
    RAISE EXCEPTION 'INVALID_ACTION: p_action must be block or unblock';
  END IF;
  IF v_action = 'block' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Please enter a block reason';
  END IF;
  IF p_user_ids IS NULL OR array_length(p_user_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'processed', 0, 'skipped', 0);
  END IF;

  FOR v_uid IN
    SELECT DISTINCT unnest(p_user_ids) AS uid
    ORDER BY 1
  LOOP
    IF v_uid = v_actor_id OR EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND role = 'owner'::public.app_role) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;
    BEGIN
      v_res := public.deactivate_downline_user(v_uid, (v_action = 'unblock'), COALESCE(v_reason, 'Bulk action by Owner'));
      v_processed := v_processed + 1;
    EXCEPTION WHEN OTHERS THEN
      v_skipped := v_skipped + 1;
    END;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'action', v_action, 'processed', v_processed, 'skipped', v_skipped);
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_bulk_update_keys(
  p_license_ids uuid[],
  p_action text,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_lid uuid;
  v_processed integer := 0;
  v_skipped integer := 0;
  v_action text := lower(trim(COALESCE(p_action, '')));
  v_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;
  IF v_action NOT IN ('block', 'unblock', 'delete', 'publish') THEN
    RAISE EXCEPTION 'INVALID_ACTION: p_action must be block, unblock, publish, or delete';
  END IF;
  IF v_action = 'block' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Please enter a block reason';
  END IF;
  IF p_license_ids IS NULL OR array_length(p_license_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'processed', 0, 'skipped', 0);
  END IF;

  FOR v_lid IN
    SELECT DISTINCT unnest(p_license_ids) AS lid
    ORDER BY 1
  LOOP
    BEGIN
      IF v_action = 'block' THEN
        PERFORM public.block_license_key(v_lid, v_reason);
      ELSIF v_action = 'unblock' THEN
        PERFORM public.unblock_license_key(v_lid, COALESCE(v_reason, 'Bulk unblock by Owner'));
      ELSIF v_action = 'delete' THEN
        PERFORM public.delete_license_key(v_lid, COALESCE(v_reason, 'Bulk delete by Owner'));
      ELSIF v_action = 'publish' THEN
        PERFORM public.publish_license_key(v_lid);
      END IF;
      v_processed := v_processed + 1;
    EXCEPTION WHEN OTHERS THEN
      v_skipped := v_skipped + 1;
    END;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'action', v_action, 'processed', v_processed, 'skipped', v_skipped);
END;
$$;

-- 5. Update analytics RPCs so wallet allocated_out + available + consumed show cleanly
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
        'child_allocated', COALESCE(qa.allocated_out, 0),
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
          (SELECT bp.role FROM public.profiles bp WHERE bp.id = p.blocked_by) AS blocked_by_role,
          p.created_at,
          COALESCE(qa.quota_limit, 0) AS quota_limit,
          COALESCE(qa.consumed, 0) AS consumed,
          COALESCE(qa.allocated_out, 0) AS allocated_out,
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
          (SELECT bp.role FROM public.profiles bp WHERE bp.id = p.blocked_by) AS blocked_by_role,
          p.created_at,
          COALESCE(qa.quota_limit, 0) AS quota_limit,
          COALESCE(qa.consumed, 0) AS consumed,
          COALESCE(qa.allocated_out, 0) AS allocated_out,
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

REVOKE ALL ON FUNCTION public.transfer_quota_balance(uuid, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.unblock_license_key(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_license_key(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.owner_bulk_update_users(uuid[], text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.owner_bulk_update_keys(uuid[], text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.transfer_quota_balance(uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unblock_license_key(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_license_key(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_bulk_update_users(uuid[], text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_bulk_update_keys(uuid[], text, text) TO authenticated;
