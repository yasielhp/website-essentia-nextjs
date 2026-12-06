-- APPLIED to the live database on 2026-12-06 (the VPS, as `postgres`), and verified: RLS on in all five, the policies and grants
-- below, 0 tables of `public` left without RLS; through the API the public key reads nothing of the three internal tables nor of
-- `memberships`, only the active plans, and every write is refused (401); the service key still reads them. (Was: NOT APPLIED YET.)
--
-- Row level security for the five tables of the public schema that never had
-- it, read on the live database (the VPS, database `essentia`) on 2026-12-06:
--
--   table                      rows  who uses it
--   account_locks                 0  the server only (service key): auth-security.ts
--   auth_events                  88  the server only: auth-security.ts, auth-events-retention.ts
--   booking_calendar_mirrors     80  the server only: calendar-propagate.ts, calendar-sync.ts,
--                                    api/google/calendar/sync-user
--   membership_plans              3  the BROWSER too: the memberships page (tier-selector,
--                                    comparison-section: active plans), the dashboard's
--                                    Settings (subscriptions-settings reads all, plan-modal
--                                    UPDATEs one) and subscriptions/new (active plans); the
--                                    membership checkout (anonymous client, active plan);
--                                    the MCP tools (service key)
--   memberships                   0  the BROWSER too: dashboard subscriptions (read, count),
--                                    subscriptions/new (INSERT), transactions (read); the
--                                    contacts action and the MCP tools (service key)
--
-- For all five: `pg_class.relrowsecurity` false, no policy, and `anon` and
-- `authenticated` held SELECT, INSERT, UPDATE and DELETE (the schema's default
-- grants). So the PUBLIC key, which is in every visitor's browser, could read
-- every sign-in record (`auth_events`), lock or unlock any account
-- (`account_locks`), rewrite the Google Calendar mirrors, change the price of a
-- plan and create memberships.
--
-- WHAT THIS DOES (CLAUDE.md, "Every new internal table gets ENABLE ROW LEVEL
-- SECURITY and no policies ... AND REVOKE INSERT, UPDATE, DELETE"):
--   - the three server-only tables: RLS on, NO policy, writes revoked from
--     `anon` and `authenticated`. The service key bypasses RLS: nothing the
--     server does changes.
--   - `membership_plans`: anybody reads the ACTIVE plans (what the public page
--     and the checkout read), the team (admin, staff, partner) reads them all,
--     only an administrator UPDATEs one (the Settings modal, admin only); no
--     INSERT or DELETE from a browser (nothing does either).
--   - `memberships`: admin and staff read them and INSERT one (the dashboard's
--     subscriptions and transactions screens); no UPDATE or DELETE from a
--     browser (nothing does either); `anon` nothing.
-- The policies read the role as every other policy of the project does,
-- `get_user_role(auth.uid())` (narrowed to the caller's own role).
--
-- No code changes with it: every browser read and write listed above stays
-- allowed to the role that makes it. Apply as `postgres` (the owner of the
-- app's tables) through the SSH tunnel, in one transaction.
--
-- ROLLBACK (only to go back to the open tables):
--   DROP POLICY IF EXISTS "anyone_read_active_membership_plans" ON membership_plans;
--   DROP POLICY IF EXISTS "team_read_all_membership_plans" ON membership_plans;
--   DROP POLICY IF EXISTS "admin_update_membership_plans" ON membership_plans;
--   DROP POLICY IF EXISTS "team_read_memberships" ON memberships;
--   DROP POLICY IF EXISTS "team_insert_memberships" ON memberships;
--   ALTER TABLE <each of the five> DISABLE ROW LEVEL SECURITY;
--   GRANT INSERT, UPDATE, DELETE ON <each of the five> TO anon, authenticated;

BEGIN;

ALTER TABLE account_locks ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON account_locks FROM anon, authenticated;

ALTER TABLE auth_events ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON auth_events FROM anon, authenticated;

ALTER TABLE booking_calendar_mirrors ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON booking_calendar_mirrors FROM anon, authenticated;

ALTER TABLE membership_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anyone_read_active_membership_plans" ON membership_plans;
CREATE POLICY "anyone_read_active_membership_plans" ON membership_plans
  FOR SELECT TO anon, authenticated
  USING (active);

DROP POLICY IF EXISTS "team_read_all_membership_plans" ON membership_plans;
CREATE POLICY "team_read_all_membership_plans" ON membership_plans
  FOR SELECT TO authenticated
  USING (get_user_role(auth.uid()) = ANY (ARRAY['admin', 'staff', 'partner']));

DROP POLICY IF EXISTS "admin_update_membership_plans" ON membership_plans;
CREATE POLICY "admin_update_membership_plans" ON membership_plans
  FOR UPDATE TO authenticated
  USING (get_user_role(auth.uid()) = 'admin')
  WITH CHECK (get_user_role(auth.uid()) = 'admin');

REVOKE INSERT, DELETE ON membership_plans FROM anon, authenticated;
REVOKE UPDATE ON membership_plans FROM anon;

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "team_read_memberships" ON memberships;
CREATE POLICY "team_read_memberships" ON memberships
  FOR SELECT TO authenticated
  USING (get_user_role(auth.uid()) = ANY (ARRAY['admin', 'staff']));

DROP POLICY IF EXISTS "team_insert_memberships" ON memberships;
CREATE POLICY "team_insert_memberships" ON memberships
  FOR INSERT TO authenticated
  WITH CHECK (get_user_role(auth.uid()) = ANY (ARRAY['admin', 'staff']));

REVOKE UPDATE, DELETE ON memberships FROM anon, authenticated;
REVOKE INSERT ON memberships FROM anon;

COMMIT;
