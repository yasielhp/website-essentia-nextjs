/**
 * The parity check's logic: `collectCatalog(db)` reads everything that matters
 * about schema `public` from ONE database through an injected `Db` (Bun.SQL for
 * real, PGlite in tests), and `diffCatalogs(source, target)` is PURE: two plain
 * objects in, a report out. See parity.ts for the command line.
 *
 * What is compared (all in schema public): tables (kind, owner, RLS on, RLS
 * forced) and their row counts, columns (type, nullability, default, order),
 * privileges on tables, sequences, functions and the schema itself role by role
 * (anon, authenticated, PUBLIC, and the service key's role) with NULL ACLs
 * expanded to the object's default so "no ACL" is never mistaken for "no
 * privileges", column privileges, policies (full text), constraints
 * (pg_get_constraintdef, so bookings_no_overlap and promo_windows_no_overlap
 * are compared by their definition), indexes, triggers, function fingerprints
 * (md5 of prosrc, security definer, volatility, search_path config, result
 * type), sequence state, enum types and extensions. The default ACLs of the
 * TARGET are asserted on their own (nothing for anon, authenticated or PUBLIC,
 * built-in defaults included): the source's are the open ones and are never
 * compared. storage.objects of the TARGET is asserted on its own too (RLS on,
 * exactly the four policies of storage-policies.sql, each write limited to the
 * admin/staff role test): it is not migrated, so nothing is compared, but a
 * closed `consents` bucket depends on it.
 *
 * Differences that are EXPECTED are listed in ALLOWED below, each with its
 * reason, and are directional: an allowance for "source only" never excuses the
 * same object appearing on the target.
 */
import { assertReadOnlySql, type Db, type Row } from "./db";
import { OPEN_DEFAULT_ACL_SQL } from "./default-acl";
import { DROPPED_FUNCTIONS, SOURCE_ADMIN_ROLE } from "./statement-filter";

/* ---------------------------------------------------------------- catalog */

export interface TableInfo {
  name: string;
  kind: string;
  owner: string;
  rls: boolean;
  forceRls: boolean;
}
export interface ColumnInfo {
  table: string;
  name: string;
  pos: number;
  type: string;
  notNull: boolean;
  default: string | null;
  generated: string;
  identity: string;
}
export interface PrivilegeRow {
  /** "table" | "sequence" | "function" | "schema" */
  object: string;
  name: string;
  grantee: string;
  privilege: string;
  grantable: boolean;
}
export interface ColumnPrivilegeRow {
  table: string;
  column: string;
  grantee: string;
  privilege: string;
  grantable: boolean;
}
export interface FunctionInfo {
  signature: string;
  md5: string;
  securityDefiner: boolean;
  volatility: string;
  config: string | null;
  language: string;
  result: string;
  owner: string;
}
export interface PolicyInfo {
  table: string;
  name: string;
  permissive: string;
  roles: string;
  command: string;
  using: string | null;
  withCheck: string | null;
}
export interface ConstraintInfo {
  table: string;
  name: string;
  type: string;
  definition: string;
  validated: boolean;
}
export interface IndexInfo {
  table: string;
  name: string;
  definition: string;
}
export interface TriggerInfo {
  table: string;
  name: string;
  definition: string;
  enabled: string;
}
export interface SequenceInfo {
  name: string;
  dataType: string;
  increment: string;
  min: string;
  max: string;
  cycle: boolean;
  lastValue: string | null;
}
export interface ExtensionInfo {
  name: string;
  version: string;
  schema: string;
}
export interface EnumInfo {
  name: string;
  labels: string;
}
export interface DefaultAclRow {
  owner: string;
  scope: string;
  objtype: string;
  grantee: string;
  privilege: string;
}

export interface StoragePolicyInfo {
  name: string;
  permissive: string;
  roles: string;
  command: string;
  using: string | null;
  withCheck: string | null;
}
export interface StorageObjectsInfo {
  rls: boolean;
  policies: StoragePolicyInfo[];
}

/** anon or authenticated as the target has it: what the role IS, not what it may do on a table. */
export interface BrowserRoleInfo {
  name: string;
  /** Attributes that would let the public key past every grant and policy. */
  dangerous: string[];
  /** Roles it is a member of (it inherits all of their privileges). */
  memberOf: string[];
}

export interface Catalog {
  tables: TableInfo[];
  columns: ColumnInfo[];
  privileges: PrivilegeRow[];
  columnPrivileges: ColumnPrivilegeRow[];
  functions: FunctionInfo[];
  policies: PolicyInfo[];
  constraints: ConstraintInfo[];
  indexes: IndexInfo[];
  triggers: TriggerInfo[];
  sequences: SequenceInfo[];
  enums: EnumInfo[];
  extensions: ExtensionInfo[];
  schemas: string[];
  /** Default ACL entries that are open to anon, authenticated or PUBLIC (see default-acl.ts). */
  defaultAcls: DefaultAclRow[];
  /** storage.objects (RLS and policies), or null when the table does not exist (the source). */
  storageObjects: StorageObjectsInfo | null;
  /** anon and authenticated themselves (attributes and memberships); asserted on the target alone. */
  browserRoles: BrowserRoleInfo[];
  rowCounts: Record<string, string>;
  /** md5 of every row's text per table; only when asked for (--content). */
  contentHashes: Record<string, string> | null;
}

const NOT_EXTENSION_MEMBER = (classid: string, alias: string) =>
  `NOT EXISTS (SELECT 1 FROM pg_depend dep WHERE dep.classid = '${classid}'::regclass AND dep.objid = ${alias}.oid AND dep.deptype = 'e')`;

const GRANTEE = (col: string) =>
  `CASE ${col} WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(${col}) END`;

const QUERIES = {
  tables: `
    SELECT c.relname::text AS name, c.relkind::text AS kind, pg_get_userbyid(c.relowner)::text AS owner,
           c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f') AND ${NOT_EXTENSION_MEMBER("pg_class", "c")}
    ORDER BY 1`,
  columns: `
    SELECT c.relname::text AS "table", a.attname::text AS name,
           row_number() OVER (PARTITION BY c.oid ORDER BY a.attnum)::int AS pos,
           format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
           pg_get_expr(d.adbin, d.adrelid) AS "default",
           a.attgenerated::text AS generated, a.attidentity::text AS identity
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f') AND a.attnum > 0 AND NOT a.attisdropped
      AND ${NOT_EXTENSION_MEMBER("pg_class", "c")}
    ORDER BY 1, 3`,
  tablePrivileges: `
    SELECT CASE c.relkind WHEN 'S' THEN 'sequence' ELSE 'table' END AS object, c.relname::text AS name,
           ${GRANTEE("x.grantee")} AS grantee, x.privilege_type::text AS privilege, x.is_grantable AS grantable
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
         LATERAL aclexplode(COALESCE(c.relacl, acldefault((CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END)::"char", c.relowner))) x
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f','S') AND ${NOT_EXTENSION_MEMBER("pg_class", "c")}
    ORDER BY 1,2,3,4`,
  functionPrivileges: `
    SELECT 'function' AS object, p.proname::text || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS name,
           ${GRANTEE("x.grantee")} AS grantee, x.privilege_type::text AS privilege, x.is_grantable AS grantable
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace,
         LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
    WHERE n.nspname = 'public' AND ${NOT_EXTENSION_MEMBER("pg_proc", "p")}
    ORDER BY 1,2,3,4`,
  schemaPrivileges: `
    SELECT 'schema' AS object, n.nspname::text AS name,
           ${GRANTEE("x.grantee")} AS grantee, x.privilege_type::text AS privilege, x.is_grantable AS grantable
    FROM pg_namespace n, LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) x
    WHERE n.nspname = 'public'
    ORDER BY 1,2,3,4`,
  columnPrivileges: `
    SELECT c.relname::text AS "table", a.attname::text AS "column",
           ${GRANTEE("x.grantee")} AS grantee, x.privilege_type::text AS privilege, x.is_grantable AS grantable
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace,
         LATERAL aclexplode(a.attacl) x
    WHERE n.nspname = 'public' AND a.attacl IS NOT NULL AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY 1,2,3,4`,
  functions: `
    SELECT p.proname::text || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS signature,
           md5(p.prosrc) AS md5, p.prosecdef AS security_definer, p.provolatile::text AS volatility,
           p.proconfig::text AS config, l.lanname::text AS language,
           pg_get_function_result(p.oid) AS result, pg_get_userbyid(p.proowner)::text AS owner
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
    WHERE n.nspname = 'public' AND ${NOT_EXTENSION_MEMBER("pg_proc", "p")}
    ORDER BY 1`,
  policies: `
    SELECT tablename::text AS "table", policyname::text AS name, permissive::text AS permissive,
           roles::text AS roles, cmd::text AS command, qual AS "using", with_check
    FROM pg_policies WHERE schemaname = 'public' ORDER BY 1, 2`,
  constraints: `
    SELECT c.relname::text AS "table", con.conname::text AS name, con.contype::text AS type,
           pg_get_constraintdef(con.oid) AS definition, con.convalidated AS validated
    FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' ORDER BY 1, 2`,
  indexes: `
    SELECT tablename::text AS "table", indexname::text AS name, indexdef AS definition
    FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`,
  triggers: `
    SELECT c.relname::text AS "table", t.tgname::text AS name, pg_get_triggerdef(t.oid) AS definition,
           t.tgenabled::text AS enabled
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND NOT t.tgisinternal ORDER BY 1, 2`,
  sequences: `
    SELECT sequencename::text AS name, data_type::text AS data_type, increment_by::text AS increment,
           min_value::text AS min, max_value::text AS max, cycle, last_value::text AS last_value
    FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`,
  enums: `
    SELECT t.typname::text AS name, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS labels
    FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' GROUP BY t.typname ORDER BY 1`,
  extensions: `
    SELECT e.extname::text AS name, e.extversion AS version, n.nspname::text AS schema
    FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace ORDER BY 1`,
  schemas: `
    SELECT nspname::text AS name FROM pg_namespace
    WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' ORDER BY 1`,
  defaultAcls: OPEN_DEFAULT_ACL_SQL,
  browserRoles: `
    SELECT r.rolname::text AS name,
           concat_ws(', ', CASE WHEN r.rolsuper THEN 'SUPERUSER' END, CASE WHEN r.rolbypassrls THEN 'BYPASSRLS' END,
                     CASE WHEN r.rolcreaterole THEN 'CREATEROLE' END, CASE WHEN r.rolcreatedb THEN 'CREATEDB' END,
                     CASE WHEN r.rolreplication THEN 'REPLICATION' END, CASE WHEN r.rolcanlogin THEN 'LOGIN' END) AS dangerous,
           COALESCE((SELECT string_agg(g.rolname::text, ', ' ORDER BY g.rolname)
                     FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid WHERE m.member = r.oid), '') AS member_of
    FROM pg_roles r WHERE r.rolname IN ('anon', 'authenticated') ORDER BY 1`,
  storageObjects: `
    SELECT c.relrowsecurity AS rls
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'storage' AND c.relname = 'objects' AND c.relkind IN ('r', 'p')`,
  storagePolicies: `
    SELECT policyname::text AS name, permissive::text AS permissive, roles::text AS roles,
           cmd::text AS command, qual AS "using", with_check
    FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' ORDER BY 1`,
} as const;

const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;

/**
 * Columns that rewrite-urls.sql changes ON PURPOSE after the restore (the file
 * address of Insforge becomes Supabase's), so the row hash cannot compare their
 * values: it compares only what kind of value they hold (text, null, absent).
 * `--old-host` is what proves no old address is left on the target.
 */
export const REWRITTEN_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  blog_posts: ["cover_image_url", "seo_og_image_url"],
};

/**
 * The statement that hashes every row of a table. The rows are ordered by their
 * text under the "C" collation: with the database's own collation two servers
 * with the same data but another glibc order the rows differently and the
 * hashes differ (seen 2026-12-02 on auth_events: a postgres:15 image and the
 * Supabase 17 image, both en_US.UTF-8, ordered `1,x` and `10,x` the other way
 * round). The row is `t::text`, or, for a table with rewritten columns, its
 * jsonb without them plus the kind of value each held.
 */
export function contentHashSql(
  table: string,
  rewritten: Readonly<Record<string, readonly string[]>> = REWRITTEN_COLUMNS,
): string {
  const cols = rewritten[table] ?? [];
  const lit = (c: string) => `'${c.replace(/'/g, "''")}'`;
  const row =
    cols.length === 0
      ? "t::text"
      : `(to_jsonb(t)${cols.map((c) => ` - ${lit(c)}`).join("")} || jsonb_build_object(${cols
          .map(
            (c) =>
              `${lit(`${c}__kind`)}, COALESCE(jsonb_typeof(to_jsonb(t) -> ${lit(c)}), 'absent')`,
          )
          .join(", ")}))::text`;
  return `SELECT md5(COALESCE(string_agg(${row}, E'\\n' ORDER BY ${row} COLLATE "C"), '')) AS h FROM public.${quoteIdent(table)} t`;
}

export interface CollectOptions {
  /** Also hash every row of every table (slower; on the source it reads the whole database). */
  content?: boolean;
}

/**
 * Reads the catalog. MUST run inside a READ ONLY transaction (`db.readOnly`):
 * it checks `transaction_read_only` first and throws if it is not on, and
 * every statement it sends passes `assertReadOnlySql`.
 */
export async function collectCatalog(
  db: Db,
  options: CollectOptions = {},
): Promise<Catalog> {
  const run = async (text: string, params?: unknown[]): Promise<Row[]> => {
    assertReadOnlySql(text);
    return db.query(text, params);
  };
  const ro = await run("SHOW transaction_read_only");
  if (String(Object.values(ro[0] ?? {})[0]) !== "on") {
    throw new Error(
      "collectCatalog must run inside a READ ONLY transaction (transaction_read_only is not on)",
    );
  }
  // The same name resolution on both sides, so deparsed definitions compare equal.
  await run("SET LOCAL search_path TO pg_catalog, public");
  await run("SET LOCAL TIME ZONE 'UTC'");
  await run("SET LOCAL extra_float_digits TO 1");

  const str = (v: unknown) =>
    v === null || v === undefined ? null : String(v);
  const rows = (name: keyof typeof QUERIES) => run(QUERIES[name]);

  const tables = (await rows("tables")).map((r) => ({
    name: String(r.name),
    kind: String(r.kind),
    owner: String(r.owner),
    rls: Boolean(r.rls),
    forceRls: Boolean(r.force_rls),
  }));
  const privRow = (r: Row): PrivilegeRow => ({
    object: String(r.object),
    name: String(r.name),
    grantee: String(r.grantee),
    privilege: String(r.privilege),
    grantable: Boolean(r.grantable),
  });

  const rowCounts: Record<string, string> = {};
  const contentHashes: Record<string, string> | null = options.content
    ? {}
    : null;
  for (const t of tables) {
    if (t.kind !== "r" && t.kind !== "p") continue;
    const ident = `public.${quoteIdent(t.name)}`;
    rowCounts[t.name] = String(
      (await run(`SELECT count(*)::text AS n FROM ${ident}`))[0].n,
    );
    if (contentHashes) {
      contentHashes[t.name] = String((await run(contentHashSql(t.name)))[0].h);
    }
  }

  return {
    tables,
    columns: (await rows("columns")).map((r) => ({
      table: String(r.table),
      name: String(r.name),
      pos: Number(r.pos),
      type: String(r.type),
      notNull: Boolean(r.not_null),
      default: str(r.default),
      generated: String(r.generated ?? ""),
      identity: String(r.identity ?? ""),
    })),
    privileges: [
      ...(await rows("tablePrivileges")),
      ...(await rows("functionPrivileges")),
      ...(await rows("schemaPrivileges")),
    ].map(privRow),
    columnPrivileges: (await rows("columnPrivileges")).map((r) => ({
      table: String(r.table),
      column: String(r.column),
      grantee: String(r.grantee),
      privilege: String(r.privilege),
      grantable: Boolean(r.grantable),
    })),
    functions: (await rows("functions")).map((r) => ({
      signature: String(r.signature),
      md5: String(r.md5),
      securityDefiner: Boolean(r.security_definer),
      volatility: String(r.volatility),
      config: str(r.config),
      language: String(r.language),
      result: String(r.result),
      owner: String(r.owner),
    })),
    policies: (await rows("policies")).map((r) => ({
      table: String(r.table),
      name: String(r.name),
      permissive: String(r.permissive),
      roles: String(r.roles),
      command: String(r.command),
      using: str(r.using),
      withCheck: str(r.with_check),
    })),
    constraints: (await rows("constraints")).map((r) => ({
      table: String(r.table),
      name: String(r.name),
      type: String(r.type),
      definition: String(r.definition),
      validated: Boolean(r.validated),
    })),
    indexes: (await rows("indexes")).map((r) => ({
      table: String(r.table),
      name: String(r.name),
      definition: String(r.definition),
    })),
    triggers: (await rows("triggers")).map((r) => ({
      table: String(r.table),
      name: String(r.name),
      definition: String(r.definition),
      enabled: String(r.enabled),
    })),
    sequences: (await rows("sequences")).map((r) => ({
      name: String(r.name),
      dataType: String(r.data_type),
      increment: String(r.increment),
      min: String(r.min),
      max: String(r.max),
      cycle: Boolean(r.cycle),
      lastValue: str(r.last_value),
    })),
    enums: (await rows("enums")).map((r) => ({
      name: String(r.name),
      labels: String(r.labels),
    })),
    extensions: (await rows("extensions")).map((r) => ({
      name: String(r.name),
      version: String(r.version),
      schema: String(r.schema),
    })),
    schemas: (await rows("schemas")).map((r) => String(r.name)),
    defaultAcls: (await rows("defaultAcls")).map((r) => ({
      owner: String(r.owner),
      scope: String(r.scope),
      objtype: String(r.objtype),
      grantee: String(r.grantee),
      privilege: String(r.privilege),
    })),
    storageObjects: await collectStorageObjects(rows),
    browserRoles: (await rows("browserRoles")).map((r) => ({
      name: String(r.name),
      dangerous: String(r.dangerous ?? "")
        .split(", ")
        .filter(Boolean),
      memberOf: String(r.member_of ?? "")
        .split(", ")
        .filter(Boolean),
    })),
    rowCounts,
    contentHashes,
  };
}

async function collectStorageObjects(
  rows: (name: keyof typeof QUERIES) => Promise<Row[]>,
): Promise<StorageObjectsInfo | null> {
  const head = await rows("storageObjects");
  if (head.length === 0) return null;
  return {
    rls: Boolean(head[0].rls),
    policies: (await rows("storagePolicies")).map((r) => ({
      name: String(r.name),
      permissive: String(r.permissive),
      roles: String(r.roles),
      command: String(r.command),
      using: r.using === null || r.using === undefined ? null : String(r.using),
      withCheck:
        r.with_check === null || r.with_check === undefined
          ? null
          : String(r.with_check),
    })),
  };
}

/* ------------------------------------------------------------------- diff */

export interface Difference {
  category: string;
  key: string;
  /** "critical" = the target is more open than the source, or a closed table/function is not closed. */
  severity: "critical" | "error";
  message: string;
  source?: unknown;
  target?: unknown;
}
export interface Allowed {
  category: string;
  key: string;
  reason: string;
}
export interface ParityReport {
  ok: boolean;
  differences: Difference[];
  allowed: Allowed[];
}

export interface DiffOptions {
  /** The role of the source that plays the service key (owner of everything). */
  sourceServiceRole: string;
  /** The role of the target that is the service key. */
  targetServiceRole: string;
  /** Who owns the objects on the target (the role that ran the restore). */
  targetOwner: string;
  /** Source schemas other than public that a person has looked at and accepts not migrating. */
  acknowledgedSourceSchemas: string[];
}

export const DEFAULT_DIFF_OPTIONS: DiffOptions = {
  sourceServiceRole: SOURCE_ADMIN_ROLE,
  targetServiceRole: "service_role",
  targetOwner: "postgres",
  acknowledgedSourceSchemas: [],
};

/** Roles that exist only on the target and only as owners/superusers of what Supabase runs. */
const TARGET_ADMIN_ROLES = new Set(["postgres", "supabase_admin"]);

/** Extensions the source has and the plan does not migrate (docs/plans/...-migration.md, section 1). */
const SOURCE_ONLY_EXTENSIONS: Record<string, string> = {
  pg_cron: "no use in public; the schedules are Vercel's",
  http: "no use in public",
  vector: "no use in public",
};
/** Extensions every Supabase image carries that the source does not. */
const TARGET_ONLY_EXTENSIONS: Record<string, string> = {
  pg_stat_statements: "installed by the Supabase image",
  "uuid-ossp": "installed by the Supabase image",
  pg_graphql: "installed by the Supabase image",
  pgsodium: "installed by the Supabase image",
  supabase_vault: "installed by the Supabase image",
  pg_net: "installed by the Supabase image",
  pgjwt: "installed by the Supabase image",
  pg_cron: "installed by the Supabase image",
};
/** Schemas Supabase adds, and Insforge's own that are not migrated. */
const TARGET_ONLY_SCHEMAS = new Set([
  "auth",
  "storage",
  "extensions",
  "realtime",
  "_realtime",
  "vault",
  "graphql",
  "graphql_public",
  "pgsodium",
  "pgsodium_masks",
  "supabase_functions",
  "net",
  "pgbouncer",
  "supabase_migrations",
  "_analytics",
  "cron",
  "information_schema",
]);
const SOURCE_ONLY_SCHEMAS: Record<string, string> = {
  auth: "Insforge's own auth schema; users are imported through the Auth admin API",
  storage:
    "Insforge's own storage schema; files are uploaded through the Storage API",
  system: "Insforge internals",
  payments: "Insforge internals",
  realtime: "Insforge internals",
};
/**
 * MAINTAIN (PostgreSQL 17+) is NOT ignored: it lets its holder VACUUM, ANALYZE,
 * REINDEX, CLUSTER and LOCK the table, so an open grant of it to anon,
 * authenticated or PUBLIC is as critical as any other. The only allowance is
 * narrow and visible in `allowed`: GRANT ALL TO service_role on a PG17 target
 * adds MAINTAIN to the service key's grants, which a pre-17 source (whose owner,
 * the service key, never had it) cannot show. It applies to the mapped service
 * key grantee alone, on tables, and only when the source holds no MAINTAIN at all.
 */
const MAINTAIN = "MAINTAIN";

const SERVICE = "<service key>";

const asJson = (v: unknown) => JSON.stringify(v);

function mapOf<T>(items: T[], key: (t: T) => string): Map<string, T> {
  return new Map(items.map((i) => [key(i), i]));
}

interface Ctx {
  differences: Difference[];
  allowed: Allowed[];
}

/** Compares two keyed collections; `value` is what must be equal for the same key. */
function compareMaps<T>(
  ctx: Ctx,
  category: string,
  src: Map<string, T>,
  tgt: Map<string, T>,
  value: (t: T, side: "source" | "target") => unknown,
  rules: {
    sourceOnlyAllowed?: (key: string) => string | null;
    targetOnlyAllowed?: (key: string) => string | null;
    severity?: Difference["severity"];
  } = {},
): void {
  const severity = rules.severity ?? "error";
  for (const [key, s] of src) {
    const t = tgt.get(key);
    if (!t) {
      const why = rules.sourceOnlyAllowed?.(key) ?? null;
      if (why) ctx.allowed.push({ category, key, reason: why });
      else {
        ctx.differences.push({
          category,
          key,
          severity,
          message: "present on the source, missing on the target",
          source: value(s, "source"),
        });
      }
      continue;
    }
    const sv = asJson(value(s, "source"));
    const tv = asJson(value(t, "target"));
    if (sv !== tv) {
      ctx.differences.push({
        category,
        key,
        severity,
        message: "differs",
        source: value(s, "source"),
        target: value(t, "target"),
      });
    }
  }
  for (const [key, t] of tgt) {
    if (src.has(key)) continue;
    const why = rules.targetOnlyAllowed?.(key) ?? null;
    if (why) ctx.allowed.push({ category, key, reason: why });
    else {
      ctx.differences.push({
        category,
        key,
        severity,
        message: "present on the target, missing on the source",
        target: value(t, "target"),
      });
    }
  }
}

export function diffCatalogs(
  source: Catalog,
  target: Catalog,
  options: Partial<DiffOptions> = {},
): ParityReport {
  const o = { ...DEFAULT_DIFF_OPTIONS, ...options };
  const ctx: Ctx = { differences: [], allowed: [] };
  const droppedFn = (sig: string) =>
    (DROPPED_FUNCTIONS as readonly string[]).includes(sig.split("(")[0]);

  /** Owner mapping: the source's service-key owner is the target's owner role. */
  const mapOwner = (owner: string, side: "source" | "target") =>
    side === "source" && owner === o.sourceServiceRole ? o.targetOwner : owner;

  /** Grantee mapping; null means "an admin role of the target, expected and not compared". */
  const mapGrantee = (
    grantee: string,
    side: "source" | "target",
  ): string | null => {
    if (side === "source" && grantee === o.sourceServiceRole) return SERVICE;
    if (side === "target" && grantee === o.targetServiceRole) return SERVICE;
    if (side === "target" && TARGET_ADMIN_ROLES.has(grantee)) return null;
    return grantee;
  };

  // Which grantees were listed as expected target-only roles (for the report).
  ctx.allowed.push({
    category: "privileges",
    key: `${[...TARGET_ADMIN_ROLES].join(", ")} (as grantees on the target)`,
    reason: "owner and superuser roles of the Supabase target; never compared",
  });
  ctx.allowed.push({
    category: "privileges",
    key: `${o.sourceServiceRole} on the source = ${o.targetServiceRole} on the target`,
    reason:
      "the service key owns everything on Insforge and holds explicit grants on Supabase: compared as one role",
  });
  ctx.allowed.push({
    category: "schema privileges",
    key: "the ACL of schema public is not compared with the source's",
    reason:
      "Insforge's and Supabase's schema ACLs legitimately differ (PUBLIC, pg_database_owner, CREATE bits) and the restore keeps the target's own; the target is asserted on its own instead (anon, authenticated and service_role have USAGE; none of anon, authenticated, PUBLIC has CREATE) and the source's is listed here for information",
  });
  ctx.allowed.push({
    category: "owners",
    key: `${o.sourceServiceRole} -> ${o.targetOwner}`,
    reason:
      "objects are restored without owners, so the restoring role owns them",
  });

  /* tables, row counts, content */
  const srcTables = mapOf(source.tables, (t) => t.name);
  const tgtTables = mapOf(target.tables, (t) => t.name);
  compareMaps(ctx, "tables", srcTables, tgtTables, (t, side) => ({
    kind: t.kind,
    owner: mapOwner(t.owner, side),
    rls: t.rls,
    forceRls: t.forceRls,
  }));
  const countKeys = new Set([
    ...Object.keys(source.rowCounts),
    ...Object.keys(target.rowCounts),
  ]);
  compareMaps(
    ctx,
    "row counts",
    new Map(
      [...countKeys]
        .filter((k) => k in source.rowCounts)
        .map((k) => [k, source.rowCounts[k]]),
    ),
    new Map(
      [...countKeys]
        .filter((k) => k in target.rowCounts)
        .map((k) => [k, target.rowCounts[k]]),
    ),
    (n) => n,
  );
  if (source.contentHashes || target.contentHashes) {
    compareMaps(
      ctx,
      "row content",
      new Map(Object.entries(source.contentHashes ?? {})),
      new Map(Object.entries(target.contentHashes ?? {})),
      (h) => h,
    );
  }

  /* columns */
  compareMaps(
    ctx,
    "columns",
    mapOf(source.columns, (c) => `${c.table}.${c.name}`),
    mapOf(target.columns, (c) => `${c.table}.${c.name}`),
    (c) => ({
      pos: c.pos,
      type: c.type,
      notNull: c.notNull,
      default: c.default,
      generated: c.generated,
      identity: c.identity,
    }),
  );

  /* privileges, role by role */
  const privKey = (p: PrivilegeRow | ColumnPrivilegeRow, grantee: string) => {
    const where =
      "column" in p ? `column ${p.table}.${p.column}` : `${p.object} ${p.name}`;
    return `${where} | ${grantee} | ${p.privilege}`;
  };
  const privMap = (rows: PrivilegeRow[], side: "source" | "target") => {
    const m = new Map<string, { grantable: boolean; grantee: string }>();
    for (const p of rows) {
      if (p.object === "function" && side === "source" && droppedFn(p.name))
        continue;
      const g = mapGrantee(p.grantee, side);
      if (g === null) continue;
      m.set(privKey(p, g), { grantable: p.grantable, grantee: g });
    }
    return m;
  };
  const openGrantees = new Set(["anon", "authenticated", "PUBLIC"]);
  const comparePrivileges = (
    category: string,
    srcRows: PrivilegeRow[],
    tgtRows: PrivilegeRow[],
  ) => {
    const s = privMap(srcRows, "source");
    const t = privMap(tgtRows, "target");
    // A PG17 target says MAINTAIN for the service key; a pre-17 source cannot.
    const sourceHasMaintain = srcRows.some((r) => r.privilege === MAINTAIN);
    let maintainForServiceKey = 0;
    for (const [key, sv] of s) {
      const tv = t.get(key);
      if (!tv) {
        ctx.differences.push({
          category,
          key,
          severity: "error",
          message: "granted on the source, not granted on the target",
          source: sv.grantable ? "with grant option" : "granted",
        });
      } else if (tv.grantable !== sv.grantable) {
        ctx.differences.push({
          category,
          key,
          severity: "error",
          message: "grant option differs",
          source: sv.grantable,
          target: tv.grantable,
        });
      }
    }
    for (const [key, tv] of t) {
      if (s.has(key)) continue;
      if (
        key.endsWith(` | ${MAINTAIN}`) &&
        tv.grantee === SERVICE &&
        !sourceHasMaintain &&
        category === "table privileges"
      ) {
        maintainForServiceKey++;
        continue;
      }
      ctx.differences.push({
        category,
        key,
        severity: openGrantees.has(tv.grantee) ? "critical" : "error",
        message: openGrantees.has(tv.grantee)
          ? "OPEN on the target: granted there and not on the source"
          : "granted on the target, not on the source",
        target: "granted",
      });
    }
    if (maintainForServiceKey > 0) {
      ctx.allowed.push({
        category,
        key: `MAINTAIN for ${o.targetServiceRole} on ${maintainForServiceKey} object(s)`,
        reason:
          "PostgreSQL 17's GRANT ALL includes MAINTAIN and the source (below 17) has no such privilege; allowed for the service key only, never for anon, authenticated or PUBLIC",
      });
    }
  };
  const byObject = (rows: PrivilegeRow[], object: string) =>
    rows.filter((r) => r.object === object);
  comparePrivileges(
    "table privileges",
    byObject(source.privileges, "table"),
    byObject(target.privileges, "table"),
  );
  comparePrivileges(
    "sequence privileges",
    byObject(source.privileges, "sequence"),
    byObject(target.privileges, "sequence"),
  );
  comparePrivileges(
    "function privileges",
    byObject(source.privileges, "function"),
    byObject(target.privileges, "function"),
  );
  // The schema's own ACL: asserted on the target alone, the source's is information.
  {
    const schemaRows = (rows: PrivilegeRow[]) =>
      rows.filter((r) => r.object === "schema" && r.name === "public");
    ctx.allowed.push({
      category: "schema privileges",
      key: `source ACL of public: ${
        schemaRows(source.privileges)
          .map((r) => `${r.grantee}=${r.privilege}`)
          .join(", ") || "(none)"
      }`,
      reason: "information only",
    });
    const held = (grantee: string, privilege: string) =>
      schemaRows(target.privileges).some(
        (r) => r.grantee === grantee && r.privilege === privilege,
      );
    for (const role of ["anon", "authenticated", "service_role"]) {
      if (!held(role, "USAGE")) {
        ctx.differences.push({
          category: "schema privileges",
          key: `schema public | ${role} | USAGE`,
          severity: "error",
          message: "the target's schema public must grant USAGE to this role",
        });
      }
    }
    for (const role of ["anon", "authenticated", "PUBLIC"]) {
      if (held(role, "CREATE")) {
        ctx.differences.push({
          category: "schema privileges",
          key: `schema public | ${role} | CREATE`,
          severity: "critical",
          message: "the target's schema public lets this role create objects",
        });
      }
    }
  }
  {
    const asRows = (rows: ColumnPrivilegeRow[]): PrivilegeRow[] =>
      rows.map((r) => ({
        object: "column",
        name: `${r.table}.${r.column}`,
        grantee: r.grantee,
        privilege: r.privilege,
        grantable: r.grantable,
      }));
    comparePrivileges(
      "column privileges",
      asRows(source.columnPrivileges),
      asRows(target.columnPrivileges),
    );
  }

  /* functions */
  compareMaps(
    ctx,
    "functions",
    mapOf(source.functions, (f) => f.signature),
    mapOf(target.functions, (f) => f.signature),
    (f, side) => ({
      md5: f.md5,
      securityDefiner: f.securityDefiner,
      volatility: f.volatility,
      config: f.config,
      language: f.language,
      result: f.result,
      owner: mapOwner(f.owner, side),
    }),
    {
      sourceOnlyAllowed: (sig) =>
        droppedFn(sig)
          ? "writes Insforge's own auth tables; replaced by the Auth admin API (dropped on purpose)"
          : null,
    },
  );
  // Directional: a dropped function on the target is a failure, never allowed.
  for (const f of target.functions) {
    if (droppedFn(f.signature)) {
      ctx.differences.push({
        category: "functions",
        key: f.signature,
        severity: "critical",
        message:
          "must NOT exist on the target (it writes auth tables that do not exist there)",
        target: f.md5,
      });
    }
  }

  /* policies, constraints, indexes, triggers, sequences, enums */
  const policyValue = (p: PolicyInfo) => ({
    permissive: p.permissive,
    roles: p.roles,
    command: p.command,
    using: p.using,
    withCheck: p.withCheck,
  });
  compareMaps(
    ctx,
    "policies",
    mapOf(source.policies, (p) => `${p.table}.${p.name}`),
    mapOf(target.policies, (p) => `${p.table}.${p.name}`),
    policyValue,
    { severity: "critical" },
  );
  compareMaps(
    ctx,
    "constraints",
    mapOf(source.constraints, (c) => `${c.table}.${c.name}`),
    mapOf(target.constraints, (c) => `${c.table}.${c.name}`),
    (c) => ({ type: c.type, definition: c.definition, validated: c.validated }),
  );
  compareMaps(
    ctx,
    "indexes",
    mapOf(source.indexes, (i) => `${i.table}.${i.name}`),
    mapOf(target.indexes, (i) => `${i.table}.${i.name}`),
    (i) => i.definition,
  );
  compareMaps(
    ctx,
    "triggers",
    mapOf(source.triggers, (t) => `${t.table}.${t.name}`),
    mapOf(target.triggers, (t) => `${t.table}.${t.name}`),
    (t) => ({ definition: t.definition, enabled: t.enabled }),
  );
  compareMaps(
    ctx,
    "sequences",
    mapOf(source.sequences, (s) => s.name),
    mapOf(target.sequences, (s) => s.name),
    (s) => s,
  );
  compareMaps(
    ctx,
    "enum types",
    mapOf(source.enums, (e) => e.name),
    mapOf(target.enums, (e) => e.name),
    (e) => e.labels,
  );

  /* extensions: name must match; versions follow the server and are only listed */
  compareMaps(
    ctx,
    "extensions",
    mapOf(source.extensions, (e) => e.name),
    mapOf(target.extensions, (e) => e.name),
    () => "present",
    {
      sourceOnlyAllowed: (name) => SOURCE_ONLY_EXTENSIONS[name] ?? null,
      targetOnlyAllowed: (name) => TARGET_ONLY_EXTENSIONS[name] ?? null,
    },
  );
  {
    const tgtExt = mapOf(target.extensions, (e) => e.name);
    for (const e of source.extensions) {
      const t = tgtExt.get(e.name);
      if (t && (t.version !== e.version || t.schema !== e.schema)) {
        ctx.allowed.push({
          category: "extensions",
          key: `${e.name} ${e.version}@${e.schema} -> ${t.version}@${t.schema}`,
          reason:
            "version and schema follow the server image (Supabase keeps extensions in `extensions`)",
        });
      }
    }
  }

  /* schemas: only public is migrated; the others are listed, never silently ignored */
  const tgtSchemas = new Set(target.schemas);
  const srcSchemas = new Set(source.schemas);
  for (const s of ["public"]) {
    if (!srcSchemas.has(s) || !tgtSchemas.has(s)) {
      ctx.differences.push({
        category: "schemas",
        key: s,
        severity: "error",
        message: "schema public must exist on both sides",
      });
    }
  }
  for (const s of source.schemas) {
    if (s === "public" || tgtSchemas.has(s)) continue;
    const why =
      SOURCE_ONLY_SCHEMAS[s] ??
      (o.acknowledgedSourceSchemas.includes(s)
        ? "acknowledged on the command line (--ack-source-schema)"
        : null);
    if (why) ctx.allowed.push({ category: "schemas", key: s, reason: why });
    else {
      ctx.differences.push({
        category: "schemas",
        key: s,
        severity: "error",
        message:
          "a source schema that is not migrated and not acknowledged (pass --ack-source-schema " +
          s +
          " after checking it holds nothing the web needs)",
      });
    }
  }
  for (const s of target.schemas) {
    if (s === "public" || srcSchemas.has(s)) continue;
    ctx.allowed.push({
      category: "schemas",
      key: s,
      reason: TARGET_ONLY_SCHEMAS.has(s)
        ? "schema added by Supabase"
        : "schema of the target (not migrated, not examined)",
    });
  }

  /* target alone: no default privilege may give anything to anon, authenticated or PUBLIC */
  for (const d of target.defaultAcls) {
    if (!["r", "S", "f"].includes(d.objtype)) continue;
    if (openGrantees.has(d.grantee)) {
      ctx.differences.push({
        category: "target default privileges",
        key: `${d.owner} (${d.scope}, objtype ${d.objtype}) -> ${d.grantee}`,
        severity: "critical",
        message: `new objects would be born with ${d.privilege} for ${d.grantee} (run prepare-target.sql)`,
        target: d.privilege,
      });
    }
  }

  assertStorageObjects(ctx, source.storageObjects, target.storageObjects);

  /* target alone: the browser roles must be plain (found by a rehearsal: `ALTER ROLE anon BYPASSRLS` left parity green) */
  for (const role of target.browserRoles) {
    if (role.dangerous.length > 0) {
      ctx.differences.push({
        category: "target browser roles",
        key: `role ${role.name}`,
        severity: "critical",
        message: `${role.name} has ${role.dangerous.join(", ")}: the public key would get past the grants and the policies`,
        target: role.dangerous.join(", "),
      });
    }
    if (role.memberOf.length > 0) {
      ctx.differences.push({
        category: "target browser roles",
        key: `role ${role.name} | membership`,
        severity: "critical",
        message: `${role.name} is a member of ${role.memberOf.join(", ")} and inherits everything they may do`,
        target: role.memberOf.join(", "),
      });
    }
  }

  return {
    ok: ctx.differences.length === 0,
    differences: ctx.differences,
    allowed: ctx.allowed,
  };
}

/**
 * What storage-policies.sql creates on the target's storage.objects: the only
 * policies there may be. `staffOnly` is the owner's decision of 2026-12-04: the
 * three WRITES on `events` need public.profiles role admin or staff, read through
 * public.get_user_role(auth.uid()) like every other policy of the project (Insforge's
 * three let any signed-in account write); the read stays public.
 */
export const EXPECTED_STORAGE_POLICIES: Record<
  string,
  { command: string; roles: string; staffOnly: boolean }
> = {
  public_read_events: {
    command: "SELECT",
    roles: "{public}",
    staffOnly: false,
  },
  admin_staff_upload_events: {
    command: "INSERT",
    roles: "{authenticated}",
    staffOnly: true,
  },
  admin_staff_update_events: {
    command: "UPDATE",
    roles: "{authenticated}",
    staffOnly: true,
  },
  admin_staff_delete_events: {
    command: "DELETE",
    roles: "{authenticated}",
    staffOnly: true,
  },
};

/**
 * The policies storage-policies.sql created before the decision above (copied from
 * Insforge: any signed-in account, a client's too, may write `events`). The file drops
 * them; one that is still on a target is the open door and is said so.
 */
export const FORMER_STORAGE_POLICIES: readonly string[] = [
  "authenticated_upload_events",
  "authenticated_update_events",
  "authenticated_delete_events",
];

/** The read: exactly the bucket, as pg_policies prints `bucket_id = 'events'`. */
const EVENTS_ONLY = /^\(bucket_id = 'events'::text\)$/;

/**
 * A write: the bucket AND the admin/staff role test, as pg_policies prints
 * `bucket_id = 'events' AND public.get_user_role(auth.uid()) IN ('admin', 'staff')`
 * (the IN becomes = ANY (ARRAY[...]); the schema prefixes show only when public or auth
 * is not on the search_path of the printing session, so they are optional). The WHOLE
 * expression is matched: an OR, a third role or a missing bucket is not it. The same
 * pattern is in the file's own assertion.
 */
const STAFF_ONLY_EVENTS =
  /^\(\(bucket_id = 'events'::text\) AND \((public\.)?get_user_role\((auth\.)?uid\(\)\) = ANY \(ARRAY\['admin'::text, 'staff'::text\]\)\)\)$/;

/**
 * The TARGET's storage.objects on its own (the source's storage is Insforge's
 * and is not migrated): RLS must be on and the policies exactly the four of
 * storage-policies.sql, each on the bucket `events` and nothing else, and each
 * write limited to admin and staff. With RLS off, or with one more policy (a
 * Studio click, an image default), the signed consent images of the private
 * bucket `consents` could be listed or read with the public key, and no other
 * check of this folder would notice; with a write that lets any signed-in
 * account in, a client could overwrite or delete the images of `events`.
 */
function assertStorageObjects(
  ctx: Ctx,
  source: StorageObjectsInfo | null,
  target: StorageObjectsInfo | null,
): void {
  const category = "storage.objects";
  ctx.allowed.push({
    category,
    key: `source: ${source ? `${source.policies.length} policy(ies), RLS ${source.rls ? "on" : "off"}` : "no storage.objects"}`,
    reason:
      "information only: the source's storage is not migrated or compared",
  });
  ctx.allowed.push({
    category,
    key: "write policies narrower than the source's",
    reason:
      "intended (owner, 2026-12-04): the target's insert, update and delete on `events` need public.profiles role admin or staff, where Insforge's let any signed-in account write; the source's storage.objects is not compared, so this excuses nothing: every other policy, and any write without the role test, is still reported below",
  });
  if (!target) {
    ctx.differences.push({
      category,
      key: "storage.objects",
      severity: "critical",
      message:
        "the table does not exist on the target: it cannot be shown that the private buckets are closed",
    });
    return;
  }
  if (!target.rls) {
    ctx.differences.push({
      category,
      key: "storage.objects | row level security",
      severity: "critical",
      message:
        "RLS is OFF on storage.objects: every bucket would be readable and writable with the public key",
    });
  }
  const seen = new Set<string>();
  for (const p of target.policies) {
    seen.add(p.name);
    const want = EXPECTED_STORAGE_POLICIES[p.name];
    if (!want) {
      const former = FORMER_STORAGE_POLICIES.includes(p.name);
      ctx.differences.push({
        category,
        key: `policy ${p.name}`,
        severity: "critical",
        message: former
          ? "a former policy of storage-policies.sql, copied from Insforge: it lets ANY signed-in account write `events` (run storage-policies.sql, which drops it)"
          : "a policy on storage.objects that storage-policies.sql does not create (it may open the private buckets)",
        target: { roles: p.roles, command: p.command, using: p.using },
      });
      continue;
    }
    const bound = (e: string | null) => {
      if (e === null) return false;
      return (want.staffOnly ? STAFF_ONLY_EVENTS : EVENTS_ONLY).test(e.trim());
    };
    const clause = want.command === "INSERT" ? p.withCheck : p.using;
    const checkOk =
      want.command === "UPDATE"
        ? bound(p.using) && bound(p.withCheck)
        : bound(clause);
    if (
      p.command !== want.command ||
      p.roles !== want.roles ||
      p.permissive !== "PERMISSIVE" ||
      !checkOk
    ) {
      ctx.differences.push({
        category,
        key: `policy ${p.name}`,
        severity: "critical",
        message: want.staffOnly
          ? "differs from storage-policies.sql (command, roles, permissive, or not limited to bucket_id = 'events' AND the admin/staff role test)"
          : "differs from storage-policies.sql (command, roles, permissive, or not limited to bucket_id = 'events')",
        source: { ...want, bucket: "events" },
        target: {
          roles: p.roles,
          command: p.command,
          permissive: p.permissive,
          using: p.using,
          withCheck: p.withCheck,
        },
      });
    }
  }
  for (const name of Object.keys(EXPECTED_STORAGE_POLICIES)) {
    if (!seen.has(name)) {
      ctx.differences.push({
        category,
        key: `policy ${name}`,
        severity: "error",
        message:
          "missing on the target (run storage-policies.sql; a restore with --wipe drops the three writes with public.get_user_role)",
      });
    }
  }
}

/* ------------------------------------------------------- old host scan */

export interface HostHit {
  table: string;
  column: string;
  rows: number;
}

const HOST_PATTERN = /^[A-Za-z0-9.:/_-]+$/;

/**
 * Counts, for EVERY text, varchar, json, jsonb and text-array column of every
 * table of `public`, the rows whose value contains `host` (a host name or an
 * origin). Read only; the host travels as a query parameter. Run it on the
 * source to learn where the old address is stored, and on the target to prove
 * none is left.
 */
export async function scanHost(db: Db, host: string): Promise<HostHit[]> {
  if (!HOST_PATTERN.test(host)) {
    throw new Error(
      "--old-host must be a host name or an origin, nothing else",
    );
  }
  const columns = await db.query(`
    SELECT c.relname::text AS tbl, a.attname::text AS col
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND a.attnum > 0 AND NOT a.attisdropped
      AND a.atttypid IN ('text'::regtype, 'varchar'::regtype, 'bpchar'::regtype, 'json'::regtype,
                         'jsonb'::regtype, '_text'::regtype, '_varchar'::regtype)
    ORDER BY 1, 2`);
  const hits: HostHit[] = [];
  for (const col of columns) {
    const rows = Number(
      (
        await db.query(
          `SELECT count(*)::int AS n FROM public.${quoteIdent(String(col.tbl))} WHERE position($1 in ${quoteIdent(String(col.col))}::text) > 0`,
          [host],
        )
      )[0].n,
    );
    if (rows > 0)
      hits.push({ table: String(col.tbl), column: String(col.col), rows });
  }
  return hits;
}

/** The old host may be anywhere on the source; on the target it may be nowhere. */
export function hostScanDifferences(
  sourceHits: HostHit[],
  targetHits: HostHit[],
): { differences: Difference[]; info: string[] } {
  return {
    differences: targetHits.map((h) => ({
      category: "old host left on the target",
      key: `${h.table}.${h.column}`,
      severity: "error" as const,
      message: `${h.rows} row(s) still contain the old host: the address would break when the source is shut down`,
      target: h.rows,
    })),
    info: sourceHits.map(
      (h) =>
        `source: ${h.table}.${h.column} holds the old host in ${h.rows} row(s)`,
    ),
  };
}

export function formatReport(report: ParityReport, verbose = false): string {
  const lines: string[] = [];
  const byCat = new Map<string, Difference[]>();
  for (const d of report.differences) {
    byCat.set(d.category, [...(byCat.get(d.category) ?? []), d]);
  }
  for (const [cat, list] of byCat) {
    lines.push(`\n${cat.toUpperCase()} (${list.length})`);
    for (const d of list) {
      lines.push(`  [${d.severity}] ${d.key}: ${d.message}`);
      if (d.source !== undefined)
        lines.push(`      source: ${asJson(d.source)}`);
      if (d.target !== undefined)
        lines.push(`      target: ${asJson(d.target)}`);
    }
  }
  lines.push(
    report.ok
      ? "\nPARITY OK: no difference outside the allow-list."
      : `\nPARITY FAILED: ${report.differences.length} difference(s) (${report.differences.filter((d) => d.severity === "critical").length} critical).`,
  );
  if (verbose) {
    lines.push(`\nALLOWED (${report.allowed.length}):`);
    for (const a of report.allowed) {
      lines.push(`  ${a.category}: ${a.key} -- ${a.reason}`);
    }
  }
  return lines.join("\n");
}
