-- APPLIED to the VPS on 2026-12-28 at the owner's go-ahead and verified (one SELECT policy for anon and authenticated; service_role SELECT, INSERT, DELETE; RLS on; FK ON DELETE CASCADE). Additive: applied BEFORE `blog/slug-redirects` is deployed (the code in production never names the table; the new code refuses every rename of a published post until the table is there, as `failed`).
--
-- The slugs a published post leaves behind. Until now the slug of a published
-- post could not change at all (`slug_locked`): the old address would have
-- answered 404. With this table the server module (`app/lib/blog/posts.ts`)
-- keeps each slug the post stops using, pointing at the post, and the public
-- page (`app/(site)/[locale]/(page)/blog/[slug]/page.tsx`), finding no post
-- at an address, looks here and sends the reader to the post's current one
-- (a permanent redirect). A slug kept here cannot be taken by another post.
--
-- WHAT IT DOES:
--
--   1. `blog_slug_redirects`: `old_slug` (the key, in the shape of a slug, at
--      most 120 characters as a post's), `post_id` (the post, deleted with
--      it), `created_at`. An index on `post_id` for the module's deletes.
--   2. RLS on, one policy: everybody reads (`anyone_read_blog_slug_redirects`,
--      the public page asks with the public key). No INSERT, UPDATE or DELETE
--      policy: the browser's roles write nothing, and their grants are taken
--      back to SELECT.
--   3. `service_role`: ALL taken back (the VPS's default privileges give it
--      on a new table), then SELECT, INSERT and DELETE. Never UPDATE: a
--      redirect is made or dropped, not edited.
--
-- VERIFY after applying:
--
--   SELECT policyname, cmd, roles FROM pg_policies WHERE tablename = 'blog_slug_redirects';
--   SELECT grantee, privilege_type FROM information_schema.role_table_grants
--    WHERE table_name = 'blog_slug_redirects' ORDER BY 1, 2;
--
-- ROLLBACK (the code that uses it gone first; the redirects are lost):
--
--   DROP TABLE IF EXISTS public.blog_slug_redirects;

BEGIN;

CREATE TABLE IF NOT EXISTS public.blog_slug_redirects (
  old_slug   text PRIMARY KEY
             CHECK (old_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(old_slug) <= 120),
  post_id    uuid NOT NULL REFERENCES public.blog_posts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS blog_slug_redirects_post_id_idx
  ON public.blog_slug_redirects (post_id);

ALTER TABLE public.blog_slug_redirects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS anyone_read_blog_slug_redirects ON public.blog_slug_redirects;
CREATE POLICY anyone_read_blog_slug_redirects ON public.blog_slug_redirects
  FOR SELECT TO anon, authenticated USING (true);

REVOKE ALL ON public.blog_slug_redirects FROM anon, authenticated, service_role;
GRANT SELECT ON public.blog_slug_redirects TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.blog_slug_redirects TO service_role;

COMMIT;
