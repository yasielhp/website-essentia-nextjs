-- storage-policies.sql: the policies of Supabase's storage.objects (all on bucket
-- `events`), rewritten from the four Insforge has on its storage table (read from
-- the live database on 2026-12-02, storage-policies.json; there the column is
-- `bucket`, here it is `bucket_id`).
--
--   public_read_events          SELECT  to public         bucket_id = 'events'
--   admin_staff_upload_events   INSERT  to authenticated  bucket_id = 'events' AND role admin or staff
--   admin_staff_update_events   UPDATE  to authenticated  bucket_id = 'events' AND role admin or staff (using and check)
--   admin_staff_delete_events   DELETE  to authenticated  bucket_id = 'events' AND role admin or staff
--
-- WHAT CHANGED FROM INSFORGE, ON PURPOSE (the owner's decision, 2026-12-04). Insforge's
-- three write policies (authenticated_upload_events, authenticated_update_events,
-- authenticated_delete_events) let ANY signed-in account, a client's too, insert,
-- overwrite and delete objects of bucket `events` (public-read images of runs, courses
-- and staff photos). Here the three WRITES need a role of admin or staff in
-- public.profiles, read the way every other policy of the project reads it:
-- `public.get_user_role(auth.uid()) IN ('admin', 'staff')`. Reads stay public. The names
-- say it (`admin_staff_*`); the four old ones are dropped below if a target still has
-- them. Known and accepted consequence: a PARTNER account (role `partner`) can no longer
-- upload the photo of its own account page (dashboard/account, bucket `events`, folder
-- `staff`); an administrator sets it from the user's page (dashboard/users/[id]). The other
-- screens that upload to `events` from a browser (races, courses, a user's page) are not in
-- a partner's menu, and the blog's cover goes through a staff-only route with the service
-- key, which bypasses these policies.
--
-- ORDER. Run it AFTER restore.ts (the policies call public.get_user_role(uuid), which the
-- restore brings: CREATE POLICY fails on a function that does not exist, and the file stops
-- at a clear message first) and BEFORE import-storage.ts, which then proves the private
-- bucket is closed WITH these policies in place (with none, storage.objects answers its
-- defaults and the proof says little). It does not need the buckets: a policy names
-- bucket_id as plain text. A later `restore.ts --wipe` drops public.get_user_role with
-- CASCADE and so DROPS THE THREE WRITE POLICIES with it (they depend on it): writes then
-- fail closed, parity.ts reports them missing, and running this file again puts them back.
-- Either postgres or supabase_admin can run it (both did, on the real image of 2026-12-02):
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f scripts/supabase-migration/storage-policies.sql
-- or, with Bun, as one simple query (one transaction):
--   bun -e 'import {SQL} from "bun"; const s=new SQL({url:process.env.TARGET_DATABASE_URL!,max:1}); await s.unsafe(await Bun.file("scripts/supabase-migration/storage-policies.sql").text()); await s.close()'
--
-- Idempotent (DROP POLICY IF EXISTS first). It touches only storage.objects policies of
-- the four names above and the three former ones; it never writes a row, a bucket or a file.
--
-- IT ENDS WITH AN ASSERTION that raises (and so rolls everything back) unless
-- storage.objects has row level security ON and carries EXACTLY these four policies, each
-- with the command and roles above, each limited to bucket_id = 'events', and each write
-- limited to the admin/staff role test in THAT form (the whole expression is matched, so
-- `OR true`, a missing role test or a wider list of roles fails it). It never drops a policy
-- it did not create: a stray one (a Studio click, an image default) is named in the error and
-- a person decides. This is what keeps the private bucket `consents` (signed health-consent
-- images) unreadable with the public key: the Storage API's own public route answers an
-- error for a private bucket whatever the policies say, so only this assertion (and
-- parity.ts, which repeats it on the target) can fail when the policies are wrong.
--
-- CHECKED on a real Supabase (Storage v1.35.3): the role may be postgres or supabase_admin
-- although the table belongs to supabase_storage_admin, and Storage honours the policies
-- (events readable by anyone, consents refused to the public key on every route, nothing
-- uploadable by anon). app/lib/storage-url.live.test.ts shows what each kind of account may
-- and may not do to `events` against such a stack.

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

-- GUARD 2: the write policies call public.get_user_role(uuid) AS THE ROLE THAT WRITES
-- (authenticated), so the function must exist, run as its owner (SECURITY DEFINER: it
-- reads public.profiles, which the caller's own policies may hide) and be executable by
-- `authenticated`. Without the last, every signed-in write would fail with "permission
-- denied for function" instead of being allowed or refused.
DO $function_guard$
DECLARE
  fn oid := to_regprocedure('public.get_user_role(uuid)');
BEGIN
  IF fn IS NULL THEN
    RAISE EXCEPTION 'storage-policies: public.get_user_role(uuid) does not exist: run restore.ts first (the write policies call it)';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = fn) THEN
    RAISE EXCEPTION 'storage-policies: public.get_user_role(uuid) is not SECURITY DEFINER (the project''s function is: the policies would read public.profiles as the caller)';
  END IF;
  IF NOT has_function_privilege('authenticated', fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'storage-policies: authenticated cannot EXECUTE public.get_user_role(uuid) (every signed-in write would fail with permission denied)';
  END IF;
END
$function_guard$;

DROP POLICY IF EXISTS public_read_events ON storage.objects;
DROP POLICY IF EXISTS admin_staff_upload_events ON storage.objects;
DROP POLICY IF EXISTS admin_staff_update_events ON storage.objects;
DROP POLICY IF EXISTS admin_staff_delete_events ON storage.objects;
-- the former open writes (any signed-in account), copied from Insforge: a target that took
-- an earlier version of this file would otherwise keep them, and permissive policies add up
DROP POLICY IF EXISTS authenticated_upload_events ON storage.objects;
DROP POLICY IF EXISTS authenticated_update_events ON storage.objects;
DROP POLICY IF EXISTS authenticated_delete_events ON storage.objects;

CREATE POLICY public_read_events ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'events');

CREATE POLICY admin_staff_upload_events ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'events'
    AND public.get_user_role(auth.uid()) IN ('admin', 'staff')
  );

CREATE POLICY admin_staff_update_events ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'events'
    AND public.get_user_role(auth.uid()) IN ('admin', 'staff')
  )
  WITH CHECK (
    bucket_id = 'events'
    AND public.get_user_role(auth.uid()) IN ('admin', 'staff')
  );

CREATE POLICY admin_staff_delete_events ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'events'
    AND public.get_user_role(auth.uid()) IN ('admin', 'staff')
  );

DO $assert_storage$
DECLARE
  rls_on boolean;
  found text[];
  expected text[] := ARRAY['admin_staff_delete_events', 'admin_staff_update_events',
                           'admin_staff_upload_events', 'public_read_events'];
  unbounded text;
  misbound text;
  not_staff_only text;
  -- what pg_policies prints for `bucket_id = 'events' AND public.get_user_role(auth.uid())
  -- IN ('admin', 'staff')` (the IN becomes = ANY (ARRAY[...]) and the text casts appear; the
  -- schema prefixes show only when public or auth is not on the search_path of the printing
  -- session: the same policy reads `get_user_role(uid())` on one connection and
  -- `public.get_user_role(auth.uid())` on another, seen on a real Supabase).
  -- The WHOLE expression is anchored: an OR, a third role or a missing bucket is not it.
  staff_only constant text :=
    '^\(\(bucket_id = ''events''::text\) AND \((public\.)?get_user_role\((auth\.)?uid\(\)\) = ANY \(ARRAY\[''admin''::text, ''staff''::text\]\)\)\)$';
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

  -- each policy is the command and the roles its name says
  SELECT string_agg(e.name, ', ') INTO misbound
  FROM (VALUES ('public_read_events', 'SELECT', '{public}'),
               ('admin_staff_upload_events', 'INSERT', '{authenticated}'),
               ('admin_staff_update_events', 'UPDATE', '{authenticated}'),
               ('admin_staff_delete_events', 'DELETE', '{authenticated}')) AS e(name, cmd, roles)
  LEFT JOIN pg_policies p ON p.schemaname = 'storage' AND p.tablename = 'objects' AND p.policyname = e.name
  WHERE p.policyname IS NULL OR p.cmd::text <> e.cmd OR p.roles::text <> e.roles;
  IF misbound IS NOT NULL THEN
    RAISE EXCEPTION 'storage-policies: not the command and roles this file sets: %', misbound;
  END IF;

  -- every write needs the admin/staff role test in the clause that decides it (INSERT: the
  -- check; DELETE: the using; UPDATE: both)
  SELECT string_agg(policyname::text, ', ') INTO not_staff_only
  FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd::text IN ('INSERT', 'UPDATE', 'DELETE')
    AND ((cmd::text IN ('UPDATE', 'DELETE') AND (qual IS NULL OR qual !~ staff_only))
         OR (cmd::text IN ('INSERT', 'UPDATE') AND (with_check IS NULL OR with_check !~ staff_only)));
  IF not_staff_only IS NOT NULL THEN
    RAISE EXCEPTION 'storage-policies: a write is not limited to bucket_id = ''events'' AND the admin/staff role test (public.get_user_role(auth.uid()) IN (''admin'', ''staff'')): %', not_staff_only;
  END IF;
END
$assert_storage$;
