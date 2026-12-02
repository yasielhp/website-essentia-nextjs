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
 * WHAT IS CHECKED BEFORE ANYTHING IS SENT. GoTrue answers a taken id, a hash that
 * is not bcrypt and a malformed one with a bare 500 and no code, which says
 * nothing about the user or the field. So `validateUsers` (offline: the plan
 * runs it too, and `importViaApi` and `applySql` run it again before their first
 * call) refuses, naming the FIELD: an id that is not a uuid or that appears
 * twice; an address that is missing (unless the user is the anonymous one),
 * is not an address, or collides with another once lowercased; a hash that is not
 * a bcrypt hash (60 characters: `$2a$`, `$2b$` or `$2y$`, a two-digit cost from
 * 04 to 31 and 53 characters of the bcrypt alphabet). And, at --apply only,
 * `findTargetConflicts` compares the users to what the target already holds: an
 * id that is there with another address is reported as the field `id`, an address
 * that is there under another id as the field `email`; the same id with the same
 * address is a user already imported (a repeat run) and is skipped. Nothing prints a hash
 * or an address in full (`maskEmail` keeps the first character of the local part
 * and the domain), GoTrue's answers go through `redact`.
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

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;

/**
 * An address with its local part hidden: `a***@example.test`. A local part of
 * one character or less shows nothing of it, and anything that is not
 * `local@domain` is `***`: this is for reports, which must never carry one in
 * full.
 */
export function maskEmail(address: string | null | undefined): string {
  if (typeof address !== "string" || address === "") return "(no address)";
  const at = address.lastIndexOf("@");
  if (at <= 0) return "***";
  const local = Array.from(address.slice(0, at));
  return `${local.length > 1 ? local[0] : ""}***@${address.slice(at + 1)}`;
}

const HASH_IN_TEXT = /\$2[a-z]?\$\d{1,2}\$[./A-Za-z0-9]{10,}/g;
const EMAIL_IN_TEXT = /[^\s"'<>,;()@]+@[^\s"'<>,;()@]+/g;

/** A server's words with every hash and address in them hidden (GoTrue may echo what it was sent). */
export function redact(text: string): string {
  return text
    .replace(HASH_IN_TEXT, "<hash>")
    .replace(EMAIL_IN_TEXT, (found) => maskEmail(found));
}

/** What is wrong with a password hash, in words that never contain it; null when it is a bcrypt hash. */
export function bcryptProblem(hash: string): string | null {
  if (BCRYPT.test(hash)) {
    const cost = Number(hash.slice(4, 6));
    return cost >= 4 && cost <= 31
      ? null
      : `a bcrypt cost of ${hash.slice(4, 6)} (it must be from 04 to 31)`;
  }
  return `not a bcrypt hash (it must be 60 characters: $2a$, $2b$ or $2y$, a two-digit cost and 53 characters of the bcrypt alphabet; this one has ${hash.length})`;
}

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

export interface UserProblem {
  /** The user's id as the export gave it (a uuid; never a secret). */
  id: string;
  field: "id" | "email" | "password_hash";
  message: string;
}

/** `<id>: <field>: <message>`: what the plan and the failures print. */
export const problemLine = (p: UserProblem): string =>
  `${p.id}: ${p.field}: ${p.message}`;

/**
 * The checks that need no network and no database, run on the users' own data
 * before anything is sent: see "WHAT IS CHECKED BEFORE ANYTHING IS SENT" at the
 * top. A user may have several problems; the anonymous user (flagged, or with
 * neither an address nor a password) needs no address. Never prints a hash or an
 * address in full.
 */
export function validateUsers(users: SourceUser[]): UserProblem[] {
  const out: UserProblem[] = [];
  const seenId = new Set<string>();
  const seenEmail = new Map<string, string>();
  for (const user of users) {
    const id = user.id.toLowerCase();
    if (!UUID.test(id)) {
      out.push({ id: user.id, field: "id", message: "is not a uuid" });
    }
    if (seenId.has(id)) {
      out.push({
        id: user.id,
        field: "id",
        message: "appears twice in the export",
      });
      continue;
    }
    seenId.add(id);
    const anonymous = user.isAnonymous || (!user.email && !user.passwordHash);
    if (user.passwordHash !== null) {
      const problem = bcryptProblem(user.passwordHash);
      if (problem) {
        out.push({
          id: user.id,
          field: "password_hash",
          message: `is ${problem}`,
        });
      }
    }
    if (!user.email) {
      if (!anonymous) {
        out.push({
          id: user.id,
          field: "email",
          message: "is missing and the user is not anonymous",
        });
      }
      continue;
    }
    if (!EMAIL_SHAPE.test(user.email)) {
      out.push({
        id: user.id,
        field: "email",
        message: `${maskEmail(user.email)} is not an address (one @ and no spaces)`,
      });
      continue;
    }
    const lower = user.email.toLowerCase();
    const clash = seenEmail.get(lower);
    if (clash) {
      out.push({
        id: user.id,
        field: "email",
        message: `${maskEmail(user.email)} collides with ${clash} once lowercased`,
      });
      continue;
    }
    seenEmail.set(lower, user.id);
  }
  return out;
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
  const invalid = validateUsers(users);
  plan.problems.push(...invalid.map(problemLine));
  // A user with a problem is not planned (and a repeated id puts both aside).
  const withProblems = new Set(invalid.map((p) => p.id.toLowerCase()));
  for (const user of users) {
    if (withProblems.has(user.id.toLowerCase())) continue;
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
    const email = user.email as string;
    if (email.toLowerCase() !== email) {
      plan.warnings.push(
        `${user.id}: the address has uppercase letters and GoTrue lowercases it (verifiedEmail comparisons must lowercase too)`,
      );
    }
    if (!user.passwordHash) {
      plan.warnings.push(
        `${user.id}: no password hash; created without a usable password`,
      );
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

/** Thrown, before the first call or write, when the users to write are not valid. */
export class InvalidUsersError extends Error {
  constructor(readonly problems: UserProblem[]) {
    super(
      `${problems.length} problem(s) in the users, nothing was sent:\n${problems.map((p) => `  ${problemLine(p)}`).join("\n")}`,
    );
    this.name = "InvalidUsersError";
  }
}

/** Thrown, before any user is written, when the target already holds an id or an address of ours under another one. */
export class TargetConflictError extends Error {
  constructor(readonly problems: UserProblem[]) {
    super(
      `${problems.length} conflict(s) with what the target already holds, nothing was written:\n${problems.map((p) => `  ${problemLine(p)}`).join("\n")}`,
    );
    this.name = "TargetConflictError";
  }
}

/** What the target holds of one account: enough to compare, nothing more. */
export interface TargetUser {
  id: string;
  email: string | null;
}

export interface TargetCheck {
  /** Ours that are already there with the same id and the same address (a repeat run): skipped. */
  existing: string[];
  problems: UserProblem[];
}

/**
 * Compares the users about to be written with the accounts the target holds
 * (apply only: the plan stays offline). The same id with the same address, once
 * lowercased, is the user already imported and is not a problem; an id that is
 * there with another address is a problem of the field `id`, an address that is
 * there under another id one of the field `email`. Both can hold at once.
 */
export function findTargetConflicts(
  entries: PlanEntry[],
  target: TargetUser[],
): TargetCheck {
  const byId = new Map(target.map((t) => [t.id.toLowerCase(), t]));
  const byEmail = new Map<string, TargetUser>();
  for (const t of target) {
    if (t.email) byEmail.set(t.email.toLowerCase(), t);
  }
  const check: TargetCheck = { existing: [], problems: [] };
  for (const { user } of entries) {
    const mine = user.email ? user.email.toLowerCase() : null;
    const there = byId.get(user.id.toLowerCase());
    if (there) {
      if ((there.email?.toLowerCase() ?? null) === mine) {
        check.existing.push(user.id);
      } else {
        check.problems.push({
          id: user.id,
          field: "id",
          message: `is already taken in the target by an account with another address (${maskEmail(there.email)}; ours is ${maskEmail(user.email)})`,
        });
      }
    }
    const owner = mine ? byEmail.get(mine) : undefined;
    if (owner && owner.id.toLowerCase() !== user.id.toLowerCase()) {
      check.problems.push({
        id: user.id,
        field: "email",
        message: `${maskEmail(user.email)} already belongs in the target to the account ${owner.id}`,
      });
    }
  }
  return check;
}

/**
 * Every account of the target, through the admin API (a page of 200 at a time).
 * The answer's words are never put in the error: a status only.
 */
export async function listTargetUsersViaApi(
  fetchImpl: FetchLike,
  baseUrl: string,
  serviceKey: string,
): Promise<TargetUser[]> {
  const base = baseUrl.replace(/\/+$/, "");
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const perPage = 200;
  const out: TargetUser[] = [];
  for (let page = 1; page <= 500; page++) {
    const res = await fetchImpl(
      `${base}/auth/v1/admin/users?page=${page}&per_page=${perPage}`,
      { headers },
    );
    if (res.status !== 200) {
      throw new Error(
        `the target's accounts could not be listed (HTTP ${res.status}): nothing was written`,
      );
    }
    const users = parseJson(await res.text()).users;
    if (!Array.isArray(users)) {
      throw new Error(
        "the target's account list is not in the shape the admin API gives: nothing was written",
      );
    }
    for (const u of users as Record<string, unknown>[]) {
      out.push({
        id: String(u.id ?? ""),
        email: typeof u.email === "string" && u.email !== "" ? u.email : null,
      });
    }
    if (users.length < perPage) return out;
  }
  throw new Error("the target has more than 100000 accounts: not a rehearsal");
}

/** The accounts of `auth.users` that share an id or an address with one of ours (for the SQL path). */
export async function listTargetUsersViaSql(
  db: Db,
  entries: PlanEntry[],
): Promise<TargetUser[]> {
  const ids = entries.map((e) => sqlLiteral(e.user.id.toLowerCase()));
  const emails = entries
    .map((e) => e.user.email)
    .filter((e): e is string => Boolean(e))
    .map((e) => sqlLiteral(e.toLowerCase()));
  if (ids.length === 0) return [];
  const where = [
    `id IN (${ids.map((i) => `${i}::uuid`).join(", ")})`,
    ...(emails.length > 0 ? [`lower(email) IN (${emails.join(", ")})`] : []),
  ].join(" OR ");
  const rows = await db.query(
    `SELECT id::text AS id, email::text AS email FROM auth.users WHERE ${where}`,
  );
  return rows.map((r) => ({
    id: String(r.id),
    email: typeof r.email === "string" && r.email !== "" ? r.email : null,
  }));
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

/**
 * What GoTrue's refusal says, in words that carry no hash and no address. A 5xx
 * with no `error_code` is what it answers for a taken id, a hash it cannot read
 * and some malformed fields alike: the checks done before the call found none of
 * them, so the answer points at GoTrue's own log.
 */
export function describeFailure(status: number, text: string): string {
  const body = parseJson(text);
  const said = redact(text).slice(0, 200);
  if (
    status >= 500 &&
    body.error_code === undefined &&
    body.code === undefined
  ) {
    return `${said || "(empty body)"} (a bare ${status} with no code: the id, the hash and the address were checked before the call, so read GoTrue's own log)`;
  }
  return said;
}

/** Creates the "api" entries through the admin endpoint. Stops at the first answer that breaks the id guarantee. */
export async function importViaApi(
  fetchImpl: FetchLike,
  baseUrl: string,
  serviceKey: string,
  entries: PlanEntry[],
  log: (line: string) => void = () => {},
): Promise<ApiResult> {
  // Before the first call, whatever the caller checked: a bare 500 from GoTrue
  // is what a bad hash or a taken id looks like, and it names nothing.
  const invalid = validateUsers(
    entries.filter((e) => e.via === "api").map((e) => e.user),
  );
  if (invalid.length > 0) throw new InvalidUsersError(invalid);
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
        detail: describeFailure(res.status, text),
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
  const invalid = validateUsers(entries.map((e) => e.user));
  if (invalid.length > 0) throw new InvalidUsersError(invalid);
  return db.transaction(async (tx) => {
    // The same identity guard as every .sql file of this folder, before the first write.
    await assertSupabaseTarget(tx);
    // What the target already holds (a repeat run is fine; another account's id or address is not).
    const conflicts = findTargetConflicts(
      entries,
      await listTargetUsersViaSql(tx, entries),
    );
    if (conflicts.problems.length > 0) {
      throw new TargetConflictError(conflicts.problems);
    }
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
      `  ${e.via.padEnd(3)} ${e.user.id}  ${e.user.email ? maskEmail(e.user.email) : "(no email)"}  referenced by: ${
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
