/**
 * The one database seam of the migration scripts.
 *
 * `Db` is what every script talks to. In production it is Bun's built-in
 * Postgres client (`Bun.SQL`, no dependency to install); in tests it is PGlite
 * (see test-helpers.ts). Nothing here knows about the project.
 *
 * Connection strings come from the environment, never from an argument (a
 * command line ends up in the shell history), and every message that could carry
 * one goes through `redactUrl`.
 */

export type Row = Record<string, unknown>;

export interface Db {
  query(text: string, params?: unknown[]): Promise<Row[]>;
  /** Runs `fn` in one transaction: it commits when `fn` returns and rolls back when it throws. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  /** Like `transaction`, but the transaction is READ ONLY: Postgres itself refuses any write. */
  readOnly<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** user:password@ becomes user:***@ ; anything that is not a URL is returned as "<unparseable url>". */
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.password) u.password = "***";
    return u.toString();
  } catch {
    return "<unparseable url>";
  }
}

/** Removes every occurrence of a connection string's password (and the string itself) from a message. */
export function scrubSecrets(message: string, secrets: string[]): string {
  let out = message;
  for (const s of secrets) {
    if (!s) continue;
    out = out.split(s).join("***");
    try {
      const pw = new URL(s).password;
      if (pw) out = out.split(pw).join("***");
    } catch {
      // not a URL: only the literal string was removed
    }
  }
  return out;
}

/** The only statements a read-only session is allowed to send (defence in depth; Postgres is the real lock). */
const READ_ONLY_ALLOWED =
  /^\s*(select|with|show|set\s+local\s+(search_path|time\s+zone|extra_float_digits)|set\s+transaction\s+read\s+only)\b/i;

export function assertReadOnlySql(text: string): void {
  if (!READ_ONLY_ALLOWED.test(text)) {
    throw new Error(
      `read-only session: refusing to send this statement: ${text.trim().slice(0, 80)}`,
    );
  }
}

/** Wraps a Db so that only reads can be sent through it (the wrapped one is still a read-only transaction). */
export function readOnlyGuard(db: Db): Db {
  const guard: Db = {
    query: (text, params) => {
      assertReadOnlySql(text);
      return db.query(text, params);
    },
    transaction: () => {
      throw new Error("read-only session: no nested transactions");
    },
    readOnly: () => {
      throw new Error("read-only session: no nested transactions");
    },
    close: () => db.close(),
  };
  return guard;
}

/**
 * What Bun.SQL returns for text with several statements and no parameters is one
 * result per statement; for one statement it is the rows. Both end as a plain
 * array of rows (the last statement's, like the PGlite adapter of the tests).
 */
export function rowsOf(result: unknown): Row[] {
  const list = Array.from(result as ArrayLike<unknown>);
  if (list.length > 0 && list.every((r) => Array.isArray(r))) {
    return Array.from(list[list.length - 1] as ArrayLike<Row>);
  }
  return list as Row[];
}

/** The part of Bun.SQL the scripts use (so a test can hand in a recording fake). */
export interface BunSqlLike {
  unsafe(text: string, params?: unknown[]): Promise<unknown>;
  begin<T>(fn: (tx: BunSqlLike) => Promise<T>): Promise<T>;
  begin<T>(options: string, fn: (tx: BunSqlLike) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Opens a Bun.SQL connection with ONE connection (so a transaction and its SET LOCALs share a session). */
export async function connectBun(
  url: string,
  makeSql?: (url: string) => BunSqlLike,
): Promise<Db> {
  const sql: BunSqlLike =
    makeSql?.(url) ??
    (() => {
      // loaded lazily so the unit tests never need the real client
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { SQL } = require("bun") as typeof import("bun");
      return new SQL({
        url,
        max: 1,
        connectionTimeout: 15,
      }) as unknown as BunSqlLike;
    })();
  const wrap = (runner: BunSqlLike, root: boolean): Db => ({
    async query(text, params) {
      return rowsOf(
        await (params && params.length > 0
          ? runner.unsafe(text, params)
          : runner.unsafe(text)),
      );
    },
    transaction: (fn) => {
      if (!root) throw new Error("nested transactions are not supported");
      return sql.begin((tx) => fn(wrap(tx, false)));
    },
    readOnly: (fn) => {
      if (!root) throw new Error("nested transactions are not supported");
      return sql.begin("read only", (tx) => fn(wrap(tx, false)));
    },
    close: () => sql.close(),
  });
  return wrap(sql, true);
}

/** Reads an environment variable the script needs, or exits with a message that names it (never its value). */
export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(
      `missing environment variable ${name} (see the script's header)`,
    );
    process.exit(2);
  }
  return v;
}
