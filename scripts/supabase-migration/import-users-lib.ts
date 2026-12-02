/**
 * The users' import logic, apart from the command line so tests can run it:
 * normalising the source's export, planning (who is created, who is skipped and
 * why), the GoTrue admin API client and the SQL fallback. Nothing here reads the
 * environment or opens a connection by itself.
 *
 * How a user is created, in order of preference (docs checked 2026-12-02 against
 * supabase/auth master, `internal/api/admin.go`): POST /auth/v1/admin/users with
 * `id`, `password_hash`, `email_confirm`, `user_metadata`. That endpoint accepts
 * a caller-chosen `id` and an already hashed password (bcrypt), so the user
 * keeps her id and her password. It cannot set `created_at` (the original date is
 * lost on this path), it refuses a user with neither email nor phone (so the one
 * anonymous user cannot go this way), and it lowercases the address. The
 * self-hosted GoTrue VERSION is unknown to this repo: the client checks, on the
 * first creation, that the answer carries the requested id and a confirmed
 * address, and stops with a pointer to `--mode sql` if not.
 *
 * The SQL fallback inserts into auth.users and auth.identities directly, keeping
 * `created_at`, and is the only way for an anonymous user. It writes the token
 * columns as '' (GoTrue fails to read a NULL there on older versions) and gives
 * every user with an email the identity row (provider email) GoTrue needs to
 * sign her in. Its column list is from GoTrue's schema as remembered; it cannot
 * be checked without a real GoTrue.
 */
import { type Db } from "./db";
import { assertSupabaseTarget } from "./restore-lib";

export interface SourceUser {
  id: string;
  email: string | null;
  passwordHash: string | null;
  emailVerified: boolean;
  metadata: Record<string, unknown>;
  createdAt: string | null;
  isAnonymous: boolean;
}

export interface UserRef {
  user_id: string;
  table: string;
  column: string;
  rows: number;
  fk: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BCRYPT = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

const FIRST = (o: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return null;
};

/** Reads the export in any of the shapes the CLI gives (array, {rows}, rows of {u: {...}}), tolerant of column names. */
export function normaliseUsers(raw: unknown): {
  users: SourceUser[];
  problems: string[];
} {
  const rows: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { rows?: unknown })?.rows)
      ? (raw as { rows: unknown[] }).rows
      : [];
  const users: SourceUser[] = [];
  const problems: string[] = [];
  if (rows.length === 0) problems.push("the users export has no rows");
  rows.forEach((row, i) => {
    let o = (row ?? {}) as Record<string, unknown>;
    for (const wrapper of ["u", "user", "to_jsonb"]) {
      const inner = o[wrapper];
      if (inner && typeof inner === "object")
        o = inner as Record<string, unknown>;
      else if (typeof inner === "string" && inner.startsWith("{")) {
        try {
          o = JSON.parse(inner) as Record<string, unknown>;
        } catch {
          // keep o
        }
      }
    }
    const id = String(o.id ?? "").toLowerCase();
    if (!UUID.test(id)) {
      problems.push(`row ${i + 1}: id is not a uuid`);
      return;
    }
    const email = FIRST(o, ["email"]);
    const hash = FIRST(o, [
      "encrypted_password",
      "password",
      "password_hash",
      "password_digest",
    ]);
    // Insforge keeps the display fields (name, avatar) in `profile` and anything else in
    // `metadata`; the app of `main` reads `profile.name`, the app of this branch reads
    // `user_metadata.name`. Taking only the first column that exists would drop the
    // other one (an empty `metadata` hides a full `profile`), so every column that
    // holds an object is merged, later ones winning on a clash.
    const metadata: Record<string, unknown> = {};
    for (const key of [
      "profile",
      "metadata",
      "raw_user_meta_data",
      "user_metadata",
    ]) {
      let meta: unknown = o[key];
      if (typeof meta === "string") {
        try {
          meta = JSON.parse(meta);
        } catch {
          meta = null; // not JSON: dropped
        }
      }
      if (meta && typeof meta === "object" && !Array.isArray(meta)) {
        Object.assign(metadata, meta as Record<string, unknown>);
      }
    }
    const verified =
      FIRST(o, ["email_verified"]) ??
      FIRST(o, ["email_confirmed_at", "confirmed_at"]);
    const anon = FIRST(o, ["is_anonymous", "anonymous"]);
    users.push({
      id,
      email:
        typeof email === "string" && email.trim() !== "" ? email.trim() : null,
      passwordHash: typeof hash === "string" && hash !== "" ? hash : null,
      emailVerified:
        verified === true ||
        (typeof verified === "string" && verified !== "false"),
      metadata,
      createdAt: typeof o.created_at === "string" ? o.created_at : null,
      isAnonymous: anon === true || anon === "true",
    });
  });
  return { users, problems };
}

export interface PlanEntry {
  user: SourceUser;
  /** Where in the data this user is referenced (rows > 0). */
  refs: UserRef[];
  /** "api" can create it through the admin endpoint; "sql" only through the fallback. */
  via: "api" | "sql";
}
export interface Plan {
  create: PlanEntry[];
  skipped: { user: SourceUser; reason: string }[];
  warnings: string[];
  /** Anything here makes --apply refuse: fix the export, or decide by hand. */
  problems: string[];
}

export function planImport(users: SourceUser[], refs: UserRef[]): Plan {
  const refsBy = new Map<string, UserRef[]>();
  for (const r of refs) {
    if (r.rows <= 0) continue;
    refsBy.set(r.user_id.toLowerCase(), [
      ...(refsBy.get(r.user_id.toLowerCase()) ?? []),
      r,
    ]);
  }
  const plan: Plan = { create: [], skipped: [], warnings: [], problems: [] };
  const seenEmail = new Map<string, string>();
  const seenId = new Set<string>();
  for (const user of users) {
    if (seenId.has(user.id)) {
      plan.problems.push(`${user.id}: appears twice in the export`);
      continue;
    }
    seenId.add(user.id);
    const userRefs = refsBy.get(user.id) ?? [];
    const anonymous = user.isAnonymous || (!user.email && !user.passwordHash);
    if (anonymous) {
      if (userRefs.length === 0) {
        plan.skipped.push({
          user,
          reason:
            "anonymous user referenced by no row: skipped (the owner decides)",
        });
      } else {
        plan.create.push({ user, refs: userRefs, via: "sql" });
        plan.warnings.push(
          `${user.id}: anonymous user referenced by ${userRefs.map((r) => `${r.table}.${r.column} (${r.rows})`).join(", ")}; it can only be imported with --mode sql`,
        );
      }
      continue;
    }
    if (!user.email) {
      plan.problems.push(`${user.id}: not anonymous but has no email`);
      continue;
    }
    const lower = user.email.toLowerCase();
    if (lower !== user.email) {
      plan.warnings.push(
        `${user.id}: the address has uppercase letters and GoTrue lowercases it (verifiedEmail comparisons must lowercase too)`,
      );
    }
    const clash = seenEmail.get(lower);
    if (clash) {
      plan.problems.push(
        `${user.id}: the address collides with ${clash} once lowercased`,
      );
      continue;
    }
    seenEmail.set(lower, user.id);
    if (!user.passwordHash) {
      plan.warnings.push(
        `${user.id}: no password hash; created without a usable password`,
      );
    } else if (!BCRYPT.test(user.passwordHash)) {
      plan.problems.push(`${user.id}: the password hash is not a bcrypt hash`);
      continue;
    }
    if (!user.emailVerified) {
      plan.warnings.push(
        `${user.id}: address not verified on the source; imported as confirmed (decision of the plan)`,
      );
    }
    plan.create.push({ user, refs: userRefs, via: "api" });
  }
  return plan;
}

/* ------------------------------------------------------------- admin API */

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ status: number; ok: boolean; text(): Promise<string> }>;

export class IdIgnoredError extends Error {
  constructor(detail: string) {
    super(
      `GoTrue did not keep the requested id (${detail}). This version ignores 'id' or 'password_hash' on the admin endpoint: stop, nothing else was created, and use --mode sql`,
    );
    this.name = "IdIgnoredError";
  }
}

export interface ApiResult {
  created: string[];
  existing: string[];
  failed: { id: string; status: number; detail: string }[];
}

export function adminUserBody(user: SourceUser): Record<string, unknown> {
  const body: Record<string, unknown> = {
    id: user.id,
    email: user.email,
    email_confirm: true,
    user_metadata: user.metadata,
  };
  if (user.passwordHash) body.password_hash = user.passwordHash;
  return body;
}

const parseJson = (text: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** Creates the "api" entries through the admin endpoint. Stops at the first answer that breaks the id guarantee. */
export async function importViaApi(
  fetchImpl: FetchLike,
  baseUrl: string,
  serviceKey: string,
  entries: PlanEntry[],
  log: (line: string) => void = () => {},
): Promise<ApiResult> {
  const base = baseUrl.replace(/\/+$/, "");
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };
  const result: ApiResult = { created: [], existing: [], failed: [] };
  let checkedFirst = false;
  for (const { user } of entries.filter((e) => e.via === "api")) {
    const got = await fetchImpl(`${base}/auth/v1/admin/users/${user.id}`, {
      headers,
    });
    if (got.status === 200) {
      const existing = parseJson(await got.text());
      if (
        String(existing.email ?? "").toLowerCase() !==
        (user.email ?? "").toLowerCase()
      ) {
        result.failed.push({
          id: user.id,
          status: 200,
          detail: "a user with this id exists with another address",
        });
      } else {
        result.existing.push(user.id);
      }
      continue;
    }
    const res = await fetchImpl(`${base}/auth/v1/admin/users`, {
      method: "POST",
      headers,
      body: JSON.stringify(adminUserBody(user)),
    });
    const text = await res.text();
    if (!res.ok) {
      result.failed.push({
        id: user.id,
        status: res.status,
        detail: text.slice(0, 200),
      });
      log(`FAILED ${user.id}: HTTP ${res.status}`);
      continue;
    }
    const answer = parseJson(text);
    if (String(answer.id ?? "").toLowerCase() !== user.id) {
      throw new IdIgnoredError(
        `asked for ${user.id}, got ${String(answer.id)}`,
      );
    }
    if (!checkedFirst) {
      checkedFirst = true;
      if (!answer.email_confirmed_at && !answer.confirmed_at) {
        throw new IdIgnoredError("the first user came back unconfirmed");
      }
    }
    result.created.push(user.id);
    log(`created ${user.id}`);
  }
  return result;
}

/* ----------------------------------------------------------- SQL fallback */

export function sqlLiteral(value: string | null): string {
  if (value === null) return "NULL";
  if (value.includes("\0")) throw new Error("NUL byte in a value");
  return `'${value.replace(/'/g, "''")}'`;
}

const jsonLiteral = (v: unknown) => `${sqlLiteral(JSON.stringify(v))}::jsonb`;

const validTimestamp = (s: string | null) =>
  s !== null && !Number.isNaN(Date.parse(s)) ? s : null;

/** The statements that create one user (and her email identity) in GoTrue's tables; safe to run twice. */
export function userSql(user: SourceUser): string[] {
  const id = sqlLiteral(user.id);
  const created = validTimestamp(user.createdAt);
  const createdSql = created ? `${sqlLiteral(created)}::timestamptz` : "now()";
  const email = user.email ? sqlLiteral(user.email.toLowerCase()) : "NULL";
  const confirmed = user.email ? `${createdSql}` : "NULL";
  const appMeta =
    user.isAnonymous || !user.email
      ? {}
      : { provider: "email", providers: ["email"] };
  const cols = [
    "instance_id",
    "id",
    "aud",
    "role",
    "email",
    "encrypted_password",
    "email_confirmed_at",
    "raw_app_meta_data",
    "raw_user_meta_data",
    "created_at",
    "updated_at",
    "confirmation_token",
    "recovery_token",
    "email_change_token_new",
    "email_change",
  ];
  const vals = [
    "'00000000-0000-0000-0000-000000000000'",
    id,
    "'authenticated'",
    "'authenticated'",
    email,
    user.passwordHash ? sqlLiteral(user.passwordHash) : "''",
    confirmed,
    jsonLiteral(appMeta),
    jsonLiteral(user.metadata),
    createdSql,
    createdSql,
    "''",
    "''",
    "''",
    "''",
  ];
  if (user.isAnonymous || !user.email) {
    cols.push("is_anonymous");
    vals.push("true");
  }
  const statements = [
    `INSERT INTO auth.users (${cols.join(", ")}) SELECT ${vals.join(", ")} WHERE NOT EXISTS (SELECT 1 FROM auth.users WHERE id = ${id});`,
  ];
  if (user.email) {
    const identityData = {
      sub: user.id,
      email: user.email.toLowerCase(),
      email_verified: true,
      phone_verified: false,
    };
    statements.push(
      `INSERT INTO auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at) ` +
        `SELECT gen_random_uuid(), ${id}, ${id}, 'email', ${jsonLiteral(identityData)}, NULL, ${createdSql}, ${createdSql} ` +
        `WHERE NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = ${id} AND provider = 'email');`,
    );
  }
  return statements;
}

export function sqlScript(entries: PlanEntry[]): string {
  return [
    "-- generated by import-users.ts --mode sql; contains password hashes: delete it after use",
    "BEGIN;",
    ...entries.flatMap((e) => userSql(e.user)),
    "COMMIT;",
    "",
  ].join("\n");
}

export async function applySql(db: Db, entries: PlanEntry[]): Promise<number> {
  return db.transaction(async (tx) => {
    // The same identity guard as every .sql file of this folder, before the first write.
    await assertSupabaseTarget(tx);
    let n = 0;
    for (const e of entries) {
      for (const statement of userSql(e.user)) {
        await tx.query(statement);
        n++;
      }
    }
    return n;
  });
}

/* ------------------------------------------------------------- references */

const UUID_COLUMNS_SQL = `
SELECT c.relname::text AS tbl, a.attname::text AS col,
       EXISTS (SELECT 1 FROM pg_constraint k
               WHERE k.conrelid = c.oid AND k.contype = 'f'
                 AND k.confrelid = 'auth.users'::regclass AND a.attnum = ANY (k.conkey)) AS fk
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND a.attnum > 0
  AND NOT a.attisdropped AND a.atttypid = 'uuid'::regtype
ORDER BY 1, 2`;

const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;

/**
 * Which rows of `public` point at which auth user: every uuid column whose value
 * is the id of a user (foreign keys and plain columns like created_by alike,
 * marked by `fk`). Run it on the SOURCE inside a read-only transaction.
 */
export async function collectUserRefs(db: Db): Promise<UserRef[]> {
  const refs: UserRef[] = [];
  for (const col of await db.query(UUID_COLUMNS_SQL)) {
    const table = String(col.tbl);
    const column = String(col.col);
    const rows = await db.query(
      `SELECT ${quote(column)}::text AS user_id, count(*)::int AS n FROM public.${quote(table)} ` +
        `WHERE ${quote(column)} IN (SELECT id FROM auth.users) GROUP BY 1 ORDER BY 1`,
    );
    for (const r of rows) {
      refs.push({
        user_id: String(r.user_id).toLowerCase(),
        table,
        column,
        rows: Number(r.n),
        fk: Boolean(col.fk),
      });
    }
  }
  return refs;
}

export function formatPlan(plan: Plan): string {
  const lines = [
    `to create through the admin API: ${plan.create.filter((e) => e.via === "api").length}`,
    `to create only through --mode sql: ${plan.create.filter((e) => e.via === "sql").length}`,
    `skipped: ${plan.skipped.length}`,
  ];
  for (const e of plan.create) {
    lines.push(
      `  ${e.via.padEnd(3)} ${e.user.id}  ${e.user.email ?? "(no email)"}  referenced by: ${
        e.refs.length === 0
          ? "nothing"
          : e.refs
              .map(
                (r) =>
                  `${r.table}.${r.column}${r.fk ? "" : " (no fk)"} x${r.rows}`,
              )
              .join(", ")
      }`,
    );
  }
  for (const s of plan.skipped) lines.push(`  skip ${s.user.id}: ${s.reason}`);
  for (const w of plan.warnings) lines.push(`  warning: ${w}`);
  for (const p of plan.problems) lines.push(`  PROBLEM: ${p}`);
  return lines.join("\n");
}
