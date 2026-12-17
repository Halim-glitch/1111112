-- Owner-only release record deletion (database record only; never touches local files)
CREATE OR REPLACE FUNCTION public.delete_app_release(p_release_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_deleted public.app_releases%ROWTYPE;
  v_next_latest_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR NOT v_profile.is_active OR v_profile.role <> 'owner' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only active Owner can delete releases';
  END IF;

  DELETE FROM public.app_releases
  WHERE id = p_release_id
  RETURNING * INTO v_deleted;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Release record does not exist';
  END IF;

  IF v_deleted.is_latest THEN
    SELECT id INTO v_next_latest_id
    FROM public.app_releases
    WHERE release_channel = v_deleted.release_channel
      AND is_published = true
    ORDER BY published_at DESC NULLS LAST, created_at DESC
    LIMIT 1;

    IF v_next_latest_id IS NOT NULL THEN
      UPDATE public.app_releases
      SET is_latest = true, updated_at = now()
      WHERE id = v_next_latest_id;
    END IF;
  END IF;

  INSERT INTO public.system_audit_logs (actor_id, action, target_type, target_id, details)
  VALUES (
    v_uid,
    'APP_RELEASE_DELETED',
    'app_releases',
    p_release_id,
    jsonb_build_object(
      'version', v_deleted.version,
      'release_channel', v_deleted.release_channel,
      'download_url', v_deleted.download_url,
      'promoted_next_latest_id', v_next_latest_id
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'deleted_id', p_release_id,
    'version', v_deleted.version,
    'promoted_next_latest_id', v_next_latest_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_app_release(uuid) TO authenticated;
