-- 202612160005_humera_pro_hardening.sql
-- Revoke default anon EXECUTE on SECURITY DEFINER functions, switch get_latest_release to INVOKER,
-- add covering FK indexes, and add explicit deny policies on private schema tables.

-- 1. Switch get_latest_release to SECURITY INVOKER (relies on app_releases RLS)
CREATE OR REPLACE FUNCTION public.get_latest_release(p_channel text DEFAULT 'stable')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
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

-- 2. Revoke anon EXECUTE on all non-public functions (Supabase grants default EXECUTE to anon in public)
REVOKE ALL ON FUNCTION public.expected_child_role(public.app_role) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_is_active() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_in_downline(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_user(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_license(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.storage_license_id_from_path(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_available_quota(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_downline_user(uuid, text, text, integer, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.deactivate_downline_user(uuid, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_child_quota(uuid, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.adjust_owner_quota(integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.generate_license_key(integer, uuid, boolean, integer, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.publish_license_key(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.transfer_license_key(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_license_key(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.block_license_key(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reset_device_binding(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.request_device_reset(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.register_image_capture(uuid, text, text, text, bigint, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_branch_analytics(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_owner_analytics() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.publish_app_release(text, text, text, text, bigint, text, text, boolean, boolean, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_system_setting(text, jsonb) FROM PUBLIC, anon;

-- 3. Covering indexes for foreign keys
CREATE INDEX IF NOT EXISTS app_releases_published_by_idx ON public.app_releases(published_by);
CREATE INDEX IF NOT EXISTS system_settings_updated_by_idx ON public.system_settings(updated_by);

-- 4. Explicit deny-all RLS policies on private schema tables
DROP POLICY IF EXISTS private_license_secrets_deny ON private.license_secrets;
CREATE POLICY private_license_secrets_deny ON private.license_secrets
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS private_verification_attempts_deny ON private.verification_attempts;
CREATE POLICY private_verification_attempts_deny ON private.verification_attempts
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS private_security_events_deny ON private.security_events;
CREATE POLICY private_security_events_deny ON private.security_events
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
