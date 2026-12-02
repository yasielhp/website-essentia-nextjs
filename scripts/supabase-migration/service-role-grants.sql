-- service-role-grants.sql: what restore.ts runs AFTER the dump is loaded.
--
-- On Insforge the service key is the OWNER of every object (role project_admin),
-- so it needed no grant. In Supabase the owner is postgres and the service key
-- is `service_role`, which has nothing until it is granted. This gives it what
-- the owner had on the source: everything, on every table, sequence and function
-- of `public`, EXECUTE on reserve_coupon and release_coupon_use included (both
-- are revoked from PUBLIC, anon and authenticated, so the service key could not
-- call them without this line).
--
-- It only ever GRANTs to service_role. It never touches anon, authenticated or
-- PUBLIC, so the closed tables stay closed. restore.ts verifies the result.
-- Safe to run again.
--
-- How to run it by hand (restore.ts does it for you):
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f scripts/supabase-migration/service-role-grants.sql

-- GUARD: this file only ever runs on the Supabase TARGET. Insforge's database has
-- the role project_admin and no supabase_admin; a Supabase has the opposite. On
-- the wrong connection it stops here, before anything is written.
DO $target_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'project_admin')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN
    RAISE EXCEPTION 'refusing to run: this connection does not look like the Supabase target (project_admin exists or supabase_admin is missing)';
  END IF;
END
$target_guard$;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
