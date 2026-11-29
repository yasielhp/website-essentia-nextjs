/**
 * An in-memory stand-in for the tables the administrator's coupon code reads
 * AND writes, for tests only: nothing in the app imports this file. It sits on
 * `chainDb` and answers the query chains the code builds from a few arrays,
 * the way PostgREST would, and it KEEPS what is written, so a test can look at
 * the table afterwards instead of at the shape of the call.
 *
 * It is a different file from `fake-coupon-db.ts` (the judge's read-only
 * stand-in) so that file is not touched while its own task is reviewed. This
 * one is written to the same rules: it knows exactly what the coupon modules
 * use and answers an error (`fake: unsupported ...`) to anything else, so a
 * query built from a step it does not understand fails a test instead of being
 * quietly answered with every row.
 *
 *   reads    select (columns are PROJECTED, so code that reads a column it did
 *            not ask for sees `undefined`; the one embed, `bookings(...)`
 *            with the booking's columns asked for),
 *            eq, neq, in, is, order (with `ascending`), range, limit,
 *            maybeSingle, single
 *   writes   insert, update and delete (each with `.select()` to read the
 *            rows back), and upsert (`onConflict` a column of the table; the row
 *            that has it is replaced, else one is added); `coupons.code`,
 *            `coupon_redemptions.booking_id` and `app_settings.key` are UNIQUE
 *            and a second insert answers Postgres' own `23505`
 *
 * What it cannot show, because the tests never touch the live database: the
 * real column types, the CHECK constraints refusing a row, the exact text of
 * the SDK's errors and PostgREST's own parsing of the filters. The migration
 * was applied there on 2026-11-28 and read back (`bookings.coupon_id`, the
 * constraints by name, the foreign keys, the embed through the foreign key
 * resolving, a `reserve_coupon` answering a bare `"not_found"`:
 * `docs/plans/2026-11-28-coupons-apply.md`, sections C and D), but nothing
 * there has been written by a test.
 */

import { chainDb, type Query, type Step } from "@/lib/campaigns/fake-db";

export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;
export type Kind = "select" | "insert" | "update" | "upsert" | "delete";
export type Answer = {
  data: unknown;
  error: { message: string; code?: string } | null;
};

const SUPPORTED = new Set([
  "select",
  "insert",
  "update",
  "upsert",
  "delete",
  "eq",
  "neq",
  "in",
  "is",
  "order",
  "range",
  "limit",
  "maybeSingle",
  "single",
]);

/** What the chain does to the table: the verb that is not a plain read. */
export const kindOf = (chain: Pick<Step, "name">[]): Kind =>
  (["insert", "update", "upsert", "delete"] as const).find((verb) =>
    chain.some((step) => step.name === verb),
  ) ?? "select";

/** The columns of the table that are UNIQUE (besides the id). */
const UNIQUE: Record<string, { column: string; constraint: string }> = {
  coupons: { column: "code", constraint: "coupons_code_key" },
  coupon_redemptions: {
    column: "booking_id",
    constraint: "coupon_redemptions_booking_id_key",
  },
  // The settings are keyed by their name: no id of their own.
  app_settings: { column: "key", constraint: "app_settings_pkey" },
  // `promo_windows` has no unique column but its id; its exclusion
  // constraint (two windows that are on never overlap) is NOT simulated: a
  // test that needs the database's refusal answers it through `answer`.
};

/** Tables whose rows have no `id` or `created_at` to make up on an insert. */
const NO_GENERATED_COLUMNS = new Set(["app_settings"]);

/** Splits `a, b(c, d), e` at the commas outside parentheses. */
function selectItems(text: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) {
      items.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) items.push(current.trim());
  return items;
}

const compare = (a: unknown, b: unknown): number => {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = String(a ?? "");
  const y = String(b ?? "");
  return x < y ? -1 : x > y ? 1 : 0;
};

export function fakeAdminDb(
  tables: Tables,
  options: {
    /**
     * Answers a call instead of the table (an error, a hang, a throw); return
     * `undefined` to let the table answer it.
     */
    answer?: (
      table: string,
      kind: Kind,
      chain: Step[],
    ) => Answer | undefined | Promise<Answer | undefined>;
  } = {},
): { db: ReturnType<typeof chainDb>["db"]; log: Query[]; tables: Tables } {
  let serial = 0;
  const generated = (table: string): Row =>
    NO_GENERATED_COLUMNS.has(table)
      ? {}
      : {
          id: `00000000-0000-4000-8000-${String(++serial).padStart(12, "0")}`,
          created_at: new Date().toISOString(),
        };

  const built = chainDb(async (table, chain: Step[]) => {
    const kind = kindOf(chain);
    const custom = await options.answer?.(table, kind, chain);
    if (custom) return custom;

    const unsupported = chain.find((step) => !SUPPORTED.has(step.name));
    if (unsupported) {
      return {
        data: null,
        error: { message: `fake: unsupported ${unsupported.name}` },
      };
    }

    const rows = (tables[table] ??= []);
    const matching = () =>
      rows.filter((row) =>
        chain.every((step) => {
          const [column, value] = step.args as [string, unknown];
          switch (step.name) {
            case "eq":
              return row[column] === value;
            case "neq":
              return row[column] !== value;
            case "in":
              return (value as unknown[]).includes(row[column]);
            case "is":
              return (row[column] ?? null) === value;
            default:
              return true;
          }
        }),
      );

    let touched: Row[];
    if (kind === "insert") {
      const given = chain.find((step) => step.name === "insert")!.args[0];
      const unique = UNIQUE[table];
      touched = [];
      for (const item of Array.isArray(given) ? given : [given]) {
        const row: Row = {
          ...generated(table),
          ...(item as Row),
        };
        if (
          unique &&
          rows.some((r) => r[unique.column] === row[unique.column])
        ) {
          return {
            data: null,
            error: {
              code: "23505",
              message: `duplicate key value violates unique constraint "${unique.constraint}"`,
            },
          };
        }
        rows.push(row);
        touched.push(row);
      }
    } else if (kind === "update") {
      const patch = chain.find((step) => step.name === "update")!
        .args[0] as Row;
      touched = matching();
      const unique = UNIQUE[table];
      if (unique && unique.column in patch) {
        const clash = rows.some(
          (r) =>
            !touched.includes(r) && r[unique.column] === patch[unique.column],
        );
        if (clash) {
          return {
            data: null,
            error: {
              code: "23505",
              message: `duplicate key value violates unique constraint "${unique.constraint}"`,
            },
          };
        }
      }
      for (const row of touched) Object.assign(row, patch);
    } else if (kind === "delete") {
      touched = matching();
      tables[table] = rows.filter((row) => !touched.includes(row));
    } else if (kind === "upsert") {
      const step = chain.find((s) => s.name === "upsert")!;
      const given = step.args[0];
      const conflict =
        (step.args[1] as { onConflict?: string } | undefined)?.onConflict ??
        UNIQUE[table]?.column;
      if (!conflict) {
        return {
          data: null,
          error: { message: "fake: upsert needs an onConflict column" },
        };
      }
      touched = [];
      for (const item of Array.isArray(given) ? given : [given]) {
        const incoming = item as Row;
        const existing = rows.find((r) => r[conflict] === incoming[conflict]);
        if (existing) {
          Object.assign(existing, incoming);
          touched.push(existing);
        } else {
          const row: Row = { ...generated(table), ...incoming };
          rows.push(row);
          touched.push(row);
        }
      }
    } else {
      touched = matching();
    }

    // Every `order` of the chain, the first the most significant.
    const orders = chain.filter((step) => step.name === "order");
    touched = [...touched].sort((a, b) => {
      for (const step of orders) {
        const column = String(step.args[0]);
        const ascending =
          (step.args[1] as { ascending?: boolean } | undefined)?.ascending !==
          false;
        const order = compare(a[column], b[column]);
        if (order !== 0) return ascending ? order : -order;
      }
      return 0;
    });
    const limit = chain.find((step) => step.name === "limit")?.args[0];
    if (typeof limit === "number") touched = touched.slice(0, limit);

    // A write with no `.select()` answers no rows, as PostgREST does; with
    // one (a delete included) it answers the rows it touched.
    if (!chain.some((step) => step.name === "select")) {
      return { data: null, error: null };
    }

    // The columns asked for, and only those.
    const asked = String(
      chain.find((step) => step.name === "select")?.args[0] ?? "*",
    );
    const items = asked.trim() === "*" ? null : selectItems(asked);
    const project = (row: Row): Row => {
      if (items === null) return { ...row };
      const out: Row = {};
      for (const item of items) {
        const embed = /^(\w+)\((.*)\)$/.exec(item);
        if (!embed) {
          out[item] = row[item];
        } else if (embed[1] === "bookings") {
          // `bookings(status)`, `bookings(status, payment_status, ...)`: the
          // booking a redemption points at, with the columns asked for.
          const booking = (tables.bookings ?? []).find(
            (b) => b.id === row.booking_id,
          );
          out.bookings = booking
            ? Object.fromEntries(
                selectItems(embed[2]!).map((column) => [
                  column,
                  booking[column],
                ]),
              )
            : null;
        } else {
          throw new Error(`fake: unsupported embed ${item}`);
        }
      }
      return out;
    };

    const projected = touched.map(project);
    if (chain.some((s) => s.name === "maybeSingle")) {
      return { data: projected[0] ?? null, error: null };
    }
    if (chain.some((s) => s.name === "single")) {
      return projected[0]
        ? { data: projected[0], error: null }
        : {
            data: null,
            error: { code: "PGRST116", message: "fake: no rows for single" },
          };
    }
    return { data: projected, error: null };
  });
  return { ...built, tables };
}
