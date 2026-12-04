/**
 * restore.ts: restores a pg_dump of schema `public` into the Supabase target.
 *
 * ORDER (do not change it): prepare-target.sql -> import-users.ts --apply ->
 * THIS -> storage-policies.sql -> import-storage.ts -> rewrite-urls.sql -> parity.ts
 * (the policies come before the import, whose privacy proof needs them, and after
 * this step, because the three write policies of bucket `events` call
 * public.get_user_role, which this step brings: a `--wipe` drops that function with
 * CASCADE and the three policies go with it, so after ANY wipe run
 * storage-policies.sql again; parity.ts names them while they are missing). The whole
 * sequence, run for real against a local stack: rehearsal.sh.
 * Users go first because 20 foreign keys point at auth.users(id): the dump adds
 * them after the data, and they fail if the users are not there.
 *
 * 1. MAKE THE DUMP (read only on the source; the machine has no pg client, so a
 *    Postgres 17 image runs pg_dump; a newer client can dump an older server).
 *    The password stays in an environment variable, never in the command line:
 *
 *      docker run --rm -e PGPASSWORD="$SOURCE_PGPASSWORD" postgres:17.6 \
 *        pg_dump --host "$SOURCE_PGHOST" --port "$SOURCE_PGPORT" --username "$SOURCE_PGUSER" \
 *        --dbname "$SOURCE_PGDATABASE" --schema=public --no-owner --inserts --rows-per-insert=200 \
 *        > /absolute/path/outside/the/repo/insforge-public.sql
 *
 *    A source on THIS machine (a rehearsal): from inside the container,
 *    127.0.0.1 is the container itself, so use SOURCE_PGHOST=host.docker.internal
 *    and the port the source publishes (worked on Docker Desktop, 2026-12-02), or
 *    add --network <the source's network> and its container name as the host.
 *    Run it as the source's owner role or its superuser: a dump taken as
 *    `postgres` and as an owner with BYPASSRLS were identical (a role without
 *    BYPASSRLS stops at the first table that has policies). A server that is a
 *    newer minor than the notes here may write more than this script has seen:
 *    PostgreSQL 15.20 puts a hidden `pg_attver` option on every column and
 *    pg_dump prints it (the filter drops it); the dry run below lists what it
 *    dropped, read that list.
 *
 *    --schema=public: only that schema (the others are Insforge's). --no-owner:
 *    no ALTER ... OWNER TO. Privileges are KEPT (no --no-privileges): they are the
 *    point. --inserts/--rows-per-insert: plain INSERTs, because COPY blocks cannot
 *    be run without psql (the filter refuses a COPY dump). Add `--sslmode`
 *    through PGSSLMODE if the source needs it. The dump holds personal data:
 *    keep it out of the repository and delete it after the cutover.
 *
 * 2. RUN (dry run by default: nothing is written without --apply). Connect as
 *    `postgres`, NOT as supabase_admin: every table and function the restore
 *    creates belongs to the role that connects, and `postgres` must own them
 *    (Studio, the CLI's migrations and parity.ts expect it; observed on the real
 *    image: on a table or function owned by supabase_admin, `postgres` gets "must
 *    be owner" for ALTER TABLE, CREATE POLICY, CREATE INDEX and CREATE OR REPLACE
 *    FUNCTION, a GRANT only warns "no privileges were granted", and only DROP works,
 *    as the schema's owner). The restore refuses any
 *    other role. supabase_admin is needed ONLY for prepare-target.sql, which
 *    closes default privileges that belong to it.
 *
 *      TARGET_DATABASE_URL=postgres://postgres:...@127.0.0.1:5433/postgres \
 *        bun scripts/supabase-migration/restore.ts --dump /path/insforge-public.sql
 *      ... same plus --apply
 *      ... same plus --apply --wipe --confirm <database name>   (target not empty)
 *      ... and, only if the target's bookings or contacts hold rows (a rehearsal
 *          you really mean to throw away): --allow-data-loss
 *
 *    --confirm is the database name the SERVER reports (current_database(), which
 *    the script prints first, together with the server version and the row counts
 *    of bookings and contacts). The host is never the confirmation: through the
 *    SSH tunnel it is always 127.0.0.1, so it cannot tell a rehearsal from the
 *    live database. After the cutover the live database holds bookings, so a wipe
 *    stops there unless the second flag is given: do not give it.
 *
 *    Environment: TARGET_DATABASE_URL (required; Postgres of the Supabase, through
 *    the SSH tunnel), SOURCE_DATABASE_URL (optional, only used to refuse a target
 *    that is the source).
 *
 * WHAT IT READS: the dump file; on the target only catalogs (pg_class, pg_proc,
 * pg_default_acl, pg_roles, pg_extension) and a COUNT of auth.users.
 * WHAT IT WRITES (only with --apply, in ONE transaction that rolls back on any
 * failure): the filtered dump, then service-role-grants.sql; with --wipe first
 * it drops what is in `public` (tables, sequences, functions, enum types; not
 * the schema, so its ACL and default privileges survive).
 * WHAT IT NEVER DOES: connect to a URL that contains "insforge" or equals the
 * source, run on a server that has the role project_admin or lacks the role
 * supabase_admin, run as any role but postgres,
 * write to the source, run a statement naming project_admin, create the three
 * admin_* functions, or run with default privileges still open to anon,
 * authenticated or PUBLIC. It prints no password, and a failed statement is
 * reported by its KIND, SQLSTATE and the server's message, never by its text
 * (an INSERT's text is row data: tokens, e-mails).
 *
 * AFTER A SUCCESSFUL RUN the transaction ends with NOTIFY pgrst, 'reload schema'
 * and 'reload config' (delivered at commit; nothing relies on an event trigger of
 * the image). SMOKE TEST for the runbook, because PostgREST cannot be reached
 * from here: GET /rest/v1/coupons?select=id&limit=1 with the service key must
 * answer 200, and with the anon key 200 with [] or 401/403, never 404 (404 or
 * PGRST205 means PostgREST kept its old schema cache: restart its container).
 */
import { readFileSync } from "node:fs";
import { connectBun, redactUrl, scrubSecrets } from "./db";
import {
  assertSafeTarget,
  blockers,
  describeIdentity,
  preflight,
  runRestore,
} from "./restore-lib";
import {
  DumpFormatError,
  filterDump,
  rolesNamedByAcl,
  summariseDropped,
} from "./statement-filter";

function parseArgs(argv: string[]) {
  const args = {
    dump: "",
    apply: false,
    wipe: false,
    confirm: null as string | null,
    allowEmptyUsers: false,
    allowDataLoss: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dump") args.dump = argv[++i] ?? "";
    else if (a === "--apply") args.apply = true;
    else if (a === "--wipe") args.wipe = true;
    else if (a === "--confirm") args.confirm = argv[++i] ?? null;
    else if (a === "--allow-empty-users") args.allowEmptyUsers = true;
    else if (a === "--allow-data-loss") args.allowDataLoss = true;
    else {
      console.error(`unknown argument ${a}`);
      process.exit(2);
    }
  }
  if (!args.dump) {
    console.error(
      "usage: restore.ts --dump FILE [--apply] [--wipe --confirm DATABASE [--allow-data-loss]]",
    );
    process.exit(2);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const targetUrl = process.env.TARGET_DATABASE_URL ?? "";
  const sourceUrl = process.env.SOURCE_DATABASE_URL;
  if (!targetUrl) {
    console.error("missing environment variable TARGET_DATABASE_URL");
    process.exit(2);
  }
  assertSafeTarget(targetUrl, sourceUrl);

  let filtered;
  try {
    filtered = filterDump(readFileSync(args.dump, "utf8"));
  } catch (error) {
    if (error instanceof DumpFormatError) {
      console.error(`dump refused: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
  console.log(
    `dump: ${filtered.kept.length} statements kept, ${filtered.dropped.length} dropped, ${filtered.metaLines.length} psql meta lines skipped`,
  );
  for (const { reason, count } of summariseDropped(filtered.dropped)) {
    console.log(`  dropped ${count}: ${reason}`);
  }
  for (const w of filtered.warnings) console.warn(`  WARNING ${w}`);

  console.log(`target: ${redactUrl(targetUrl)}`);
  const db = await connectBun(targetUrl);
  try {
    const pre = await preflight(db, rolesNamedByAcl(filtered.kept));
    // What the server says it is, before anything is asked or refused.
    console.log(describeIdentity(pre.identity));
    const stop = blockers(pre, {
      wipe: args.wipe,
      confirm: args.confirm,
      allowEmptyUsers: args.allowEmptyUsers,
      allowDataLoss: args.allowDataLoss,
    });
    if (stop.length > 0 || filtered.warnings.length > 0) {
      for (const s of stop) console.error(`BLOCKED: ${s}`);
      if (stop.length > 0) process.exit(1);
    }
    if (!args.apply) {
      console.log("dry run: nothing was written. Add --apply to restore.");
      return;
    }
    const result = await runRestore(
      db,
      filtered.kept,
      { wipe: args.wipe && pre.nonEmpty.length > 0 },
      (line) => console.log(`  ${line}`),
    );
    console.log(
      `restored: ${result.statements} statements${result.wiped ? " (after a wipe)" : ""}; service_role has everything.`,
    );
    console.log(
      "next: storage-policies.sql, import-storage.ts, rewrite-urls.sql, then parity.ts. Smoke test PostgREST (see the header): GET /rest/v1/coupons?select=id&limit=1",
    );
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  const secrets = [
    process.env.TARGET_DATABASE_URL ?? "",
    process.env.SOURCE_DATABASE_URL ?? "",
  ];
  console.error(
    scrubSecrets(
      error instanceof Error ? error.message : String(error),
      secrets,
    ),
  );
  process.exit(1);
});
