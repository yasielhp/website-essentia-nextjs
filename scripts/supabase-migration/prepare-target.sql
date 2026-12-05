-- prepare-target.sql: make a FRESH self-hosted Supabase Postgres ready to receive
-- the restore of schema `public`. Run it BEFORE import-users and restore.ts, and
-- again after any wipe that dropped the schema itself (restore.ts --wipe does not).
--
-- HOW TO RUN (against the TARGET only, through the SSH tunnel; the connection
-- string comes from your shell, it is never written in a file):
--
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f scripts/supabase-migration/prepare-target.sql
--
-- or, with no psql on the machine (Bun reads the whole file as one simple query,
-- which Postgres runs as one transaction):
--
--   bun -e 'import {SQL} from "bun"; const s=new SQL({url:process.env.TARGET_DATABASE_URL!,max:1}); await s.unsafe(await Bun.file("scripts/supabase-migration/prepare-target.sql").text()); await s.close()'
--
-- Connect as `supabase_admin` (the role that owns the Supabase objects and the
-- default ACLs). As `postgres` it can only close the defaults of its own role,
-- and the last block of this file then REFUSES (raises) listing what is still
-- open, so a half-closed target never goes unnoticed.
--
-- WHAT IT READS: pg_roles, pg_default_acl, pg_class/pg_proc owners of `public`,
-- the ACL of schema public. WHAT IT WRITES: the `extensions` schema (if missing),
-- two extensions, default ACL entries, USAGE on schemas, REVOKE CREATE on schema
-- public from PUBLIC, anon and authenticated and GRANT CREATE on it to postgres.
-- WHAT IT NEVER DOES: touch a table, a row, a function or an auth user;
-- talk to Insforge; create anything that depends on the dump.
--
-- WHY (docs/plans/2026-12-02-insforge-to-supabase-migration.md, risk 1): Supabase
-- self-hosted ships `ALTER DEFAULT PRIVILEGES ... GRANT ALL ON TABLES / SEQUENCES
-- / FUNCTIONS TO postgres, anon, authenticated, service_role` for the roles that
-- own objects in `public` (postgres and supabase_admin; schema-wide entries and,
-- on some images, entries with no schema). Every table or function created
-- later by one of those roles is then born writable and executable with the
-- public key. This file removes `anon`, `authenticated` AND PUBLIC from EVERY
-- such entry it finds (it reads pg_default_acl, it does not rely on the two role
-- names it knows), schema-wide and global, and then asserts none is left.
--
-- DELIBERATE CHOICES:
--  * `service_role` is left as the images give it. The restore GRANTs it
--    everything explicitly (service-role-grants.sql) and parity.ts checks it, so
--    nothing relies on the default; keeping the default only saves a future
--    migration from creating a table the service key cannot read.
--  * EXECUTE for PUBLIC on NEW functions IS closed here (PostgreSQL grants it
--    to PUBLIC on every new function, and the repo's rule that every SECURITY
--    DEFINER function REVOKEs it in its own migration is then the only lock; on
--    the source, anon could call such functions through /rest/v1/rpc). Only a
--    GLOBAL default ACL entry (no IN SCHEMA) can take PUBLIC's built-in EXECUTE
--    away, so the entry is global for each role that owns objects in `public`
--    (it covers functions that role creates in any schema from now on). What
--    this does NOT touch: functions that already exist (the images' and the
--    extensions' own), and the explicit function ACLs of the dump, which stay
--    authoritative. The restore (restore.ts) opens the PUBLIC default inside its
--    own transaction only while the dump loads, so the few functions that have
--    no ACL on the source (booking_slot and the four trigger functions, found on
--    2026-12-02) are born exactly as there, and closes it again before it commits.
--  * Extensions are created BEFORE the revoke, on purpose: an extension created
--    afterwards by a role whose default is closed gets functions without PUBLIC
--    EXECUTE. Do not CREATE EXTENSION after this file without checking it.
--  * CREATE on schema public is revoked from PUBLIC, anon and authenticated. A
--    REVOKE by a role that does not own the schema only raises a WARNING, so the
--    last block asserts the schema's ACL instead of trusting the statement.
--  * It ends with NOTIFY pgrst, 'reload schema' (and 'reload config'): the grants
--    and default privileges changed, and nothing here relies on an event trigger
--    of the image firing by itself (it could not be verified; delivered at commit).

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

-- Extensions live in `extensions`, as in every Supabase project, so they stay out
-- of `public` (the dump of `public` must never carry them).
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- The browser roles and the service key must be able to resolve names in public;
-- what they can DO inside it is decided by the grants of each object.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Nobody but the owner creates objects in public: not PUBLIC (PostgreSQL's own
-- default before 15 and some images), not the browser roles.
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;

-- ...and `postgres`, which restore.ts REQUIRES to connect as (the tables and
-- functions it creates must belong to it), must be able to create there. On a
-- database whose name is not `postgres` the schema belongs to pg_database_owner,
-- that is to the database's owner (supabase_admin), and `postgres` only gets
-- USAGE: the VPS's `essentia` was seen that way on 2026-12-05 (the restore died at
-- statement 11, CREATE FUNCTION, SQLSTATE 42501, and rolled back). Granted by
-- supabase_admin, the owner; a GRANT by any other role only warns, so the block at
-- the end asserts it.
GRANT CREATE ON SCHEMA public TO postgres;

DO $close$
DECLARE
  owner_role text;
  kind record;
  scoped boolean;
  sql text;
BEGIN
  IF NOT (SELECT bool_and(EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r))
          FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r) THEN
    RAISE EXCEPTION 'prepare-target: the roles anon, authenticated and service_role must exist (is this a Supabase database?)';
  END IF;

  -- Every role that owns a default ACL today, plus the two that own objects on
  -- a stock Supabase, plus the role running this file (what it creates next),
  -- plus every role that owns a table or a function of public.
  FOR owner_role IN
    SELECT DISTINCT r.rolname
    FROM pg_roles r
    WHERE r.rolname NOT LIKE 'pg\_%'
      AND (r.rolname IN ('postgres', 'supabase_admin', current_user)
           OR r.oid IN (SELECT d.defaclrole FROM pg_default_acl d
                        WHERE d.defaclnamespace IN (0, 'public'::regnamespace))
           OR r.oid IN (SELECT relowner FROM pg_class WHERE relnamespace = 'public'::regnamespace)
           OR r.oid IN (SELECT proowner FROM pg_proc WHERE pronamespace = 'public'::regnamespace))
  LOOP
    FOR kind IN
      SELECT * FROM (VALUES ('TABLES'), ('SEQUENCES'), ('FUNCTIONS')) AS k(name)
    LOOP
      -- Schema-wide entry and global entry are different rows: a REVOKE ... IN
      -- SCHEMA does not cancel a global default, so each one is closed apart.
      -- For functions the GLOBAL one is what removes PUBLIC's built-in EXECUTE.
      FOREACH scoped IN ARRAY ARRAY[true, false] LOOP
        sql := format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I %s REVOKE ALL ON %s FROM PUBLIC, anon, authenticated',
          owner_role,
          CASE WHEN scoped THEN 'IN SCHEMA public' ELSE '' END,
          kind.name);
        BEGIN
          EXECUTE sql;
        EXCEPTION WHEN insufficient_privilege THEN
          RAISE WARNING 'prepare-target: not allowed to run (connect as supabase_admin): %', sql;
        END;
      END LOOP;
    END LOOP;
  END LOOP;
END
$close$;

-- Proof, not hope. Any default ACL that still gives anon, authenticated or PUBLIC
-- something on tables, sequences or functions stops the run, and with it the
-- transaction. PUBLIC is grantee 0 (it has no role name), and a role with no
-- global row for an object type still has PostgreSQL's built-in default, which
-- is computed here with acldefault(). Same query as OPEN_DEFAULT_ACL_SQL in
-- default-acl.ts (default-acl.test.ts keeps the two together).
DO $assert$
DECLARE
  leftover text;
BEGIN
  WITH owners AS (
    SELECT r.oid, r.rolname
    FROM pg_roles r
    WHERE r.rolname NOT LIKE 'pg\_%'
      AND (r.rolname IN ('postgres', 'supabase_admin')
           OR r.rolname = current_user
           OR r.oid IN (SELECT relowner FROM pg_class WHERE relnamespace = 'public'::regnamespace)
           OR r.oid IN (SELECT proowner FROM pg_proc WHERE pronamespace = 'public'::regnamespace))
  ), open_entries AS (
    SELECT pg_get_userbyid(d.defaclrole) AS owner,
           CASE WHEN d.defaclnamespace = 0 THEN 'global' ELSE d.defaclnamespace::regnamespace::text END AS scope,
           d.defaclobjtype::text AS objtype,
           CASE x.grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS grantee,
           x.privilege_type::text AS privilege
    FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) x
    WHERE d.defaclobjtype IN ('r', 'S', 'f')
      AND d.defaclnamespace IN (0, 'public'::regnamespace)
      AND (x.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon', 'authenticated'))
           OR (x.grantee = 0 AND (d.defaclnamespace <> 0 OR d.defaclrole IN (SELECT oid FROM owners))))
    UNION ALL
    SELECT o.rolname::text, 'global (built-in default, no entry)', t.objtype, 'PUBLIC', x.privilege_type::text
    FROM owners o
    CROSS JOIN (VALUES ('r', 'r'), ('S', 's'), ('f', 'f')) AS t(objtype, acltype)
    CROSS JOIN LATERAL aclexplode(acldefault(t.acltype::"char", o.oid)) x
    WHERE x.grantee = 0
      AND NOT EXISTS (SELECT 1 FROM pg_default_acl d
                      WHERE d.defaclrole = o.oid AND d.defaclnamespace = 0 AND d.defaclobjtype = t.objtype::"char")
  )
  SELECT string_agg(format('%s (%s, objtype %s) gives %s %s', owner, scope, objtype, grantee, privilege), E'\n'
                    ORDER BY owner, scope, objtype, grantee, privilege)
    INTO leftover
  FROM open_entries;
  IF leftover IS NOT NULL THEN
    RAISE EXCEPTION E'prepare-target: default privileges still open to anon/authenticated/PUBLIC (re-run as supabase_admin):\n%', leftover;
  END IF;
END
$assert$;

-- Same for CREATE on schema public: the REVOKE above only warns when this role
-- is not the schema's owner, so the schema's ACL is read back.
DO $assert_schema$
DECLARE
  open_to text;
BEGIN
  SELECT string_agg(CASE x.grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END, ', ')
    INTO open_to
  FROM pg_namespace n, LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) x
  WHERE n.nspname = 'public' AND x.privilege_type = 'CREATE'
    AND (x.grantee = 0 OR x.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon', 'authenticated')));
  IF open_to IS NOT NULL THEN
    RAISE EXCEPTION 'prepare-target: schema public still lets % create objects (re-run as the schema owner or supabase_admin)', open_to;
  END IF;
  IF NOT has_schema_privilege('postgres', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'prepare-target: postgres cannot create objects in schema public, and restore.ts must run as postgres (re-run as the schema owner or supabase_admin)';
  END IF;
END
$assert_schema$;

-- PostgREST caches the schema it saw when it started. Delivered when this
-- transaction commits. Nothing here relies on an event trigger of the image.
NOTIFY pgrst, 'reload schema';
NOTIFY pgrst, 'reload config';
