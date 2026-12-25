-- APPLIED to the live database on 2026-12-25 (the VPS, as `postgres`, at the owner's go-ahead, before the code that names the column), and verified: nullable, the CHECK in place, readable by `anon` and `authenticated`, writable by the service key alone; empty in the 27 session types. (Was: NOT APPLIED YET.)
--
-- The ADVERTISED length of a session type, apart from the one it reserves
-- (docs/plans/2026-12-07-correcciones-web-plan.md, phase 6: Essentia Signature
-- reserves 150 minutes and is announced as 120).
--
-- WHAT IT ADDS (one nullable column; no row is changed, nothing else altered):
--
--   service_tiers.announced_minutes  integer NULL. What a client reads. NULL,
--                                    every session type today, means the
--                                    reserved one. `duration_minutes` stays
--                                    what blocks the calendar.
--
--   CHECK: positive and not longer than `duration_minutes`.
--
-- SECURITY: none to add. `anon` and `authenticated` read `service_tiers` by
-- table (no column grants), and so does the service key that writes it: a new
-- column follows the table's grants and policies.
--
-- ORDER: apply this FIRST, then deploy. The booking form, the treatment cards'
-- prices, the gift catalogue, the pay page, the resume link, Settings and the
-- WhatsApp agent name the column in their reads: WITHOUT IT THEY ALL FAIL.
-- The code already deployed ignores it. As `postgres` through the SSH tunnel
-- to the VPS:
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261225_tier_announced_minutes.sql
-- Then change the first line of this file to say when it was applied (and the
-- line its test pins). The owner then sets 150 / 120 in Settings.
--
-- Can be run again: the column is added if missing and the CHECK is replaced.
--
-- Verify afterwards:
--
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'service_tiers'
--     AND column_name = 'announced_minutes';
--   -- expected: announced_minutes | integer | YES
--
--   SELECT has_column_privilege('anon', 'public.service_tiers', 'announced_minutes', 'SELECT'),
--          has_column_privilege('authenticated', 'public.service_tiers', 'announced_minutes', 'SELECT'),
--          has_column_privilege('service_role', 'public.service_tiers', 'announced_minutes', 'UPDATE');
--   -- expected: true | true | true
--
--   SELECT count(*) FROM public.service_tiers WHERE announced_minutes IS NOT NULL;
--   -- expected: 0
--
-- Rollback (only after the code that reads the column is gone):
--
--   ALTER TABLE public.service_tiers DROP COLUMN IF EXISTS announced_minutes;
--   NOTIFY pgrst, 'reload schema';

BEGIN;

ALTER TABLE public.service_tiers
  ADD COLUMN IF NOT EXISTS announced_minutes integer;

ALTER TABLE public.service_tiers
  DROP CONSTRAINT IF EXISTS service_tiers_announced_minutes_check;
ALTER TABLE public.service_tiers
  ADD CONSTRAINT service_tiers_announced_minutes_check CHECK (
    announced_minutes IS NULL
    OR (
      announced_minutes > 0
      AND duration_minutes IS NOT NULL
      AND announced_minutes <= duration_minutes
    )
  );

COMMIT;

-- PostgREST reads its schema again, so the column is there at once.
NOTIFY pgrst, 'reload schema';
