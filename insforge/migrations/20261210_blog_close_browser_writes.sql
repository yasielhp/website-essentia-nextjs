-- APPLIED to the VPS on 2026-12-10 at the owner's go-ahead, AFTER `blog/fase-1` was deployed to production (main = 30c7eacd), and verified (three SELECT policies; anon and authenticated SELECT only; the public key reads the published posts and the categories and is refused 42501 on a write; the policies before it were saved first: "admin full posts", "admin full categories" (ALL, EXISTS profiles admin/staff), "public read published posts", "public read categories"). Closing: applied only AFTER `blog/fase-1` was deployed (see "ORDER" below).
--
-- The blog's two tables, `blog_posts` and `blog_categories`, written from the
-- browser until now: the dashboard's post editor and its categories screen
-- insert, update and delete them with the signed-in person's session and the
-- public key, held back only by row level security. What the code read on
-- 2026-12-10 (the live catalogues were NOT read for this file: run the first
-- query below and keep its output before applying):
--
--   blog_posts       RLS on; a read policy for the published posts and one
--                    policy FOR ALL that lets admin and staff do anything
--                    (in the rehearsal's copy of the live schema:
--                    "public read published posts" and "admin full posts").
--   blog_categories  RLS on; a read policy for everybody and, since the
--                    categories screen writes them from the browser, a write
--                    policy for the team under a name this file does not know.
--   Both             the schema's default grants: `anon` and `authenticated`
--                    hold SELECT, INSERT, UPDATE and DELETE.
--
-- Since `blog/fase-1`, NOTHING in the browser writes either table: every write
-- is a Server Action (`app/actions/blog.ts`) or an assistant's tool that goes
-- through ONE server module (`app/lib/blog/`), with the service key, after
-- checking who is asking, and leaves a line in `blog_audit_events`. A test
-- (`app/lib/blog/blog-writes.test.ts`) keeps it so in the source; this file is
-- what holds in the database.
--
-- WHAT IT DOES, for both tables:
--
--   1. Drops EVERY policy on them, whatever its name (the live names are not
--      known for certain), and makes the exact set this file states:
--        blog_posts       anyone_read_published_blog_posts  SELECT {anon,authenticated}
--                                                           USING (status = 'published')
--                         team_read_all_blog_posts          SELECT {authenticated}
--                                                           admin and staff, every post
--                                                           (the dashboard's list and
--                                                           editor still READ from the
--                                                           browser: drafts included)
--        blog_categories  anyone_read_blog_categories       SELECT {anon,authenticated}
--                                                           USING (true)
--      No policy for INSERT, UPDATE or DELETE: the browser roles write
--      nothing. The team's read goes through the SECURITY DEFINER
--      `get_user_role(auth.uid())`, as every other policy of the project.
--   2. Keeps row level security on.
--   3. REVOKEs INSERT, UPDATE and DELETE from `anon` and `authenticated`, the
--      second lock: a table does not become writable again the day somebody
--      turns its RLS off.
--   4. GRANTs the service key what the server module needs (repeated from the
--      additive file; idempotent).
--
-- What it does NOT change: every public reader (the blog pages, the sitemaps,
-- the campaigns' `new_blog_post` automation) only reads published posts and
-- the categories; the history trigger of `20261210_blog_phase1.sql` goes on
-- firing for every write; the bucket `blog` and its upload route are not
-- touched.
--
-- ORDER.
--
--   0. `20261210_blog_phase1.sql` applied (before the deploy).
--   1. Deploy `blog/fase-1`.
--   2. RELOAD every tab that has the blog of the dashboard open (or close
--      them). A tab opened before the deploy still runs the old editor, which
--      writes from the browser: with this applied its save is refused.
--   3. Keep the output of this query (it is what a precise rollback restores):
--        SELECT tablename, policyname, cmd, roles::text, qual, with_check
--        FROM pg_policies
--        WHERE schemaname = 'public' AND tablename IN ('blog_posts', 'blog_categories')
--        ORDER BY tablename, policyname;
--   4. Check that no transaction is open (as in the additive file), apply
--      this as `postgres` through the SSH tunnel, in one transaction, and
--      verify (below). Then change the first line of this file.
--
-- Applied BEFORE the deploy, the dashboard in production can no longer save,
-- publish or delete a post nor touch a category (its writes are the browser's).
-- Applied after, nothing breaks. Between the deploy and this, everything
-- works and the tables are still writable with a team member's session from
-- the browser, so it should follow at once.
--
-- ROLLING THE CODE BACK after this is applied (to a deploy before
-- `blog/fase-1`) brings the old editor back, and it cannot save. Roll this
-- back first (below), or do not roll the code back.
--
-- Can be run again: every policy is dropped before the set is made, and the
-- switch of RLS, the revokes and the grants are idempotent.
--
-- Verify afterwards:
--
--   SELECT tablename, policyname, cmd, roles::text, qual FROM pg_policies
--   WHERE schemaname = 'public' AND tablename IN ('blog_posts', 'blog_categories')
--   ORDER BY tablename, policyname;
--   -- expected: exactly three rows, all SELECT (the three named above)
--
--   SELECT table_name, grantee,
--          string_agg(privilege_type, ',' ORDER BY privilege_type) AS privs
--   FROM information_schema.role_table_grants
--   WHERE table_schema = 'public'
--     AND table_name IN ('blog_posts', 'blog_categories')
--     AND grantee IN ('anon', 'authenticated', 'service_role')
--   GROUP BY table_name, grantee ORDER BY table_name, grantee;
--   -- expected: anon and authenticated SELECT only (plus REFERENCES, TRIGGER
--   --   or TRUNCATE if the schema's defaults gave them: none is a write
--   --   through the API); service_role DELETE, INSERT, SELECT, UPDATE
--
-- What this file does is tested on PGlite by app/lib/blog/blog-migration.test.ts
-- (applied twice after the additive file, over stand-ins with the rehearsal's
-- policies and a categories write policy): what each role can read and write
-- before and after, and the exact set of policies.
--
-- ROLLBACK (back to writable from the browser by the team). It does NOT
-- restore the old policies by their names (keep the output of step 3 for
-- that); it gives the team the same power they had:
--
--   DROP POLICY IF EXISTS "team_write_blog_posts" ON public.blog_posts;
--   CREATE POLICY "team_write_blog_posts" ON public.blog_posts FOR ALL TO authenticated USING (get_user_role(auth.uid()) = ANY (ARRAY['admin', 'staff'])) WITH CHECK (get_user_role(auth.uid()) = ANY (ARRAY['admin', 'staff']));
--   DROP POLICY IF EXISTS "team_write_blog_categories" ON public.blog_categories;
--   CREATE POLICY "team_write_blog_categories" ON public.blog_categories FOR ALL TO authenticated USING (get_user_role(auth.uid()) = ANY (ARRAY['admin', 'staff'])) WITH CHECK (get_user_role(auth.uid()) = ANY (ARRAY['admin', 'staff']));
--   GRANT INSERT, UPDATE, DELETE ON public.blog_posts TO authenticated;
--   GRANT INSERT, UPDATE, DELETE ON public.blog_categories TO authenticated;

BEGIN;

DO $close$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT policyname, tablename FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN ('blog_posts', 'blog_categories')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
END
$close$;

ALTER TABLE public.blog_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blog_categories ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anyone_read_published_blog_posts" ON public.blog_posts
  FOR SELECT TO anon, authenticated
  USING (status = 'published');

CREATE POLICY "team_read_all_blog_posts" ON public.blog_posts
  FOR SELECT TO authenticated
  USING (get_user_role(auth.uid()) = ANY (ARRAY['admin', 'staff']));

CREATE POLICY "anyone_read_blog_categories" ON public.blog_categories
  FOR SELECT TO anon, authenticated
  USING (true);

REVOKE INSERT, UPDATE, DELETE ON public.blog_posts FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.blog_categories FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.blog_posts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.blog_categories TO service_role;

COMMIT;
