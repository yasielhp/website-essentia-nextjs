-- APPLIED to the live database on 2026-12-07 (the VPS, as `postgres`, at the owner's go-ahead), and verified: RLS on and no policy in the three tables, nothing for `anon` or `authenticated` (not even SELECT), everything for the service key. (Was: NOT APPLIED YET.)
--
-- The WhatsApp agent's playground (phase 2a of docs/plans/2026-12-06-whatsapp-inbox-plan.md):
-- the editable prompt and its versions, the test conversations of the
-- playground, and the ratings an administrator gives to the agent's answers.
-- Nothing here talks to a client: phase 2a connects the agent to no WhatsApp
-- conversation (that is 2b), and these tables are only written by the
-- dashboard's server code.
--
-- WHAT IT ADDS (three tables, no function, no change to an existing table):
--
--   whatsapp_agent_prompts
--       One version of the EDITABLE prompt (the fixed limits live in code and
--       are never stored: app/lib/whatsapp/agent/limits.ts).
--         version       1, 2, 3... UNIQUE: a version number is never reused.
--         body          the text: at least one non-blank character, at most 20000.
--         status        `draft` (nobody uses it), `published` (live; in 2b it
--                       is what answers clients) or `archived` (an old one).
--                       THE LIVE PROMPT IS THE PUBLISHED ROW WITH THE HIGHEST
--                       VERSION; the code archives the one it replaces. No
--                       partial unique index on `published` on purpose:
--                       publishing is "archive the old one, publish the new
--                       one" with no transaction in the client library, and
--                       an index would make the order matter and leave a gap
--                       with nothing live between the two statements.
--         published_at  set exactly when the row is (or was) published; a
--                       draft has none (CHECK).
--         note          what the author says about it (the seed's says it is
--                       not final).
--         updated_at    the version a screen read: an edit lands only on this
--                       exact instant (the same compare-and-set the coupons
--                       and the welcome windows use), so two tabs cannot
--                       overwrite each other. Written by the save, no trigger.
--
--   whatsapp_agent_playground_sessions
--       One test conversation. `transcript` is the whole conversation (an array
--       of lines with the agent's trace: tool calls, results, tokens, cost),
--       `persona` who the playground pretends the client is: `{"kind":
--       "fictional"}` or `{"kind": "contact", "contact_id": "<uuid>"}` (the
--       agent then reads THAT contact's real bookings, so the transcript can
--       hold them: privacy policy). `prompt_version` and `prompt_hash` say
--       exactly which text answered (a draft changes without changing its
--       version, so the hash is what identifies it). `cost_cents` is
--       FRACTIONAL cents (a turn costs 1 to 3): the daily spend cap sums it.
--
--   whatsapp_agent_feedback
--       A rating of one answer of the agent: «Bien» or «Mal» (a «Mal» carries
--       what it should have said, 1 to 2000 characters, required here too).
--       `context` is a SNAPSHOT of the conversation up to that answer with its
--       traces, so the rating still reads the same after the session is gone.
--       `session_id` is therefore NOT a foreign key: for `source = 'playground'`
--       it is a playground session; for `source = 'real'` (phase 2b) it will be
--       an inbox conversation, which is a different table. One rating per
--       person per answer (`UNIQUE (session_id, message_index, created_by)`):
--       changing one's mind is an update.
--       `status` is the corrections' own lifecycle: `open` until an
--       administrator marks it `resolved` or `dismissed`.
--
-- SECURITY, by the rules in CLAUDE.md for new internal tables:
--
--   - ENABLE ROW LEVEL SECURITY on all three and NO policies: only the service
--     key reads or writes them. They hold test conversations that may include
--     a real client's bookings, and administrators' opinions.
--   - INSERT, UPDATE and DELETE revoked from `anon` and `authenticated` in
--     this same file, so a table whose RLS were ever turned off still cannot
--     be written with the public key. SELECT stays granted where the schema's
--     default privileges gave it, and RLS with no policy is what closes it
--     (every read returns zero rows), as for `coupons` and `promo_windows`.
--   - EXPLICIT GRANT to `service_role`: on the new database the service key's
--     role is not the owner of what a migration creates, and does not inherit
--     privileges on it (CLAUDE.md, "Supabase migration").
--   - No function is created, so there is no EXECUTE to revoke.
--
-- Can be run again: the tables and indexes are created if missing (an
-- existing table is NOT altered: change a definition with a new migration),
-- and the switch of RLS, the revoke and the grant are idempotent.
--
-- ORDER. Additive: the code now in production ignores these tables, so this
-- can be applied BEFORE the deploy that uses them (the owner's OK, as always).
-- Apply as `postgres` (the owner of the app's tables) through the SSH tunnel to
-- the VPS, in one transaction (the file has its own BEGIN and COMMIT), and then
-- change the first line of this file to say when it was applied. Check first
-- that no transaction is open:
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
--   WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'whatsapp_agent_%'
--   ORDER BY 1;
--   -- expected: three rows, relrowsecurity true
--
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename LIKE 'whatsapp_agent_%';
--   -- expected: no rows
--
--   SELECT t.relname, r.rolname,
--          has_table_privilege(r.rolname, t.oid, 'INSERT') AS can_insert,
--          has_table_privilege(r.rolname, t.oid, 'UPDATE') AS can_update,
--          has_table_privilege(r.rolname, t.oid, 'DELETE') AS can_delete
--   FROM pg_class t, (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
--   WHERE t.relnamespace = 'public'::regnamespace AND t.relname LIKE 'whatsapp_agent_%'
--   ORDER BY 1, 2;
--   -- expected: anon and authenticated false, false, false; service_role true, true, true
--
-- What this file does is tested on a local Postgres in memory (PGlite) by
-- app/lib/whatsapp/agent/agent-migration.test.ts, which applies this very file
-- twice: the CHECKs, the unique keys, row level security and each role's
-- privileges.
--
-- ROLLING THE CODE BACK is safe (the code before this one ignores the tables).
-- Rolling THIS back needs the code that uses it gone first; it is the last
-- block of this file.

BEGIN;

CREATE TABLE IF NOT EXISTS public.whatsapp_agent_prompts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version      integer NOT NULL CHECK (version >= 1),
  body         text NOT NULL CHECK (body ~ '[^[:space:]]' AND char_length(body) <= 20000),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  note         text CHECK (note IS NULL OR char_length(note) <= 500),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_agent_prompts_version_key UNIQUE (version),
  CONSTRAINT whatsapp_agent_prompts_published_at CHECK (
    (status <> 'published' OR published_at IS NOT NULL)
    AND (status <> 'draft' OR published_at IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.whatsapp_agent_playground_sessions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by     uuid NOT NULL,
  prompt_version integer NOT NULL CHECK (prompt_version >= 1),
  prompt_source  text NOT NULL CHECK (prompt_source IN ('draft', 'published')),
  prompt_hash    text NOT NULL CHECK (char_length(prompt_hash) BETWEEN 1 AND 64),
  persona        jsonb NOT NULL,
  transcript     jsonb NOT NULL DEFAULT '[]'::jsonb,
  turns          integer NOT NULL DEFAULT 0 CHECK (turns >= 0),
  cost_cents     numeric NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_agent_sessions_persona CHECK (
    jsonb_typeof(persona) = 'object'
    AND COALESCE(
      (persona ->> 'kind' = 'fictional' AND (persona -> 'contact_id') IS NULL)
      OR (persona ->> 'kind' = 'contact'
          AND persona ->> 'contact_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
      false
    )
  ),
  CONSTRAINT whatsapp_agent_sessions_transcript CHECK (jsonb_typeof(transcript) = 'array')
);

CREATE INDEX IF NOT EXISTS whatsapp_agent_sessions_by_owner
  ON public.whatsapp_agent_playground_sessions (created_by, updated_at DESC);

CREATE INDEX IF NOT EXISTS whatsapp_agent_sessions_by_day
  ON public.whatsapp_agent_playground_sessions (updated_at DESC);

CREATE TABLE IF NOT EXISTS public.whatsapp_agent_feedback (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id     uuid NOT NULL,
  message_index  integer NOT NULL CHECK (message_index >= 0),
  rating         text NOT NULL CHECK (rating IN ('good', 'bad')),
  expected_text  text CHECK (expected_text IS NULL OR char_length(expected_text) <= 2000),
  reason         text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 40),
  note           text CHECK (note IS NULL OR char_length(note) <= 2000),
  prompt_version integer NOT NULL CHECK (prompt_version >= 1),
  context        jsonb NOT NULL CHECK (jsonb_typeof(context) = 'object'),
  source         text NOT NULL DEFAULT 'playground' CHECK (source IN ('playground', 'real')),
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_by     uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_agent_feedback_once UNIQUE (session_id, message_index, created_by),
  CONSTRAINT whatsapp_agent_feedback_bad_says_why CHECK (
    rating = 'good'
    OR (expected_text IS NOT NULL AND expected_text ~ '[^[:space:]]')
  )
);

CREATE INDEX IF NOT EXISTS whatsapp_agent_feedback_by_status
  ON public.whatsapp_agent_feedback (status, created_at DESC);

ALTER TABLE public.whatsapp_agent_prompts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_agent_playground_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_agent_feedback ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON public.whatsapp_agent_prompts FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.whatsapp_agent_playground_sessions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.whatsapp_agent_feedback FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_agent_prompts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_agent_playground_sessions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_agent_feedback TO service_role;

COMMIT;

-- ROLLBACK (the code that uses the tables gone first):
--
--   DROP TABLE IF EXISTS public.whatsapp_agent_feedback;
--   DROP TABLE IF EXISTS public.whatsapp_agent_playground_sessions;
--   DROP TABLE IF EXISTS public.whatsapp_agent_prompts;
--
-- The prompts, the test conversations and the ratings are lost with them
-- (export them first if they matter). No extension, function or sequence was
-- added, so none is dropped.
