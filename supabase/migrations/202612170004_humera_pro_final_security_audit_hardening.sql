-- ============================================================================
-- HUMERA PRO — Final Comprehensive Security & Logic Audit Hardening
-- 1. Recent Activity & Audit Logs STRICTLY Owner-only (RLS + RPCs)
-- 2. Monthly (30d) Default Duration with Owner-controlled Extension (allow_extended_duration)
-- 3. Tamper-proof Billing / Dues / Mark Paid (deleted_billable_keys tracking,
--    credit_keys <= floor(amount/rate) cap, blocked-user top-up guard, integer bounds)
-- 4. Revoke ALL PUBLIC/anon EXECUTE leaks across sensitive RPCs; lock create_downline_user
--    to service_role only; harden storage path validation & Owner-blocked key guards
-- ============================================================================

-- 1. Restrict key_logs and system_audit_logs RLS STRICTLY to active Owner ONLY
DROP POLICY IF EXISTS key_logs_select_policy ON public.key_logs;
CREATE POLICY key_logs_select_policy ON public.key_logs
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND public.current_user_role() = 'owner'::public.app_role
  );

DROP POLICY IF EXISTS system_audit_logs_select_policy ON public.system_audit_logs;
CREATE POLICY system_audit_logs_select_policy ON public.system_audit_logs
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND public.current_user_role() = 'owner'::public.app_role
  );

-- Harden is_in_downline against disabled/ancestor-blocked callers
CREATE OR REPLACE FUNCTION public.is_in_downline(p_ancestor_id uuid, p_target_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_found boolean := false;
BEGIN
  IF p_ancestor_id IS NULL OR p_target_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_uid IS NOT NULL THEN
    IF NOT public.current_user_is_active() THEN
      RETURN false;
    END IF;
    IF p_ancestor_id <> v_uid AND public.current_user_role() <> 'owner'::public.app_role THEN
      RETURN false;
    END IF;
  END IF;

  IF p_ancestor_id = p_target_id THEN
    RETURN true;
  END IF;

  WITH RECURSIVE tree AS (
    SELECT p.id, ARRAY[p.id] AS path
    FROM public.profiles p
    WHERE p.parent_id = p_ancestor_id
    UNION ALL
    SELECT c.id, t.path || c.id
    FROM public.profiles c
    JOIN tree t ON c.parent_id = t.id
    WHERE NOT (c.id = ANY(t.path))
      AND array_length(t.path, 1) < 10
  )
  SELECT EXISTS (SELECT 1 FROM tree WHERE id = p_target_id) INTO v_found;

  RETURN COALESCE(v_found, false);
END;
$$;

-- 2. Monthly (30 days) Default & Owner-Controlled Duration Extension Settings
INSERT INTO public.system_settings (key, value, description)
VALUES
  ('allow_extended_duration', 'false'::jsonb, 'When true, non-owner roles can generate keys up to max_downline_duration_days beyond 30 days'),
  ('max_downline_duration_days', '30'::jsonb, 'Maximum duration in days for non-owner license key generation')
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
    'update_setup_url'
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
  ELSIF p_key IN ('allow_extended_duration', 'demo_keys_enabled', 'allow_seller_device_reset') THEN
    v_bool := (p_value #>> '{}')::boolean;
    p_value := to_jsonb(COALESCE(v_bool, false));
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

-- 3. Preserve billing history on key deletion (prevent infinite refund / due-bypass attack)
ALTER TABLE public.quota_accounts
  ADD COLUMN IF NOT EXISTS deleted_billable_keys integer NOT NULL DEFAULT 0 CHECK (deleted_billable_keys >= 0);

-- Harden get_user_billing_summary (reject anon, enforce branch isolation, include deleted_billable_keys)
CREATE OR REPLACE FUNCTION public.get_user_billing_summary(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
  v_prof public.profiles%ROWTYPE;
  v_qa public.quota_accounts%ROWTYPE;
  v_rate numeric(12,2) := 0;
  v_subtree_ids uuid[];
  v_billable_active_keys integer := 0;
  v_deleted_billable integer := 0;
  v_billable_keys integer := 0;
  v_demo_keys integer := 0;
  v_gross numeric(14,2) := 0;
  v_covered numeric(14,2) := 0;
  v_due numeric(14,2) := 0;
  v_credit_remaining numeric(14,2) := 0;
  v_due_keys integer := 0;
BEGIN
  IF v_caller IS NULL AND COALESCE((SELECT auth.role()), '') <> 'service_role' AND current_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'FORBIDDEN: Authentication required';
  END IF;
  IF v_caller IS NOT NULL AND NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active account required';
  END IF;
  IF v_caller IS NOT NULL AND p_user_id <> v_caller AND NOT public.can_access_user(p_user_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: User billing summary is outside your branch';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object();
  END IF;

  SELECT * INTO v_qa FROM public.quota_accounts WHERE user_id = p_user_id;

  IF v_prof.role <> 'owner'::public.app_role THEN
    SELECT COALESCE(
      (SELECT upr.rate_per_key FROM public.user_payment_rates upr WHERE upr.user_id = p_user_id),
      (SELECT rpr.rate_per_key FROM public.role_payment_rates rpr WHERE rpr.target_role = v_prof.role),
      0
    ) INTO v_rate;
  END IF;

  WITH RECURSIVE branch AS (
    SELECT id, ARRAY[id] AS path FROM public.profiles WHERE id = p_user_id
    UNION ALL
    SELECT p.id, b.path || p.id
    FROM public.profiles p
    JOIN branch b ON p.parent_id = b.id
    WHERE NOT (p.id = ANY(b.path))
      AND array_length(b.path, 1) < 10
  )
  SELECT array_agg(id) INTO v_subtree_ids FROM branch;

  SELECT
    count(*) FILTER (WHERE COALESCE(is_demo, false) = false)::integer,
    count(*) FILTER (WHERE COALESCE(is_demo, false) = true)::integer
  INTO v_billable_active_keys, v_demo_keys
  FROM public.license_keys
  WHERE created_by = ANY(v_subtree_ids);

  SELECT COALESCE(SUM(deleted_billable_keys), 0)::integer
  INTO v_deleted_billable
  FROM public.quota_accounts
  WHERE user_id = ANY(v_subtree_ids);

  v_billable_keys := v_billable_active_keys + v_deleted_billable;
  v_gross := ROUND((v_billable_keys * COALESCE(v_rate, 0))::numeric, 2);
  v_covered := COALESCE(v_qa.initial_balance, 0) + COALESCE(v_qa.total_paid, 0);
  v_due := GREATEST(0, ROUND((v_gross - v_covered)::numeric, 2));
  v_credit_remaining := GREATEST(0, ROUND((v_covered - v_gross)::numeric, 2));
  v_due_keys := CASE
    WHEN COALESCE(v_rate, 0) > 0 AND v_due > 0 THEN CEIL(v_due / v_rate)::integer
    ELSE 0
  END;

  RETURN jsonb_build_object(
    'rate_per_key', NULLIF(v_rate, 0),
    'initial_balance', COALESCE(v_qa.initial_balance, 0),
    'total_paid', COALESCE(v_qa.total_paid, 0),
    'billable_keys_used', v_billable_keys,
    'demo_keys_used', v_demo_keys,
    'gross_usage_amount', v_gross,
    'due_amount', v_due,
    'due_keys', v_due_keys,
    'wallet_credit_remaining', v_credit_remaining
  );
END;
$$;

-- Harden delete_license_key to preserve deleted billable key count on creator quota_account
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
      'is_demo', COALESCE(v_lic.is_demo, false),
      'actor_role', v_role,
      'reason', COALESCE(p_reason, '')
    )
  );

  DELETE FROM public.license_keys WHERE id = p_license_id;

  IF NOT COALESCE(v_lic.is_demo, false) AND v_lic.created_by IS NOT NULL THEN
    UPDATE public.quota_accounts
    SET deleted_billable_keys = deleted_billable_keys + 1
    WHERE user_id = v_lic.created_by;
  END IF;

  RETURN jsonb_build_object('id', p_license_id, 'deleted', true);
END;
$$;

-- Harden cleanup_license_keys to preserve deleted billable key count per creator
CREATE OR REPLACE FUNCTION public.cleanup_license_keys(
  p_mode text,
  p_older_than_days integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_mode text := lower(trim(COALESCE(p_mode, '')));
  v_days integer := GREATEST(0, COALESCE(p_older_than_days, 0));
  v_cutoff timestamptz := now() - make_interval(days => v_days);
  v_deleted integer := 0;
  v_upd_rows integer := 0;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_role NOT IN ('owner'::public.app_role, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only Owner or Admin can run batch key cleanup';
  END IF;
  IF v_mode NOT IN ('expired_demo', 'expired_all', 'old_blocked') THEN
    RAISE EXCEPTION 'INVALID_MODE: mode must be expired_demo, expired_all, or old_blocked';
  END IF;

  IF v_mode = 'expired_demo' THEN
    DELETE FROM public.license_keys lk
    WHERE lk.is_demo = true
      AND (lk.status = 'expired'::public.license_status OR (lk.expires_at IS NOT NULL AND lk.expires_at <= now()))
      AND (v_role = 'owner'::public.app_role OR (public.can_access_license(lk.id) AND lk.blocked_by_role IS DISTINCT FROM 'owner'::public.app_role));
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
  ELSIF v_mode = 'expired_all' THEN
    WITH del AS (
      DELETE FROM public.license_keys lk
      WHERE (lk.status = 'expired'::public.license_status OR (lk.expires_at IS NOT NULL AND lk.expires_at <= now()))
        AND (v_role = 'owner'::public.app_role OR (public.can_access_license(lk.id) AND lk.blocked_by_role IS DISTINCT FROM 'owner'::public.app_role))
      RETURNING created_by, COALESCE(is_demo, false) AS is_demo
    ),
    agg AS (
      SELECT created_by, count(*)::integer AS cnt
      FROM del
      WHERE is_demo = false AND created_by IS NOT NULL
      GROUP BY created_by
    ),
    upd AS (
      UPDATE public.quota_accounts qa
      SET deleted_billable_keys = qa.deleted_billable_keys + agg.cnt
      FROM agg
      WHERE qa.user_id = agg.created_by
      RETURNING qa.user_id
    )
    SELECT COALESCE((SELECT count(*)::integer FROM del), 0), COALESCE((SELECT count(*)::integer FROM upd), 0)
    INTO v_deleted, v_upd_rows;
  ELSE
    WITH del AS (
      DELETE FROM public.license_keys lk
      WHERE lk.status = 'blocked'::public.license_status
        AND COALESCE(lk.blocked_at, lk.updated_at, lk.created_at) <= v_cutoff
        AND (v_role = 'owner'::public.app_role OR (public.can_access_license(lk.id) AND lk.blocked_by_role IS DISTINCT FROM 'owner'::public.app_role))
      RETURNING created_by, COALESCE(is_demo, false) AS is_demo
    ),
    agg AS (
      SELECT created_by, count(*)::integer AS cnt
      FROM del
      WHERE is_demo = false AND created_by IS NOT NULL
      GROUP BY created_by
    ),
    upd AS (
      UPDATE public.quota_accounts qa
      SET deleted_billable_keys = qa.deleted_billable_keys + agg.cnt
      FROM agg
      WHERE qa.user_id = agg.created_by
      RETURNING qa.user_id
    )
    SELECT COALESCE((SELECT count(*)::integer FROM del), 0), COALESCE((SELECT count(*)::integer FROM upd), 0)
    INTO v_deleted, v_upd_rows;
  END IF;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'KEY_BATCH_CLEANUP',
    'license_key',
    v_mode,
    jsonb_build_object('mode', v_mode, 'older_than_days', v_days, 'deleted_count', v_deleted, 'actor_role', v_role)
  );

  RETURN jsonb_build_object('ok', true, 'mode', v_mode, 'older_than_days', v_days, 'deleted_count', v_deleted);
END;
$$;

-- 4. Lock down create_downline_user (service_role only) + upper bounds
CREATE OR REPLACE FUNCTION public.create_downline_user(
  p_user_id uuid,
  p_email text,
  p_full_name text DEFAULT '',
  p_initial_quota integer DEFAULT 0,
  p_actor_id uuid DEFAULT NULL,
  p_initial_balance numeric DEFAULT 0,
  p_rate_per_key numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_caller_uid uuid := (SELECT auth.uid());
  v_caller_role text := COALESCE((SELECT auth.role()), '');
  v_actor_id uuid;
  v_actor public.profiles%ROWTYPE;
  v_actor_block jsonb;
  v_child_role public.app_role;
  v_parent_qa public.quota_accounts%ROWTYPE;
  v_available integer;
  v_email text := lower(trim(COALESCE(p_email, '')));
  v_name text := trim(COALESCE(p_full_name, ''));
  v_init_bal numeric(14,2) := GREATEST(0, COALESCE(p_initial_balance, 0));
  v_rate numeric(12,2) := CASE WHEN p_rate_per_key IS NOT NULL AND p_rate_per_key >= 0 THEN ROUND(p_rate_per_key::numeric, 2) ELSE NULL END;
  v_quota integer := COALESCE(p_initial_quota, 0);
BEGIN
  IF v_caller_role <> 'service_role' AND current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'FORBIDDEN: Service role required';
  END IF;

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
  IF v_init_bal > 100000000 OR COALESCE(v_rate, 0) > 10000000 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Balance or rate exceeds maximum limit';
  END IF;

  IF v_quota = 0 AND v_init_bal > 0 AND COALESCE(v_rate, 0) > 0 THEN
    v_quota := floor(v_init_bal / v_rate)::integer;
  END IF;

  IF v_quota < 0 OR v_quota > 10000000 THEN
    RAISE EXCEPTION 'INVALID_QUOTA: Initial quota must be between 0 and 10,000,000';
  END IF;

  SELECT * INTO v_actor FROM public.profiles WHERE id = v_actor_id;
  IF NOT FOUND OR NOT v_actor.is_active THEN
    RAISE EXCEPTION 'FORBIDDEN: Caller profile is missing or disabled';
  END IF;
  v_actor_block := public.get_effective_block_status(v_actor_id);
  IF COALESCE((v_actor_block->>'blocked')::boolean, false) THEN
    RAISE EXCEPTION 'FORBIDDEN: Caller branch is blocked';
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
    RAISE EXCEPTION 'INSUFFICIENT_QUOTA: Requested % keys exceeds available balance %', v_quota, v_available;
  END IF;

  IF v_quota > 0 THEN
    UPDATE public.quota_accounts
    SET quota_limit = quota_limit - v_quota,
        allocated_out = allocated_out + v_quota
    WHERE user_id = v_actor_id;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role, parent_id, is_active)
  VALUES (p_user_id, v_email, v_name, v_child_role, v_actor_id, true);

  INSERT INTO public.quota_accounts (user_id, quota_limit, consumed, allocated_out, initial_balance, total_paid)
  VALUES (p_user_id, v_quota, 0, 0, v_init_bal, 0);

  IF v_rate IS NOT NULL THEN
    INSERT INTO public.user_payment_rates (user_id, rate_per_key, currency, billing_cycle, notes, updated_by, updated_at)
    VALUES (p_user_id, v_rate, 'INR', 'per_key', 'Set during account creation', v_actor_id, now())
    ON CONFLICT (user_id) DO UPDATE
    SET rate_per_key = EXCLUDED.rate_per_key,
        updated_by = v_actor_id,
        updated_at = now();
  END IF;

  IF v_quota > 0 THEN
    INSERT INTO public.quota_logs (target_user_id, actor_id, previous_limit, new_limit, delta, reason)
    VALUES
      (p_user_id, v_actor_id, 0, v_quota, v_quota, format('Initial key balance on creation (₹%s)', v_init_bal)),
      (v_actor_id, v_actor_id, v_parent_qa.quota_limit, v_parent_qa.quota_limit - v_quota, -v_quota, format('Sent %s keys to new user %s', v_quota, v_email));
  END IF;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'USER_CREATED',
    'profile',
    p_user_id::text,
    jsonb_build_object(
      'email', v_email,
      'role', v_child_role,
      'parent_id', v_actor_id,
      'initial_quota', v_quota,
      'initial_balance', v_init_bal,
      'rate_per_key', v_rate
    )
  );

  RETURN jsonb_build_object(
    'id', p_user_id,
    'email', v_email,
    'full_name', v_name,
    'role', v_child_role,
    'parent_id', v_actor_id,
    'quota_limit', v_quota,
    'initial_balance', v_init_bal,
    'rate_per_key', v_rate
  );
END;
$$;

-- 5. Harden transfer_quota_balance, adjust_owner_quota, set_branch_user_rate, record_user_payment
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
  v_target_block jsonb;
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
  IF p_amount IS NULL OR p_amount = 0 OR p_amount < -10000000 OR p_amount > 10000000 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Transfer amount must be non-zero and within +/-10,000,000';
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
    v_target_block := public.get_effective_block_status(p_target_user_id);
    IF NOT v_target.is_active OR COALESCE((v_target_block->>'blocked')::boolean, false) THEN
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
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Owner role required';
  END IF;
  IF p_new_limit IS NULL OR p_new_limit < 0 OR p_new_limit > 100000000 THEN
    RAISE EXCEPTION 'INVALID_QUOTA: Quota limit must be between 0 and 100,000,000';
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

CREATE OR REPLACE FUNCTION public.set_branch_user_rate(
  p_user_id uuid,
  p_rate_per_key numeric,
  p_currency text DEFAULT 'INR',
  p_notes text DEFAULT ''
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
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_actor_role = 'seller'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Sellers cannot configure downline rates';
  END IF;
  IF p_user_id IS NULL OR p_user_id = v_actor_id THEN
    RAISE EXCEPTION 'INVALID_INPUT: Select a downline user';
  END IF;
  IF NOT public.can_access_user(p_user_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target user is outside your branch';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND OR v_target.role = 'owner'::public.app_role THEN
    RAISE EXCEPTION 'NOT_FOUND: Target non-owner user not found';
  END IF;
  IF p_rate_per_key IS NOT NULL AND (p_rate_per_key < 0 OR p_rate_per_key > 10000000) THEN
    RAISE EXCEPTION 'INVALID_RATE: Rate must be between 0 and 10,000,000';
  END IF;

  INSERT INTO public.user_payment_rates (user_id, rate_per_key, currency, billing_cycle, notes, updated_by, updated_at)
  VALUES (
    p_user_id,
    p_rate_per_key,
    COALESCE(NULLIF(trim(p_currency), ''), 'INR'),
    'per_key',
    COALESCE(p_notes, ''),
    v_actor_id,
    now()
  )
  ON CONFLICT (user_id) DO UPDATE
  SET rate_per_key = EXCLUDED.rate_per_key,
      currency = EXCLUDED.currency,
      notes = EXCLUDED.notes,
      updated_by = v_actor_id,
      updated_at = now();

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'USER_RATE_UPDATED',
    'user_payment_rate',
    p_user_id::text,
    jsonb_build_object('rate_per_key', p_rate_per_key, 'currency', COALESCE(NULLIF(trim(p_currency), ''), 'INR'), 'notes', COALESCE(p_notes, ''))
  );

  RETURN jsonb_build_object('ok', true, 'user_id', p_user_id, 'rate_per_key', p_rate_per_key);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_user_payment(
  p_user_id uuid,
  p_amount_paid numeric,
  p_credit_keys integer DEFAULT NULL,
  p_notes text DEFAULT ''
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
  v_target_block jsonb;
  v_first_lock uuid;
  v_second_lock uuid;
  v_sender_qa public.quota_accounts%ROWTYPE;
  v_target_qa public.quota_accounts%ROWTYPE;
  v_billing_before jsonb;
  v_rate numeric(12,2);
  v_max_credit integer := 0;
  v_keys_credit integer := 0;
  v_sender_avail integer := 0;
  v_clean_amount numeric(14,2) := ROUND(COALESCE(p_amount_paid, 0)::numeric, 2);
  v_billing_after jsonb;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_actor_role = 'seller'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Sellers cannot record settlements';
  END IF;
  IF p_user_id IS NULL OR p_user_id = v_actor_id THEN
    RAISE EXCEPTION 'INVALID_INPUT: Valid downline account required';
  END IF;
  IF v_clean_amount <= 0 OR v_clean_amount > 100000000 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Payment amount must be > 0 and <= 100,000,000';
  END IF;
  IF NOT public.can_access_user(p_user_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target account is outside your branch';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND OR v_target.role = 'owner'::public.app_role THEN
    RAISE EXCEPTION 'NOT_FOUND: Target non-owner account not found';
  END IF;

  IF v_actor_id::text < p_user_id::text THEN
    v_first_lock := v_actor_id;
    v_second_lock := p_user_id;
  ELSE
    v_first_lock := p_user_id;
    v_second_lock := v_actor_id;
  END IF;

  PERFORM 1 FROM public.quota_accounts WHERE user_id = v_first_lock FOR UPDATE;
  PERFORM 1 FROM public.quota_accounts WHERE user_id = v_second_lock FOR UPDATE;

  SELECT * INTO v_sender_qa FROM public.quota_accounts WHERE user_id = v_actor_id;
  SELECT * INTO v_target_qa FROM public.quota_accounts WHERE user_id = p_user_id;

  IF v_sender_qa.user_id IS NULL OR v_target_qa.user_id IS NULL THEN
    RAISE EXCEPTION 'QUOTA_MISSING: Quota account missing for sender or recipient';
  END IF;

  v_billing_before := public.get_user_billing_summary(p_user_id);
  v_rate := COALESCE((v_billing_before->>'rate_per_key')::numeric, 0);
  v_max_credit := CASE WHEN v_rate > 0 THEN floor(v_clean_amount / v_rate)::integer ELSE 0 END;

  IF p_credit_keys IS NOT NULL THEN
    IF p_credit_keys < 0 THEN
      RAISE EXCEPTION 'INVALID_CREDIT_KEYS: credit_keys cannot be negative';
    END IF;
    IF p_credit_keys > 0 AND v_rate <= 0 THEN
      RAISE EXCEPTION 'RATE_REQUIRED: Set a valid per-key rate (> 0) before crediting keys on payment';
    END IF;
    IF p_credit_keys > v_max_credit THEN
      RAISE EXCEPTION 'EXCESSIVE_KEY_CREDIT: Cannot credit % keys for ₹% at ₹%/key (maximum allowed: %)', p_credit_keys, v_clean_amount, v_rate, v_max_credit;
    END IF;
    v_keys_credit := p_credit_keys;
  ELSE
    v_keys_credit := v_max_credit;
  END IF;

  IF v_keys_credit > 0 THEN
    v_target_block := public.get_effective_block_status(p_user_id);
    IF NOT v_target.is_active OR COALESCE((v_target_block->>'blocked')::boolean, false) THEN
      RAISE EXCEPTION 'FORBIDDEN: Unblock this account before crediting new keys (use Settle Due Only / 0 keys to record payment first)';
    END IF;
  END IF;

  v_sender_avail := v_sender_qa.quota_limit - v_sender_qa.consumed;
  IF v_keys_credit > 0 AND v_keys_credit > v_sender_avail THEN
    RAISE EXCEPTION 'INSUFFICIENT_QUOTA: Crediting % keys exceeds your available balance (%)', v_keys_credit, v_sender_avail;
  END IF;

  IF v_keys_credit > 0 THEN
    UPDATE public.quota_accounts
    SET quota_limit = quota_limit - v_keys_credit,
        allocated_out = allocated_out + v_keys_credit
    WHERE user_id = v_actor_id;

    UPDATE public.quota_accounts
    SET quota_limit = quota_limit + v_keys_credit,
        total_paid = total_paid + v_clean_amount
    WHERE user_id = p_user_id;

    INSERT INTO public.quota_logs (target_user_id, actor_id, previous_limit, new_limit, delta, reason)
    VALUES
      (p_user_id, v_actor_id, v_target_qa.quota_limit, v_target_qa.quota_limit + v_keys_credit, v_keys_credit, format('Mark Paid ₹%s (+%s keys)', v_clean_amount, v_keys_credit)),
      (v_actor_id, v_actor_id, v_sender_qa.quota_limit, v_sender_qa.quota_limit - v_keys_credit, -v_keys_credit, format('Credited %s keys on payment ₹%s (%s)', v_keys_credit, v_clean_amount, v_target.email));
  ELSE
    UPDATE public.quota_accounts
    SET total_paid = total_paid + v_clean_amount
    WHERE user_id = p_user_id;
  END IF;

  INSERT INTO public.payment_settlements (
    user_id, recorded_by, amount_paid, rate_applied, keys_credited, previous_due_amount, notes
  )
  VALUES (
    p_user_id,
    v_actor_id,
    v_clean_amount,
    v_rate,
    v_keys_credit,
    COALESCE((v_billing_before->>'due_amount')::numeric, 0),
    COALESCE(p_notes, '')
  );

  v_billing_after := public.get_user_billing_summary(p_user_id);

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'PAYMENT_MARKED_PAID',
    'profile',
    p_user_id::text,
    jsonb_build_object(
      'amount_paid', v_clean_amount,
      'rate_applied', v_rate,
      'keys_credited', v_keys_credit,
      'previous_due_amount', COALESCE((v_billing_before->>'due_amount')::numeric, 0),
      'new_due_amount', COALESCE((v_billing_after->>'due_amount')::numeric, 0),
      'notes', COALESCE(p_notes, '')
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'amount_paid', v_clean_amount,
    'rate_applied', v_rate,
    'keys_credited', v_keys_credit,
    'new_due_amount', COALESCE((v_billing_after->>'due_amount')::numeric, 0),
    'new_wallet_credit', COALESCE((v_billing_after->>'wallet_credit_remaining')::numeric, 0),
    'new_available_quota', public.get_available_quota(p_user_id)
  );
END;
$$;

-- 6. Update generate_license_key (enforce allow_extended_duration + effective block check)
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
  v_allow_extended boolean := false;
  v_max_days integer := 30;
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
    v_max_days := LEAST(3650, GREATEST(1, v_max_days));
  ELSE
    v_max_days := LEAST(30, GREATEST(1, v_max_days));
  END IF;

  IF p_duration_days IS NULL OR p_duration_days <= 0 OR p_duration_days > 3650 THEN
    RAISE EXCEPTION 'INVALID_DURATION: Duration must be between 1 and 3650 days';
  END IF;
  IF v_role <> 'owner'::public.app_role AND p_duration_days > v_max_days THEN
    RAISE EXCEPTION 'INVALID_DURATION: Maximum allowed key duration for your role is % days (Monthly limit enforced unless extended by Owner)', v_max_days;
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

-- 7. Harden license mutations against Owner-locked keys, path traversal, and blocked capture uploads
CREATE OR REPLACE FUNCTION public.revoke_license_key(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_lic public.license_keys%ROWTYPE;
  v_reason text := COALESCE(NULLIF(trim(p_reason), ''), 'Blocked/revoked by administrator');
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_role = 'seller'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Sellers cannot revoke license keys';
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
    RAISE EXCEPTION 'FORBIDDEN: This key is locked by the Owner';
  END IF;

  UPDATE public.license_keys
  SET status = 'revoked'::public.license_status,
      revoked_at = now(),
      revoked_reason = v_reason
  WHERE id = p_license_id;

  INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
  VALUES (p_license_id, v_actor_id, 'KEY_REVOKED'::public.key_log_event, jsonb_build_object('reason', v_reason));

  RETURN jsonb_build_object('id', p_license_id, 'status', 'revoked', 'revoked_reason', v_reason);
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_license_key(p_license_id uuid, p_new_assignee_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_lic public.license_keys%ROWTYPE;
  v_target_active boolean;
  v_target_block jsonb;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_role = 'seller'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Sellers cannot transfer license keys';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;
  IF NOT public.can_access_user(p_new_assignee_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target assignee is outside your branch';
  END IF;

  SELECT is_active INTO v_target_active FROM public.profiles WHERE id = p_new_assignee_id;
  v_target_block := public.get_effective_block_status(p_new_assignee_id);
  IF NOT COALESCE(v_target_active, false) OR COALESCE((v_target_block->>'blocked')::boolean, false) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target user is disabled or does not exist';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
  END IF;
  IF v_role <> 'owner'::public.app_role
     AND v_lic.status = 'blocked'::public.license_status
     AND v_lic.blocked_by_role = 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot transfer an Owner-blocked license key';
  END IF;

  UPDATE public.license_keys
  SET assigned_to = p_new_assignee_id
  WHERE id = p_license_id;

  INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
  VALUES (
    p_license_id,
    v_actor_id,
    'KEY_TRANSFERRED'::public.key_log_event,
    jsonb_build_object('from_user', v_lic.assigned_to, 'to_user', p_new_assignee_id)
  );

  RETURN jsonb_build_object('id', p_license_id, 'assigned_to', p_new_assignee_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_device_binding(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_allow_seller boolean := false;
  v_lic public.license_keys%ROWTYPE;
  v_reason text := COALESCE(NULLIF(trim(p_reason), ''), 'Device binding reset');
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;

  SELECT COALESCE((value)::boolean, false)
  INTO v_allow_seller
  FROM public.system_settings
  WHERE key = 'allow_seller_device_reset';

  IF v_role = 'seller'::public.app_role AND NOT v_allow_seller THEN
    RAISE EXCEPTION 'FORBIDDEN: Sellers must request device reset from upline or enable allow_seller_device_reset';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
  END IF;
  IF v_role <> 'owner'::public.app_role
     AND v_lic.status = 'blocked'::public.license_status
     AND v_lic.blocked_by_role = 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot reset HWID on an Owner-blocked license key';
  END IF;

  UPDATE public.license_keys
  SET hwid_hash = NULL,
      device_name = NULL,
      activation_count = 0,
      metadata = (COALESCE(metadata, '{}'::jsonb) - 'device_reset_requested' - 'device_reset_reason' - 'device_reset_requested_at' - 'device_reset_requested_by' - 'legacy_installation_id')
  WHERE id = p_license_id;

  INSERT INTO public.key_logs (license_id, actor_id, event_type, device_name, details)
  VALUES (
    p_license_id,
    v_actor_id,
    'DEVICE_RESET'::public.key_log_event,
    v_lic.device_name,
    jsonb_build_object('reason', v_reason, 'previous_device', v_lic.device_name)
  );

  RETURN jsonb_build_object('id', p_license_id, 'reset', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.register_image_capture(
  p_license_id uuid,
  p_storage_path text,
  p_file_name text,
  p_content_type text,
  p_file_size bigint,
  p_capture_type text,
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_id uuid;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;
  IF p_storage_path IS NULL
     OR position('..' in p_storage_path) > 0
     OR position(chr(92) in p_storage_path) > 0
     OR p_storage_path !~ ('^' || p_license_id::text || '/[a-zA-Z0-9._/-]+$') THEN
    RAISE EXCEPTION 'INVALID_PATH: Storage path must be strictly scoped under license_id/ without traversal';
  END IF;
  IF p_content_type NOT IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain') THEN
    RAISE EXCEPTION 'INVALID_MIME_TYPE: Unsupported content type %', p_content_type;
  END IF;
  IF p_file_size IS NULL OR p_file_size <= 0 OR p_file_size > 10485760 THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: File size must be between 1 byte and 10 MiB';
  END IF;

  INSERT INTO public.image_captures (
    license_id, uploaded_by, storage_path, file_name, content_type, file_size, capture_type, notes
  )
  VALUES (
    p_license_id, v_actor_id, p_storage_path, p_file_name, p_content_type, p_file_size, p_capture_type, COALESCE(p_notes, '')
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id, 'license_id', p_license_id, 'storage_path', p_storage_path);
END;
$$;

CREATE OR REPLACE FUNCTION public.service_verify_capture_license(
  p_key_hash text,
  p_hwid_hash text,
  p_legacy_hwid_hash text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_lic public.license_keys%ROWTYPE;
  v_creator_block jsonb;
  v_assignee_block jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: Service role required';
  END IF;

  SELECT lk.* INTO v_lic
  FROM private.license_secrets ls
  JOIN public.license_keys lk ON lk.id = ls.license_id
  WHERE ls.key_hash = p_key_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Invalid license key');
  END IF;
  IF v_lic.status <> 'active'::public.license_status THEN
    RETURN jsonb_build_object('ok', false, 'error', 'License status is ' || v_lic.status);
  END IF;
  v_creator_block := public.get_effective_block_status(v_lic.created_by);
  v_assignee_block := public.get_effective_block_status(v_lic.assigned_to);
  IF COALESCE((v_creator_block->>'blocked')::boolean, false)
     OR COALESCE((v_assignee_block->>'blocked')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Account or upline branch is blocked');
  END IF;
  IF v_lic.expires_at IS NOT NULL AND v_lic.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'License expired');
  END IF;
  IF v_lic.hwid_hash IS NOT NULL
     AND v_lic.hwid_hash <> p_hwid_hash
     AND (p_legacy_hwid_hash IS NULL OR v_lic.hwid_hash <> p_legacy_hwid_hash) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Device mismatch');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_lic.id,
    'created_by', v_lic.created_by,
    'assigned_to', v_lic.assigned_to,
    'key_prefix', v_lic.key_prefix,
    'key_name', v_lic.key_name
  );
END;
$$;

-- 8. Explicit least-privilege EXECUTE Lockdown across ALL public RPC functions
DO $$
DECLARE
  v_fn record;
  v_public_allowed text[] := ARRAY['get_latest_release', 'get_portal_support_links', 'get_portal_installer_links'];
  v_service_only text[] := ARRAY[
    'create_downline_user',
    'service_bootstrap_owner',
    'service_process_license_check',
    'service_verify_capture_license',
    'get_effective_block_status'
  ];
BEGIN
  FOR v_fn IN
    SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.proname NOT IN ('prevent_log_mutation', 'set_updated_at')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated', v_fn.proname, v_fn.args);
    IF v_fn.proname = ANY(v_public_allowed) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO anon, authenticated, service_role', v_fn.proname, v_fn.args);
    ELSIF v_fn.proname = ANY(v_service_only) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role', v_fn.proname, v_fn.args);
    ELSE
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated, service_role', v_fn.proname, v_fn.args);
    END IF;
  END LOOP;
END $$;
