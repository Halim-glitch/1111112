-- 202612160002_humera_pro_rls_and_helpers.sql
-- Non-recursive hierarchy helpers, least-privilege permissions, and strict RLS policies.

CREATE OR REPLACE FUNCTION public.expected_child_role(p_role public.app_role)
RETURNS public.app_role
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE p_role
    WHEN 'owner'::public.app_role THEN 'admin'::public.app_role
    WHEN 'admin'::public.app_role THEN 'master'::public.app_role
    WHEN 'master'::public.app_role THEN 'super_seller'::public.app_role
    WHEN 'super_seller'::public.app_role THEN 'seller'::public.app_role
    ELSE NULL::public.app_role
  END;
$$;

CREATE OR REPLACE FUNCTION public.current_user_is_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT p.is_active FROM public.profiles p WHERE p.id = (SELECT auth.uid())),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = (SELECT auth.uid())
    AND p.is_active = true;
$$;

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

  -- Prevent cross-branch topology probing when called over RPC by non-owner users.
  IF v_uid IS NOT NULL AND p_ancestor_id <> v_uid AND public.current_user_role() <> 'owner'::public.app_role THEN
    RETURN false;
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

CREATE OR REPLACE FUNCTION public.can_access_user(p_target_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role public.app_role;
BEGIN
  IF v_uid IS NULL OR p_target_id IS NULL THEN
    RETURN false;
  END IF;

  IF NOT public.current_user_is_active() THEN
    RETURN false;
  END IF;

  IF v_uid = p_target_id THEN
    RETURN true;
  END IF;

  v_role := public.current_user_role();
  IF v_role = 'owner'::public.app_role THEN
    RETURN true;
  END IF;

  IF v_role = 'seller'::public.app_role THEN
    RETURN false;
  END IF;

  RETURN public.is_in_downline(v_uid, p_target_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.can_access_license(p_license_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role public.app_role;
  v_created_by uuid;
  v_assigned_to uuid;
BEGIN
  IF v_uid IS NULL OR p_license_id IS NULL THEN
    RETURN false;
  END IF;

  IF NOT public.current_user_is_active() THEN
    RETURN false;
  END IF;

  v_role := public.current_user_role();
  IF v_role = 'owner'::public.app_role THEN
    RETURN true;
  END IF;

  SELECT lk.created_by, lk.assigned_to
  INTO v_created_by, v_assigned_to
  FROM public.license_keys lk
  WHERE lk.id = p_license_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  RETURN public.can_access_user(v_created_by) OR public.can_access_user(v_assigned_to);
END;
$$;

REVOKE ALL ON FUNCTION public.expected_child_role(public.app_role) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_user_is_active() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_in_downline(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_user(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_license(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.expected_child_role(public.app_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_is_active() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_in_downline(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_user(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_license(uuid) TO authenticated;

-- ============================================================================
-- LOCK DOWN DIRECT TABLE MUTATIONS & ENABLE RLS EVERYWHERE
-- ============================================================================

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA private FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.profiles, public.quota_accounts, public.license_keys,
  public.key_logs, public.image_captures, public.app_releases,
  public.quota_logs, public.system_audit_logs, public.system_settings
  TO authenticated;
GRANT SELECT ON public.app_releases TO anon;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quota_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.key_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.image_captures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quota_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE private.license_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.verification_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.security_events ENABLE ROW LEVEL SECURITY;

-- Profiles: user can read own row (even if inactive so UI can explain disabled status),
-- active users can read their downline, owner reads all.
DROP POLICY IF EXISTS profiles_select_policy ON public.profiles;
CREATE POLICY profiles_select_policy ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = (SELECT auth.uid())
    OR (public.current_user_is_active() AND public.can_access_user(id))
  );

-- Quota accounts: active user + branch downline + owner
DROP POLICY IF EXISTS quota_accounts_select_policy ON public.quota_accounts;
CREATE POLICY quota_accounts_select_policy ON public.quota_accounts
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND public.can_access_user(user_id)
  );

-- License keys: active user + branch downline + owner
DROP POLICY IF EXISTS license_keys_select_policy ON public.license_keys;
CREATE POLICY license_keys_select_policy ON public.license_keys
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND public.can_access_license(id)
  );

-- Key logs: active user + branch downline + owner
DROP POLICY IF EXISTS key_logs_select_policy ON public.key_logs;
CREATE POLICY key_logs_select_policy ON public.key_logs
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND (
      public.current_user_role() = 'owner'::public.app_role
      OR (license_id IS NOT NULL AND public.can_access_license(license_id))
      OR (license_id IS NULL AND actor_id IS NOT NULL AND public.can_access_user(actor_id))
    )
  );

-- Image captures: active user + branch downline + owner
DROP POLICY IF EXISTS image_captures_select_policy ON public.image_captures;
CREATE POLICY image_captures_select_policy ON public.image_captures
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND public.can_access_license(license_id)
  );

-- App releases: anon + authenticated see published; owner sees all
DROP POLICY IF EXISTS app_releases_select_public_policy ON public.app_releases;
CREATE POLICY app_releases_select_public_policy ON public.app_releases
  FOR SELECT TO anon
  USING (is_published = true);

DROP POLICY IF EXISTS app_releases_select_auth_policy ON public.app_releases;
CREATE POLICY app_releases_select_auth_policy ON public.app_releases
  FOR SELECT TO authenticated
  USING (
    is_published = true
    OR (public.current_user_is_active() AND public.current_user_role() = 'owner'::public.app_role)
  );

-- Quota logs: active user + branch downline + owner
DROP POLICY IF EXISTS quota_logs_select_policy ON public.quota_logs;
CREATE POLICY quota_logs_select_policy ON public.quota_logs
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND public.can_access_user(target_user_id)
  );

-- System audit logs: owner sees all; others see branch actors
DROP POLICY IF EXISTS system_audit_logs_select_policy ON public.system_audit_logs;
CREATE POLICY system_audit_logs_select_policy ON public.system_audit_logs
  FOR SELECT TO authenticated
  USING (
    public.current_user_is_active()
    AND (
      public.current_user_role() = 'owner'::public.app_role
      OR (actor_id IS NOT NULL AND public.can_access_user(actor_id))
    )
  );

-- System settings: active authenticated users can read runtime non-secret settings
DROP POLICY IF EXISTS system_settings_select_policy ON public.system_settings;
CREATE POLICY system_settings_select_policy ON public.system_settings
  FOR SELECT TO authenticated
  USING (public.current_user_is_active());
