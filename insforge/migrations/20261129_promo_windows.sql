-- APPLIED to the live database on 2026-11-29, and verified (see "Verify afterwards" below). (Was: NOT APPLIED.)
--
-- Several welcome windows (docs/plans/2026-11-29-promo-windows-list-design.md,
-- the owner's decisions of 2026-11-29; contracts in
-- docs/plans/2026-11-29-promo-windows-plan.md). Until now the welcome window
-- (the modal a visitor sees on entering the site) is ONE JSON value in
-- `app_settings` under the key `promo_modal`. After this it is a table, one
-- row per window, so one can be ready for December and another for January,
-- each switched on or off with its own dates.
--
-- WHAT IT ADDS.
--
--   promo_windows   one row per window. The columns are the fields of the
--                   setting the code already validates (`promoModalSchema`,
--                   app/lib/promo/schema.ts) plus a name and the bookkeeping:
--
--     name           the team's own label, never shown to a visitor; 1 to 80
--                    characters once trimmed (the coupons' `name` rule).
--     enabled        the switch; off by default.
--     coupon_code    the coupon the window announces, BY CODE as the setting
--                    names it today (the public route and the checkout both
--                    look a coupon up by code); NULL announces without one. No
--                    foreign key: a code is not a key of `coupons` that can be
--                    pointed at, and the coupon's own save refuses to rename a
--                    code a window names (`code_in_window`).
--     delay_seconds  0 to 60, the wait before the window may appear.
--     starts_at,     optional, BOTH INCLUSIVE (the form sends the first and
--     ends_at        the last moment of a Canary day); when both are set the
--                    end is strictly after the start (`promo_windows_dates`,
--                    the setting's own `endBeforeStart`).
--     content        the texts of both languages, `{ "es": {...}, "en": {...} }`.
--                    The CHECK only holds that it is an object; its inner shape
--                    (plain text only, the caps, the button's address) belongs
--                    to the TypeScript schema, where it can change without DDL.
--     created_by,    who and when, written by the administrators' save (the
--     created_at,    user of the verified session, never an id the browser
--     updated_by,    sends). `updated_at` has no trigger (the house has none):
--     updated_at     the save writes it with milliseconds and an edit is a
--                    compare-and-set on it, so two administrators cannot
--                    overwrite each other.
--
--   promo_windows_no_overlap
--                   TWO WINDOWS THAT ARE ON CANNOT SHARE A MOMENT (decision 2
--                   of the design): an exclusion constraint over each enabled
--                   row's span, `[starts_at, ends_at]` with a NULL bound read
--                   as unbounded, so at any instant at most one window can
--                   show and the administrator always knows which. A window
--                   with no dates covers all time: while it is on, no other
--                   can be. Ends are inclusive (`'[]'`), so a window that
--                   ends at an instant and one that starts at that very
--                   instant DO clash; the form's days never touch (one ends
--                   at 23:59:59.999, the next starts at 00:00:00.000). It is
--                   partial (`WHERE (enabled)`): windows that are off may
--                   overlap freely, and switching one on is what is judged.
--                   The save checks the same rule first to NAME the other
--                   window (`rangesOverlap`, app/lib/promo/windows.ts, pinned
--                   against this constraint by a test); this is the barrier
--                   for the race between two saves, and its refusal is
--                   `23P01`, which the save reads as `overlaps`. A range with
--                   `&&` is GiST's own operator class: it needs no
--                   `btree_gist` (which is installed anyway, for
--                   `bookings_no_overlap`).
--
-- THE COPY OF TODAY'S WINDOW. The current value of `app_settings.promo_modal`
-- becomes the first row, named `Bienvenida · apertura`, with that row's
-- `updated_by` / `updated_at` as both its creation and its last change (the
-- version the dashboard shows), cut to whole MILLISECONDS: the dashboard reads
-- a version as `toISOString` (milliseconds) and an edit lands only on that
-- exact `updated_at`, so a value with microseconds (a row written by hand or by
-- `now()`) would make the window refuse every edit as stale. Only when the value is an object with an
-- object `content` (a missing row, or a value that is not a window, copies
-- nothing: there was no window to keep), and only into an EMPTY table, so a
-- second run never adds a second copy. A value the table refuses (a delay out
-- of range, an end before its start, a code that is not one: only a hand-
-- edited row can hold that, since the dashboard's schema refuses each) makes
-- the whole string fail with NOTHING applied, never a half-copied window: fix
-- the value, or apply and recreate the window by hand.
--
-- The `app_settings` row is LEFT IN PLACE, unread by the code that uses this
-- table: the code before this branch reads it again if it is rolled back. It
-- is deleted later, by hand, once nobody can roll back past this branch.
--
-- SECURITY, by the rules in CLAUDE.md for new internal tables (the same as
-- `coupons`, read on the live database on 2026-11-28: the service key is
-- `project_admin`, BYPASSRLS, the owner of what this creates; the schema's
-- default privileges give `anon` and `authenticated` SELECT, INSERT, UPDATE
-- and DELETE on every new table):
--
--   - ENABLE ROW LEVEL SECURITY and NO policies: only the service key reads
--     it. The public site gets its window from the server's route
--     (`/api/promo-modal`), never from this table.
--   - INSERT, UPDATE and DELETE revoked from `anon` and `authenticated` in
--     this same file, so a table whose row level security were ever turned
--     off still cannot be WRITTEN with the public key. SELECT stays granted
--     and row level security with no policy is what closes it (every read
--     returns zero rows), as for `coupons` and `campaigns`.
--   - No function is created, so there is no EXECUTE to revoke.
--
-- ORDER.
--
--   1. Merge `feat/coupons` and deploy it first (this branch is built on it).
--   2. Review, then apply this RIGHT BEFORE the deploy that uses it, and
--      verify (below).
--   3. Deploy this branch.
--   4. Change the first line of this file to say when it was applied.
--
--   DO NOT EDIT THE WINDOW BETWEEN 2 AND 3: the code still deployed then
--   saves the window into `app_settings`, and an edit made there after the
--   copy is not in the table, so it is lost when the new code reads the table.
--   The new code never writes `app_settings.promo_modal`.
--
-- Can be run again: the table is created if missing (a table that already
-- exists is NOT altered: change a definition with a new migration), the
-- revoke and the switch of row level security are idempotent, and the copy
-- only lands in an empty table. "Empty", not "never copied": if every window
-- was deleted and this is run again, the old `app_settings` window comes back
-- as «Bienvenida · apertura». Do not run it again once it is applied.
--
-- Apply with the command in CLAUDE.md (comments and BEGIN/COMMIT stripped;
-- every comment is at the start of its line so the filter takes them all):
--   npx -y @insforge/cli@latest db query "$(grep -v '^--' insforge/migrations/20261129_promo_windows.sql | grep -v -E '^(BEGIN|COMMIT);$')"
-- A string that opens with a comment is read by the CLI as an option and
-- nothing is applied, which looks like success: always verify afterwards.
--
-- Nothing here locks a busy table (a new table, and a read of one row of
-- `app_settings`), but check first that no transaction is open, as for the
-- coupons (the CLI's role cannot see other sessions in `pg_stat_activity`):
--
--   SELECT (SELECT count(*) FROM pg_locks WHERE locktype = 'virtualxid'
--             AND pid <> pg_backend_pid()) AS other_open_transactions,
--          (SELECT count(*) FROM pg_locks WHERE NOT granted) AS waiting_locks,
--          (SELECT count(*) FROM pg_prepared_xacts) AS prepared_xacts;
--   -- expected: 0, 0, 0
--
-- Verify afterwards:
--
--   SELECT relname, relrowsecurity FROM pg_class
--   WHERE relnamespace = 'public'::regnamespace AND relname = 'promo_windows';
--   -- expected: one row, relrowsecurity true
--
--   SELECT policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'promo_windows';
--   -- expected: no rows
--
--   SELECT r.rolname,
--          has_table_privilege(r.rolname, 'public.promo_windows', 'SELECT') AS can_select,
--          has_table_privilege(r.rolname, 'public.promo_windows', 'INSERT') AS can_insert,
--          has_table_privilege(r.rolname, 'public.promo_windows', 'UPDATE') AS can_update,
--          has_table_privilege(r.rolname, 'public.promo_windows', 'DELETE') AS can_delete
--   FROM (VALUES ('anon'), ('authenticated'), ('project_admin')) AS r(rolname)
--   ORDER BY 1;
--   -- expected: anon and authenticated: true, false, false, false;
--   -- project_admin: all true
--
--   SELECT conname, contype FROM pg_constraint
--   WHERE conrelid = 'public.promo_windows'::regclass AND contype IN ('c', 'x')
--   ORDER BY 1;
--   -- expected, among the column CHECKs: promo_windows_dates (c) and
--   -- promo_windows_no_overlap (x)
--
--   SELECT w.name, w.enabled, w.coupon_code, w.delay_seconds, w.starts_at,
--          w.ends_at, w.content = s.value -> 'content' AS same_content,
--          w.updated_at = date_trunc('milliseconds', s.updated_at) AS same_version
--   FROM promo_windows w, app_settings s WHERE s.key = 'promo_modal';
--   -- expected: one row, `Bienvenida · apertura`, the switch, the code, the
--   -- delay and the dates of the setting, same_content and same_version true
--
-- What this file does is tested on a local Postgres in memory (PGlite) by
-- app/lib/promo/promo-windows-migration.test.ts, which applies this very
-- string: the table's shape, the CHECKs, the overlap of two windows that are
-- on (and that windows that are off may overlap), the copy, row level
-- security and the browser roles' privileges.
--
-- ROLLING THE CODE BACK to before this branch: the old code reads
-- `app_settings.promo_modal` again, which still holds the window as it was
-- copied; anything created or edited in this table since is not there. The
-- table can stay (the old code does not know it). Rolling THIS back needs the
-- code that uses it gone first; it is the last block of this file.

BEGIN;

CREATE TABLE IF NOT EXISTS public.promo_windows (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  enabled       boolean NOT NULL DEFAULT false,
  coupon_code   text CHECK (coupon_code IS NULL OR coupon_code ~ '^[A-Z0-9_-]{3,32}$'),
  delay_seconds integer NOT NULL CHECK (delay_seconds BETWEEN 0 AND 60),
  starts_at     timestamptz,
  ends_at       timestamptz,
  content       jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT promo_windows_dates CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT promo_windows_no_overlap EXCLUDE USING gist (
    tstzrange(COALESCE(starts_at, '-infinity'::timestamptz),
              COALESCE(ends_at,   'infinity'::timestamptz), '[]') WITH &&
  ) WHERE (enabled)
);

ALTER TABLE public.promo_windows ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON public.promo_windows FROM anon, authenticated;

INSERT INTO public.promo_windows (
  name, enabled, coupon_code, delay_seconds, starts_at, ends_at, content,
  created_by, created_at, updated_by, updated_at
)
SELECT
  'Bienvenida · apertura',
  COALESCE(s.value -> 'enabled' = 'true'::jsonb, false),
  s.value ->> 'couponCode',
  (s.value ->> 'delaySeconds')::integer,
  (s.value ->> 'startsAt')::timestamptz,
  (s.value ->> 'endsAt')::timestamptz,
  s.value -> 'content',
  s.updated_by,
  date_trunc('milliseconds', s.updated_at),
  s.updated_by,
  date_trunc('milliseconds', s.updated_at)
FROM public.app_settings s
WHERE s.key = 'promo_modal'
  AND jsonb_typeof(s.value) = 'object'
  AND jsonb_typeof(s.value -> 'content') = 'object'
  AND NOT EXISTS (SELECT 1 FROM public.promo_windows);

COMMIT;

-- ROLLBACK (the code that uses the table gone first):
--
--   DROP TABLE IF EXISTS public.promo_windows;
--
-- The windows created or edited in it are lost with it (export them first if
-- they matter); `app_settings.promo_modal` still holds the window as it was
-- when it was copied. No extension or function was added, so none is dropped.
