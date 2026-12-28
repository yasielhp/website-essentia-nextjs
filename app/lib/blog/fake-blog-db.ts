/**
 * An in-memory stand-in for the tables the blog's server module reads and
 * writes, for tests only: nothing in the app imports this file. It sits on
 * `chainDb` and answers the chains the module builds, the way PostgREST would,
 * and it KEEPS what is written, so a test looks at the table afterwards.
 *
 *   reads    select (every column comes back: the module's own projections
 *            are not simulated), eq, neq, in, order, limit, maybeSingle,
 *            single
 *   writes   insert, update, delete (each with `.select()` to read the rows
 *            back) and upsert on `app_settings.key`; `setHeader` is recorded
 *            per write (`headers`), as the history trigger would read it
 *   checks   the UNIQUE columns (`blog_posts.slug`, `blog_posts.request_id`,
 *            `blog_categories.slug`, `blog_authors.slug`,
 *            `blog_slug_redirects.old_slug`, `app_settings.key`)
 *            answer Postgres' `23505`; a post's `category_id` and `author_ref`
 *            must exist (`23503`); deleting a category sets its posts'
 *            `category_id` to NULL, as the live foreign key does.
 *
 * Anything else (`or`, `range`...) answers `fake: unsupported` so a chain the
 * fake does not understand fails a test instead of being answered with every
 * row. What it cannot show: the CHECKs, the trigger itself, PostgREST's
 * parsing. `blog-migration.test.ts` shows those on PGlite.
 */

import { chainDb, type Step } from "@/lib/campaigns/fake-db";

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
  "order",
  "limit",
  "maybeSingle",
  "single",
  "setHeader",
]);

export const kindOf = (chain: Pick<Step, "name">[]): Kind =>
  (["insert", "update", "upsert", "delete"] as const).find((verb) =>
    chain.some((step) => step.name === verb),
  ) ?? "select";

const UNIQUE: Record<string, string[]> = {
  blog_posts: ["slug", "request_id"],
  blog_categories: ["slug"],
  blog_authors: ["slug"],
  blog_slug_redirects: ["old_slug"],
  app_settings: ["key"],
};

let ids = 0;
const nextId = () => {
  ids += 1;
  return `f0000000-0000-4000-8000-${String(ids).padStart(12, "0")}`;
};

export type FakeBlogDb = ReturnType<typeof fakeBlogDb>;

export function fakeBlogDb(
  tables: Tables,
  hooks: {
    answer?: (
      table: string,
      kind: Kind,
      chain: Step[],
    ) => Answer | undefined | Promise<Answer | undefined>;
  } = {},
) {
  /** The headers each write carried, in order. */
  const headers: Array<{ table: string; kind: Kind; headers: Row }> = [];

  const respond = async (table: string, chain: Step[]): Promise<Answer> => {
    const kind = kindOf(chain);
    const custom = await hooks.answer?.(table, kind, chain);
    if (custom) return custom;
    const unsupported = chain.find((step) => !SUPPORTED.has(step.name));
    if (unsupported) {
      return {
        data: null,
        error: { message: `fake: unsupported ${unsupported.name}` },
      };
    }
    const rows = (tables[table] ??= []);
    const matches = (row: Row) =>
      chain.every((step) => {
        const [column, value] = step.args as [string, unknown];
        switch (step.name) {
          case "eq":
            return row[column] === value;
          case "neq":
            return row[column] !== value;
          case "in":
            return (value as unknown[]).includes(row[column]);
          default:
            return true;
        }
      });
    if (kind !== "select") {
      const sent: Row = {};
      for (const step of chain.filter((s) => s.name === "setHeader")) {
        sent[String(step.args[0])] = step.args[1];
      }
      headers.push({ table, kind, headers: sent });
    }

    const clash = (candidate: Row, except?: Row) =>
      (UNIQUE[table] ?? []).find(
        (column) =>
          candidate[column] !== undefined &&
          candidate[column] !== null &&
          rows.some(
            (row) => row !== except && row[column] === candidate[column],
          ),
      );
    const brokenForeignKey = (candidate: Row) => {
      if (table !== "blog_posts") return false;
      const category = candidate.category_id;
      const author = candidate.author_ref;
      return (
        (typeof category === "string" &&
          !(tables.blog_categories ?? []).some((c) => c.id === category)) ||
        (typeof author === "string" &&
          !(tables.blog_authors ?? []).some((a) => a.id === author))
      );
    };
    const unique = (column: string): Answer => ({
      data: null,
      error: { message: `duplicate key (${column})`, code: "23505" },
    });
    const foreign: Answer = {
      data: null,
      error: { message: "foreign key", code: "23503" },
    };

    let result: Row[];
    if (kind === "insert") {
      const given = chain.find((s) => s.name === "insert")!.args[0];
      const list = (Array.isArray(given) ? given : [given]) as Row[];
      const made: Row[] = [];
      for (const item of list) {
        const row: Row = { id: nextId(), ...item };
        const column = clash(row);
        if (column) return unique(column);
        if (brokenForeignKey(row)) return foreign;
        made.push(row);
      }
      rows.push(...made);
      result = made;
    } else if (kind === "upsert") {
      const step = chain.find((s) => s.name === "upsert")!;
      const row = step.args[0] as Row;
      const on = (step.args[1] as { onConflict?: string } | undefined)
        ?.onConflict;
      const existing = on ? rows.find((r) => r[on] === row[on]) : undefined;
      if (existing) Object.assign(existing, row);
      else rows.push({ ...row });
      result = [existing ?? row];
    } else if (kind === "update") {
      const patch = chain.find((s) => s.name === "update")!.args[0] as Row;
      const hit = rows.filter(matches);
      for (const row of hit) {
        const next = { ...row, ...patch };
        const column = clash(next, row);
        if (column) return unique(column);
        if (brokenForeignKey(next)) return foreign;
      }
      for (const row of hit) Object.assign(row, patch);
      result = hit;
    } else if (kind === "delete") {
      const hit = rows.filter(matches);
      tables[table] = rows.filter((row) => !hit.includes(row));
      if (table === "blog_categories") {
        for (const post of tables.blog_posts ?? []) {
          if (hit.some((c) => c.id === post.category_id)) {
            post.category_id = null;
          }
        }
      }
      result = hit;
    } else {
      result = rows.filter(matches);
      const order = chain.find((s) => s.name === "order");
      if (order) {
        const [column, options] = order.args as [
          string,
          { ascending?: boolean } | undefined,
        ];
        const up = options?.ascending !== false ? 1 : -1;
        result = [...result].sort((a, b) =>
          String(a[column]) < String(b[column])
            ? -up
            : String(a[column]) > String(b[column])
              ? up
              : 0,
        );
      }
      const limit = chain.find((s) => s.name === "limit")?.args[0];
      if (typeof limit === "number") result = result.slice(0, limit);
    }

    const copies = result.map((row) => ({ ...row }));
    if (chain.some((s) => s.name === "maybeSingle")) {
      return copies.length > 1
        ? { data: null, error: { message: "many rows", code: "PGRST116" } }
        : { data: copies[0] ?? null, error: null };
    }
    if (chain.some((s) => s.name === "single")) {
      return copies.length === 1
        ? { data: copies[0], error: null }
        : { data: null, error: { message: "not one row", code: "PGRST116" } };
    }
    return { data: copies, error: null };
  };

  const made = chainDb(respond);
  return { db: made.db, log: made.log, tables, headers };
}
