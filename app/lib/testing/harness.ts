/**
 * For tests only: nothing in the app imports this file.
 *
 * Stands in for the database (rows in memory, with the filters applied, so a
 * missing filter really lets a row through), the mailer and the Auth server,
 * so that the real action or route runs, `auth-guard` included. Everything is
 * put back by `restore()`: `mock.module` is process-wide.
 */
import { mock } from "bun:test";

export type Row = Record<string, unknown>;
type Kind = "select" | "insert" | "update" | "upsert" | "delete";
export type Write = {
  table: string;
  kind: Exclude<Kind, "select">;
  values: unknown;
  /** The rows the write touched. */
  rows: Row[];
};

export type Harness = Awaited<ReturnType<typeof installHarness>>;

const like = (value: string, pattern: string) =>
  new RegExp(
    `^${pattern.replace(
      /\\(.)|([%_])|([.*+?^${}()|[\]])/g,
      (_m, lit, wild, special) =>
        lit ? `\\${lit}` : wild ? (wild === "%" ? ".*" : ".") : `\\${special}`,
    )}$`,
    "i",
  ).test(value);

function memory() {
  const state = {
    tables: {} as Record<string, Row[]>,
    writes: [] as Write[],
    rpcs: [] as { name: string; args: unknown }[],
    /** A query this answers true for comes back as a database error. */
    fail: null as null | ((table: string, kind: Kind) => boolean),
    seq: 0,
  };

  function from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let kind: Kind = "select";
    let values: unknown = null;
    let one = false;
    let head = false;
    let limit: number | null = null;
    let returning = false;
    const sorts: { column: string; up: boolean }[] = [];

    function run() {
      if (state.fail?.(table, kind)) {
        return { data: null, error: { message: "boom" }, count: null };
      }
      const rows = (state.tables[table] ??= []);
      const hit = () => rows.filter((r) => filters.every((f) => f(r)));
      let out: Row[];
      if (kind === "insert" || kind === "upsert") {
        const incoming = (Array.isArray(values) ? values : [values]) as Row[];
        out = incoming.map((raw) => {
          const old =
            kind === "upsert"
              ? rows.find((r) => raw.id !== undefined && r.id === raw.id)
              : undefined;
          if (old) return Object.assign(old, raw);
          const row = {
            id: `new-${++state.seq}`,
            created_at: new Date().toISOString(),
            ...raw,
          };
          rows.push(row);
          return row;
        });
        state.writes.push({ table, kind, values, rows: out });
      } else if (kind === "update") {
        out = hit();
        for (const row of out) Object.assign(row, values as Row);
        state.writes.push({ table, kind, values, rows: out });
      } else if (kind === "delete") {
        out = hit();
        for (const row of out) rows.splice(rows.indexOf(row), 1);
        state.writes.push({ table, kind, values: null, rows: out });
      } else {
        out = hit();
      }
      const count = out.length;
      if (sorts.length > 0) {
        out = [...out].sort((a, b) => {
          for (const { column, up } of sorts) {
            const order = String(a[column] ?? "").localeCompare(
              String(b[column] ?? ""),
              "en",
              { numeric: true },
            );
            if (order !== 0) return up ? order : -order;
          }
          return 0;
        });
      }
      if (limit !== null) out = out.slice(0, limit);
      const copies = out.map((r) => ({ ...r }));
      const data = head
        ? null
        : kind !== "select" && !returning
          ? null
          : one
            ? (copies[0] ?? null)
            : copies;
      return { data, error: null, count };
    }

    const compare =
      (column: string, value: unknown, ok: (n: number) => boolean) =>
      (row: Row) => {
        const v = row[column];
        if (v === null || v === undefined) return false;
        return ok(
          String(v).localeCompare(String(value), "en", { numeric: true }),
        );
      };

    const builder = {
      select(_columns?: string, options?: { head?: boolean }) {
        returning = true;
        head = options?.head === true;
        return builder;
      },
      insert(v: unknown) {
        kind = "insert";
        values = v;
        return builder;
      },
      upsert(v: unknown) {
        kind = "upsert";
        values = v;
        return builder;
      },
      update(v: unknown) {
        kind = "update";
        values = v;
        return builder;
      },
      delete() {
        kind = "delete";
        return builder;
      },
      eq(c: string, v: unknown) {
        filters.push((r) => r[c] === v);
        return builder;
      },
      neq(c: string, v: unknown) {
        filters.push((r) => r[c] !== v);
        return builder;
      },
      in(c: string, v: unknown[]) {
        filters.push((r) => v.includes(r[c]));
        return builder;
      },
      is(c: string, v: unknown) {
        filters.push((r) => (r[c] ?? null) === v);
        return builder;
      },
      not(c: string, op: string, v: unknown) {
        if (op !== "is") throw new Error(`fake db: not.${op}`);
        filters.push((r) => (r[c] ?? null) !== v);
        return builder;
      },
      gt(c: string, v: unknown) {
        filters.push(compare(c, v, (n) => n > 0));
        return builder;
      },
      gte(c: string, v: unknown) {
        filters.push(compare(c, v, (n) => n >= 0));
        return builder;
      },
      lt(c: string, v: unknown) {
        filters.push(compare(c, v, (n) => n < 0));
        return builder;
      },
      lte(c: string, v: unknown) {
        filters.push(compare(c, v, (n) => n <= 0));
        return builder;
      },
      ilike(c: string, v: string) {
        filters.push((r) => like(String(r[c] ?? ""), v));
        return builder;
      },
      order(column: string, options?: { ascending?: boolean }) {
        sorts.push({ column, up: options?.ascending !== false });
        return builder;
      },
      limit(n: number) {
        limit = n;
        return builder;
      },
      single() {
        one = true;
        return builder;
      },
      maybeSingle() {
        one = true;
        return builder;
      },
      then(ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) {
        return Promise.resolve().then(run).then(ok, bad);
      },
    };
    return builder;
  }

  const database = {
    from,
    async rpc(name: string, args: unknown) {
      state.rpcs.push({ name, args });
      return { data: null, error: null };
    },
  };
  return { state, database };
}

export type Sent = { to: string; subject: string; html: string };

/**
 * `tag` makes this file's tokens its own: `auth-guard` remembers a token for
 * thirty seconds across the whole run.
 */
export async function installHarness(tag: string) {
  const { state, database } = memory();
  const sent: Sent[] = [];
  const real = {
    admin: { ...(await import("@/lib/insforge-admin")) },
    open: { ...(await import("@/lib/insforge-public")) },
    auth: { ...(await import("@/lib/auth-client")) },
    send: { ...(await import("@/emails/send")) },
  };
  const users = new Map<string, { id: string; email: string; role: string }>();

  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database }),
  }));
  mock.module("@/lib/insforge-public", () => ({
    ...real.open,
    insforgePublic: { database },
  }));
  mock.module("@/lib/auth-client", () => ({
    ...real.auth,
    createAuthClient: () => ({
      getUser: async (token: string) => {
        const user = users.get(token);
        return user
          ? { data: { user }, error: null }
          : { data: { user: null }, error: { status: 401, message: "bad" } };
      },
    }),
  }));
  mock.module("@/emails/send", () => ({
    ...real.send,
    getAdminEmail: async () => "office@example.test",
    officeAddress: async () => "office@example.test",
    sendEmail: async (mail: Sent) => {
      sent.push(mail);
      return { error: null, id: "re-1" };
    },
  }));

  return {
    state,
    database,
    sent,
    /** A token of a signed-in person with that role, and her profile's id. */
    as(role: "admin" | "staff" | "partner" | "contact" | "member") {
      const token = `${tag}-${role}`;
      const id = `${tag}-user-${role}`;
      users.set(token, { id, email: `${role}@example.test`, role });
      return { token, id };
    },
    /** Empties the tables and the records; the signed-in people keep their profiles. */
    reset(tables: Record<string, Row[]> = {}) {
      state.writes.length = 0;
      state.rpcs.length = 0;
      state.fail = null;
      sent.length = 0;
      const profiles = [...users.values()].map((u) => ({
        id: u.id,
        email: u.email,
        role: u.role,
      }));
      state.tables = {
        ...tables,
        profiles: [...profiles, ...(tables.profiles ?? [])],
      };
    },
    rows(table: string): Row[] {
      return state.tables[table] ?? [];
    },
    restore() {
      mock.module("@/lib/insforge-admin", () => real.admin);
      mock.module("@/lib/insforge-public", () => real.open);
      mock.module("@/lib/auth-client", () => real.auth);
      mock.module("@/emails/send", () => real.send);
    },
  };
}
