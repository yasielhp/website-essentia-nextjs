-- storage-policies.sql: the four policies Insforge has on its storage table
-- (all on bucket `events`), rewritten for Supabase's storage.objects, whose
-- column is `bucket_id` (Insforge's was `bucket`). Same names, same roles, same
-- commands; read from the live database on 2026-12-02 (storage-policies.json).
--
--   public_read_events           SELECT  to public         bucket = 'events'
--   authenticated_upload_events  INSERT  to authenticated  bucket = 'events'
--   authenticated_update_events  UPDATE  to authenticated  bucket = 'events' (using and check)
--   authenticated_delete_events  DELETE  to authenticated  bucket = 'events'
--
-- Run it BEFORE import-storage.ts, which then proves the private bucket is closed
-- WITH these policies in place (with none, storage.objects answers its defaults
-- and the proof says little). It does not need the buckets: a policy names
-- bucket_id as plain text. Either postgres or supabase_admin can run it (both did,
-- on the real image of 2026-12-02):
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f scripts/supabase-migration/storage-policies.sql
-- or, with Bun, as one simple query (one transaction):
--   bun -e 'import {SQL} from "bun"; const s=new SQL({url:process.env.TARGET_DATABASE_URL!,max:1}); await s.unsafe(await Bun.file("scripts/supabase-migration/storage-policies.sql").text()); await s.close()'
--
-- Idempotent (DROP POLICY IF EXISTS first). It touches only storage.objects
-- policies of these four names; it never writes a row, a bucket or a file.
--
-- IT ENDS WITH AN ASSERTION that raises (and so rolls everything back) unless
-- storage.objects has row level security ON and carries EXACTLY these four
-- policies, each limited to bucket_id = 'events'. It never drops a policy it did
-- not create: a stray one (a Studio click, an image default) is named in the
-- error and a person decides. This is what keeps the private bucket `consents`
-- (signed health-consent images) unreadable with the public key: the Storage
-- API's own public route answers an error for a private bucket whatever the
-- policies say, so only this assertion (and parity.ts, which repeats it on the
-- target) can fail when the policies are wrong.
--
-- CHECKED on a real Supabase (Storage v1.35.3, 2026-12-02): the role may be
-- postgres or supabase_admin although the table belongs to supabase_storage_admin,
-- and Storage honours the policies (events readable by anyone, consents refused
-- to the public key on every route, nothing uploadable by anon). NOTE for the owner: as on Insforge, ANY
-- signed-in account (a client's too, not only staff) can insert, overwrite and
-- delete objects of bucket `events`. The files are public-read images of runs
-- and courses. Copied as is; narrowing it to staff is a separate decision.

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

DROP POLICY IF EXISTS public_read_events ON storage.objects;
DROP POLICY IF EXISTS authenticated_upload_events ON storage.objects;
DROP POLICY IF EXISTS authenticated_update_events ON storage.objects;
DROP POLICY IF EXISTS authenticated_delete_events ON storage.objects;

CREATE POLICY public_read_events ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'events');

CREATE POLICY authenticated_upload_events ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'events');

CREATE POLICY authenticated_update_events ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'events')
  WITH CHECK (bucket_id = 'events');

CREATE POLICY authenticated_delete_events ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'events');

DO $assert_storage$
DECLARE
  rls_on boolean;
  found text[];
  expected text[] := ARRAY['authenticated_delete_events', 'authenticated_update_events',
                           'authenticated_upload_events', 'public_read_events'];
  unbounded text;
BEGIN
  SELECT c.relrowsecurity INTO rls_on
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'storage' AND c.relname = 'objects';
  IF rls_on IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'storage-policies: row level security is not ON for storage.objects (every bucket would be open to the public key)';
  END IF;

  SELECT COALESCE(array_agg(policyname::text ORDER BY policyname), ARRAY[]::text[]) INTO found
  FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects';
  IF found IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'storage-policies: storage.objects must carry exactly % but carries % (a policy this file did not create may open the private buckets: look at it, then drop it by hand)',
      expected, found;
  END IF;

  SELECT string_agg(policyname::text, ', ') INTO unbounded
  FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects'
    AND (permissive <> 'PERMISSIVE'
         OR (qual IS NULL AND with_check IS NULL)
         OR (qual IS NOT NULL AND qual !~ 'bucket_id\s*=\s*''events''')
         OR (with_check IS NOT NULL AND with_check !~ 'bucket_id\s*=\s*''events'''));
  IF unbounded IS NOT NULL THEN
    RAISE EXCEPTION 'storage-policies: not limited to bucket_id = ''events'': %', unbounded;
  END IF;
END
$assert_storage$;
