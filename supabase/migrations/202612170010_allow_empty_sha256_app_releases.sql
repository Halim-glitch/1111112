-- Allow URL-only app releases without manual SHA-256 checksum
ALTER TABLE public.app_releases DROP CONSTRAINT IF EXISTS app_releases_sha256_check;
ALTER TABLE public.app_releases
  ADD CONSTRAINT app_releases_sha256_check
  CHECK (sha256 = '' OR sha256 ~ '^[0-9a-f]{64}$');
