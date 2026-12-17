-- Owner-only Hierarchical Cascade Delete + Preview RPCs
-- Strictly enforces:
-- 1) Only active 'owner' can preview or execute cascade delete
-- 2) 'owner' account cannot be deleted
-- 3) Deletes subtree top-down records cleanly in transaction and preserves surviving parents' billing metrics

CREATE OR REPLACE FUNCTION public.get_cascade_delete_preview(p_target_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
  v_role public.app_role := public.current_user_role();
  v_target public.profiles%ROWTYPE;
  v_subtree_ids uuid[];
  v_admins integer := 0;
  v_masters integer := 0;
  v_super_sellers integer := 0;
  v_sellers integer := 0;
  v_total_users integer := 0;
  v_keys integer := 0;
  v_captures integer := 0;
BEGIN
  IF v_caller IS NULL OR NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'FORBIDDEN: Authentication required';
  END IF;
  IF v_role <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the Owner can preview or execute cascade delete';
  END IF;
  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT: Target user ID required';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target user not found';
  END IF;
  IF v_target.role = 'owner'::public.app_role OR v_target.id = v_caller THEN
    RAISE EXCEPTION 'FORBIDDEN: Root Owner account cannot be deleted';
  END IF;

  WITH RECURSIVE branch AS (
    SELECT id, role, ARRAY[id] AS path, 0 AS depth
    FROM public.profiles
    WHERE id = p_target_user_id
    UNION ALL
    SELECT p.id, p.role, b.path || p.id, b.depth + 1
    FROM public.profiles p
    JOIN branch b ON p.parent_id = b.id
    WHERE NOT (p.id = ANY(b.path))
      AND array_length(b.path, 1) < 10
  )
  SELECT
    array_agg(id),
    count(*) FILTER (WHERE role = 'admin'::public.app_role)::integer,
    count(*) FILTER (WHERE role = 'master'::public.app_role)::integer,
    count(*) FILTER (WHERE role = 'super_seller'::public.app_role)::integer,
    count(*) FILTER (WHERE role = 'seller'::public.app_role)::integer,
    count(*)::integer
  INTO v_subtree_ids, v_admins, v_masters, v_super_sellers, v_sellers, v_total_users
  FROM branch;

  SELECT count(DISTINCT lk.id)::integer
  INTO v_keys
  FROM public.license_keys lk
  WHERE lk.created_by = ANY(v_subtree_ids)
     OR lk.assigned_to = ANY(v_subtree_ids);

  SELECT count(DISTINCT ic.id)::integer
  INTO v_captures
  FROM public.image_captures ic
  LEFT JOIN public.license_keys lk ON lk.id = ic.license_id
  WHERE ic.uploaded_by = ANY(v_subtree_ids)
     OR lk.created_by = ANY(v_subtree_ids)
     OR lk.assigned_to = ANY(v_subtree_ids);

  RETURN jsonb_build_object(
    'target_id', v_target.id,
    'target_email', v_target.email,
    'target_full_name', v_target.full_name,
    'target_role', v_target.role,
    'admins_count', v_admins,
    'masters_count', v_masters,
    'super_sellers_count', v_super_sellers,
    'sellers_count', v_sellers,
    'total_users', v_total_users,
    'total_downline_users', GREATEST(0, v_total_users - 1),
    'keys_and_customers_count', v_keys,
    'captures_count', v_captures
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_cascade_delete_preview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_cascade_delete_preview(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_cascade_delete_subtree(
  p_actor_id uuid,
  p_target_user_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_actor public.profiles%ROWTYPE;
  v_target public.profiles%ROWTYPE;
  v_parent public.profiles%ROWTYPE;
  v_subtree_ids uuid[];
  v_delete_order uuid[];
  v_key_ids uuid[];
  v_capture_paths text[];
  v_admins integer := 0;
  v_masters integer := 0;
  v_super_sellers integer := 0;
  v_sellers integer := 0;
  v_total_users integer := 0;
  v_keys_deleted integer := 0;
  v_subtree_billable_keys integer := 0;
  v_subtree_deleted_billable integer := 0;
  v_uid uuid;
BEGIN
  IF p_actor_id IS NULL OR p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT: actor_id and target_user_id are required';
  END IF;

  SELECT * INTO v_actor FROM public.profiles WHERE id = p_actor_id FOR UPDATE;
  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Only an active Owner can perform cascade deletion';
  END IF;

  IF p_target_user_id = p_actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Root Owner account cannot be deleted';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target user not found';
  END IF;
  IF v_target.role = 'owner'::public.app_role THEN
    RAISE EXCEPTION 'FORBIDDEN: Root Owner account cannot be deleted';
  END IF;

  WITH RECURSIVE branch AS (
    SELECT id, role, parent_id, 0 AS depth, ARRAY[id] AS path
    FROM public.profiles
    WHERE id = p_target_user_id
    UNION ALL
    SELECT p.id, p.role, p.parent_id, b.depth + 1, b.path || p.id
    FROM public.profiles p
    JOIN branch b ON p.parent_id = b.id
    WHERE NOT (p.id = ANY(b.path))
      AND array_length(b.path, 1) < 10
  )
  SELECT
    array_agg(id ORDER BY depth DESC),
    array_agg(id),
    count(*) FILTER (WHERE role = 'admin'::public.app_role)::integer,
    count(*) FILTER (WHERE role = 'master'::public.app_role)::integer,
    count(*) FILTER (WHERE role = 'super_seller'::public.app_role)::integer,
    count(*) FILTER (WHERE role = 'seller'::public.app_role)::integer,
    count(*)::integer
  INTO v_delete_order, v_subtree_ids, v_admins, v_masters, v_super_sellers, v_sellers, v_total_users
  FROM branch;

  -- Lock all subtree profiles & quota_accounts (plus surviving parent if present)
  PERFORM 1 FROM public.profiles WHERE id = ANY(v_subtree_ids) FOR UPDATE;
  PERFORM 1 FROM public.quota_accounts WHERE user_id = ANY(v_subtree_ids) FOR UPDATE;

  IF v_target.parent_id IS NOT NULL THEN
    SELECT * INTO v_parent FROM public.profiles WHERE id = v_target.parent_id;
    PERFORM 1 FROM public.quota_accounts WHERE user_id = v_target.parent_id FOR UPDATE;
  END IF;

  SELECT COALESCE(array_agg(DISTINCT id), ARRAY[]::uuid[])
  INTO v_key_ids
  FROM public.license_keys
  WHERE created_by = ANY(v_subtree_ids)
     OR assigned_to = ANY(v_subtree_ids);

  v_keys_deleted := COALESCE(array_length(v_key_ids, 1), 0);

  -- Preserve billing/dues accuracy for any surviving upline/creator outside the deleted subtree
  IF v_parent.id IS NOT NULL AND v_parent.role <> 'owner'::public.app_role THEN
    SELECT count(*)::integer
    INTO v_subtree_billable_keys
    FROM public.license_keys
    WHERE created_by = ANY(v_subtree_ids)
      AND COALESCE(is_demo, false) = false;

    SELECT COALESCE(SUM(deleted_billable_keys), 0)::integer
    INTO v_subtree_deleted_billable
    FROM public.quota_accounts
    WHERE user_id = ANY(v_subtree_ids);

    IF (v_subtree_billable_keys + v_subtree_deleted_billable) > 0 THEN
      UPDATE public.quota_accounts
      SET deleted_billable_keys = deleted_billable_keys + v_subtree_billable_keys + v_subtree_deleted_billable
      WHERE user_id = v_parent.id;
    END IF;
  END IF;

  -- Preserve billable counts if any key was created outside the subtree but assigned inside it
  WITH ext_keys AS (
    SELECT created_by, count(*)::integer AS cnt
    FROM public.license_keys
    WHERE id = ANY(v_key_ids)
      AND created_by IS NOT NULL
      AND NOT (created_by = ANY(v_subtree_ids))
      AND COALESCE(is_demo, false) = false
    GROUP BY created_by
  )
  UPDATE public.quota_accounts qa
  SET deleted_billable_keys = qa.deleted_billable_keys + ext_keys.cnt
  FROM ext_keys
  WHERE qa.user_id = ext_keys.created_by;

  -- Collect storage paths before removing capture rows
  SELECT COALESCE(array_agg(DISTINCT ic.storage_path), ARRAY[]::text[])
  INTO v_capture_paths
  FROM public.image_captures ic
  WHERE (ic.license_id = ANY(v_key_ids) OR ic.uploaded_by = ANY(v_subtree_ids))
    AND ic.storage_path IS NOT NULL
    AND length(trim(ic.storage_path)) > 0;

  -- Remove key/capture dependent records; allow FK cleanup on immutable log tables strictly inside this service_role owner transaction
  PERFORM set_config('app.owner_cascade_delete', 'on', true);

  IF v_keys_deleted > 0 THEN
    DELETE FROM private.verification_attempts WHERE license_id = ANY(v_key_ids);
    DELETE FROM public.key_logs WHERE license_id = ANY(v_key_ids);
    DELETE FROM public.image_captures WHERE license_id = ANY(v_key_ids) OR uploaded_by = ANY(v_subtree_ids);
    DELETE FROM public.license_keys WHERE id = ANY(v_key_ids);
  ELSE
    DELETE FROM public.image_captures WHERE uploaded_by = ANY(v_subtree_ids);
  END IF;

  -- Null out references from surviving profiles before deleting subtree profiles
  UPDATE public.profiles
  SET blocked_by = NULL
  WHERE blocked_by = ANY(v_subtree_ids)
    AND NOT (id = ANY(v_subtree_ids));

  UPDATE public.profiles
  SET cascade_blocked_by = NULL
  WHERE cascade_blocked_by = ANY(v_subtree_ids)
    AND NOT (id = ANY(v_subtree_ids));

  -- Remove account-scoped records for subtree
  DELETE FROM public.portal_notifications WHERE target_user_id = ANY(v_subtree_ids);
  DELETE FROM public.user_payment_rates WHERE user_id = ANY(v_subtree_ids);
  DELETE FROM public.payment_settlements WHERE user_id = ANY(v_subtree_ids);
  DELETE FROM public.quota_logs WHERE target_user_id = ANY(v_subtree_ids);
  DELETE FROM public.quota_accounts WHERE user_id = ANY(v_subtree_ids);

  -- Delete profiles strictly bottom-up to satisfy profiles_parent_id_fkey (ON DELETE RESTRICT)
  FOREACH v_uid IN ARRAY v_delete_order LOOP
    DELETE FROM public.profiles WHERE id = v_uid;
  END LOOP;

  PERFORM set_config('app.owner_cascade_delete', 'off', true);

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    p_actor_id,
    'OWNER_CASCADE_DELETE',
    'profile_subtree',
    p_target_user_id::text,
    jsonb_build_object(
      'target_email', v_target.email,
      'target_role', v_target.role,
      'total_users_deleted', v_total_users,
      'admins_deleted', v_admins,
      'masters_deleted', v_masters,
      'super_sellers_deleted', v_super_sellers,
      'sellers_deleted', v_sellers,
      'keys_deleted', v_keys_deleted,
      'captures_deleted', COALESCE(array_length(v_capture_paths, 1), 0),
      'reason', COALESCE(trim(p_reason), '')
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'target_id', v_target.id,
    'target_email', v_target.email,
    'target_role', v_target.role,
    'deleted_user_ids', v_delete_order,
    'total_users_deleted', v_total_users,
    'admins_deleted', v_admins,
    'masters_deleted', v_masters,
    'super_sellers_deleted', v_super_sellers,
    'sellers_deleted', v_sellers,
    'keys_deleted', v_keys_deleted,
    'capture_paths', v_capture_paths
  );
END;
$$;

REVOKE ALL ON FUNCTION public.owner_cascade_delete_subtree(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_cascade_delete_subtree(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.prevent_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin')
     AND current_setting('app.owner_cascade_delete', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'IMMUTABLE_LOG: Logs in % cannot be modified or deleted', TG_TABLE_NAME;
END;
$$;
