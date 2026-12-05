/**
 * The restore's logic, apart from the command line so a test can run it on
 * PGlite: the guards (pure) and `runRestore` (over the `Db` seam).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { redactUrl, type Db, type Row } from "./db";
import {
  OPEN_DEFAULT_ACL_SQL,
  OPEN_SCHEMA_CREATE_SQL,
  describeOpenDefault,
} from "./default-acl";
import { rolesNamedByAcl } from "./statement-filter";

export { OPEN_DEFAULT_ACL_SQL };

const HERE = import.meta.dir;
export const SERVICE_ROLE_GRANTS_SQL = readFileSync(
  join(HERE, "service-role-grants.sql"),
  "utf8",
);

/** Functions the service key calls through the SDK; they are revoked from everybody else, so they need the explicit grant. */
export const REQUIRED_SERVICE_FUNCTIONS = [
  "reserve_coupon",
  "release_coupon_use",
] as const;

/**
 * The role that must own everything the restore creates: the owner of `public`
 * on every Supabase, the one Studio, the CLI and parity.ts's default expect.
 * The restore creates objects as the role it connects with, so it refuses any
 * other (seen on a real run, 2026-12-02: a restore as supabase_admin left 24
 * tables and 19 functions owned by supabase_admin).
 */
export const TARGET_OWNER_ROLE = "postgres";

/** Refuses a target that looks like (or is) the source. Returns the parsed URL. */
export function assertSafeTarget(
  targetUrl: string,
  sourceUrl?: string,
): { host: string; database: string } {
  let u: URL;
  try {
    u = new URL(targetUrl);
  } catch {
    throw new Error("the target connection string is not a URL");
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") {
    throw new Error(
      `the target must be a postgres:// URL (got ${u.protocol.replace(":", "")}://)`,
    );
  }
  if (targetUrl.toLowerCase().includes("insforge")) {
    throw new Error(
      `refusing to run: the target ${redactUrl(targetUrl)} looks like Insforge, which nobody writes to`,
    );
  }
  if (sourceUrl) {
    try {
      const s = new URL(sourceUrl);
      if (
        s.hostname.toLowerCase() === u.hostname.toLowerCase() &&
        (s.port || "5432") === (u.port || "5432") &&
        s.pathname === u.pathname
      ) {
        throw new Error(
          "refusing to run: the target is the same database as the source",
        );
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("refusing")) {
        throw error;
      }
    }
  }
  return { host: u.hostname, database: u.pathname.replace(/^\//, "") };
}

/** What is in `public` that the restore would collide with: tables, views, sequences, functions, types. */
export const NON_EMPTY_SQL = `
SELECT kind, name FROM (
  SELECT CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'table' WHEN 'v' THEN 'view'
                        WHEN 'm' THEN 'materialized view' WHEN 'S' THEN 'sequence' ELSE 'relation' END AS kind,
         c.relname::text AS name
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S','f')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('e','i','a'))
  UNION ALL
  SELECT 'function', p.proname::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  UNION ALL
  SELECT 'type', t.typname::text FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public' AND t.typtype IN ('e','d')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
) x ORDER BY 1, 2`;

/**
 * Empties schema public WITHOUT dropping the schema (dropping it would take the
 * schema's default ACLs and its grants with it): tables, views, sequences,
 * functions and enum/domain types that are not part of an extension.
 */
export const WIPE_PUBLIC_SQL = `
DO $wipe$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
             AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('DROP %s IF EXISTS public.%I CASCADE',
      CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END, r.relname);
  END LOOP;
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind = 'S'
             AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('e','a','i'))
  LOOP
    EXECUTE format('DROP SEQUENCE IF EXISTS public.%I CASCADE', r.relname);
  END LOOP;
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.prokind IN ('f','p')
             AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('DROP ROUTINE IF EXISTS %s CASCADE', r.sig);
  END LOOP;
  FOR r IN SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
           WHERE n.nspname = 'public' AND t.typtype IN ('e','d')
             AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('DROP TYPE IF EXISTS public.%I CASCADE', r.typname);
  END LOOP;
END
$wipe$`;

/** What the server itself says it is (never the URL's words): shown before anything is asked. */
export interface TargetIdentity {
  database: string;
  serverVersion: string;
  /** current_user: it becomes the OWNER of everything the restore creates. */
  currentUser: string;
  /** Rows in public.bookings / public.contacts, or null when the table does not exist. */
  bookings: number | null;
  contacts: number | null;
  /** The connection has project_admin (Insforge's owner role) or lacks supabase_admin. */
  looksLikeInsforge: boolean;
}

export interface Preflight {
  nonEmpty: { kind: string; name: string }[];
  openDefaults: string[];
  /** Who may CREATE in schema public among PUBLIC, anon and authenticated. */
  openSchemaCreate: string[];
  /**
   * Whether the connecting role may create objects in schema public. On a
   * database whose name is not `postgres` (the VPS's `essentia`) the schema
   * belongs to the database's owner and `postgres` only has USAGE until
   * prepare-target.sql grants it; the restore otherwise dies at its first
   * CREATE FUNCTION with SQLSTATE 42501 (seen 2026-12-05).
   */
  canCreateInPublic: boolean;
  missingRoles: string[];
  authUsers: number | null;
  hasBtreeGist: boolean;
  hasPgcrypto: boolean;
  identity: TargetIdentity;
}

export async function readIdentity(db: Db): Promise<TargetIdentity> {
  const head = (
    await db.query(
      `SELECT current_database()::text AS database, current_setting('server_version') AS version,
              current_user::text AS who,
              EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'project_admin')
                OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') AS wrong,
              to_regclass('public.bookings') IS NOT NULL AS has_bookings,
              to_regclass('public.contacts') IS NOT NULL AS has_contacts`,
    )
  )[0];
  const count = async (table: string, there: unknown) =>
    there
      ? Number(
          (await db.query(`SELECT count(*)::int AS n FROM public.${table}`))[0]
            .n,
        )
      : null;
  return {
    database: String(head.database),
    serverVersion: String(head.version),
    currentUser: String(head.who),
    bookings: await count("bookings", head.has_bookings),
    contacts: await count("contacts", head.has_contacts),
    looksLikeInsforge: Boolean(head.wrong),
  };
}

/** Throws unless the connection is the Supabase target (project_admin absent, supabase_admin present). */
export async function assertSupabaseTarget(db: Db): Promise<void> {
  const row = (
    await db.query(
      `SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'project_admin') AS insforge,
              EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') AS supabase`,
    )
  )[0];
  if (row.insforge || !row.supabase) {
    throw new Error(
      "refusing to run: this connection does not look like the Supabase target (project_admin exists or supabase_admin is missing)",
    );
  }
}

/** One line a person reads before typing a confirmation. */
export function describeIdentity(id: TargetIdentity): string {
  const rows = (n: number | null) => (n === null ? "no table" : `${n} rows`);
  return `target identity: database "${id.database}", PostgreSQL ${id.serverVersion}, connected as ${id.currentUser}, bookings ${rows(id.bookings)}, contacts ${rows(id.contacts)}`;
}

export async function preflight(
  db: Db,
  rolesNeeded: string[],
): Promise<Preflight> {
  const identity = await readIdentity(db);
  const nonEmpty = (await db.query(NON_EMPTY_SQL)).map((r: Row) => ({
    kind: String(r.kind),
    name: String(r.name),
  }));
  const openDefaults = (await db.query(OPEN_DEFAULT_ACL_SQL)).map(
    describeOpenDefault,
  );
  const openSchemaCreate = (await db.query(OPEN_SCHEMA_CREATE_SQL)).map((r) =>
    String(r.grantee),
  );
  const canCreateInPublic = Boolean(
    (
      await db.query(
        "SELECT has_schema_privilege(current_user, 'public', 'CREATE') AS ok",
      )
    )[0]?.ok,
  );
  const existing = new Set(
    (await db.query("SELECT rolname FROM pg_roles")).map((r) =>
      String(r.rolname).toLowerCase(),
    ),
  );
  const missingRoles = rolesNeeded.filter((r) => !existing.has(r));
  let authUsers: number | null = null;
  try {
    authUsers = Number(
      (await db.query("SELECT count(*)::int AS n FROM auth.users"))[0].n,
    );
  } catch {
    authUsers = null; // no auth.users: not a Supabase database
  }
  const ext = new Set(
    (await db.query("SELECT extname FROM pg_extension")).map((r) =>
      String(r.extname),
    ),
  );
  return {
    nonEmpty,
    openDefaults,
    openSchemaCreate,
    canCreateInPublic,
    missingRoles,
    authUsers,
    hasBtreeGist: ext.has("btree_gist"),
    hasPgcrypto: ext.has("pgcrypto"),
    identity,
  };
}

export interface RestoreOptions {
  wipe: boolean;
  /** What the person typed after --confirm: it must be the database name the SERVER reports. */
  confirm: string | null;
  allowEmptyUsers: boolean;
  /** The second, explicit flag: wipe a target whose bookings or contacts hold rows. */
  allowDataLoss: boolean;
}

/** Every reason the restore must not start, in words; an empty list means it may. */
export function blockers(pre: Preflight, opts: RestoreOptions): string[] {
  const out: string[] = [];
  const id = pre.identity;
  if (id.looksLikeInsforge) {
    out.push(
      "this connection does not look like the Supabase target (project_admin exists or supabase_admin is missing)",
    );
  }
  if (id.currentUser !== TARGET_OWNER_ROLE) {
    out.push(
      `connected as ${id.currentUser}: every table and function the restore creates would belong to it, not to ${TARGET_OWNER_ROLE}, which Studio, the CLI's migrations and parity.ts expect (observed: as ${TARGET_OWNER_ROLE}, ALTER TABLE, CREATE POLICY, CREATE INDEX and CREATE OR REPLACE FUNCTION on such objects answer "must be owner", and a GRANT only warns and grants nothing). Connect as ${TARGET_OWNER_ROLE}: only prepare-target.sql needs supabase_admin`,
    );
  }
  if (pre.nonEmpty.length > 0 && !opts.wipe) {
    out.push(
      `the target is not empty (${pre.nonEmpty.length} objects in public, e.g. ${pre.nonEmpty
        .slice(0, 3)
        .map((o) => `${o.kind} ${o.name}`)
        .join(", ")}); pass --wipe --confirm <database name> to empty it first`,
    );
  }
  if (opts.wipe) {
    // The URL's host is always 127.0.0.1 through the SSH tunnel and says nothing
    // about WHICH database it reaches; the server's own answer is what is typed.
    if (opts.confirm !== id.database) {
      out.push(
        `--wipe needs --confirm ${id.database} (the database name the target reports, typed by you; the host is the tunnel's and proves nothing)`,
      );
    }
    const held = (id.bookings ?? 0) > 0 || (id.contacts ?? 0) > 0;
    if (held && !opts.allowDataLoss) {
      out.push(
        `the target holds data (${describeIdentity(id)}): a wipe would destroy it. If this is really a rehearsal target, add --allow-data-loss; if it is the live database after the cutover, STOP`,
      );
    }
  }
  if (pre.openDefaults.length > 0) {
    out.push(
      `default privileges still open to anon/authenticated/PUBLIC (run prepare-target.sql as supabase_admin): ${pre.openDefaults.join("; ")}`,
    );
  }
  if (pre.openSchemaCreate.length > 0) {
    out.push(
      `schema public lets ${pre.openSchemaCreate.join(", ")} create objects (run prepare-target.sql as the schema owner or supabase_admin)`,
    );
  }
  if (!pre.canCreateInPublic) {
    out.push(
      `${id.currentUser} cannot create objects in schema public, so the restore would die at its first CREATE (SQLSTATE 42501): run prepare-target.sql as supabase_admin, which grants CREATE on public to postgres (on a database not named postgres the schema belongs to the database's owner)`,
    );
  }
  if (pre.missingRoles.length > 0) {
    out.push(
      `the dump grants to roles that do not exist on the target: ${pre.missingRoles.join(", ")}`,
    );
  }
  if (pre.authUsers === null) {
    out.push("auth.users does not exist: this is not a Supabase database");
  } else if (pre.authUsers === 0 && !opts.allowEmptyUsers) {
    out.push(
      "auth.users is empty: 20 foreign keys point at it, so the restore would fail. Run import-users.ts --apply first (or pass --allow-empty-users for a rehearsal with a dump that has no such rows)",
    );
  }
  if (!pre.hasBtreeGist) {
    out.push(
      "extension btree_gist is missing (run prepare-target.sql): bookings_no_overlap needs it",
    );
  }
  return out;
}

export interface RestoreResult {
  statements: number;
  wiped: boolean;
  serviceRoleMissing: string[];
}

/** What service_role lacks on tables, sequences and functions of public after the grants (empty = complete). */
export const SERVICE_ROLE_COVERAGE_SQL = `
SELECT kind, name FROM (
  SELECT 'table' AS kind, c.relname::text AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
     AND NOT (has_table_privilege('service_role', c.oid, 'SELECT') AND has_table_privilege('service_role', c.oid, 'INSERT')
          AND has_table_privilege('service_role', c.oid, 'UPDATE') AND has_table_privilege('service_role', c.oid, 'DELETE')
          AND has_table_privilege('service_role', c.oid, 'TRUNCATE') AND has_table_privilege('service_role', c.oid, 'REFERENCES')
          AND has_table_privilege('service_role', c.oid, 'TRIGGER'))
  UNION ALL
  SELECT 'sequence', c.relname::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname='public' AND c.relkind='S' AND NOT (has_sequence_privilege('service_role', c.oid, 'USAGE') AND has_sequence_privilege('service_role', c.oid, 'SELECT')
          AND has_sequence_privilege('service_role', c.oid, 'UPDATE'))
  UNION ALL
  SELECT 'function', p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname='public' AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
) x ORDER BY 1, 2`;

/** What a failure may say about a statement: its kind, never its text (an INSERT's text is row data). */
const MODIFIERS = new Set([
  "OR",
  "REPLACE",
  "UNIQUE",
  "TEMP",
  "TEMPORARY",
  "UNLOGGED",
  "MATERIALIZED",
  "RECURSIVE",
  "CONSTRAINT",
]);

export function statementKind(text: string): string {
  const words = (
    text.match(/^[\s(]*([A-Za-z]+(?:\s+[A-Za-z]+){0,6})/)?.[1] ?? ""
  )
    .toUpperCase()
    .split(/\s+/)
    .filter((w) => w && !MODIFIERS.has(w));
  const head = words[0] ?? "UNKNOWN";
  if (head === "INSERT") return "INSERT";
  if (head === "COPY") return "COPY";
  if (["CREATE", "ALTER", "DROP", "COMMENT"].includes(head)) {
    return words.slice(0, 2).join(" ");
  }
  return head;
}

/** Statements whose text, and whose errors, can carry row data. */
const DATA_KINDS = new Set(["INSERT", "COPY", "UPDATE", "DELETE"]);

/**
 * SQLSTATEs whose message never quotes a value (constraint, serialization,
 * connection, resource, permission, undefined table or column). Any other state
 * of a data statement (class 22 `invalid input syntax ... "value"`, a syntax
 * error that quotes the token it stopped at) has its message withheld.
 */
const SAFE_DATA_STATE = /^(23|40|53|57|08|25|42P01|42703|42501)/;

/** The table an INSERT or COPY names, when it is a plain identifier (never a value). */
function dataTable(text: string): string | null {
  const m =
    /^\s*(?:INSERT\s+INTO|COPY)\s+((?:"[A-Za-z0-9_]+"|[A-Za-z0-9_]+)(?:\.(?:"[A-Za-z0-9_]+"|[A-Za-z0-9_]+))?)/i.exec(
      text,
    );
  return m ? m[1] : null;
}

/** The SQLSTATE of a driver error (PGlite: code; Bun.SQL: code, with errno as the old name). */
export function sqlState(error: unknown): string | null {
  const e = error as { code?: unknown; errno?: unknown } | null;
  for (const v of [e?.code, e?.errno]) {
    if (typeof v === "string" && /^[0-9A-Z]{5}$/.test(v)) return v;
  }
  return null;
}

/**
 * The one line a failed statement is reported with: its number, its KIND, the
 * SQLSTATE and the server's message. For a data statement (INSERT, COPY...) the
 * text is never printed, only the table it names, and a data-exception message
 * (class 22: `invalid input syntax for type integer: "abc"`) or any state not
 * known to be value-free is withheld because it may quote the value. The DETAIL of the error is never read.
 */
export function describeFailure(
  text: string,
  index: number,
  total: number,
  error: unknown,
): string {
  const kind = statementKind(text);
  const state = sqlState(error);
  const raw = error instanceof Error ? error.message : String(error);
  const message =
    DATA_KINDS.has(kind) && !(state !== null && SAFE_DATA_STATE.test(state))
      ? "message withheld: it may quote a value"
      : raw.replace(/\s+/g, " ").slice(0, 200);
  const table = DATA_KINDS.has(kind) ? dataTable(text) : null;
  return `statement ${index} of ${total} failed (${kind}${table ? ` ${table}` : ""}; SQLSTATE ${state ?? "unknown"}): ${message}`;
}

/**
 * Runs the restore in ONE transaction: the target-identity guard, the optional
 * wipe, every kept statement one by one (so a failure names the statement), the
 * service_role grants, the check that service_role ended up with everything (and
 * that the two coupon functions exist), the check that no default privilege was
 * left open, and NOTIFY pgrst. Any failure rolls the whole thing back, and the
 * NOTIFY (delivered at commit) is never sent.
 *
 * FUNCTION ACLs. prepare-target.sql closes PUBLIC's built-in EXECUTE on new
 * functions. The dump carries an explicit ACL for each function that has one on
 * the source (those stay authoritative: they are plain REVOKE/GRANT statements),
 * and nothing for the few that have none (booking_slot, the trigger functions),
 * which on the source are executable by PUBLIC. While the dump loads, PUBLIC's
 * default is opened again for the connected role, in this transaction only, so
 * those functions are born exactly as on the source; it is closed again before
 * the checks, and the checks run after it.
 */
export async function runRestore(
  db: Db,
  statements: string[],
  opts: { wipe: boolean },
  log: (line: string) => void = () => {},
): Promise<RestoreResult> {
  return db.transaction(async (tx) => {
    await assertSupabaseTarget(tx);
    if (opts.wipe) {
      await tx.query(WIPE_PUBLIC_SQL);
      log("public emptied");
    }
    await tx.query(
      "ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO PUBLIC",
    );
    let done = 0;
    for (const text of statements) {
      try {
        await tx.query(text);
      } catch (error) {
        throw new Error(
          describeFailure(text, done + 1, statements.length, error),
        );
      }
      done++;
    }
    log(`${done} statements applied`);
    // pg_dump's header changes session settings (empty search_path, row_security off): put them back.
    await tx.query("RESET ALL");
    await tx.query(
      "ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC",
    );
    await tx.query(SERVICE_ROLE_GRANTS_SQL);
    const missing = await tx.query(SERVICE_ROLE_COVERAGE_SQL);
    if (missing.length > 0) {
      throw new Error(
        `service_role is still missing privileges on: ${missing
          .map((r) => `${r.kind} ${r.name}`)
          .join(", ")}`,
      );
    }
    const present = new Set(
      (
        await tx.query(
          "SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace",
        )
      ).map((r) => String(r.proname)),
    );
    const absent = REQUIRED_SERVICE_FUNCTIONS.filter((f) => !present.has(f));
    if (absent.length > 0) {
      throw new Error(
        `the dump has no function ${absent.join(", ")} (the checkout calls them)`,
      );
    }
    const open = await tx.query(OPEN_DEFAULT_ACL_SQL);
    if (open.length > 0) {
      throw new Error(
        `default privileges are open after the restore: ${open.map(describeOpenDefault).join("; ")}`,
      );
    }
    const openCreate = await tx.query(OPEN_SCHEMA_CREATE_SQL);
    if (openCreate.length > 0) {
      throw new Error(
        `schema public lets ${openCreate.map((r) => r.grantee).join(", ")} create objects after the restore`,
      );
    }
    // Information only, never relied on: does the image watch DDL for PostgREST by itself?
    const watch = await tx.query(
      "SELECT evtname::text AS name FROM pg_event_trigger WHERE evtname LIKE 'pgrst%' ORDER BY 1",
    );
    log(
      watch.length > 0
        ? `event trigger ${watch.map((r) => r.name).join(", ")} exists (not relied on)`
        : "no PostgREST event trigger found (not relied on)",
    );
    // Delivered when this transaction commits: PostgREST reloads its schema cache and its config.
    await tx.query("NOTIFY pgrst, 'reload schema'");
    await tx.query("NOTIFY pgrst, 'reload config'");
    return { statements: done, wiped: opts.wipe, serviceRoleMissing: [] };
  });
}

export { rolesNamedByAcl };
