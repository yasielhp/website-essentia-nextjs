/**
 * The ONE definition (in TypeScript) of "a default privilege that is still open":
 * a default ACL entry that gives anon, authenticated or PUBLIC anything on
 * tables, sequences or functions. restore-lib.ts (the preflight and the check
 * after the restore) and parity-lib.ts (the target rule) both run this text.
 * prepare-target.sql cannot import it (it is a standalone psql file) and keeps
 * its own copy of the same query; `default-acl.test.ts` feeds the same hostile
 * fixtures to the three and fails if they disagree.
 *
 * Three things the old check (grantee = anon or authenticated, rows of
 * pg_default_acl only) could not see:
 *  1. PUBLIC is grantee 0 in aclexplode. pg_get_userbyid(0) prints
 *     "unknown (OID=0)", so it is mapped by hand.
 *  2. When a role has NO global row for functions, Postgres' built-in default
 *     applies, and that default gives EXECUTE to PUBLIC. No row exists to look
 *     at, so the built-in default is computed with acldefault() for every role
 *     that owns something in `public` and has no global row for that object type.
 *  3. Only a GLOBAL entry (no IN SCHEMA) can take the built-in PUBLIC EXECUTE
 *     away; an `IN SCHEMA public` entry is added on top of the global ones.
 *
 * Scope of the PUBLIC rule: a PUBLIC grantee is reported for a schema-wide
 * entry of `public` (any role), and for a global entry only when the role is
 * one that can create objects in `public` here (postgres, supabase_admin, the
 * connected role, or an owner of an object of `public`). A global entry of some
 * other role of the image says nothing about what lands in `public`.
 * anon and authenticated are reported wherever they appear.
 */

/** Roles whose own new objects can land in `public` (the PUBLIC rule is judged on these). */
export const OBJECT_OWNERS_SQL = `
  SELECT r.oid, r.rolname
  FROM pg_roles r
  WHERE r.rolname NOT LIKE 'pg\\_%'
    AND (r.rolname IN ('postgres', 'supabase_admin')
         OR r.rolname = current_user
         OR r.oid IN (SELECT relowner FROM pg_class WHERE relnamespace = 'public'::regnamespace)
         OR r.oid IN (SELECT proowner FROM pg_proc WHERE pronamespace = 'public'::regnamespace))`;

export const OPEN_DEFAULT_ACL_SQL = `
WITH owners AS (${OBJECT_OWNERS_SQL}
)
SELECT owner, scope, objtype, grantee, privilege FROM (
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
) q
ORDER BY 1, 2, 3, 4, 5`;

/** Who may CREATE in schema public on the target: anon, authenticated or PUBLIC (a loud failure, not a note). */
export const OPEN_SCHEMA_CREATE_SQL = `
SELECT CASE x.grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS grantee
FROM pg_namespace n, LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) x
WHERE n.nspname = 'public' AND x.privilege_type = 'CREATE'
  AND (x.grantee = 0 OR x.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon', 'authenticated')))
ORDER BY 1`;

export function describeOpenDefault(r: Record<string, unknown>): string {
  return `${r.owner} (${r.scope}, objtype ${r.objtype}) gives ${r.grantee} ${r.privilege}`;
}
