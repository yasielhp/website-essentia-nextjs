/**
 * An in-memory `gift_cards` for tests: it RUNS the filters and the patches the
 * code sends (`eq`, `is`, `in`, `lte`, `lt`, `gte`, `gt`, `order`, `limit`, `update`, `insert`,
 * `select`, `maybeSingle`, `single`), so a conditional update really only takes
 * the rows the condition matches. For tests only: nothing in the app imports
 * this file.
 *
 * Models the table's UNIQUE `id`, `code` and `redsys_order` (`23505`) and
 * records every call, in order,
 * so a test can say that a stamp was written BEFORE an email left.
 */

import type { getAdminClient } from "@/lib/insforge-admin";

export type GiftDb = ReturnType<typeof getAdminClient>["database"];
export type Row = Record<string, unknown>;

export type Call = {
  kind: "select" | "update" | "insert";
  filters: string[];
  patch?: Row;
};

export type Hooks = {
  /** An error to answer an update with, given its patch; null lets it run. */
  updateError?: (patch: Row) => unknown | null;
  /** Everything fails with this, as a database that is down. */
  failAll?: unknown;
  /** Throws instead of answering. */
  throwAll?: boolean;
  /**
   * Runs just before an update is matched against the rows, with its patch:
   * what somebody else did between the code's read and its write (a card the
   * team cancels while the cron is about to stamp it).
   */
  beforeUpdate?: (patch: Row, rows: Row[]) => void;
  /** An error to answer a read of this table with (the others still work). */
  failReadOf?: { table: string; error: unknown };
  /** Runs just before an insert is matched against the rows. */
  beforeInsert?: (inserted: Row[], rows: Row[]) => void;
  /** An insert that lands and is never answered, as a lost connection. */
  hangInsert?: boolean;
};

/**
 * `others.bookings`: the rows of the `bookings` table a card's booking is read
 * from (READ ONLY: an insert or an update of it throws). `others.changes`: the
 * card's changes of treatment, read only too. Any other table is refused.
 */
export function giftsDb(
  initial: Row[],
  hooks: Hooks = {},
  others: { bookings?: Row[]; changes?: Row[] } = {},
) {
  const rows: Row[] = initial.map((row) => ({ ...row }));
  const bookings: Row[] = (others.bookings ?? []).map((row) => ({ ...row }));
  const calls: Call[] = [];

  function from(table: string) {
    if (table === "gift_card_changes") {
      // Read only, and in the order it was handed in.
      const read = {
        select: () => read,
        in: () => read,
        order: async () => ({ data: others.changes ?? [], error: null }),
      };
      return read;
    }
    if (table !== "gift_cards" && table !== "bookings") {
      throw new Error(`unexpected table ${table}`);
    }
    const store = table === "bookings" ? bookings : rows;
    let kind: Call["kind"] = "select";
    let patch: Row | undefined;
    let inserted: Row[] | undefined;
    let wantRows = false;
    let single: "maybe" | "one" | null = null;
    let max = Infinity;
    let sortBy: string | null = null;
    let descending = false;
    const tests: ((row: Row) => boolean)[] = [];
    const filters: string[] = [];

    const builder: unknown = new Proxy(function () {}, {
      get(_target, prop) {
        if (prop === "then") {
          return (
            resolve: (value: unknown) => void,
            reject: (reason: unknown) => void,
          ) => {
            try {
              if (kind === "insert" && hooks.hangInsert) {
                run();
                return;
              }
              resolve(run());
            } catch (error) {
              reject(error);
            }
          };
        }
        return (...args: unknown[]) => {
          switch (String(prop)) {
            case "select":
              wantRows = true;
              break;
            case "update":
              if (table === "bookings")
                throw new Error("bookings is read only");
              kind = "update";
              patch = args[0] as Row;
              wantRows = false;
              break;
            case "insert":
              if (table === "bookings")
                throw new Error("bookings is read only");
              kind = "insert";
              inserted = args[0] as Row[];
              wantRows = false;
              break;
            case "eq":
              filters.push(`eq(${String(args[0])},${JSON.stringify(args[1])})`);
              tests.push((row) => row[String(args[0])] === args[1]);
              break;
            case "is":
              filters.push(`is(${String(args[0])},${JSON.stringify(args[1])})`);
              tests.push(
                (row) => (row[String(args[0])] ?? null) === (args[1] ?? null),
              );
              break;
            case "in":
              filters.push(`in(${String(args[0])},${JSON.stringify(args[1])})`);
              tests.push((row) =>
                (args[1] as unknown[]).includes(row[String(args[0])]),
              );
              break;
            case "lte":
            case "lt":
            case "gte":
            case "gt": {
              const op = String(prop);
              filters.push(
                `${op}(${String(args[0])},${JSON.stringify(args[1])})`,
              );
              tests.push((row) => {
                const value = row[String(args[0])];
                if (value == null) return false;
                const a = String(value);
                const b = String(args[1]);
                return op === "lte"
                  ? a <= b
                  : op === "lt"
                    ? a < b
                    : op === "gte"
                      ? a >= b
                      : a > b;
              });
              break;
            }
            case "order":
              sortBy = String(args[0]);
              descending =
                (args[1] as { ascending?: boolean } | undefined)?.ascending ===
                false;
              break;
            case "limit":
              max = Number(args[0]);
              break;
            case "maybeSingle":
              single = "maybe";
              break;
            case "single":
              single = "one";
              break;
            default:
              throw new Error(`unexpected method ${String(prop)}`);
          }
          return builder;
        };
      },
    });

    function run(): unknown {
      calls.push({ kind, filters: [...filters], ...(patch ? { patch } : {}) });
      if (hooks.throwAll) throw new Error("the database is down");
      if (hooks.failAll) return { data: null, error: hooks.failAll };
      if (kind === "select" && hooks.failReadOf?.table === table) {
        return { data: null, error: hooks.failReadOf.error };
      }

      if (kind === "insert") {
        hooks.beforeInsert?.(inserted ?? [], rows);
        const clash = (inserted ?? []).some((row) =>
          ["id", "code", "redsys_order"].some(
            (key) =>
              row[key] != null && rows.some((old) => old[key] === row[key]),
          ),
        );
        if (clash) {
          return {
            data: null,
            error: { code: "23505", message: "duplicate key value" },
          };
        }
        const made = (inserted ?? []).map((row, index) => ({
          id: `card-${rows.length + index + 1}`,
          status: "pending",
          ...row,
        }));
        rows.push(...made);
        return single
          ? { data: { id: made[0]!.id }, error: null }
          : { data: made, error: null };
      }

      if (kind === "update" && table === "gift_cards") {
        hooks.beforeUpdate?.(patch!, rows);
      }
      let matched = store.filter((row) => tests.every((test) => test(row)));
      if (sortBy) {
        const key = sortBy;
        matched = [...matched].sort(
          (a, b) =>
            String(a[key] ?? "").localeCompare(String(b[key] ?? "")) *
            (descending ? -1 : 1),
        );
      }
      matched = matched.slice(0, max);

      if (kind === "update") {
        const error = hooks.updateError?.(patch!) ?? null;
        if (error) return { data: null, error };
        if (
          patch &&
          "code" in patch &&
          patch.code != null &&
          rows.some((row) => row.code === patch!.code)
        ) {
          return {
            data: null,
            error: { code: "23505", message: "duplicate key value" },
          };
        }
        for (const row of matched) Object.assign(row, patch);
        return {
          data: wantRows ? matched.map((row) => ({ id: row.id })) : null,
          error: null,
        };
      }

      if (single === "maybe") return { data: matched[0] ?? null, error: null };
      if (single === "one") {
        return matched[0]
          ? { data: matched[0], error: null }
          : { data: null, error: { code: "PGRST116" } };
      }
      return { data: matched, error: null };
    }

    return builder;
  }

  return {
    db: { from } as unknown as GiftDb,
    rows,
    bookings,
    calls,
  };
}

/** A paid gift as the cron and the webhook read it; override what a test needs. */
export function paidGift(over: Row = {}): Row {
  return {
    id: "g-1",
    code: "ESS-ABCDEFGH",
    status: "paid",
    treatment_name: "Espira",
    treatment_minutes: 30,
    price_cents: 7000,
    sender_name: "Ana Remitente",
    sender_email: "ana@example.test",
    recipient_name: "Lucía Destinataria",
    recipient_email: "lucia@example.test",
    message: "Para ti, con cariño",
    deliver_on: null,
    locale: "es",
    redsys_order: "12345678G001",
    amount_paid_cents: 7000,
    paid_at: "2026-12-07T10:00:00.000Z",
    expires_at: "2027-12-07",
    receipt_claimed_at: null,
    delivery_claimed_at: null,
    delivered_at: null,
    ...over,
  };
}
