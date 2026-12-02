/**
 * Test-only helpers: a PGlite adapter for the `Db` seam, and the two stand-in
 * databases (an "Insforge-like" source and a "Supabase-like" target) that the
 * tests build. Nothing here is imported by a script that runs for real.
 */
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import type { Db, Row } from "./db";

type Runner = Pick<PGlite, "query" | "exec">;

function wrap(pg: Runner, root: PGlite | null): Db {
  return {
    async query(text, params) {
      if (params && params.length > 0) {
        return (await pg.query<Row>(text, params)).rows;
      }
      const results = await pg.exec(text);
      return (results.at(-1)?.rows ?? []) as Row[];
    },
    transaction(fn) {
      if (!root) throw new Error("nested transactions are not supported");
      return root.transaction((tx) => fn(wrap(tx, null)));
    },
    readOnly(fn) {
      if (!root) throw new Error("nested transactions are not supported");
      return root.transaction(async (tx) => {
        await tx.exec("SET TRANSACTION READ ONLY");
        return fn(wrap(tx, null));
      });
    },
    async close() {},
  };
}

export const pgliteDb = (pg: PGlite): Db => wrap(pg, pg);

export function newPglite(): PGlite {
  return new PGlite({ extensions: { btree_gist, pgcrypto } });
}

/** Roles every scenario needs, in both instances (each PGlite is its own cluster). */
const ROLES_SQL = `
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
`;

/** Stand-ins for what Supabase/Insforge already have in `auth`. */
const AUTH_SQL = `
  CREATE SCHEMA auth;
  CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
`;

export const USER_A = "11111111-1111-4111-8111-111111111111";
export const USER_B = "22222222-2222-4222-8222-222222222222";

/** What a fresh self-hosted Supabase looks like to prepare-target.sql: roles, schemas and OPEN default privileges. */
export const SUPABASE_FRESH_SQL = `
  ${ROLES_SQL}
  CREATE ROLE supabase_admin SUPERUSER NOLOGIN;
  ${AUTH_SQL}
  CREATE SCHEMA extensions;
  -- Supabase's storage.objects: RLS on and no policy until storage-policies.sql
  CREATE SCHEMA storage;
  CREATE TABLE storage.objects (id serial PRIMARY KEY, bucket_id text NOT NULL, name text NOT NULL);
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  -- the hazard: what the Supabase images do, for the two roles that own objects
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
  -- some images also carry a GLOBAL (no schema) default
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
`;

export const SOURCE_BASE_SQL = `
  ${ROLES_SQL}
  CREATE ROLE project_admin NOLOGIN;
  ${AUTH_SQL}
  GRANT CREATE, USAGE ON SCHEMA public TO project_admin;
  GRANT USAGE ON SCHEMA public TO anon, authenticated;
  -- Insforge: the extensions live in public, the browser roles get CRUD on every new table
  CREATE EXTENSION btree_gist;
  CREATE EXTENSION pgcrypto;
  ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
`;

export const userSeedSql = `
  INSERT INTO auth.users (id, email) VALUES
    ('${USER_A}', 'a@example.test'), ('${USER_B}', 'b@example.test');
`;
