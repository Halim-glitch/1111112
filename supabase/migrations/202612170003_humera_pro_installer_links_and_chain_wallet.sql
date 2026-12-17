-- ============================================================================
-- HUMERA PRO — Login Download/Update Setup Links + Chain-Wise Wallet Guards
-- 1. Seed system_settings keys: download_setup_url, update_setup_url
-- 2. Public RPC get_portal_installer_links() + Owner RPC set_portal_installer_links()
-- 3. Branch isolation guard on direct RPC calls to get_user_billing_summary()
-- ============================================================================

INSERT INTO public.system_settings (key, value, description)
VALUES
  ('download_setup_url', '""'::jsonb, 'Public Download Setup (.exe) URL displayed on Login page'),
  ('update_setup_url', '""'::jsonb, 'Public Update Setup installer/package URL displayed on Login page')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_portal_installer_links()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'download_setup_url', COALESCE(
      NULLIF(trim(COALESCE((SELECT (value #>> '{}') FROM public.system_settings WHERE key = 'download_setup_url'), '')), ''),
      COALESCE((
        SELECT ar.download_url
        FROM public.app_releases ar
        WHERE ar.is_published = true
        ORDER BY ar.is_latest DESC, ar.published_at DESC NULLS LAST, ar.created_at DESC
        LIMIT 1
      ), '')
    ),
    'update_setup_url', COALESCE(
      trim(COALESCE((SELECT (value #>> '{}') FROM public.system_settings WHERE key = 'update_setup_url'), '')),
      ''
    ),
    'raw_download_setup_url', COALESCE(
      trim(COALESCE((SELECT (value #>> '{}') FROM public.system_settings WHERE key = 'download_setup_url'), '')),
      ''
    )
  );
$$;

REVOKE ALL ON FUNCTION public.get_portal_installer_links() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_portal_installer_links() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_portal_installer_links(
  p_download_setup_url text DEFAULT '',
  p_update_setup_url text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_dl text := trim(COALESCE(p_download_setup_url, ''));
  v_up text := trim(COALESCE(p_update_setup_url, ''));
BEGIN
  IF v_actor_id IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Active authenticated user required';
  END IF;
  IF v_role <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Only Owner can update portal Download/Update Setup links';
  END IF;
  IF v_dl <> '' AND v_dl !~* '^https?://' THEN
    RAISE EXCEPTION 'INVALID_URL: Download Setup URL must start with https:// or http://';
  END IF;
  IF v_up <> '' AND v_up !~* '^https?://' THEN
    RAISE EXCEPTION 'INVALID_URL: Update Setup URL must start with https:// or http://';
  END IF;

  INSERT INTO public.system_settings (key, value, description, updated_by, updated_at)
  VALUES ('download_setup_url', to_jsonb(v_dl), 'Public Download Setup (.exe) URL displayed on Login page', v_actor_id, now())
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_by = v_actor_id,
      updated_at = now();

  INSERT INTO public.system_settings (key, value, description, updated_by, updated_at)
  VALUES ('update_setup_url', to_jsonb(v_up), 'Public Update Setup installer/package URL displayed on Login page', v_actor_id, now())
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_by = v_actor_id,
      updated_at = now();

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_actor_id,
    'INSTALLER_LINKS_UPDATED',
    'system_settings',
    'installer_links',
    jsonb_build_object('download_setup_url', v_dl, 'update_setup_url', v_up)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'download_setup_url', v_dl,
    'update_setup_url', v_up
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_portal_installer_links(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_portal_installer_links(text, text) TO authenticated;

-- Harden direct get_user_billing_summary() calls with branch check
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
  v_billable_keys integer := 0;
  v_demo_keys integer := 0;
  v_gross numeric(14,2) := 0;
  v_covered numeric(14,2) := 0;
  v_due numeric(14,2) := 0;
  v_credit_remaining numeric(14,2) := 0;
  v_due_keys integer := 0;
BEGIN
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
