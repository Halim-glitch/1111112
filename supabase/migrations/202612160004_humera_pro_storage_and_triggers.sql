-- 202612160004_humera_pro_storage_and_triggers.sql
-- Private evidence storage bucket, branch-scoped Storage RLS policies, and log immutability triggers.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'humera-license-evidence',
  'humera-license-evidence',
  false,
  10485760,
  ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 10485760,
    allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain'];

CREATE OR REPLACE FUNCTION public.storage_license_id_from_path(p_object_name text)
RETURNS uuid
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_first text;
BEGIN
  v_first := split_part(COALESCE(p_object_name, ''), '/', 1);
  IF v_first ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN v_first::uuid;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.storage_license_id_from_path(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.storage_license_id_from_path(text) TO authenticated;

DROP POLICY IF EXISTS humera_evidence_select_policy ON storage.objects;
CREATE POLICY humera_evidence_select_policy ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'humera-license-evidence'
    AND public.current_user_is_active()
    AND public.can_access_license(public.storage_license_id_from_path(name))
  );

DROP POLICY IF EXISTS humera_evidence_insert_policy ON storage.objects;
CREATE POLICY humera_evidence_insert_policy ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'humera-license-evidence'
    AND public.current_user_is_active()
    AND public.can_access_license(public.storage_license_id_from_path(name))
  );

DROP POLICY IF EXISTS humera_evidence_delete_policy ON storage.objects;
CREATE POLICY humera_evidence_delete_policy ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'humera-license-evidence'
    AND public.current_user_is_active()
    AND public.current_user_role() = 'owner'::public.app_role
  );

-- Immutability triggers on audit/log tables
CREATE OR REPLACE FUNCTION public.prevent_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_LOG: Logs in % cannot be modified or deleted', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_key_logs_immutable ON public.key_logs;
CREATE TRIGGER trg_key_logs_immutable
  BEFORE UPDATE OR DELETE ON public.key_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_log_mutation();

DROP TRIGGER IF EXISTS trg_quota_logs_immutable ON public.quota_logs;
CREATE TRIGGER trg_quota_logs_immutable
  BEFORE UPDATE OR DELETE ON public.quota_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_log_mutation();

DROP TRIGGER IF EXISTS trg_system_audit_logs_immutable ON public.system_audit_logs;
CREATE TRIGGER trg_system_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.system_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_log_mutation();
