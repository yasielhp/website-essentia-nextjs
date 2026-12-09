-- APPLIED to the live database on 2026-12-09 (the VPS, as `postgres`, at the owner's go-ahead, before the deploy that sends the welcome), and verified: the column exists, `timestamptz`, nullable, no default; the one conversation had it NULL; `anon` and `authenticated` have no privilege on it and the service key can read and write it. (Was: NOT APPLIED YET. The code does nothing, and fails closed, until the column exists; and it is switched off in Settings by default.)
--
-- The automatic welcome of the WhatsApp inbox (docs/plans/2026-12-07-correcciones-web-plan.md,
-- point 2.4): when somebody writes to the centre's number for the first time,
-- or after a long silence, the inbox answers once with a text the
-- administrators wrote in Settings. THE CLAIM that makes it once is one column.
--
-- WHAT IT ADDS (one nullable column; nothing existing is altered, no data is
-- touched, no policy, grant or function changes):
--
--   whatsapp_conversations.welcomed_at
--     The instant the last welcome was CLAIMED for this conversation: stamped
--     by one conditional update BEFORE the message is written or sent (the
--     house pattern of `alerted_at`), so two webhooks processing messages of
--     one number at once cannot both send it. It is given back (set to what it
--     was) only when Meta explicitly refused the message; when the outcome is
--     unknown it is kept, because a second welcome is worse than a missing one.
--     NULL means none was ever sent.
--
-- SECURITY. Nothing to add: the table keeps its RLS with no policy, and
-- `anon` and `authenticated` have no privilege on it at all (see
-- 20261207_whatsapp_inbox.sql); `service_role`'s table-level grant covers the
-- new column. No function is created, so there is no EXECUTE to revoke.
--
-- ORDER: apply this FIRST, then deploy. As `postgres` through the SSH tunnel
-- to the VPS, in one transaction:
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261207_whatsapp_welcome.sql
-- Then change the first line of this file to say when it was applied (and the
-- line its test pins).
--
-- WITHOUT THE COLUMN (the code deployed before it): the welcome's claim fails
-- on the missing column, the failure is logged and NOTHING is sent. Every
-- other read and write of the inbox names its own columns and is unaffected
-- (no `select *` anywhere reads this table), so the inbox works as before.
--
-- Can be run again: the column is added only if missing.
--
-- Verify afterwards:
--
--   SELECT column_name, data_type, is_nullable, column_default
--   FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'whatsapp_conversations'
--     AND column_name = 'welcomed_at';
--   -- expected: one row, timestamp with time zone, YES, no default
--
--   SELECT count(*) FROM public.whatsapp_conversations WHERE welcomed_at IS NOT NULL;
--   -- expected: 0
--
-- What this file does is tested on a local Postgres in memory (PGlite) by
-- app/lib/whatsapp/inbox/welcome-migration.test.ts, which applies it on top of
-- the inbox's own migration, twice.

BEGIN;

ALTER TABLE public.whatsapp_conversations
  ADD COLUMN IF NOT EXISTS welcomed_at timestamptz;

COMMIT;

-- ROLLBACK (the code that uses the column gone first, or it only logs):
--
--   ALTER TABLE public.whatsapp_conversations DROP COLUMN IF EXISTS welcomed_at;
--
-- Nothing else depends on it.
