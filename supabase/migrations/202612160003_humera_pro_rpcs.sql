-- 202612160003_humera_pro_rpcs.sql
-- Transactional RPC functions for hierarchy, quotas, licenses, analytics, releases, and settings.

CREATE OR REPLACE FUNCTION public.get_available_quota(p_user_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT GREATEST(
    0,
    COALESCE((SELECT qa.quota_limit - qa.consumed FROM public.quota_accounts qa WHERE qa.user_id = p_user_id), 0)
    - COALESCE((
      SELECT SUM(cqa.quota_limit)::integer
      FROM public.profiles cp
      JOIN public.quota_accounts cqa ON cqa.user_id = cp.id
      WHERE cp.parent_id = p_user_id
    ), 0)
  );
$$;

-- 1. create_downline_user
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
  v_child_alloc integer;
  v_available integer;
  v_email text := lower(trim(COALESCE(p_email, '')));
  v_name text := trim(COALESCE(p_full_name, ''));
  v_quota integer := COALESCE(p_initial_quota, 0);
BEGIN
  -- If called with a user JWT, never trust p_actor_id.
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

  -- Verify auth.users row exists before inserting profile
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'INVALID_USER: Auth user does not exist';
  END IF;

  -- Lock parent quota row to serialize concurrent child creation + quota allocation
  SELECT * INTO v_parent_qa
  FROM public.quota_accounts
  WHERE user_id = v_actor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QUOTA_MISSING: Parent quota account not found';
  END IF;

  SELECT COALESCE(SUM(cqa.quota_limit), 0)::integer
  INTO v_child_alloc
  FROM public.profiles cp
  JOIN public.quota_accounts cqa ON cqa.user_id = cp.id
  WHERE cp.parent_id = v_actor_id;

  v_available := v_parent_qa.quota_limit - v_parent_qa.consumed - v_child_alloc;
  IF v_quota > v_available THEN
    RAISE EXCEPTION 'INSUFFICIENT_QUOTA: Requested % exceeds available quota %', v_quota, v_available;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role, parent_id, is_active)
  VALUES (p_user_id, v_email, v_name, v_child_role, v_actor_id, true);

  INSERT INTO public.quota_accounts (user_id, quota_limit, consumed)
  VALUES (p_user_id, v_quota, 0);

  IF v_quota > 0 THEN
    INSERT INTO public.quota_logs (target_user_id, actor_id, previous_limit, new_limit, delta, reason)
    VALUES (p_user_id, v_actor_id, 0, v_quota, v_quota, 'Initial quota on user creation');

    INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
    VALUES (
      NULL,
      v_actor_id,
      'QUOTA_UPDATED'::public.key_log_event,
      jsonb_build_object('target_user_id', p_user_id, 'previous_limit', 0, 'new_limit', v_quota)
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

-- 2. deactivate_downline_user (toggle active state in downline)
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

  UPDATE public.profiles
  SET is_active = COALESCE(p_is_active, false)
  WHERE id = p_target_user_id;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    CASE WHEN COALESCE(p_is_active, false) THEN 'USER_ACTIVATED' ELSE 'USER_DEACTIVATED' END,
    'profile',
    p_target_user_id::text,
    jsonb_build_object('reason', COALESCE(p_reason, ''), 'previous_active', v_target.is_active, 'new_active', COALESCE(p_is_active, false))
  );

  RETURN jsonb_build_object('id', p_target_user_id, 'is_active', COALESCE(p_is_active, false));
END;
$$;

-- 3. set_child_quota (transactional row-locked quota allocation)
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
  v_child public.profiles%ROWTYPE;
  v_parent_qa public.quota_accounts%ROWTYPE;
  v_child_qa public.quota_accounts%ROWTYPE;
  v_first_lock uuid;
  v_second_lock uuid;
  v_parent_other_children_sum integer;
  v_child_children_sum integer;
  v_parent_available_before integer;
  v_delta integer;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF p_child_id IS NULL OR p_child_id = v_actor_id THEN
    RAISE EXCEPTION 'INVALID_INPUT: Valid immediate child user ID required';
  END IF;
  IF p_new_limit IS NULL OR p_new_limit < 0 THEN
    RAISE EXCEPTION 'INVALID_QUOTA: Quota limit must be >= 0';
  END IF;

  SELECT * INTO v_child FROM public.profiles WHERE id = p_child_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Child profile not found';
  END IF;
  IF v_child.parent_id <> v_actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Quota can only be allocated to your immediate child accounts';
  END IF;

  -- Deterministic lock ordering to avoid deadlocks
  IF v_actor_id::text < p_child_id::text THEN
    v_first_lock := v_actor_id;
    v_second_lock := p_child_id;
  ELSE
    v_first_lock := p_child_id;
    v_second_lock := v_actor_id;
  END IF;

  PERFORM 1 FROM public.quota_accounts WHERE user_id = v_first_lock FOR UPDATE;
  PERFORM 1 FROM public.quota_accounts WHERE user_id = v_second_lock FOR UPDATE;

  SELECT * INTO v_parent_qa FROM public.quota_accounts WHERE user_id = v_actor_id;
  SELECT * INTO v_child_qa FROM public.quota_accounts WHERE user_id = p_child_id;

  IF v_parent_qa.user_id IS NULL OR v_child_qa.user_id IS NULL THEN
    RAISE EXCEPTION 'QUOTA_MISSING: Quota account missing for parent or child';
  END IF;

  SELECT COALESCE(SUM(cqa.quota_limit), 0)::integer
  INTO v_child_children_sum
  FROM public.profiles cp
  JOIN public.quota_accounts cqa ON cqa.user_id = cp.id
  WHERE cp.parent_id = p_child_id;

  IF p_new_limit < (v_child_qa.consumed + v_child_children_sum) THEN
    RAISE EXCEPTION 'QUOTA_BELOW_USED: New limit % is below child consumed (%) + sub-allocations (%)',
      p_new_limit, v_child_qa.consumed, v_child_children_sum;
  END IF;

  SELECT COALESCE(SUM(cqa.quota_limit), 0)::integer
  INTO v_parent_other_children_sum
  FROM public.profiles cp
  JOIN public.quota_accounts cqa ON cqa.user_id = cp.id
  WHERE cp.parent_id = v_actor_id
    AND cp.id <> p_child_id;

  v_parent_available_before := v_parent_qa.quota_limit - v_parent_qa.consumed - v_parent_other_children_sum;
  IF p_new_limit > v_parent_available_before THEN
    RAISE EXCEPTION 'INSUFFICIENT_QUOTA: Requested child limit % exceeds parent available pool %',
      p_new_limit, (v_parent_available_before - v_child_qa.quota_limit);
  END IF;

  v_delta := p_new_limit - v_child_qa.quota_limit;

  UPDATE public.quota_accounts
  SET quota_limit = p_new_limit
  WHERE user_id = p_child_id;

  INSERT INTO public.quota_logs (target_user_id, actor_id, previous_limit, new_limit, delta, reason)
  VALUES (p_child_id, v_actor_id, v_child_qa.quota_limit, p_new_limit, v_delta, COALESCE(p_reason, ''));

  INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
  VALUES (
    NULL,
    v_actor_id,
    'QUOTA_UPDATED'::public.key_log_event,
    jsonb_build_object(
      'target_user_id', p_child_id,
      'previous_limit', v_child_qa.quota_limit,
      'new_limit', p_new_limit,
      'delta', v_delta,
      'reason', COALESCE(p_reason, '')
    )
  );

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'QUOTA_UPDATED',
    'quota_account',
    p_child_id::text,
    jsonb_build_object('previous_limit', v_child_qa.quota_limit, 'new_limit', p_new_limit, 'delta', v_delta, 'reason', COALESCE(p_reason, ''))
  );

  RETURN jsonb_build_object(
    'user_id', p_child_id,
    'previous_limit', v_child_qa.quota_limit,
    'new_limit', p_new_limit,
    'delta', v_delta,
    'parent_available', v_parent_qa.quota_limit - v_parent_qa.consumed - v_parent_other_children_sum - p_new_limit
  );
END;
$$;

-- 4. adjust_owner_quota (Owner root quota pool management)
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
  v_child_alloc integer;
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

  SELECT COALESCE(SUM(cqa.quota_limit), 0)::integer
  INTO v_child_alloc
  FROM public.profiles cp
  JOIN public.quota_accounts cqa ON cqa.user_id = cp.id
  WHERE cp.parent_id = v_actor_id;

  IF p_new_limit < (v_qa.consumed + v_child_alloc) THEN
    RAISE EXCEPTION 'QUOTA_BELOW_USED: Limit % is below consumed (%) + allocated (%)',
      p_new_limit, v_qa.consumed, v_child_alloc;
  END IF;

  v_delta := p_new_limit - v_qa.quota_limit;

  UPDATE public.quota_accounts
  SET quota_limit = p_new_limit
  WHERE user_id = v_actor_id;

  INSERT INTO public.quota_logs (target_user_id, actor_id, previous_limit, new_limit, delta, reason)
  VALUES (v_actor_id, v_actor_id, v_qa.quota_limit, p_new_limit, v_delta, COALESCE(p_reason, 'Owner pool adjusted'));

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (v_actor_id, 'OWNER_QUOTA_ADJUSTED', 'quota_account', v_actor_id::text, jsonb_build_object('previous_limit', v_qa.quota_limit, 'new_limit', p_new_limit));

  RETURN jsonb_build_object('user_id', v_actor_id, 'previous_limit', v_qa.quota_limit, 'new_limit', p_new_limit, 'available', p_new_limit - v_qa.consumed - v_child_alloc);
END;
$$;

-- 5. generate_license_key (128+ bit CSPRNG key generation with transactional quota lock)
CREATE OR REPLACE FUNCTION public.generate_license_key(
  p_duration_days integer,
  p_assigned_to uuid DEFAULT NULL,
  p_starts_on_activation boolean DEFAULT true,
  p_max_devices integer DEFAULT 1,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_assignee uuid;
  v_assignee_active boolean;
  v_qa public.quota_accounts%ROWTYPE;
  v_child_alloc integer;
  v_available integer;
  v_format text;
  v_x_count integer := 0;
  v_hex text;
  v_hex_idx integer := 1;
  v_ch text;
  v_key text := '';
  v_i integer;
  v_key_hash text;
  v_key_prefix text;
  v_license_id uuid;
  v_expires_at timestamptz := NULL;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF p_duration_days IS NULL OR p_duration_days <= 0 OR p_duration_days > 3650 THEN
    RAISE EXCEPTION 'INVALID_DURATION: Duration must be between 1 and 3650 days';
  END IF;
  IF COALESCE(p_max_devices, 1) < 1 OR COALESCE(p_max_devices, 1) > 10 THEN
    RAISE EXCEPTION 'INVALID_MAX_DEVICES: max_devices must be between 1 and 10';
  END IF;

  v_assignee := COALESCE(p_assigned_to, v_actor_id);
  IF NOT public.can_access_user(v_assignee) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target assignee is outside your branch';
  END IF;
  SELECT is_active INTO v_assignee_active FROM public.profiles WHERE id = v_assignee;
  IF NOT COALESCE(v_assignee_active, false) THEN
    RAISE EXCEPTION 'FORBIDDEN: Assignee account is disabled';
  END IF;

  -- Lock creator quota row to prevent concurrent overspending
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

  -- Count X placeholders (each hex digit = 4 bits, >=32 X => >=128 bits entropy)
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

  v_key_hash := encode(extensions.digest(convert_to(upper(v_key), 'utf8'), 'sha256'), 'hex');
  IF length(v_key) > 22 THEN
    v_key_prefix := substr(v_key, 1, 15) || '-****-****-' || right(v_key, 8);
  ELSE
    v_key_prefix := substr(v_key, 1, 8) || '-****-' || right(v_key, 4);
  END IF;

  IF NOT COALESCE(p_starts_on_activation, true) THEN
    v_expires_at := now() + make_interval(days => p_duration_days);
  END IF;

  UPDATE public.quota_accounts
  SET consumed = consumed + 1
  WHERE user_id = v_actor_id;

  INSERT INTO public.license_keys (
    key_prefix,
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
    v_actor_id,
    v_assignee,
    'draft'::public.license_status,
    p_duration_days,
    COALESCE(p_starts_on_activation, true),
    v_expires_at,
    COALESCE(p_max_devices, 1),
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO v_license_id;

  INSERT INTO private.license_secrets (license_id, key_hash, format_template)
  VALUES (v_license_id, v_key_hash, v_format);

  INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
  VALUES (
    v_license_id,
    v_actor_id,
    'KEY_GENERATED'::public.key_log_event,
    jsonb_build_object(
      'key_prefix', v_key_prefix,
      'duration_days', p_duration_days,
      'starts_on_activation', COALESCE(p_starts_on_activation, true),
      'assigned_to', v_assignee
    )
  );

  RETURN jsonb_build_object(
    'id', v_license_id,
    'license_key', v_key,
    'key_prefix', v_key_prefix,
    'status', 'draft',
    'duration_days', p_duration_days,
    'starts_on_activation', COALESCE(p_starts_on_activation, true),
    'assigned_to', v_assignee,
    'remaining_quota', v_available - 1
  );
END;
$$;

-- 6. publish_license_key
CREATE OR REPLACE FUNCTION public.publish_license_key(p_license_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_lic public.license_keys%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
  END IF;
  IF v_lic.status <> 'draft'::public.license_status THEN
    RAISE EXCEPTION 'INVALID_STATE: Only draft licenses can be published (current: %)', v_lic.status;
  END IF;

  UPDATE public.license_keys
  SET status = 'published'::public.license_status,
      published_at = now()
  WHERE id = p_license_id;

  INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
  VALUES (p_license_id, v_actor_id, 'KEY_PUBLISHED'::public.key_log_event, jsonb_build_object('key_prefix', v_lic.key_prefix));

  RETURN jsonb_build_object('id', p_license_id, 'status', 'published', 'published_at', now());
END;
$$;

-- 7. transfer_license_key
CREATE OR REPLACE FUNCTION public.transfer_license_key(p_license_id uuid, p_new_assignee_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_lic public.license_keys%ROWTYPE;
  v_target_active boolean;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;
  IF NOT public.can_access_user(p_new_assignee_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target assignee is outside your branch';
  END IF;

  SELECT is_active INTO v_target_active FROM public.profiles WHERE id = p_new_assignee_id;
  IF NOT COALESCE(v_target_active, false) THEN
    RAISE EXCEPTION 'FORBIDDEN: Target user is disabled or does not exist';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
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

-- 8. revoke_license_key
CREATE OR REPLACE FUNCTION public.revoke_license_key(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_lic public.license_keys%ROWTYPE;
  v_reason text := COALESCE(NULLIF(trim(p_reason), ''), 'Revoked by administrator');
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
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

-- 9. block_license_key
CREATE OR REPLACE FUNCTION public.block_license_key(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_lic public.license_keys%ROWTYPE;
  v_reason text := COALESCE(NULLIF(trim(p_reason), ''), 'Blocked by administrator');
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;

  SELECT * INTO v_lic FROM public.license_keys WHERE id = p_license_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: License not found';
  END IF;

  UPDATE public.license_keys
  SET status = 'blocked'::public.license_status,
      revoked_reason = v_reason
  WHERE id = p_license_id;

  INSERT INTO public.key_logs (license_id, actor_id, event_type, details)
  VALUES (p_license_id, v_actor_id, 'KEY_BLOCKED'::public.key_log_event, jsonb_build_object('reason', v_reason));

  RETURN jsonb_build_object('id', p_license_id, 'status', 'blocked', 'revoked_reason', v_reason);
END;
$$;

-- 10. reset_device_binding & request_device_reset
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

CREATE OR REPLACE FUNCTION public.request_device_reset(p_license_id uuid, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_reason text := COALESCE(NULLIF(trim(p_reason), ''), 'Seller requested device reset');
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF NOT public.can_access_license(p_license_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: License is outside your branch';
  END IF;

  UPDATE public.license_keys
  SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
    'device_reset_requested', true,
    'device_reset_reason', v_reason,
    'device_reset_requested_at', now(),
    'device_reset_requested_by', v_actor_id
  )
  WHERE id = p_license_id;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (v_actor_id, 'DEVICE_RESET_REQUESTED', 'license_key', p_license_id::text, jsonb_build_object('reason', v_reason));

  RETURN jsonb_build_object('id', p_license_id, 'requested', true);
END;
$$;

-- 11. register_image_capture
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
  IF p_storage_path IS NULL OR p_storage_path NOT LIKE (p_license_id::text || '/%') THEN
    RAISE EXCEPTION 'INVALID_PATH: Storage path must be scoped under license_id/';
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

-- 12. get_branch_analytics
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

-- 13. get_owner_analytics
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
        SELECT kl.id, kl.license_id, lk.key_prefix, kl.actor_id, pr.email AS actor_email, kl.event_type, kl.device_name, kl.details, kl.created_at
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

-- 14. get_latest_release (publicly readable latest published release)
CREATE OR REPLACE FUNCTION public.get_latest_release(p_channel text DEFAULT 'stable')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (
      SELECT jsonb_build_object(
        'id', ar.id,
        'version', ar.version,
        'release_channel', ar.release_channel,
        'download_url', ar.download_url,
        'file_name', ar.file_name,
        'file_size', ar.file_size,
        'sha256', ar.sha256,
        'release_notes', ar.release_notes,
        'is_latest', ar.is_latest,
        'is_mandatory', ar.is_mandatory,
        'is_published', ar.is_published,
        'min_supported_version', ar.min_supported_version,
        'published_at', ar.published_at
      )
      FROM public.app_releases ar
      WHERE ar.is_published = true
        AND ar.release_channel = COALESCE(NULLIF(trim(p_channel), ''), 'stable')
      ORDER BY ar.is_latest DESC, ar.published_at DESC NULLS LAST, ar.created_at DESC
      LIMIT 1
    ),
    'null'::jsonb
  );
$$;

-- 15. publish_app_release (Owner-only release management)
CREATE OR REPLACE FUNCTION public.publish_app_release(
  p_version text,
  p_release_channel text,
  p_download_url text,
  p_file_name text,
  p_file_size bigint,
  p_sha256 text,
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
BEGIN
  IF v_actor_id IS NULL OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Owner role required';
  END IF;
  IF trim(COALESCE(p_version, '')) = '' OR trim(COALESCE(p_download_url, '')) = '' OR trim(COALESCE(p_file_name, '')) = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: version, download_url, and file_name are required';
  END IF;
  IF COALESCE(p_sha256, '') !~ '^[a-fA-F0-9]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: SHA-256 must be 64 hex characters';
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
    trim(p_version), v_channel, trim(p_download_url), trim(p_file_name), p_file_size, lower(trim(p_sha256)),
    COALESCE(p_release_notes, ''), COALESCE(p_is_latest, true), COALESCE(p_is_mandatory, false),
    COALESCE(p_is_published, true), NULLIF(trim(COALESCE(p_min_supported_version, '')), ''),
    v_actor_id, CASE WHEN COALESCE(p_is_published, true) THEN now() ELSE NULL END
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
      published_at = COALESCE(app_releases.published_at, EXCLUDED.published_at)
  RETURNING id INTO v_id;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'RELEASE_SAVED',
    'app_release',
    v_id::text,
    jsonb_build_object('version', p_version, 'channel', v_channel, 'is_published', p_is_published, 'is_latest', p_is_latest)
  );

  RETURN jsonb_build_object('id', v_id, 'version', trim(p_version), 'release_channel', v_channel, 'is_published', COALESCE(p_is_published, true));
END;
$$;

-- 16. update_system_setting (Owner-only configurable settings)
CREATE OR REPLACE FUNCTION public.update_system_setting(p_key text, p_value jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_fmt text;
BEGIN
  IF v_actor_id IS NULL OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Owner role required';
  END IF;
  IF p_key NOT IN ('license_format', 'offline_grace_hours', 'allow_seller_device_reset', 'desktop_news') THEN
    RAISE EXCEPTION 'INVALID_SETTING: Unknown setting key %', p_key;
  END IF;

  IF p_key = 'license_format' THEN
    v_fmt := p_value #>> '{}';
    IF length(regexp_replace(COALESCE(v_fmt, ''), '[^X]', '', 'g')) < 32 THEN
      RAISE EXCEPTION 'INVALID_FORMAT: license_format must contain at least 32 X placeholders (>=128-bit entropy)';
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

-- Explicit RPC EXECUTE grants
REVOKE ALL ON FUNCTION public.get_available_quota(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_downline_user(uuid, text, text, integer, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.deactivate_downline_user(uuid, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_child_quota(uuid, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.adjust_owner_quota(integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.generate_license_key(integer, uuid, boolean, integer, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.publish_license_key(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.transfer_license_key(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_license_key(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.block_license_key(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reset_device_binding(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.request_device_reset(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_image_capture(uuid, text, text, text, bigint, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_branch_analytics(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_owner_analytics() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_latest_release(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.publish_app_release(text, text, text, text, bigint, text, text, boolean, boolean, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_system_setting(text, jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_available_quota(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_downline_user(uuid, text, text, integer, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.deactivate_downline_user(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_child_quota(uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_owner_quota(integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_license_key(integer, uuid, boolean, integer, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_license_key(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_license_key(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_license_key(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.block_license_key(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reset_device_binding(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_device_reset(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_image_capture(uuid, text, text, text, bigint, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_branch_analytics(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_owner_analytics() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_latest_release(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_app_release(text, text, text, text, bigint, text, text, boolean, boolean, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_system_setting(text, jsonb) TO authenticated;

-- ============================================================================
-- SERVICE-ROLE ONLY RPCs (For Edge Functions accessing private schema safely)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.service_bootstrap_owner(
  p_user_id uuid,
  p_email text,
  p_full_name text DEFAULT 'HUMERA PRO Owner',
  p_initial_quota integer DEFAULT 100000
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text := lower(trim(COALESCE(p_email, '')));
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: Service role required';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE role = 'owner'::public.app_role) THEN
    RAISE EXCEPTION 'OWNER_EXISTS: Owner account is already bootstrapped';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'INVALID_USER: Auth user does not exist';
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role, parent_id, is_active)
  VALUES (p_user_id, v_email, COALESCE(NULLIF(trim(p_full_name), ''), 'HUMERA PRO Owner'), 'owner'::public.app_role, NULL, true);

  INSERT INTO public.quota_accounts (user_id, quota_limit, consumed)
  VALUES (p_user_id, GREATEST(0, COALESCE(p_initial_quota, 100000)), 0);

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (p_user_id, 'OWNER_BOOTSTRAPPED', 'profile', p_user_id::text, jsonb_build_object('email', v_email));

  RETURN jsonb_build_object('id', p_user_id, 'email', v_email, 'role', 'owner');
END;
$$;

CREATE OR REPLACE FUNCTION public.service_process_license_check(
  p_mode text,
  p_key_hash text,
  p_hwid_hash text,
  p_legacy_hwid_hash text DEFAULT NULL,
  p_device_name text DEFAULT NULL,
  p_installation_id text DEFAULT NULL,
  p_request_id text DEFAULT NULL,
  p_ip_address text DEFAULT NULL,
  p_app_version text DEFAULT NULL,
  p_platform text DEFAULT NULL,
  p_client_timestamp timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_lic public.license_keys%ROWTYPE;
  v_now timestamptz := now();
  v_offline_grace_hours integer := 0;
  v_desktop_news jsonb := '{"date":"","items":[]}'::jsonb;
  v_expires_at timestamptz;
  v_left_days integer := 0;
  v_event public.key_log_event;
  v_migrated boolean := false;
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: Service role required';
  END IF;

  -- Replay check when request_id is supplied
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

  SELECT COALESCE((SELECT (value)::integer FROM public.system_settings WHERE key = 'offline_grace_hours'), 0)
  INTO v_offline_grace_hours;

  SELECT COALESCE((SELECT value FROM public.system_settings WHERE key = 'desktop_news'), '{"date":"","items":[]}'::jsonb)
  INTO v_desktop_news;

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
    RETURN jsonb_build_object('ok', false, 'code', 'LICENSE_BLOCKED', 'reason', COALESCE(v_lic.revoked_reason, 'This license is currently blocked.'), 'rejected', true);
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

  -- Check HWID binding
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
    -- Already bound to a device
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
    v_lic.id,
    NULL,
    v_event,
    p_ip_address,
    p_device_name,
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
    'News', v_desktop_news
  );
END;
$$;

REVOKE ALL ON FUNCTION public.service_bootstrap_owner(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.service_process_license_check(text, text, text, text, text, text, text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_bootstrap_owner(uuid, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.service_process_license_check(text, text, text, text, text, text, text, text, text, text, timestamptz) TO service_role;
