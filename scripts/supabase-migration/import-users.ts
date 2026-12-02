/**
 * import-users.ts: creates the source's auth users in the Supabase target with
 * the SAME id, the SAME bcrypt hash and the address confirmed. DRY RUN BY
 * DEFAULT: nothing is written without --apply. Run it BEFORE restore.ts (20
 * foreign keys point at auth.users).
 *
 * 1. Export (read only, on the source): see export-users.ts. The users query is
 *      SELECT to_jsonb(u) AS u FROM auth.users u ORDER BY 1;
 *    and export-users.ts also writes the references file.
 *
 * 2. Plan (offline: reads the two files, touches no network):
 *      bun scripts/supabase-migration/import-users.ts --users users.json --refs refs.json
 *    It lists who would be created, who is skipped and every warning and
 *    problem, and, for each user, the tables that reference her id. A PROBLEM is
 *    what GoTrue would answer with a bare 500 and no code (a taken id, a hash
 *    that is not bcrypt or is malformed) or with something as unhelpful: an id
 *    that is not a uuid or is repeated, an address that is missing, is not an
 *    address or collides with another once lowercased, a hash that is not 60
 *    characters of bcrypt. They are found here, offline, naming the FIELD, and
 *    --apply refuses to start while there is one. No address is printed in full
 *    (`a***@example.test`) and no hash at all. The anonymous user (no password, no email) is IMPORTED ONLY when a
 *    row references it (it needs --mode sql); otherwise it is reported and
 *    skipped: the owner decides.
 *
 * 3. Apply through the GoTrue admin API (the preferred way):
 *      TARGET_SUPABASE_URL=https://supabase.essentiawellnessclub.online \
 *      SUPABASE_SERVICE_ROLE_KEY=... \
 *        bun scripts/supabase-migration/import-users.ts --users users.json --refs refs.json --apply
 *    POST /auth/v1/admin/users accepts `id`, `password_hash` and
 *    `email_confirm` (checked in the docs of supabase/auth, 2026-12-02); the
 *    importer verifies on the first creation that GoTrue kept the id, and stops
 *    otherwise. It cannot keep `created_at`, and lowercases addresses. BEFORE the
 *    first user it lists the target's accounts (admin API) and compares: an id
 *    that is there with another address is reported as the field `id`, an address
 *    that is there under another id as the field `email`, and either stops the
 *    run before anything is written. A user that already exists (same id and
 *    address) is skipped, so a run can be repeated. (The SQL path does the same
 *    inside its transaction.)
 *
 * 4. Fallback, direct SQL (the only way for the anonymous user, and the way if
 *    the API ignores `id`/`password_hash`):
 *      bun scripts/supabase-migration/import-users.ts --users users.json --refs refs.json --mode sql --out users.sql
 *    writes the INSERTs for auth.users and auth.identities (provider email) to a
 *    file for you to read (created with mode 0600; an existing file is REFUSED
 *    unless --overwrite, and then replaced, mode 0600); add --apply with
 *    TARGET_DATABASE_URL set to run them in one transaction instead of writing
 *    the file. That path refuses a URL that looks like Insforge or equals
 *    SOURCE_DATABASE_URL (when set) and, inside its transaction, a connection
 *    that has project_admin or lacks supabase_admin. Both are safe to repeat.
 *
 * It never connects to a URL containing "insforge", never writes to the source
 * (it does not know its address), and prints no hash and no key. The users file
 * holds hashes: delete it after the import.
 */
import { readFileSync } from "node:fs";
import { connectBun, scrubSecrets } from "./db";
import { writeSecretFile } from "./secret-file";
import {
  IdIgnoredError,
  InvalidUsersError,
  TargetConflictError,
  applySql,
  findTargetConflicts,
  formatPlan,
  importViaApi,
  listTargetUsersViaApi,
  normaliseUsers,
  planImport,
  problemLine,
  redact,
  sqlScript,
  type FetchLike,
  type UserRef,
} from "./import-users-lib";
import { assertSafeTarget } from "./restore-lib";

function args() {
  const a = {
    users: "",
    refs: "",
    apply: false,
    mode: "api",
    out: "",
    overwrite: false,
  };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    if (v[i] === "--users") a.users = v[++i] ?? "";
    else if (v[i] === "--refs") a.refs = v[++i] ?? "";
    else if (v[i] === "--apply") a.apply = true;
    else if (v[i] === "--mode") a.mode = v[++i] ?? "";
    else if (v[i] === "--out") a.out = v[++i] ?? "";
    else if (v[i] === "--overwrite") a.overwrite = true;
    else {
      console.error(`unknown argument ${v[i]}`);
      process.exit(2);
    }
  }
  if (!a.users || !a.refs || !["api", "sql"].includes(a.mode)) {
    console.error(
      "usage: import-users.ts --users FILE --refs FILE [--mode api|sql] [--out FILE [--overwrite]] [--apply]",
    );
    process.exit(2);
  }
  return a;
}

async function main() {
  const a = args();
  const { users, problems } = normaliseUsers(
    JSON.parse(readFileSync(a.users, "utf8")),
  );
  const refs = JSON.parse(readFileSync(a.refs, "utf8")) as UserRef[];
  const plan = planImport(users, refs);
  plan.problems.push(...problems);
  console.log(formatPlan(plan));

  const wanted = plan.create.filter((e) => a.mode === "sql" || e.via === "api");
  const needSql = plan.create.filter((e) => e.via === "sql");
  if (a.mode === "api" && needSql.length > 0) {
    console.log(
      `\n${needSql.length} user(s) need --mode sql and are NOT part of this API run.`,
    );
  }
  if (!a.apply && !a.out) {
    console.log(
      "\ndry run: nothing was written. Add --apply (or --mode sql --out FILE).",
    );
    return;
  }
  if (plan.problems.length > 0) {
    console.error("\nrefusing to write while there are problems above");
    process.exit(1);
  }

  if (a.mode === "sql") {
    if (a.out && !a.apply) {
      writeSecretFile(a.out, sqlScript(wanted), a.overwrite);
      console.log(
        `wrote ${wanted.length} users to ${a.out} (mode 0600; contains hashes)`,
      );
      return;
    }
    const url = process.env.TARGET_DATABASE_URL ?? "";
    assertSafeTarget(url, process.env.SOURCE_DATABASE_URL);
    const db = await connectBun(url);
    try {
      console.log(
        `${await applySql(db, wanted)} statements applied in one transaction`,
      );
    } catch (error) {
      if (error instanceof TargetConflictError) {
        console.error(error.message);
        process.exit(1);
      }
      throw error;
    } finally {
      await db.close();
    }
    return;
  }

  const base = process.env.TARGET_SUPABASE_URL ?? "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!base || !key) {
    console.error("set TARGET_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
    process.exit(2);
  }
  if (base.toLowerCase().includes("insforge")) {
    console.error("refusing to run: the target looks like Insforge");
    process.exit(2);
  }
  try {
    // Before the first user: what the target already holds. A failure to read it stops the run too.
    const target = await listTargetUsersViaApi(
      fetch as unknown as FetchLike,
      base,
      key,
    );
    const check = findTargetConflicts(
      wanted.filter((e) => e.via === "api"),
      target,
    );
    console.log(
      `target: ${target.length} account(s); ${check.existing.length} of ours are already there (same id and address) and are skipped`,
    );
    if (check.problems.length > 0) {
      for (const p of check.problems)
        console.error(`  PROBLEM: ${problemLine(p)}`);
      console.error("\nrefusing to write: the target holds what is above");
      process.exit(1);
    }
    const result = await importViaApi(
      fetch as unknown as FetchLike,
      base,
      key,
      wanted,
      (l) => console.log(`  ${l}`),
    );
    console.log(
      `created ${result.created.length}, already there ${result.existing.length}, failed ${result.failed.length}`,
    );
    for (const f of result.failed)
      console.error(`  FAILED ${f.id}: HTTP ${f.status} ${redact(f.detail)}`);
    console.log(
      "note: created_at could not be kept through the API (use --mode sql if the original dates matter)",
    );
    if (result.failed.length > 0) process.exit(1);
  } catch (error) {
    if (error instanceof IdIgnoredError || error instanceof InvalidUsersError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

main().catch((error) => {
  console.error(
    scrubSecrets(error instanceof Error ? error.message : String(error), [
      process.env.TARGET_DATABASE_URL ?? "",
      process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
    ]),
  );
  process.exit(1);
});
