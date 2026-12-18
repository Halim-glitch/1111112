-- Standalone Demo Success Image Generator table, role access control, and RPCs
-- Strictly isolated from public.image_captures (real booking captures).

INSERT INTO public.system_settings (key, value, description)
VALUES (
  'demo_generator_roles',
  '{"admin": false, "super_seller": false, "seller": false}'::jsonb,
  'Owner-controlled role toggles for the standalone Demo Success Image Generator'
)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.demo_success_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  from_code text NOT NULL,
  to_code text NOT NULL,
  train_no text NOT NULL,
  travel_class text NOT NULL,
  quota text NOT NULL,
  irctc_user_id text NOT NULL,
  booked_time text NOT NULL,
  pnr_masked text NOT NULL,
  image_data_url text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS demo_success_images_creator_idx
  ON public.demo_success_images (created_by, created_at DESC);

ALTER TABLE public.demo_success_images ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.demo_success_images FROM anon, authenticated;
GRANT SELECT ON public.demo_success_images TO authenticated;

CREATE OR REPLACE FUNCTION public.can_use_demo_generator()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_roles jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR NOT v_profile.is_active THEN
    RETURN false;
  END IF;
  IF v_profile.role = 'owner' THEN
    RETURN true;
  END IF;
  IF v_profile.role NOT IN ('admin', 'super_seller', 'seller') THEN
    RETURN false;
  END IF;
  SELECT COALESCE(value, '{"admin": false, "super_seller": false, "seller": false}'::jsonb)
  INTO v_roles
  FROM public.system_settings
  WHERE key = 'demo_generator_roles';
  RETURN COALESCE((v_roles->>(v_profile.role::text))::boolean, false);
END;
$$;

DROP POLICY IF EXISTS demo_success_images_select_policy ON public.demo_success_images;
CREATE POLICY demo_success_images_select_policy
  ON public.demo_success_images
  FOR SELECT
  TO authenticated
  USING (
    public.can_use_demo_generator()
    AND (
      public.current_user_role() = 'owner'
      OR created_by = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION public.get_demo_generator_config()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_roles jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR NOT v_profile.is_active THEN
    RAISE EXCEPTION 'Account is inactive or missing';
  END IF;

  SELECT COALESCE(value, '{"admin": false, "super_seller": false, "seller": false}'::jsonb)
  INTO v_roles
  FROM public.system_settings
  WHERE key = 'demo_generator_roles';

  RETURN jsonb_build_object(
    'enabled', public.can_use_demo_generator(),
    'roles', jsonb_build_object(
      'admin', COALESCE((v_roles->>'admin')::boolean, false),
      'super_seller', COALESCE((v_roles->>'super_seller')::boolean, false),
      'seller', COALESCE((v_roles->>'seller')::boolean, false)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.set_demo_generator_roles(
  p_admin boolean,
  p_super_seller boolean,
  p_seller boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_val jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR NOT v_profile.is_active OR v_profile.role <> 'owner' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only Owner can configure Demo Image Generator role access';
  END IF;

  v_val := jsonb_build_object(
    'admin', COALESCE(p_admin, false),
    'super_seller', COALESCE(p_super_seller, false),
    'seller', COALESCE(p_seller, false)
  );

  INSERT INTO public.system_settings (key, value, description)
  VALUES (
    'demo_generator_roles',
    v_val,
    'Owner-controlled role toggles for the standalone Demo Success Image Generator'
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_at = now();

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (v_uid, 'DEMO_GENERATOR_ROLES_UPDATED', 'system_settings', v_uid, v_val);

  RETURN jsonb_build_object('ok', true, 'roles', v_val);
END;
$$;

CREATE OR REPLACE FUNCTION public.save_demo_success_image(
  p_from_code text,
  p_to_code text,
  p_train_no text,
  p_travel_class text,
  p_quota text,
  p_irctc_user_id text,
  p_booked_time text,
  p_pnr_masked text,
  p_image_data_url text
)
RETURNS public.demo_success_images
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.demo_success_images%ROWTYPE;
BEGIN
  IF NOT public.can_use_demo_generator() THEN
    RAISE EXCEPTION 'FORBIDDEN: Demo Success Image Generator is disabled for your role';
  END IF;

  IF p_image_data_url IS NULL OR left(p_image_data_url, 11) <> 'data:image/' OR length(p_image_data_url) > 1500000 THEN
    RAISE EXCEPTION 'INVALID_IMAGE: Image must be a valid data URL under 1.5MB';
  END IF;

  INSERT INTO public.demo_success_images (
    created_by, from_code, to_code, train_no, travel_class,
    quota, irctc_user_id, booked_time, pnr_masked, image_data_url
  )
  VALUES (
    v_uid,
    upper(left(trim(p_from_code), 16)),
    upper(left(trim(p_to_code), 16)),
    left(trim(p_train_no), 16),
    upper(left(trim(p_travel_class), 10)),
    upper(left(trim(p_quota), 12)),
    left(trim(p_irctc_user_id), 40),
    left(trim(p_booked_time), 24),
    left(trim(p_pnr_masked), 24),
    p_image_data_url
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_demo_success_images()
RETURNS SETOF public.demo_success_images
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT public.can_use_demo_generator() THEN
    RAISE EXCEPTION 'FORBIDDEN: Demo Success Image Generator is disabled for your role';
  END IF;

  IF public.current_user_role() = 'owner' THEN
    RETURN QUERY
      SELECT * FROM public.demo_success_images
      ORDER BY created_at DESC
      LIMIT 200;
  ELSE
    RETURN QUERY
      SELECT * FROM public.demo_success_images
      WHERE created_by = v_uid
      ORDER BY created_at DESC
      LIMIT 200;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_demo_success_images(p_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_deleted integer := 0;
BEGIN
  IF NOT public.can_use_demo_generator() THEN
    RAISE EXCEPTION 'FORBIDDEN: Demo Success Image Generator is disabled for your role';
  END IF;

  IF public.current_user_role() = 'owner' THEN
    DELETE FROM public.demo_success_images
    WHERE id = ANY(COALESCE(p_ids, ARRAY[]::uuid[]));
  ELSE
    DELETE FROM public.demo_success_images
    WHERE id = ANY(COALESCE(p_ids, ARRAY[]::uuid[]))
      AND created_by = v_uid;
  END IF;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'deleted_count', v_deleted);
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_use_demo_generator() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_demo_generator_config() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_demo_generator_roles(boolean, boolean, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_demo_success_image(text, text, text, text, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_demo_success_images() TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_demo_success_images(uuid[]) TO authenticated;
