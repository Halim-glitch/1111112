-- ============================================================================
-- HUMERA PRO — Billing Wallet, Dues Tracking, Mark Paid Top-Up & Key Cleanup
-- 1. user_payment_rates downline visibility + set_branch_user_rate
-- 2. quota_accounts monetary tracking (initial_balance, total_paid)
-- 3. payment_settlements ledger + record_user_payment (Mark Paid + key top-up)
-- 4. get_user_billing_summary integrated into branch & owner analytics
-- 5. create_downline_user upgraded with optional p_initial_balance & p_rate_per_key
-- 6. cleanup_license_keys RPC (expired demo / expired all / old blocked keys)
-- ============================================================================

-- 1. Allow upper roles to view & set rates for their downline branch users
DROP POLICY IF EXISTS user_payment_rates_select_policy ON public.user_payment_rates;
CREATE POLICY user_payment_rates_select_policy ON public.user_payment_rates
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND (
      user_id = (SELECT auth.uid())
      OR public.current_user_role() = 'owner'::public.app_role
      OR public.can_access_user(user_id)
    )
  );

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
  IF p_rate_per_key IS NOT NULL AND p_rate_per_key < 0 THEN
    RAISE EXCEPTION 'INVALID_RATE: Rate cannot be negative';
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

-- 2. Monetary wallet & settlement ledger
ALTER TABLE public.quota_accounts
  ADD COLUMN IF NOT EXISTS initial_balance numeric(14,2) NOT NULL DEFAULT 0 CHECK (initial_balance >= 0),
  ADD COLUMN IF NOT EXISTS total_paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_paid >= 0);

CREATE TABLE IF NOT EXISTS public.payment_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  recorded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  amount_paid numeric(14,2) NOT NULL CHECK (amount_paid > 0),
  rate_applied numeric(12,2) NOT NULL CHECK (rate_applied >= 0),
  keys_credited integer NOT NULL DEFAULT 0 CHECK (keys_credited >= 0),
  previous_due_amount numeric(14,2) NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payment_settlements_user_idx ON public.payment_settlements(user_id, created_at DESC);

REVOKE ALL ON public.payment_settlements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payment_settlements TO authenticated;
ALTER TABLE public.payment_settlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payment_settlements_select_policy ON public.payment_settlements;
CREATE POLICY payment_settlements_select_policy ON public.payment_settlements
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND (
      user_id = (SELECT auth.uid())
      OR public.can_access_user(user_id)
    )
  );

-- 3. Billing calculation helper per user subtree
CREATE OR REPLACE FUNCTION public.get_user_billing_summary(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prof public.profiles%ROWTYPE;
  v_qa public.quota_accounts%ROWTYPE;
  v_rate numeric(12,2) := 0;
  v_subtree_ids uuid[];
  v_billable_keys integer := 0;
  v_demo_keys integer := 0;
  v_gross numeric(14,2) := 0;
  v_covered numeric(14,2) := 0;
  v_due numeric(14,2) := 0;
  v_credit_remaining numeric(14,2) := 0;
  v_due_keys integer := 0;
BEGIN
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
  INTO v_billable_keys, v_demo_keys
  FROM public.license_keys
  WHERE created_by = ANY(v_subtree_ids);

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

-- 4. Upgrade create_downline_user to accept initial balance (₹) & per-key rate
DROP FUNCTION IF EXISTS public.create_downline_user(uuid, text, text, integer, uuid);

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
  v_actor_id uuid;
  v_actor public.profiles%ROWTYPE;
  v_child_role public.app_role;
  v_parent_qa public.quota_accounts%ROWTYPE;
  v_available integer;
  v_email text := lower(trim(COALESCE(p_email, '')));
  v_name text := trim(COALESCE(p_full_name, ''));
  v_init_bal numeric(14,2) := GREATEST(0, COALESCE(p_initial_balance, 0));
  v_rate numeric(12,2) := CASE WHEN p_rate_per_key IS NOT NULL AND p_rate_per_key >= 0 THEN ROUND(p_rate_per_key::numeric, 2) ELSE NULL END;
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

  -- If caller supplied Initial Balance (₹) + Rate (>0) and left initial quota 0, auto-compute key balance
  IF v_quota = 0 AND v_init_bal > 0 AND COALESCE(v_rate, 0) > 0 THEN
    v_quota := floor(v_init_bal / v_rate)::integer;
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

-- 5. Mark Paid / Record Payment Settlement + Credit Keys back to recipient wallet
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
  v_first_lock uuid;
  v_second_lock uuid;
  v_sender_qa public.quota_accounts%ROWTYPE;
  v_target_qa public.quota_accounts%ROWTYPE;
  v_billing_before jsonb;
  v_rate numeric(12,2);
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
  IF v_clean_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Payment amount must be greater than 0';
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

  IF p_credit_keys IS NOT NULL THEN
    v_keys_credit := GREATEST(0, p_credit_keys);
  ELSIF v_rate > 0 THEN
    v_keys_credit := floor(v_clean_amount / v_rate)::integer;
  ELSE
    v_keys_credit := 0;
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

-- 6. Database Load Control: Batch Key Cleanup RPC (Expired Demo / Expired All / Old Blocked)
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
  ELSIF v_mode = 'expired_all' THEN
    DELETE FROM public.license_keys lk
    WHERE (lk.status = 'expired'::public.license_status OR (lk.expires_at IS NOT NULL AND lk.expires_at <= now()))
      AND (v_role = 'owner'::public.app_role OR (public.can_access_license(lk.id) AND lk.blocked_by_role IS DISTINCT FROM 'owner'::public.app_role));
  ELSE
    DELETE FROM public.license_keys lk
    WHERE lk.status = 'blocked'::public.license_status
      AND COALESCE(lk.blocked_at, lk.updated_at, lk.created_at) <= v_cutoff
      AND (v_role = 'owner'::public.app_role OR (public.can_access_license(lk.id) AND lk.blocked_by_role IS DISTINCT FROM 'owner'::public.app_role));
  END IF;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;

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

-- 7. Update analytics RPCs so every user row includes billing/dues summary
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
    'billing', public.get_user_billing_summary(v_root),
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
        'initial_balance', COALESCE(qa.initial_balance, 0),
        'total_paid', COALESCE(qa.total_paid, 0),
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
          (SELECT count(*) FROM public.license_keys lk WHERE (lk.created_by = p.id OR lk.assigned_to = p.id) AND lk.status = 'active') AS active_keys,
          public.get_user_billing_summary(p.id) AS billing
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
          (SELECT count(*) FROM public.license_keys lk WHERE lk.created_by = p.id AND lk.status = 'active') AS active_keys,
          public.get_user_billing_summary(p.id) AS billing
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

REVOKE ALL ON FUNCTION public.set_branch_user_rate(uuid, numeric, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_user_billing_summary(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_user_payment(uuid, numeric, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cleanup_license_keys(text, integer) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.set_branch_user_rate(uuid, numeric, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_billing_summary(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_user_payment(uuid, numeric, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_license_keys(text, integer) TO authenticated;
