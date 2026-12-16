-- 202612160006_fix_get_available_quota.sql
CREATE OR REPLACE FUNCTION public.get_available_quota(p_user_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY INVOKER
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
