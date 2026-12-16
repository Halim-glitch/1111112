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

REVOKE ALL ON FUNCTION public.service_verify_capture_license(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_verify_capture_license(text, text, text) TO service_role;
