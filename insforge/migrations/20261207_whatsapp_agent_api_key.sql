-- APPLIED to the live database on 2026-12-07 (the VPS, as `postgres`, at the owner's go-ahead), and verified: RLS on, no policy, nothing for `anon` or `authenticated`, and SELECT, INSERT and UPDATE (no DELETE) for the service key. (Was: NOT APPLIED YET.)
--
-- Where the WhatsApp agent's model key lives (owner's decision, 2026-12-07:
-- the key is NOT a Vercel variable the developer sets; an administrator types
-- it into the agent's screen and can replace it there at any time).
--
-- WHAT IT ADDS (one table, no function, no change to an existing table):
--
--   whatsapp_agent_api_keys
--       One row per provider (today only `anthropic`).
--         provider    the primary key, so "save" is an upsert and there is
--                     never more than one key per provider.
--         ciphertext  the key SEALED by the web server (AES-256-GCM, with a key
--                     derived from a secret only the server holds:
--                     app/lib/whatsapp/agent/key-cipher.ts). The database never
--                     sees the key itself, so a dump, a backup or a query as
--                     `postgres` does not give it away.
--         hint        the key's last four characters, in clear, so the screen
--                     can say WHICH key is stored without ever showing it.
--         updated_by  the administrator who saved it (the verified session).
--         updated_at  when. Written by the save, no trigger.
--
-- SECURITY, stricter than the rule in CLAUDE.md for new internal tables,
-- because this one holds a secret:
--
--   - ENABLE ROW LEVEL SECURITY and NO policy: only the service key reads or
--     writes it.
--   - EVERY privilege revoked from PUBLIC, `anon` and `authenticated`, SELECT
--     included (the other tables leave SELECT to RLS): if RLS were ever turned
--     off, the browser's roles still could not read the sealed key.
--   - `service_role` gets SELECT, INSERT and UPDATE only. Nothing deletes a
--     key: it is replaced. Its privileges are REVOKED first and then granted,
--     because on the live database the schema's default privileges hand the
--     service key every privilege on a new table, DELETE included (seen on
--     the first apply, 2026-12-07).
--   - No function is created, so there is no EXECUTE to revoke.
--
-- Can be run again: the table is created if missing (an existing table is NOT
-- altered), and the switch of RLS, the revoke and the grant are idempotent.
--
-- ORDER. Additive: the code now in production ignores this table, so it can be
-- applied BEFORE the deploy that uses it (the owner's OK, as always). The code
-- that uses it survives its absence too: a key that cannot be read is "no key
-- stored", and the `ANTHROPIC_API_KEY` variable, if set, is used instead.
-- Apply as `postgres` through the SSH tunnel to the VPS, in one transaction
-- (the file has its own BEGIN and COMMIT), then change the first line of this
-- file to say when it was applied.
--
-- Verify afterwards:
--
--   SELECT relrowsecurity FROM pg_class
--   WHERE oid = 'public.whatsapp_agent_api_keys'::regclass;
--   -- expected: true
--
--   SELECT policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'whatsapp_agent_api_keys';
--   -- expected: no rows
--
--   SELECT r.rolname,
--          has_table_privilege(r.rolname, 'public.whatsapp_agent_api_keys', 'SELECT') AS can_select,
--          has_table_privilege(r.rolname, 'public.whatsapp_agent_api_keys', 'INSERT') AS can_insert,
--          has_table_privilege(r.rolname, 'public.whatsapp_agent_api_keys', 'UPDATE') AS can_update,
--          has_table_privilege(r.rolname, 'public.whatsapp_agent_api_keys', 'DELETE') AS can_delete
--   FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname) ORDER BY 1;
--   -- expected: anon and authenticated false in all four;
--   --           service_role true, true, true, false
--
-- Tested on a local Postgres in memory (PGlite) by
-- app/lib/whatsapp/agent/api-key-migration.test.ts, which applies this very
-- file twice.
--
-- ROLLING THE CODE BACK is safe (the code before this one ignores the table).
-- Rolling THIS back needs the code that uses it gone first; it is the last
-- block of this file.

BEGIN;

CREATE TABLE IF NOT EXISTS public.whatsapp_agent_api_keys (
  provider   text PRIMARY KEY CHECK (provider IN ('anthropic')),
  ciphertext text NOT NULL CHECK (char_length(ciphertext) BETWEEN 1 AND 4000),
  hint       text NOT NULL CHECK (char_length(hint) BETWEEN 1 AND 8),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.whatsapp_agent_api_keys ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.whatsapp_agent_api_keys FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE ON public.whatsapp_agent_api_keys TO service_role;

COMMIT;

-- ROLLBACK (the code that uses the table gone first):
--
--   DROP TABLE IF EXISTS public.whatsapp_agent_api_keys;
--
-- The stored key is lost with it (it cannot be read back anyway: create a new
-- one in the provider's console).
