-- APPLIED to the VPS on 2026-12-10 at the owner's go-ahead and verified (the first apply lacked the REVOKE ALL from service_role below; its privileges were narrowed by hand the same day to exactly what the file now grants). Additive: applied BEFORE the deploy of `blog/fase-1` (see "ORDER" below).
--
-- The autonomous blog, PHASE 1 (docs/plans/2026-12-09-blog-autonomo-chatgpt-plan.md,
-- sections 2, 3 and 8): the public byline of a post, a history of every change
-- to a post written by the database itself, and a log of every action taken on
-- the blog. Nothing here publishes anything by itself (that is phase 2).
--
-- WHAT IT ADDS
--
--   blog_authors (new table)
--       The PUBLIC byline of a post («firma»), apart from the account that
--       connected the assistant or saved the post (`blog_posts.author_id`,
--       which points at `profiles` and is left as it is). A real person who
--       reviews the articles, with what makes the byline verifiable: her role
--       and biography in both languages, her credentials, a photo and links
--       to pages that confirm who she is (`same_as`). `profile_id` links her
--       to a dashboard account when she has one (optional, SET NULL if the
--       account goes). An author is never deleted: she is switched off
--       (`active`), because a post that carried her name keeps pointing at
--       her. Written only by `app/lib/blog/authors.ts` (administrators).
--
--   blog_posts (four new columns, all NULL for the posts that exist)
--       author_ref     the byline (`blog_authors.id`, ON DELETE RESTRICT).
--       request_id     an idempotency key sent by an assistant with
--                      `create_blog_draft`: a retry with the same key gets the
--                      post the first call created instead of a second one.
--                      UNIQUE (NULLs do not clash); 8 to 120 characters of
--                      `[A-Za-z0-9._:-]`.
--       cover_alt,     the alternative text of the cover, in English and
--       cover_alt_es   Spanish (at most 300 characters each). The public page
--                      does not read them yet (phase 4).
--
--   blog_post_revisions (new table, written ONLY by a trigger)
--       A FULL copy of the post (`to_jsonb` of the row) after every insert and
--       every update that changes something besides `updated_at`, and of the
--       row as it was when it is deleted. `version` counts from 1 per post
--       (UNIQUE with the post). `post_id` is NOT a foreign key, so the history
--       of a deleted post stays. Who and how come from the request:
--         - the service key with the headers `x-blog-actor` (a uuid) and
--           `x-blog-channel` (`panel`, `mcp` or `cron`), which only the blog's
--           server module sends (`app/lib/blog/door.ts`): that person and
--           channel;
--         - the service key without them: channel `service`, nobody;
--         - a signed-in session's own write through the public API (the
--           dashboard's browser writes of the code in production today, until
--           `20261210_blog_close_browser_writes.sql` closes them): channel
--           `browser` and the session's user (`sub` of its token). Headers
--           sent by a browser are NEVER believed;
--         - anything else (psql, a migration): channel `database`, nobody.
--       The trigger reads `request.jwt.claims` and `request.headers`, which
--       PostgREST sets for each request; it keeps those two values only and
--       never stores a header (the request's headers include its keys).
--       Every post that exists when this is applied gets a first copy,
--       `action = 'baseline'`, so the state before the first change is kept.
--
--   blog_audit_events (new table)
--       One row per action on the blog that passed the role check: when, who
--       (`actor_id`, `actor_role`), the OAuth client for an assistant, the
--       channel (`panel`, `mcp`, `cron`), the action (`create_post`,
--       `update_post`...), what it was done to (`target_type`, `target_id`),
--       the result (`ok`, `refused`, `failed`, `timeout`), the reason of a
--       refusal (a key such as `slug_taken`) and a DETAIL with no personal
--       data (the names of the fields changed, the slugs of a post or a
--       category, a request id). Append only: the service key may insert and
--       read, never update or delete. Written only by `app/lib/blog/audit.ts`.
--
--   blog_posts_write_revision() (new function, SECURITY DEFINER)
--       The trigger's function. SECURITY DEFINER so it can write the history
--       whoever writes the post (the browser's own writes of the code in
--       production today included) while `anon`, `authenticated` and even the
--       service key cannot write the history themselves. EXECUTE revoked from
--       PUBLIC, `anon` and `authenticated` in this file (a trigger function
--       cannot be called directly anyway, and a trigger fires without its
--       caller's EXECUTE). `search_path` pinned.
--
-- The automation switch and caps (plan, section 3) are NOT a table: they are
-- the row `blog_automation` of `app_settings`, written only by
-- `app/lib/settings/app-settings.ts`; a missing row is the defaults (switched
-- off, approval on, 1 a day, 16 a month, 40 images and 10 € of images a
-- month). Nothing to create here.
--
-- SECURITY, by the rules in CLAUDE.md for new internal tables:
--
--   - ENABLE ROW LEVEL SECURITY on the three new tables and NO policy: only
--     the service key reads or writes them.
--   - `blog_post_revisions` and `blog_audit_events`: EVERY privilege revoked
--     from `anon` and `authenticated` (SELECT included: drafts and who did
--     what are the team's). `blog_authors`: INSERT, UPDATE and DELETE revoked
--     (its rows will be public on the author pages of phase 4; until a policy
--     says so, RLS with no policy returns nothing).
--   - EXPLICIT grants to `service_role`, without DELETE where nothing deletes:
--       blog_authors          SELECT, INSERT, UPDATE
--       blog_post_revisions   SELECT (only the trigger writes it)
--       blog_audit_events     SELECT, INSERT
--       blog_posts,           SELECT, INSERT, UPDATE, DELETE (they already
--       blog_categories       have them from the restore; repeated so the
--                             server module's writes do not depend on it)
--   - `blog_posts` and `blog_categories` are NOT closed here: the dashboard
--     in production writes them from the browser, and closing them before
--     the deploy would break it. That is the SECOND file,
--     `20261210_blog_close_browser_writes.sql`, applied after the deploy.
--
-- Can be run again: tables, columns, indexes and constraints are created if
-- missing (an existing one is NOT altered), the function is replaced, the
-- trigger dropped and made again, the baseline copies are written only for a
-- post that has no history, and the switches of RLS, revokes and grants are
-- idempotent.
--
-- ORDER. Additive: the code in production ignores the new tables and columns
-- (it selects its columns by name), and its browser writes of `blog_posts`
-- keep working (the trigger writes the history as the function's owner).
-- Apply BEFORE the deploy of `blog/fase-1`, whose panel and assistant tools
-- read and write the new columns: deployed without it, saving a post answers
-- "could not save" and the post editor cannot load. Apply as `postgres` (the
-- owner of the app's tables) through the SSH tunnel to the VPS, in one
-- transaction (the file has its own BEGIN and COMMIT), then change the first
-- line of this file to say when it was applied. Check first that no
-- transaction is open:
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
--   WHERE relnamespace = 'public'::regnamespace
--     AND relname IN ('blog_authors', 'blog_post_revisions', 'blog_audit_events')
--   ORDER BY 1;
--   -- expected: three rows, relrowsecurity true
--
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public'
--     AND tablename IN ('blog_authors', 'blog_post_revisions', 'blog_audit_events');
--   -- expected: no rows
--
--   SELECT t.relname, r.rolname,
--          has_table_privilege(r.rolname, t.oid, 'SELECT') AS can_select,
--          has_table_privilege(r.rolname, t.oid, 'INSERT') AS can_insert,
--          has_table_privilege(r.rolname, t.oid, 'UPDATE') AS can_update,
--          has_table_privilege(r.rolname, t.oid, 'DELETE') AS can_delete
--   FROM pg_class t, (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
--   WHERE t.relnamespace = 'public'::regnamespace
--     AND t.relname IN ('blog_authors', 'blog_post_revisions', 'blog_audit_events')
--   ORDER BY 1, 2;
--   -- expected: no INSERT, UPDATE or DELETE for anon and authenticated
--   --   anywhere, no SELECT for them on the revisions and the audit;
--   --   service_role: authors t,t,t,f; revisions t,f,f,f; audit t,t,f,f
--
--   SELECT column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'blog_posts'
--     AND column_name IN ('author_ref', 'request_id', 'cover_alt', 'cover_alt_es')
--   ORDER BY 1;
--   -- expected: the four
--
--   SELECT tgname, tgenabled FROM pg_trigger
--   WHERE tgrelid = 'public.blog_posts'::regclass AND tgname = 'blog_posts_revision';
--   -- expected: one row, enabled ('O')
--
--   SELECT proname, prosecdef, proconfig,
--          has_function_privilege('anon', oid, 'EXECUTE') AS anon_exec,
--          has_function_privilege('authenticated', oid, 'EXECUTE') AS auth_exec
--   FROM pg_proc WHERE proname = 'blog_posts_write_revision';
--   -- expected: prosecdef true, search_path=public, pg_temp, false, false
--
--   SELECT count(*) FROM blog_post_revisions WHERE action = 'baseline';
--   -- expected: the number of posts (SELECT count(*) FROM blog_posts)
--
-- What this file does is tested on a Postgres in memory (PGlite) by
-- app/lib/blog/blog-migration.test.ts, which applies this very file twice over
-- stand-ins of `profiles`, `blog_categories` and `blog_posts` shaped like the
-- live ones: the constraints, the trigger (who, which channel, what is copied,
-- the baseline), row level security and each role's privileges.
--
-- ROLLING THE CODE BACK is safe (the code before `blog/fase-1` ignores all of
-- this; its browser writes go on leaving history). Rolling THIS back needs
-- the code that uses it gone first, and the closing file rolled back before
-- it; it is the last block of this file.

BEGIN;

CREATE TABLE IF NOT EXISTS public.blog_authors (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (name ~ '[^[:space:]]' AND char_length(name) <= 120),
  slug        text NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 80),
  role_en     text CHECK (role_en IS NULL OR char_length(role_en) <= 120),
  role_es     text CHECK (role_es IS NULL OR char_length(role_es) <= 120),
  bio_en      text CHECK (bio_en IS NULL OR char_length(bio_en) <= 2000),
  bio_es      text CHECK (bio_es IS NULL OR char_length(bio_es) <= 2000),
  credentials text CHECK (credentials IS NULL OR char_length(credentials) <= 500),
  photo_url   text CHECK (photo_url IS NULL OR (photo_url ~ '^https://' AND char_length(photo_url) <= 1000)),
  same_as     text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(same_as) <= 10),
  profile_id  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  active      boolean NOT NULL DEFAULT true,
  created_by  uuid,
  updated_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blog_authors_slug_key UNIQUE (slug)
);

ALTER TABLE public.blog_posts
  ADD COLUMN IF NOT EXISTS author_ref uuid
    CONSTRAINT blog_posts_author_ref_fkey REFERENCES public.blog_authors(id) ON DELETE RESTRICT;
ALTER TABLE public.blog_posts
  ADD COLUMN IF NOT EXISTS request_id text
    CONSTRAINT blog_posts_request_id_shape CHECK (request_id IS NULL OR request_id ~ '^[A-Za-z0-9._:-]{8,120}$');
ALTER TABLE public.blog_posts
  ADD COLUMN IF NOT EXISTS cover_alt text
    CONSTRAINT blog_posts_cover_alt_length CHECK (cover_alt IS NULL OR char_length(cover_alt) <= 300);
ALTER TABLE public.blog_posts
  ADD COLUMN IF NOT EXISTS cover_alt_es text
    CONSTRAINT blog_posts_cover_alt_es_length CHECK (cover_alt_es IS NULL OR char_length(cover_alt_es) <= 300);

CREATE UNIQUE INDEX IF NOT EXISTS blog_posts_request_id_key
  ON public.blog_posts (request_id);
CREATE INDEX IF NOT EXISTS blog_posts_author_ref_idx
  ON public.blog_posts (author_ref);

CREATE TABLE IF NOT EXISTS public.blog_post_revisions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    uuid NOT NULL,
  version    integer NOT NULL CHECK (version >= 1),
  action     text NOT NULL CHECK (action IN ('baseline', 'insert', 'update', 'delete')),
  snapshot   jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  actor_id   uuid,
  channel    text NOT NULL CHECK (channel IN ('panel', 'mcp', 'cron', 'service', 'browser', 'database')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blog_post_revisions_version_key UNIQUE (post_id, version)
);

CREATE INDEX IF NOT EXISTS blog_post_revisions_by_post
  ON public.blog_post_revisions (post_id, version DESC);

CREATE TABLE IF NOT EXISTS public.blog_audit_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  actor_id        uuid,
  actor_role      text CHECK (actor_role IS NULL OR actor_role IN ('admin', 'staff')),
  oauth_client_id text CHECK (oauth_client_id IS NULL OR char_length(oauth_client_id) BETWEEN 1 AND 200),
  channel         text NOT NULL CHECK (channel IN ('panel', 'mcp', 'cron')),
  action          text NOT NULL CHECK (action ~ '^[a-z][a-z_]{2,59}$'),
  target_type     text NOT NULL CHECK (target_type IN ('post', 'category', 'author', 'settings')),
  target_id       uuid,
  result          text NOT NULL CHECK (result IN ('ok', 'refused', 'failed', 'timeout')),
  reason          text CHECK (reason IS NULL OR reason ~ '^[a-z][a-z_]{1,59}$'),
  detail          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  request_id      text CHECK (request_id IS NULL OR request_id ~ '^[A-Za-z0-9._:-]{8,120}$')
);

CREATE INDEX IF NOT EXISTS blog_audit_events_by_time
  ON public.blog_audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS blog_audit_events_by_target
  ON public.blog_audit_events (target_type, target_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.blog_posts_write_revision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_claims   jsonb;
  v_headers  jsonb;
  v_actor    uuid;
  v_channel  text := 'database';
  v_snapshot jsonb;
  v_post     uuid;
  v_version  integer;
  v_uuid     constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_snapshot := to_jsonb(OLD);
    v_post := OLD.id;
  ELSE
    v_snapshot := to_jsonb(NEW);
    v_post := NEW.id;
    IF TG_OP = 'UPDATE' AND (to_jsonb(OLD) - 'updated_at') = (v_snapshot - 'updated_at') THEN
      RETURN NULL;
    END IF;
  END IF;

  BEGIN
    v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  EXCEPTION WHEN others THEN
    v_claims := NULL;
  END;
  BEGIN
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  EXCEPTION WHEN others THEN
    v_headers := NULL;
  END;

  IF v_claims ->> 'role' = 'service_role' THEN
    v_channel := CASE
      WHEN v_headers ->> 'x-blog-channel' IN ('panel', 'mcp', 'cron') THEN v_headers ->> 'x-blog-channel'
      ELSE 'service'
    END;
    IF v_headers ->> 'x-blog-actor' ~ v_uuid THEN
      v_actor := (v_headers ->> 'x-blog-actor')::uuid;
    END IF;
  ELSIF v_claims ->> 'role' = 'authenticated' THEN
    v_channel := 'browser';
    IF v_claims ->> 'sub' ~ v_uuid THEN
      v_actor := (v_claims ->> 'sub')::uuid;
    END IF;
  END IF;

  SELECT COALESCE(max(version), 0) + 1 INTO v_version
  FROM public.blog_post_revisions
  WHERE post_id = v_post;

  INSERT INTO public.blog_post_revisions (post_id, version, action, snapshot, actor_id, channel)
  VALUES (v_post, v_version, lower(TG_OP), v_snapshot, v_actor, v_channel);

  RETURN NULL;
END
$fn$;

REVOKE EXECUTE ON FUNCTION public.blog_posts_write_revision() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS blog_posts_revision ON public.blog_posts;
CREATE TRIGGER blog_posts_revision
  AFTER INSERT OR UPDATE OR DELETE ON public.blog_posts
  FOR EACH ROW EXECUTE FUNCTION public.blog_posts_write_revision();

INSERT INTO public.blog_post_revisions (post_id, version, action, snapshot, channel)
SELECT p.id, 1, 'baseline', to_jsonb(p), 'database'
FROM public.blog_posts p
WHERE NOT EXISTS (
  SELECT 1 FROM public.blog_post_revisions r WHERE r.post_id = p.id
);

ALTER TABLE public.blog_authors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blog_post_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blog_audit_events ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON public.blog_authors FROM anon, authenticated;
REVOKE ALL ON public.blog_post_revisions FROM anon, authenticated;
REVOKE ALL ON public.blog_audit_events FROM anon, authenticated;

-- The VPS's default privileges give service_role ALL on every new table
-- (seen at the apply of 2026-12-10, which left it UPDATE and DELETE on the
-- append-only history and log): take everything back first, then grant
-- exactly what the server module needs.
REVOKE ALL ON public.blog_authors, public.blog_post_revisions, public.blog_audit_events FROM service_role;
GRANT SELECT, INSERT, UPDATE ON public.blog_authors TO service_role;
GRANT SELECT ON public.blog_post_revisions TO service_role;
GRANT SELECT, INSERT ON public.blog_audit_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.blog_posts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.blog_categories TO service_role;

COMMIT;

-- ROLLBACK (the code that uses it gone first, and
-- `20261210_blog_close_browser_writes.sql` rolled back before it). The history,
-- the log and the bylines are lost (export them first if they matter):
--
--   DROP TRIGGER IF EXISTS blog_posts_revision ON public.blog_posts;
--   DROP FUNCTION IF EXISTS public.blog_posts_write_revision();
--   DROP TABLE IF EXISTS public.blog_audit_events;
--   DROP TABLE IF EXISTS public.blog_post_revisions;
--   DROP INDEX IF EXISTS public.blog_posts_request_id_key;
--   DROP INDEX IF EXISTS public.blog_posts_author_ref_idx;
--   ALTER TABLE public.blog_posts DROP COLUMN IF EXISTS cover_alt_es;
--   ALTER TABLE public.blog_posts DROP COLUMN IF EXISTS cover_alt;
--   ALTER TABLE public.blog_posts DROP COLUMN IF EXISTS request_id;
--   ALTER TABLE public.blog_posts DROP COLUMN IF EXISTS author_ref;
--   DROP TABLE IF EXISTS public.blog_authors;
--
-- The grants of `blog_posts` and `blog_categories` to `service_role` are left:
-- they were there before this file.
