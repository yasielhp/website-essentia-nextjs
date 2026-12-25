-- APPLIED to the live database on 2026-12-25 (the VPS, as `postgres`, at the
-- owner's go-ahead), and verified: boolean, NOT NULL, default true; `anon` reads
-- it and cannot write it; the 27 session types are all bookable.
--
-- «Se puede reservar», per session type (the owner's, 2026-12-25). Until now it
-- was one switch for a whole service (`service_settings.active`); each session
-- type had only `active`, which stays and now reads «Se ve en la web».
--
-- WHAT IT ADDS (one column; nothing else altered):
--
--   service_tiers.bookable  boolean NOT NULL DEFAULT true. Whether clients can
--                           book it from the website while it is on it. Every
--                           session type starts bookable, as it is today. The
--                           team books it from the dashboard whatever it says.
--
-- SECURITY: none to add. `anon` and `authenticated` read `service_tiers` by
-- table (no column grants), and only the service key writes it: a new column
-- follows the table's grants and policies.
--
-- ORDER: apply this FIRST, then deploy. The booking form, the treatment pages'
-- prices, the vouchers, the resume link and Settings name the column in their
-- reads: WITHOUT IT THEY ALL FAIL. The code already deployed ignores it. As
-- `postgres` through the SSH tunnel to the VPS:
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261225_tier_bookable.sql
-- Then change the first line of this file to say when it was applied (and the
-- line its test pins).
--
-- Can be run again: the column is added only if missing.
--
-- Verify afterwards:
--
--   SELECT data_type, is_nullable, column_default FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'service_tiers'
--     AND column_name = 'bookable';
--   -- expected: boolean | NO | true
--
--   SELECT has_column_privilege('anon', 'public.service_tiers', 'bookable', 'SELECT'),
--          has_column_privilege('service_role', 'public.service_tiers', 'bookable', 'UPDATE'),
--          has_column_privilege('anon', 'public.service_tiers', 'bookable', 'UPDATE');
--   -- expected: true | true | false
--
--   SELECT count(*) FROM public.service_tiers WHERE NOT bookable;
--   -- expected: 0
--
-- Rollback (only after the code that reads the column is gone):
--
--   ALTER TABLE public.service_tiers DROP COLUMN IF EXISTS bookable;
--   NOTIFY pgrst, 'reload schema';

BEGIN;

ALTER TABLE public.service_tiers
  ADD COLUMN IF NOT EXISTS bookable boolean NOT NULL DEFAULT true;

COMMIT;

-- PostgREST reads its schema again, so the column is there at once.
NOTIFY pgrst, 'reload schema';
