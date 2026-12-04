/**
 * real-source.ts: the SQL that makes a throwaway PostgreSQL 15 look like Insforge
 * for the REAL-DATA check (`real-data-check.sh`): the roles, default ACLs,
 * extensions in `public` and `auth` schema of the rehearsal's stand-in
 * (`adminSchemaSql`), plus the REAL users' ids and addresses, because the dump's
 * foreign keys point at `auth.users(id)` and it cannot be loaded without them.
 * No password hash is copied (nothing here signs anybody in).
 *
 *   bun scripts/supabase-migration/real-source.ts --users /abs/users.json > admin.sql
 *   bun scripts/supabase-migration/real-source.ts --default-acls > after-load.sql   (run it AFTER the dump is loaded:
 *   a dump has no REVOKE against default privileges, so a source with them from the start would hold more than the real one)
 *
 * TEST SUPPORT ONLY: nothing runs against a real database from here; the output
 * is for a container of this machine. users.json holds personal data, never
 * printed: the output carries the ids and addresses only because the container
 * needs them, and it goes to a pipe.
 */
import { readFileSync } from "node:fs";
import { adminSchemaSql, defaultAclSql } from "./rehearsal-source";
import { normaliseUsers, sqlLiteral } from "./import-users-lib";

export function realSourceSql(rawUsers: unknown): string {
  const { users, problems } = normaliseUsers(rawUsers);
  if (users.length === 0 || problems.length > 0) {
    throw new Error(`the users file is not usable: ${problems.join("; ")}`);
  }
  const rows = users
    .map(
      (u) =>
        `(${sqlLiteral(u.id)}, ${sqlLiteral(u.email)}, ${u.emailVerified}, ${u.isAnonymous})`,
    )
    .join(",\n  ");
  return `${adminSchemaSql({ defaultAcls: false })}
INSERT INTO auth.users (id, email, email_verified, is_anonymous) VALUES
  ${rows};
`;
}

/** The default ACLs of the real source, to run AFTER the dump is loaded. */
export const afterLoadSql = (): string => defaultAclSql();

if (import.meta.main) {
  if (process.argv.includes("--default-acls")) {
    process.stdout.write(afterLoadSql());
    process.exit(0);
  }
  const i = process.argv.indexOf("--users");
  const file = i === -1 ? "" : (process.argv[i + 1] ?? "");
  if (!file) {
    console.error("usage: real-source.ts --users /abs/users.json > admin.sql");
    process.exit(2);
  }
  process.stdout.write(realSourceSql(JSON.parse(readFileSync(file, "utf8"))));
}
