-- rewrite-urls.sql: the two file addresses that Insforge stored in data,
-- blog_posts.cover_image_url and blog_posts.seo_og_image_url, rewritten from
-- Insforge's public address to Supabase's public address. Run it on the TARGET
-- after restore.ts and import-storage.ts.
--
-- WHY ONLY THOSE TWO COLUMNS (a fact reported by the lead, who scanned the live
-- SOURCE read-only on 2026-12-02; this file's author did not read the live
-- rows): of the 214 text, varchar, json, jsonb and array columns of schema
-- public, only blog_posts.cover_image_url and blog_posts.seo_og_image_url
-- contain "insforge.app", one row each. The scan is not trusted to stay true:
-- THE LAST BLOCK OF THIS FILE counts the rows that still contain the old host in
-- EVERY text, varchar, json, jsonb and text-array column of EVERY ordinary table
-- of public, after the rewrite, and RAISES if any is left. Because the whole
-- file runs as one transaction, a raise ALSO rolls the rewrite back: nothing is
-- half applied. Read the error (it lists table.column: rows), fix the shape the
-- rewrite does not know or extend the UPDATE, and run it again. parity.ts
-- --old-host repeats the same scan on both sides.
--
-- Assumed shape of the OLD address (what `getPublicUrl` of Insforge's SDK
-- builds; NOT verified, no read of the live rows was allowed to this tool):
--     <old_base>/api/storage/buckets/<bucket>/objects/<key>
-- where <key> may have its slashes written %2F. The NEW address is
--     <new_base>/storage/v1/object/public/<bucket>/<key>
-- A value that contains the old base but does not have that shape is NOT
-- touched, and the last block of this file then fails and names it, so a
-- person can look.
-- BEFORE running, look at the real values (on the target, after the restore):
--     SELECT id, cover_image_url, seo_og_image_url FROM public.blog_posts
--     WHERE cover_image_url IS NOT NULL OR seo_og_image_url IS NOT NULL;
--
-- PARAMETERS (two ways, no psql needed):
--   a) edit the two placeholders below (REPLACE_WITH_OLD_BASE, REPLACE_WITH_NEW_BASE), or
--   b) set them first in the same session: SET app.old_base = 'https://xxxx.eu-central.insforge.app'; SET app.new_base = 'https://supabase.essentiawellnessclub.online';
-- (the host is the origin only: scheme and host, no path). The values never
-- live in code.
--
-- Run (one simple query = one transaction):
--   bun -e 'import {SQL} from "bun"; const s=new SQL({url:process.env.TARGET_DATABASE_URL!,max:1}); console.log(await s.unsafe(await Bun.file("scripts/supabase-migration/rewrite-urls.sql").text())); await s.close()'
--
-- It refuses to run unless the connection is the Supabase target (see GUARD below).
--
-- IDEMPOTENT: a second run changes no row (a rewritten value no longer starts
-- with the old base). It writes ONLY the two columns of blog_posts (not even
-- updated_at: the table's trigger is off during the UPDATE), and ONLY in rows
-- where one of them still starts with the old base in the assumed shape. The
-- user running it must own blog_posts (`postgres` after restore.ts).

-- GUARD: this file only ever runs on the Supabase TARGET. Insforge's database has
-- the role project_admin and no supabase_admin; a Supabase has the opposite. On
-- the wrong connection it stops here, before anything is written.
DO $target_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'project_admin')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN
    RAISE EXCEPTION 'refusing to run: this connection does not look like the Supabase target (project_admin exists or supabase_admin is missing)';
  END IF;
END
$target_guard$;

SELECT set_config('app.old_base',
  COALESCE(NULLIF(current_setting('app.old_base', true), ''), 'REPLACE_WITH_OLD_BASE'), false);
SELECT set_config('app.new_base',
  COALESCE(NULLIF(current_setting('app.new_base', true), ''), 'REPLACE_WITH_NEW_BASE'), false);

DO $guard$
DECLARE
  old_base text := regexp_replace(current_setting('app.old_base'), '/+$', '');
  new_base text := regexp_replace(current_setting('app.new_base'), '/+$', '');
BEGIN
  IF old_base LIKE 'REPLACE\_WITH\_%' OR new_base LIKE 'REPLACE\_WITH\_%' THEN
    RAISE EXCEPTION 'rewrite-urls: set app.old_base and app.new_base (see the header)';
  END IF;
  IF old_base !~ '^https?://[^/]+$' OR new_base !~ '^https?://[^/]+$' THEN
    RAISE EXCEPTION 'rewrite-urls: both bases must be an origin like https://host (no path)';
  END IF;
  IF starts_with(new_base, old_base) OR starts_with(old_base, new_base) THEN
    RAISE EXCEPTION 'rewrite-urls: the old and the new base must not be one inside the other';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION pg_temp.rewrite_storage_url(u text) RETURNS text
LANGUAGE plpgsql STABLE AS $fn$
DECLARE
  old_base text := regexp_replace(current_setting('app.old_base'), '/+$', '');
  new_base text := regexp_replace(current_setting('app.new_base'), '/+$', '');
  m text[];
BEGIN
  IF u IS NULL OR NOT starts_with(u, old_base) THEN
    RETURN u;
  END IF;
  m := regexp_match(substr(u, length(old_base) + 1), '^/api/storage/buckets/([^/?#]+)/objects/(.+)$');
  IF m IS NULL THEN
    RETURN u;
  END IF;
  RETURN new_base || '/storage/v1/object/public/' || m[1] || '/' || replace(replace(m[2], '%2F', '/'), '%2f', '/');
END
$fn$;

-- blog_posts has a BEFORE UPDATE trigger that sets updated_at := now() (seen on a
-- real run, 2026-12-02): left on, this file would also change updated_at of every
-- rewritten post, which the sitemap publishes as its last modification, and the
-- "writes ONLY the two columns" promise above would be false. The user triggers
-- of this one table are off for the UPDATE and back on right after, inside the
-- same transaction (a failure anywhere rolls the DISABLE back too). A trigger
-- that was already disabled would be switched ON by the ENABLE, so the file
-- refuses to start in that case.
DO $triggers$
DECLARE off text;
BEGIN
  SELECT string_agg(t.tgname::text, ', ') INTO off
  FROM pg_trigger t
  WHERE t.tgrelid = 'public.blog_posts'::regclass AND NOT t.tgisinternal AND t.tgenabled <> 'O';
  IF off IS NOT NULL THEN
    RAISE EXCEPTION 'rewrite-urls: blog_posts has a trigger that is not enabled (%): this file switches the user triggers off and on again and would enable it', off;
  END IF;
END
$triggers$;

ALTER TABLE public.blog_posts DISABLE TRIGGER USER;

UPDATE public.blog_posts
SET cover_image_url = pg_temp.rewrite_storage_url(cover_image_url),
    seo_og_image_url = pg_temp.rewrite_storage_url(seo_og_image_url)
WHERE pg_temp.rewrite_storage_url(cover_image_url) IS DISTINCT FROM cover_image_url
   OR pg_temp.rewrite_storage_url(seo_og_image_url) IS DISTINCT FROM seo_og_image_url;

ALTER TABLE public.blog_posts ENABLE TRIGGER USER;

-- Left over: ANY column of public, in any table, that still holds the old host
-- (matched on the host without its scheme and without regard to case, so an
-- http:// variant or an upper-case host is found too). Raises, with the list.
DO $leftovers$
DECLARE
  needle text := lower(regexp_replace(regexp_replace(current_setting('app.old_base'), '/+$', ''), '^https?://', ''));
  col record;
  n bigint;
  found text := '';
  columns_scanned int := 0;
BEGIN
  FOR col IN
    SELECT c.relname::text AS tbl, a.attname::text AS name
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
      AND a.atttypid IN ('text'::regtype, 'varchar'::regtype, 'bpchar'::regtype, 'json'::regtype,
                         'jsonb'::regtype, '_text'::regtype, '_varchar'::regtype)
    ORDER BY 1, 2
  LOOP
    columns_scanned := columns_scanned + 1;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE position($1 in lower(%I::text)) > 0', col.tbl, col.name)
      INTO n USING needle;
    IF n > 0 THEN
      found := found || format(E'\n  %s.%s: %s row(s)', col.tbl, col.name, n);
    END IF;
  END LOOP;
  IF found <> '' THEN
    RAISE EXCEPTION E'rewrite-urls: the old host % is still stored after the rewrite (nothing was applied):%', needle, found;
  END IF;
  IF columns_scanned = 0 THEN
    RAISE EXCEPTION 'rewrite-urls: no text column found in public (is this the restored database?)';
  END IF;
  RAISE NOTICE 'rewrite-urls: % columns scanned, no row holds the old host', columns_scanned;
END
$leftovers$;
