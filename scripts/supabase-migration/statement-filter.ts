/**
 * The restore's statement filter: PURE (text in, text out; no database, no file).
 *
 * Input: a plain-text `pg_dump` of schema `public` made with `--inserts` (or
 * `--rows-per-insert`), see restore.ts for the exact command. Output: the
 * statements that may run on the Supabase target, the ones that were dropped
 * (each with the reason) and warnings for what a person should look at.
 *
 * It splits the dump with a real tokenizer, not on lines or on ";": string
 * literals (standard and E'' with backslashes), quoted identifiers, dollar-quoted
 * function bodies, `--` and nested block comments are all skipped over, so a ";"
 * or the word project_admin inside a function body or a data value never cuts or
 * drops anything. It REFUSES a dump it cannot trust instead of guessing:
 *   - a `COPY ... FROM stdin` block (its data lines are not SQL): re-dump with
 *     --inserts;
 *   - a dump that ends in the middle of a statement (a truncated file);
 *   - an unterminated string, identifier, comment or dollar quote.
 *
 * What is dropped, and why (every rule is tested):
 *   - psql meta-commands (`\restrict`, `\unrestrict`, `\connect`): not SQL.
 *   - ALTER DEFAULT PRIVILEGES, whatever role it names: a dumped default would
 *     reopen what prepare-target.sql closed.
 *   - ALTER ... OWNER TO: the objects belong to the role that runs the restore.
 *   - CREATE / COMMENT / ALTER EXTENSION: prepare-target.sql owns the extensions.
 *   - CREATE SCHEMA public, ALTER/COMMENT ON SCHEMA public, GRANT/REVOKE on
 *     schema public: the target's schema and its ACL stay as Supabase made them.
 *   - SET transaction_timeout: pg_dump 17 writes it, a PG15 target rejects it.
 *   - ALTER TABLE ... ALTER COLUMN ... SET (pg_attver = N): a PostgreSQL 15.20
 *     source writes that per-column option into pg_attribute.attoptions of EVERY
 *     column it creates, pg_dump 17 prints it, and a 17.6 target refuses the
 *     whole restore with `unrecognized parameter "pg_attver"` (seen on a real
 *     dump, 2026-12-02). The option is dropped; any other option of the same
 *     statement (n_distinct) is kept.
 *   - GRANT / REVOKE whose only grantee (or grantor) is project_admin, and
 *     SET ROLE / SESSION AUTHORIZATION project_admin.
 *   - the three functions that write Insforge's own auth tables
 *     (admin_set_user_password, admin_update_user_email, admin_verify_email):
 *     their CREATE, ALTER, COMMENT, GRANT and REVOKE.
 * A statement that names project_admin in any other way (a policy, a function
 * body) is KEPT and reported as a warning: the role does not exist on the
 * target, so Postgres will refuse it loudly, which is what we want.
 *
 * One more warning, for a hazard the dump cannot show: Insforge keeps pgcrypto
 * (and btree_gist) in schema `public`, Supabase keeps them in `extensions`. A
 * kept function, default or index that calls a pgcrypto or uuid-ossp function
 * (`digest`, `crypt`, `gen_salt`, `hmac`, `gen_random_bytes`, `uuid_generate_v4`...)
 * unqualified, or as `public.digest`, finds it on the source and not on the
 * target: a default or an index expression stops the restore (`function
 * public.digest(...) does not exist`), a function BODY fails only when it runs
 * (seen on a real Supabase: `function digest(text, unknown) does not exist`
 * under `search_path = public`). The warning names it before anything runs.
 */

export const SOURCE_ADMIN_ROLE = "project_admin";

/** The functions of pgcrypto and uuid-ossp (gen_random_uuid is core since PostgreSQL 13 and is not one of them). */
export const EXTENSION_FUNCTIONS = [
  "armor",
  "dearmor",
  "crypt",
  "gen_salt",
  "digest",
  "hmac",
  "encrypt",
  "decrypt",
  "encrypt_iv",
  "decrypt_iv",
  "gen_random_bytes",
  "pgp_armor_headers",
  "pgp_key_id",
  "pgp_pub_decrypt",
  "pgp_pub_decrypt_bytea",
  "pgp_pub_encrypt",
  "pgp_pub_encrypt_bytea",
  "pgp_sym_decrypt",
  "pgp_sym_decrypt_bytea",
  "pgp_sym_encrypt",
  "pgp_sym_encrypt_bytea",
  "uuid_generate_v1",
  "uuid_generate_v1mc",
  "uuid_generate_v3",
  "uuid_generate_v4",
  "uuid_generate_v5",
  "uuid_nil",
  "uuid_ns_dns",
  "uuid_ns_url",
  "uuid_ns_oid",
  "uuid_ns_x500",
] as const;

/** A call to one of them that is unqualified or says `public.`: the two spellings that stop working on the target. */
const EXTENSION_CALL = new RegExp(
  `(?<![A-Za-z0-9_$."])(?:public\\.)?(${EXTENSION_FUNCTIONS.join("|")})\\s*\\(`,
  "i",
);

/** The extension function a statement calls the way the source allows and the target does not, or null. */
export function extensionCallOf(text: string): string | null {
  return EXTENSION_CALL.exec(text)?.[1].toLowerCase() ?? null;
}

/** Functions that write Insforge's own auth tables; the web uses the Auth admin API instead. */
export const DROPPED_FUNCTIONS = [
  "admin_set_user_password",
  "admin_update_user_email",
  "admin_verify_email",
] as const;

export class DumpFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DumpFormatError";
  }
}

export interface DroppedStatement {
  text: string;
  reason: string;
}

export interface FilterResult {
  /** Statements to run on the target, in dump order, each ending in ";". */
  kept: string[];
  dropped: DroppedStatement[];
  /** psql meta-command lines found (and skipped) outside any statement. */
  metaLines: string[];
  /** Kept statements that a person should look at. */
  warnings: string[];
}

const IDENT_CHAR = /[A-Za-z0-9_$\u0080-￿]/;
const DOLLAR_TAG = /\$([A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/y;

/** Splits a dump into statements. Throws DumpFormatError on anything it cannot read. */
export function splitStatements(dump: string): {
  statements: string[];
  metaLines: string[];
} {
  const statements: string[] = [];
  const metaLines: string[] = [];
  const n = dump.length;
  let i = 0;
  let start = -1; // index where the current statement began, -1 between statements

  const fail = (what: string, at: number): never => {
    const line = dump.slice(0, at).split("\n").length;
    throw new DumpFormatError(`${what} (line ${line})`);
  };

  while (i < n) {
    const c = dump[i];
    const next = dump[i + 1];

    // Line comment.
    if (c === "-" && next === "-") {
      const end = dump.indexOf("\n", i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    // Block comment (they nest in PostgreSQL).
    if (c === "/" && next === "*") {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (dump[j] === "/" && dump[j + 1] === "*") {
          depth++;
          j += 2;
        } else if (dump[j] === "*" && dump[j + 1] === "/") {
          depth--;
          j += 2;
        } else j++;
      }
      if (depth > 0) fail("unterminated block comment", i);
      i = j;
      continue;
    }

    if (start === -1) {
      if (/\s/.test(c)) {
        i++;
        continue;
      }
      // psql meta-command: a backslash first on a line, outside a statement.
      if (c === "\\") {
        const end = dump.indexOf("\n", i);
        const line = dump.slice(i, end === -1 ? n : end).trim();
        if (line === "\\.") fail("stray end-of-data marker \\.", i);
        metaLines.push(line);
        i = end === -1 ? n : end + 1;
        continue;
      }
      start = i;
    }

    // Single-quoted string; E'..' honours backslash escapes.
    if (c === "'") {
      const prev = dump[i - 1];
      const before = dump[i - 2];
      const escaped =
        (prev === "E" || prev === "e") && !(before && IDENT_CHAR.test(before));
      let j = i + 1;
      for (;;) {
        if (j >= n) fail("unterminated string literal", i);
        if (escaped && dump[j] === "\\") {
          j += 2;
          continue;
        }
        if (dump[j] === "'") {
          if (dump[j + 1] === "'") {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      i = j + 1;
      continue;
    }
    // Quoted identifier.
    if (c === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= n) fail("unterminated quoted identifier", i);
        if (dump[j] === '"') {
          if (dump[j + 1] === '"') {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      i = j + 1;
      continue;
    }
    // Dollar-quoted body ($$...$$ or $tag$...$tag$); `$1` is not one.
    if (c === "$" && !(i > 0 && IDENT_CHAR.test(dump[i - 1]))) {
      DOLLAR_TAG.lastIndex = i;
      const m = DOLLAR_TAG.exec(dump);
      if (m) {
        const close = dump.indexOf(m[0], i + m[0].length);
        if (close === -1) fail(`unterminated dollar quote ${m[0]}`, i);
        i = close + m[0].length;
        continue;
      }
    }

    if (c === ";") {
      const text = dump.slice(start, i + 1);
      if (/^COPY\b[\s\S]*\bFROM\s+stdin\b/i.test(text)) {
        throw new DumpFormatError(
          "the dump uses COPY ... FROM stdin, whose data lines are not SQL: dump again with --inserts (or --rows-per-insert=N)",
        );
      }
      statements.push(text);
      start = -1;
    }
    i++;
  }

  if (start !== -1) {
    throw new DumpFormatError(
      "the dump ends in the middle of a statement (truncated file?)",
    );
  }
  return { statements, metaLines };
}

/** The statement's first 400 characters, whitespace collapsed (for matching its head). */
function head(text: string): string {
  return text.slice(0, 400).replace(/\s+/g, " ").trim();
}

const roleWord = (role: string) =>
  new RegExp(`(^|[^A-Za-z0-9_])"?${role}"?(?![A-Za-z0-9_])`, "i");

const nameOf = (raw: string) => raw.replace(/^"|"$/g, "");

/** The unqualified function names a function-targeting statement names, or null if it targets none. */
function functionNamesOf(text: string): string[] | null {
  const h = head(text);
  const direct =
    /^(?:CREATE(?: OR REPLACE)? FUNCTION|ALTER FUNCTION|COMMENT ON FUNCTION|DROP FUNCTION(?: IF EXISTS)?)\s+((?:"?[A-Za-z0-9_]+"?\.)?"?[A-Za-z0-9_]+"?)\s*\(/i.exec(
      h,
    );
  if (direct) return [nameOf(direct[1].split(".").pop() as string)];
  const acl =
    /^(?:GRANT|REVOKE)\b.*?\bON FUNCTION\s+(.+?)\s+(?:TO|FROM)\b/i.exec(h);
  if (acl) {
    const names: string[] = [];
    const re = /((?:"?[A-Za-z0-9_]+"?\.)?"?([A-Za-z0-9_]+)"?)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(acl[1]))) names.push(m[2]);
    return names;
  }
  return null;
}

/** The grantee/grantor names of a GRANT or REVOKE, lower-cased, or null if it is neither. */
export function aclRolesOf(text: string): {
  grantees: string[];
  grantedBy: string | null;
} | null {
  const h = head(text);
  if (!/^(GRANT|REVOKE)\b/i.test(h)) return null;
  const isGrant = /^GRANT\b/i.test(h);
  // The ON clause's object list never contains the words TO / FROM at depth 0
  // except as the keyword, so the last such keyword starts the grantee list.
  const keyword = isGrant ? /\sTO\s/gi : /\sFROM\s/gi;
  let at = -1;
  let m: RegExpExecArray | null;
  while ((m = keyword.exec(h))) at = m.index + m[0].length;
  if (at === -1) return { grantees: [], grantedBy: null };
  let tail = h.slice(at);
  let grantedBy: string | null = null;
  const gb = /\sGRANTED BY\s+("?[A-Za-z0-9_]+"?)/i.exec(tail);
  if (gb) {
    grantedBy = nameOf(gb[1]).toLowerCase();
    tail = tail.slice(0, gb.index);
  }
  tail = tail
    .replace(/\s+WITH (GRANT|ADMIN|INHERIT|SET)\b.*$/i, "")
    .replace(/\s+(CASCADE|RESTRICT)\s*;?$/i, "")
    .replace(/;$/, "");
  const grantees = tail
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) =>
      nameOf(s)
        .replace(/^GROUP\s+/i, "")
        .toLowerCase(),
    );
  return { grantees, grantedBy };
}

/** Per-column options a SOURCE server writes for its own use; no other server accepts them. */
export const SERVER_PRIVATE_COLUMN_OPTIONS = ["pg_attver"] as const;

const COLUMN_OPTIONS_STATEMENT =
  /^(ALTER\s+(?:TABLE|FOREIGN\s+TABLE)\s+(?:ONLY\s+)?(?:"(?:[^"]|"")+"|[^\s"(;]+)(?:\.(?:"(?:[^"]|"")+"|[^\s"(;]+))?\s+ALTER\s+COLUMN\s+(?:"(?:[^"]|"")+"|[^\s"(;]+)\s+SET\s*)\(([^()]*)\)\s*;\s*$/i;

/**
 * `ALTER TABLE ... ALTER COLUMN c SET (a=1, pg_attver=5);` without the options
 * only the source understands. Returns null when the statement is not of that
 * shape or names none of them (it is then judged like any other); `statement`
 * is null when nothing is left to set.
 */
export function withoutServerColumnOptions(
  text: string,
): { statement: string | null; removed: string[] } | null {
  const m = COLUMN_OPTIONS_STATEMENT.exec(text.trim());
  if (!m) return null;
  const options = m[2]
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  const name = (o: string) => o.split("=")[0].trim().toLowerCase();
  const removed = options.filter((o) =>
    (SERVER_PRIVATE_COLUMN_OPTIONS as readonly string[]).includes(name(o)),
  );
  if (removed.length === 0) return null;
  const left = options.filter((o) => !removed.includes(o));
  return {
    statement: left.length === 0 ? null : `${m[1]}(${left.join(", ")});`,
    removed,
  };
}

export function filterDump(dump: string): FilterResult {
  const { statements, metaLines } = splitStatements(dump);
  const kept: string[] = [];
  const dropped: DroppedStatement[] = [];
  const warnings: string[] = [];
  const admin = SOURCE_ADMIN_ROLE;

  const drop = (text: string, reason: string) => dropped.push({ text, reason });

  for (let text of statements) {
    const columnOptions = withoutServerColumnOptions(text);
    if (columnOptions) {
      if (columnOptions.statement === null) {
        drop(
          text,
          `${columnOptions.removed.map((o) => o.split("=")[0].trim()).join(", ")} is a per-column option the source server writes for itself; the target refuses it`,
        );
        continue;
      }
      // other options (n_distinct) stay: the rewritten statement goes on through the rules below
      text = columnOptions.statement;
    }
    const h = head(text);

    if (/^SET\s+(SESSION\s+)?transaction_timeout\b/i.test(h)) {
      drop(text, "SET transaction_timeout exists only from PostgreSQL 17");
      continue;
    }
    if (/^ALTER DEFAULT PRIVILEGES\b/i.test(h)) {
      drop(
        text,
        "default privileges are decided by prepare-target.sql, never by the dump",
      );
      continue;
    }
    if (/^(CREATE|COMMENT ON|ALTER) EXTENSION\b/i.test(h)) {
      drop(text, "extensions are created by prepare-target.sql");
      continue;
    }
    if (
      /^(CREATE SCHEMA(?: IF NOT EXISTS)?|ALTER SCHEMA|COMMENT ON SCHEMA)\s+"?public"?(?![A-Za-z0-9_])/i.test(
        h,
      ) ||
      /^(GRANT|REVOKE)\b.*?\bON SCHEMA\s+"?public"?(?![A-Za-z0-9_])/i.test(h)
    ) {
      drop(text, "schema public and its ACL stay as the target made them");
      continue;
    }
    if (/^ALTER\b[^;]*?\bOWNER TO\b/i.test(h)) {
      drop(
        text,
        "ownership: every object belongs to the role that runs the restore",
      );
      continue;
    }
    if (
      /^SET\s+(SESSION\s+AUTHORIZATION|ROLE)\b/i.test(h) &&
      roleWord(admin).test(h)
    ) {
      drop(text, `${admin} does not exist on the target`);
      continue;
    }

    const fnNames = functionNamesOf(text);
    if (fnNames) {
      const hits = fnNames.filter((f) =>
        (DROPPED_FUNCTIONS as readonly string[]).includes(f),
      );
      if (hits.length === fnNames.length && hits.length > 0) {
        drop(
          text,
          `${hits.join(", ")} writes Insforge's own auth tables; the web uses the Auth admin API`,
        );
        continue;
      }
      if (hits.length > 0) {
        throw new DumpFormatError(
          `a statement names a dropped function together with kept ones, split it by hand: ${h.slice(0, 160)}`,
        );
      }
    }

    const acl = aclRolesOf(text);
    if (acl) {
      if (acl.grantedBy === admin) {
        throw new DumpFormatError(
          `a GRANT/REVOKE is GRANTED BY ${admin}; pg_dump does not write that, decide by hand: ${h.slice(0, 160)}`,
        );
      }
      if (acl.grantees.includes(admin)) {
        if (acl.grantees.length === 1) {
          drop(text, `${admin} does not exist on the target (owner grants)`);
          continue;
        }
        throw new DumpFormatError(
          `a GRANT/REVOKE mixes ${admin} with other roles, split it by hand: ${h.slice(0, 160)}`,
        );
      }
    }

    if (!/^INSERT\b/i.test(h)) {
      const call = extensionCallOf(text);
      if (call) {
        warnings.push(
          `kept, but it calls ${call}() unqualified or as public.${call}(): pgcrypto and uuid-ossp live in schema extensions on the target, so a function body fails when it runs and a default or index expression fails the restore. Call extensions.${call}() or add a shim in public: ${h.slice(0, 120)}`,
        );
      }
    }
    if (!/^INSERT\b/i.test(h) && roleWord(admin).test(text)) {
      warnings.push(
        `kept, but it names ${admin} (the role does not exist on the target): ${h.slice(0, 160)}`,
      );
    }
    kept.push(text);
  }
  return { kept, dropped, metaLines, warnings };
}

/** Every role a kept GRANT/REVOKE names, lower-cased, without PUBLIC: the roles the target must have. */
export function rolesNamedByAcl(kept: string[]): string[] {
  const roles = new Set<string>();
  for (const text of kept) {
    const acl = aclRolesOf(text);
    if (!acl) continue;
    for (const r of [
      ...acl.grantees,
      ...(acl.grantedBy ? [acl.grantedBy] : []),
    ]) {
      if (r !== "public") roles.add(r);
    }
  }
  return [...roles].sort();
}

/** Counts of dropped statements by reason, for the summary. */
export function summariseDropped(
  dropped: DroppedStatement[],
): { reason: string; count: number }[] {
  const by = new Map<string, number>();
  for (const d of dropped) by.set(d.reason, (by.get(d.reason) ?? 0) + 1);
  return [...by].map(([reason, count]) => ({ reason, count }));
}
