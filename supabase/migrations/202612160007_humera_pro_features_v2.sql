-- ============================================================================
-- HUMERA PRO — V2 Feature Upgrade Migration
-- Custom key names + uniqueness check, Admin branch activity visibility,
-- Role payment rates, Portal notifications/due reminders, Booking success capture type.
-- ============================================================================

-- 1. Custom human-readable key names with case-insensitive uniqueness
ALTER TABLE public.license_keys
  ADD COLUMN IF NOT EXISTS key_name text;

CREATE UNIQUE INDEX IF NOT EXISTS license_keys_key_name_uidx
  ON public.license_keys (lower(trim(key_name)))
  WHERE key_name IS NOT NULL AND trim(key_name) <> '';

-- Check key name availability RPC
CREATE OR REPLACE FUNCTION public.check_license_key_name_available(p_key_name text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_clean text := trim(COALESCE(p_key_name, ''));
  v_exists boolean := false;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_clean = '' THEN
    RETURN jsonb_build_object('available', true, 'clean_name', '');
  END IF;
  IF length(v_clean) < 2 OR length(v_clean) > 40 THEN
    RETURN jsonb_build_object(
      'available', false,
      'clean_name', v_clean,
      'reason', 'Key name must be between 2 and 40 characters.'
    );
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.license_keys WHERE lower(trim(key_name)) = lower(v_clean)
  ) INTO v_exists;

  IF v_exists THEN
    RETURN jsonb_build_object(
      'available', false,
      'clean_name', v_clean,
      'reason', format('A key named "%s" already exists. Please choose another name.', v_clean)
    );
  END IF;

  RETURN jsonb_build_object('available', true, 'clean_name', v_clean);
END;
$$;

-- Upgrade generate_license_key to support optional custom readable key_name
DROP FUNCTION IF EXISTS public.generate_license_key(integer, uuid, boolean, integer, jsonb);
DROP FUNCTION IF EXISTS public.generate_license_key(integer, uuid, boolean, integer, jsonb, text);

CREATE OR REPLACE FUNCTION public.generate_license_key(
  p_duration_days integer,
  p_assigned_to uuid DEFAULT NULL,
  p_starts_on_activation boolean DEFAULT true,
  p_max_devices integer DEFAULT 1,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_key_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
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
  v_slug text := '';
  v_rand_part text := '';
  v_meta jsonb := COALESCE(p_metadata, '{}'::jsonb);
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

  IF v_clean_name IS NOT NULL THEN
    IF length(v_clean_name) < 2 OR length(v_clean_name) > 40 THEN
      RAISE EXCEPTION 'INVALID_KEY_NAME: Key name must be between 2 and 40 characters';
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

  IF v_clean_name IS NOT NULL THEN
    v_slug := left(regexp_replace(upper(v_clean_name), '[^A-Z0-9]+', '', 'g'), 12);
  END IF;

  SELECT COALESCE(value #>> '{}', 'HUMERA-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX')
  INTO v_format
  FROM public.system_settings
  WHERE key = 'license_format';

  IF v_format IS NULL OR length(v_format) < 32 THEN
    v_format := 'HUMERA-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX';
  END IF;

  IF v_slug <> '' AND length(v_slug) >= 2 THEN
    v_rand_part := upper(encode(extensions.gen_random_bytes(12), 'hex'));
    v_key := 'HUMERA-' || v_slug || '-' || substr(v_rand_part, 1, 8) || '-' || substr(v_rand_part, 9, 8) || '-' || substr(v_rand_part, 17, 8);
    v_key_prefix := 'HUMERA-' || v_slug || '-****-' || right(v_key, 8);
    v_meta := v_meta || jsonb_build_object('key_name', v_clean_name);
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
    IF length(v_key) > 22 THEN
      v_key_prefix := substr(v_key, 1, 15) || '-****-****-' || right(v_key, 8);
    ELSE
      v_key_prefix := substr(v_key, 1, 8) || '-****-' || right(v_key, 4);
    END IF;
  END IF;

  v_key_hash := encode(extensions.digest(convert_to(upper(v_key), 'utf8'), 'sha256'), 'hex');

  IF NOT COALESCE(p_starts_on_activation, true) THEN
    v_expires_at := now() + make_interval(days => p_duration_days);
  END IF;

  UPDATE public.quota_accounts
  SET consumed = consumed + 1
  WHERE user_id = v_actor_id;

  INSERT INTO public.license_keys (
    key_prefix,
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
  VALUES (v_license_id, v_key_hash, v_format);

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

-- 2. Extend image_captures capture_type constraint to support booking_success captures
ALTER TABLE public.image_captures
  DROP CONSTRAINT IF EXISTS image_captures_capture_type_check;

ALTER TABLE public.image_captures
  ADD CONSTRAINT image_captures_capture_type_check CHECK (
    capture_type IN (
      'booking_success',
      'verification_screenshot',
      'activation_evidence',
      'failure_evidence',
      'device_record',
      'note_attachment'
    )
  );

-- 3. Role payment rates & portal notifications/due reminders
CREATE TABLE IF NOT EXISTS public.role_payment_rates (
  target_role public.app_role PRIMARY KEY CHECK (target_role IN ('admin', 'master', 'super_seller', 'seller')),
  rate_per_key numeric(12,2) NOT NULL DEFAULT 0 CHECK (rate_per_key >= 0),
  currency text NOT NULL DEFAULT 'INR',
  billing_cycle text NOT NULL DEFAULT 'per_key' CHECK (billing_cycle IN ('per_key', 'monthly', 'custom')),
  notes text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.role_payment_rates (target_role, rate_per_key, currency, billing_cycle, notes)
VALUES
  ('admin', 0, 'INR', 'per_key', ''),
  ('master', 0, 'INR', 'per_key', ''),
  ('super_seller', 0, 'INR', 'per_key', ''),
  ('seller', 0, 'INR', 'per_key', '')
ON CONFLICT (target_role) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.portal_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  message text NOT NULL,
  notification_type text NOT NULL DEFAULT 'alert' CHECK (
    notification_type IN ('due_reminder', 'rate_update', 'alert', 'announcement')
  ),
  target_role public.app_role CHECK (target_role IS NULL OR target_role IN ('admin', 'master', 'super_seller', 'seller')),
  target_user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  due_amount numeric(12,2) CHECK (due_amount IS NULL OR due_amount >= 0),
  due_date date,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS portal_notifications_active_idx
  ON public.portal_notifications(is_active, created_at DESC);

REVOKE ALL ON public.role_payment_rates, public.portal_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.role_payment_rates, public.portal_notifications TO authenticated;

ALTER TABLE public.role_payment_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS role_payment_rates_select_policy ON public.role_payment_rates;
CREATE POLICY role_payment_rates_select_policy ON public.role_payment_rates
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND (
      public.current_user_role() = 'owner'::public.app_role
      OR target_role = public.current_user_role()
    )
  );

DROP POLICY IF EXISTS portal_notifications_select_policy ON public.portal_notifications;
CREATE POLICY portal_notifications_select_policy ON public.portal_notifications
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND (
      public.current_user_role() = 'owner'::public.app_role
      OR (
        is_active = true
        AND (
          target_user_id = (SELECT auth.uid())
          OR (
            target_user_id IS NULL
            AND (target_role IS NULL OR target_role = public.current_user_role())
          )
        )
      )
    )
  );

-- RPCs for payment rates & portal notifications (Owner-only)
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
  v_summary text := '';
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;
  IF p_rates IS NULL OR jsonb_typeof(p_rates) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_RATES: p_rates must be a JSON array';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rates) LOOP
    v_role := (v_item->>'target_role')::public.app_role;
    IF v_role NOT IN ('admin', 'master', 'super_seller', 'seller') THEN
      RAISE EXCEPTION 'INVALID_ROLE: Rate role % must be admin, master, super_seller, or seller', v_role;
    END IF;
    v_rate := COALESCE((v_item->>'rate_per_key')::numeric(12,2), 0);
    IF v_rate < 0 THEN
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

    IF v_summary <> '' THEN
      v_summary := v_summary || ' • ';
    END IF;
    v_summary := v_summary || initcap(replace(v_role::text, '_', ' ')) || ': ' || v_currency || ' ' || v_rate;
  END LOOP;

  IF COALESCE(p_broadcast_notice, true) AND v_summary <> '' THEN
    UPDATE public.portal_notifications
    SET is_active = false
    WHERE notification_type = 'rate_update' AND is_active = true;

    INSERT INTO public.portal_notifications (
      title, message, notification_type, target_role, target_user_id, created_by
    )
    VALUES (
      'Updated Payment Rates Published',
      'Owner updated official per-key payment rates (' || v_summary || ').',
      'rate_update',
      NULL,
      NULL,
      v_actor_id
    );
  END IF;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (v_actor_id, 'PAYMENT_RATES_UPDATED', 'role_payment_rates', 'all', jsonb_build_object('rates', p_rates));

  RETURN jsonb_build_object('ok', true, 'summary', v_summary);
END;
$$;

CREATE OR REPLACE FUNCTION public.send_portal_notification(
  p_title text,
  p_message text,
  p_type text DEFAULT 'alert',
  p_target_role text DEFAULT NULL,
  p_target_user_id uuid DEFAULT NULL,
  p_due_amount numeric DEFAULT NULL,
  p_due_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_id uuid;
  v_role public.app_role := NULL;
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;
  IF trim(COALESCE(p_title, '')) = '' OR trim(COALESCE(p_message, '')) = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: Title and message are required';
  END IF;
  IF p_type NOT IN ('due_reminder', 'rate_update', 'alert', 'announcement') THEN
    RAISE EXCEPTION 'INVALID_TYPE: Invalid notification type %', p_type;
  END IF;
  IF NULLIF(trim(COALESCE(p_target_role, '')), '') IS NOT NULL THEN
    v_role := trim(p_target_role)::public.app_role;
  END IF;

  INSERT INTO public.portal_notifications (
    title, message, notification_type, target_role, target_user_id, due_amount, due_date, created_by
  )
  VALUES (
    trim(p_title), trim(p_message), p_type, v_role, p_target_user_id, p_due_amount, p_due_date, v_actor_id
  )
  RETURNING id INTO v_id;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'NOTIFICATION_SENT',
    'portal_notification',
    v_id::text,
    jsonb_build_object('type', p_type, 'target_role', p_target_role, 'target_user_id', p_target_user_id)
  );

  RETURN jsonb_build_object('id', v_id, 'ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_portal_notification(p_id uuid, p_is_active boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() OR public.current_user_role() <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Active Owner role required';
  END IF;

  UPDATE public.portal_notifications
  SET is_active = COALESCE(p_is_active, false)
  WHERE id = p_id;

  RETURN jsonb_build_object('id', p_id, 'is_active', COALESCE(p_is_active, false));
END;
$$;

-- 4. Upgrade get_branch_analytics to also return recent_activity (for Admin/Master/Super Seller visibility)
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
    ), '[]'::jsonb),
    'recent_activity', COALESCE((
      SELECT jsonb_agg(row_to_json(a))
      FROM (
        SELECT
          kl.id,
          kl.license_id,
          lk.key_prefix,
          lk.key_name,
          kl.actor_id,
          pr.email AS actor_email,
          pr.role AS actor_role,
          kl.event_type,
          kl.device_name,
          kl.details,
          kl.created_at
        FROM public.key_logs kl
        JOIN public.license_keys lk ON lk.id = kl.license_id
        LEFT JOIN public.profiles pr ON pr.id = kl.actor_id
        WHERE lk.created_by = ANY(v_branch_users) OR lk.assigned_to = ANY(v_branch_users)
        ORDER BY kl.created_at DESC
        LIMIT 50
      ) a
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

-- Grants on new & replaced RPCs
REVOKE ALL ON FUNCTION public.check_license_key_name_available(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.generate_license_key(integer, uuid, boolean, integer, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_role_payment_rates(jsonb, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.send_portal_notification(text, text, text, text, uuid, numeric, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.toggle_portal_notification(uuid, boolean) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.check_license_key_name_available(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_license_key(integer, uuid, boolean, integer, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_role_payment_rates(jsonb, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_portal_notification(text, text, text, text, uuid, numeric, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_portal_notification(uuid, boolean) TO authenticated;
