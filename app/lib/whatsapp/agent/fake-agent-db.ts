/**
 * An in-memory stand-in for the agent's tables (and the few others the
 * agent reads), for tests only: nothing in the app imports this file. It sits
 * on `chainDb`, answers the query chains the agent's modules build the way
 * PostgREST would, and KEEPS what is written, so a test can look at the
 * tables afterwards instead of at the shape of a call.
 *
 * It is written to the same rules as the coupons' one
 * (`app/lib/coupons/fake-coupon-admin-db.ts`): it knows exactly what the
 * agent's modules use and answers an error (`fake: unsupported ...`) to
 * anything else, so a query built from a step it does not understand fails a
 * test instead of being quietly answered with every row. In particular it
 * does NOT support `delete`: nothing of the agent deletes a row, and a call
 * that does is an error here as well as in `agent-writes.test.ts`.
 *
 * What it imitates of the database, from
 * `insforge/migrations/20261207_whatsapp_agent.sql`:
 *  - the UNIQUE keys (`23505`) and the CHECKs (`23514`) of the three tables,
 *    so code that would be refused by the real database is refused here too;
 *  - the instants: `timestamptz` columns come back as Postgres sends them
 *    (`2026-12-07T10:00:00.123+00:00`, not `Z`), and a filter on one compares
 *    instants, not text, as the database does. An `updated_at` guard works
 *    only because the code writes it with `toISOString` and hands back what it
 *    read;
 *  - `numeric` as a number, an unknown-row `.single()` as `PGRST116`, a write
 *    with no `.select()` answering no rows.
 *
 * What it cannot show, because no test touches a real database: the real
 * driver's text for an error, a CHECK it does not know about, or the query
 * planner. The migration itself is run on PGlite by `agent-migration.test.ts`.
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
  "gte",
  "gt",
  "lt",
  "lte",
  "order",
  "range",
  "limit",
  "maybeSingle",
  "single",
]);

export const kindOf = (chain: Pick<Step, "name">[]): Kind =>
  (["insert", "update", "upsert", "delete"] as const).find((verb) =>
    chain.some((step) => step.name === verb),
  ) ?? "select";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const blank = (value: unknown) =>
  typeof value !== "string" || !/[^\s]/.test(value);
const chars = (value: unknown) =>
  typeof value === "string" ? Array.from(value).length : 0;
const isObject = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The UNIQUE keys, besides the id. */
const UNIQUE: Record<string, { columns: string[]; constraint: string }[]> = {
  whatsapp_agent_prompts: [
    {
      columns: ["version"],
      constraint: "whatsapp_agent_prompts_version_key",
    },
  ],
  whatsapp_agent_feedback: [
    {
      columns: ["session_id", "message_index", "created_by"],
      constraint: "whatsapp_agent_feedback_once",
    },
  ],
};

/** The CHECKs: the name of the one a row breaks, or null. */
function brokenCheck(table: string, row: Row): string | null {
  switch (table) {
    case "whatsapp_agent_prompts": {
      const status = row.status;
      if (!Number.isInteger(row.version) || (row.version as number) < 1) {
        return "whatsapp_agent_prompts_version_check";
      }
      if (blank(row.body) || chars(row.body) > 20_000) {
        return "whatsapp_agent_prompts_body_check";
      }
      if (!["draft", "published", "archived"].includes(status as string)) {
        return "whatsapp_agent_prompts_status_check";
      }
      if (row.note != null && chars(row.note) > 500) {
        return "whatsapp_agent_prompts_note_check";
      }
      if (
        (status === "published" && row.published_at == null) ||
        (status === "draft" && row.published_at != null)
      ) {
        return "whatsapp_agent_prompts_published_at";
      }
      return null;
    }
    case "whatsapp_agent_playground_sessions": {
      const persona = row.persona;
      const personaOk =
        isObject(persona) &&
        ((persona.kind === "fictional" && persona.contact_id == null) ||
          (persona.kind === "contact" &&
            typeof persona.contact_id === "string" &&
            UUID.test(persona.contact_id)));
      if (!personaOk) return "whatsapp_agent_sessions_persona";
      if (!Array.isArray(row.transcript)) {
        return "whatsapp_agent_sessions_transcript";
      }
      if (!["draft", "published"].includes(row.prompt_source as string)) {
        return "whatsapp_agent_playground_sessions_prompt_source_check";
      }
      if (
        !Number.isInteger(row.prompt_version) ||
        (row.prompt_version as number) < 1
      ) {
        return "whatsapp_agent_playground_sessions_prompt_version_check";
      }
      const hashLength = chars(row.prompt_hash);
      if (hashLength < 1 || hashLength > 64) {
        return "whatsapp_agent_playground_sessions_prompt_hash_check";
      }
      if (!Number.isInteger(row.turns) || (row.turns as number) < 0) {
        return "whatsapp_agent_playground_sessions_turns_check";
      }
      if (typeof row.cost_cents !== "number" || row.cost_cents < 0) {
        return "whatsapp_agent_playground_sessions_cost_cents_check";
      }
      return null;
    }
    case "whatsapp_agent_feedback": {
      if (
        !Number.isInteger(row.message_index) ||
        (row.message_index as number) < 0
      ) {
        return "whatsapp_agent_feedback_message_index_check";
      }
      if (!["good", "bad"].includes(row.rating as string)) {
        return "whatsapp_agent_feedback_rating_check";
      }
      if (row.expected_text != null && chars(row.expected_text) > 2000) {
        return "whatsapp_agent_feedback_expected_text_check";
      }
      if (
        row.reason != null &&
        (chars(row.reason) < 1 || chars(row.reason) > 40)
      ) {
        return "whatsapp_agent_feedback_reason_check";
      }
      if (row.note != null && chars(row.note) > 2000) {
        return "whatsapp_agent_feedback_note_check";
      }
      if (
        !Number.isInteger(row.prompt_version) ||
        (row.prompt_version as number) < 1
      ) {
        return "whatsapp_agent_feedback_prompt_version_check";
      }
      if (!isObject(row.context))
        return "whatsapp_agent_feedback_context_check";
      if (!["playground", "real"].includes(row.source as string)) {
        return "whatsapp_agent_feedback_source_check";
      }
      if (!["open", "resolved", "dismissed"].includes(row.status as string)) {
        return "whatsapp_agent_feedback_status_check";
      }
      if (row.rating === "bad" && blank(row.expected_text)) {
        return "whatsapp_agent_feedback_bad_says_why";
      }
      return null;
    }
    case "whatsapp_agent_api_keys": {
      if (row.provider !== "anthropic") {
        return "whatsapp_agent_api_keys_provider_check";
      }
      if (chars(row.ciphertext) < 1 || chars(row.ciphertext) > 4000) {
        return "whatsapp_agent_api_keys_ciphertext_check";
      }
      if (chars(row.hint) < 1 || chars(row.hint) > 8) {
        return "whatsapp_agent_api_keys_hint_check";
      }
      return null;
    }
    default:
      return null;
  }
}

/** The columns a row gets when the insert leaves them out. */
function defaults(table: string): Row {
  const now = new Date().toISOString();
  switch (table) {
    case "whatsapp_agent_prompts":
      return {
        id: crypto.randomUUID(),
        status: "draft",
        created_by: null,
        created_at: now,
        published_at: null,
        note: null,
        updated_at: now,
      };
    case "whatsapp_agent_playground_sessions":
      return {
        id: crypto.randomUUID(),
        transcript: [],
        turns: 0,
        cost_cents: 0,
        created_at: now,
        updated_at: now,
      };
    case "whatsapp_agent_api_keys":
      // No `id`: the provider is the key.
      return { updated_by: null, updated_at: now };
    case "whatsapp_agent_feedback":
      return {
        id: crypto.randomUUID(),
        expected_text: null,
        reason: null,
        note: null,
        source: "playground",
        status: "open",
        created_at: now,
      };
    default:
      return { id: crypto.randomUUID() };
  }
}

const isInstantColumn = (column: string) => column.endsWith("_at");

/** `2026-12-07T10:00:00.123Z` as the database sends it. */
function asPostgresInstant(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value;
  return new Date(ms).toISOString().replace("Z", "+00:00");
}

function same(column: string, a: unknown, b: unknown): boolean {
  if (
    isInstantColumn(column) &&
    typeof a === "string" &&
    typeof b === "string"
  ) {
    return Date.parse(a) === Date.parse(b);
  }
  return a === b;
}

function order(column: string, a: unknown, b: unknown): number {
  if (
    isInstantColumn(column) &&
    typeof a === "string" &&
    typeof b === "string"
  ) {
    return Date.parse(a) - Date.parse(b);
  }
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = String(a ?? "");
  const y = String(b ?? "");
  return x < y ? -1 : x > y ? 1 : 0;
}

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

const failure = (code: string, message: string): Answer => ({
  data: null,
  error: { code, message },
});

export function fakeAgentDb(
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
    if (kind === "delete") {
      return {
        data: null,
        error: { message: "fake: delete is not supported" },
      };
    }

    const rows = (tables[table] ??= []);
    const matches = (row: Row) =>
      chain.every((step) => {
        const [column, value] = step.args as [string, unknown];
        switch (step.name) {
          case "eq":
            return same(column, row[column], value);
          case "neq":
            return !same(column, row[column], value);
          case "in":
            return (value as unknown[]).some((v) =>
              same(column, row[column], v),
            );
          case "is":
            return (row[column] ?? null) === value;
          case "gte":
            return order(column, row[column], value) >= 0;
          case "gt":
            return order(column, row[column], value) > 0;
          case "lt":
            return order(column, row[column], value) < 0;
          case "lte":
            return order(column, row[column], value) <= 0;
          default:
            return true;
        }
      });

    const clash = (row: Row, except?: Row) => {
      for (const unique of UNIQUE[table] ?? []) {
        if (
          rows.some(
            (other) =>
              other !== except &&
              unique.columns.every((column) => other[column] === row[column]),
          )
        ) {
          return unique.constraint;
        }
      }
      return null;
    };

    let touched: Row[];
    if (kind === "insert") {
      const given = chain.find((step) => step.name === "insert")!.args[0];
      const made: Row[] = [];
      for (const item of Array.isArray(given) ? given : [given]) {
        const row: Row = {
          ...defaults(table),
          ...structuredClone(item as Row),
        };
        const check = brokenCheck(table, row);
        if (check) {
          return failure(
            "23514",
            `new row for relation "${table}" violates check constraint "${check}"`,
          );
        }
        const constraint = clash(row);
        if (constraint) {
          return failure(
            "23505",
            `duplicate key value violates unique constraint "${constraint}"`,
          );
        }
        rows.push(row);
        made.push(row);
      }
      touched = made;
    } else if (kind === "update") {
      const patch = structuredClone(
        chain.find((step) => step.name === "update")!.args[0] as Row,
      );
      touched = rows.filter(matches);
      // All or nothing, like one statement: nothing is changed if any row
      // would break a rule.
      const next = touched.map((row) => ({ ...row, ...patch }));
      for (const [i, row] of next.entries()) {
        const check = brokenCheck(table, row);
        if (check) {
          return failure(
            "23514",
            `new row for relation "${table}" violates check constraint "${check}"`,
          );
        }
        const constraint = clash(row, touched[i]);
        if (constraint) {
          return failure(
            "23505",
            `duplicate key value violates unique constraint "${constraint}"`,
          );
        }
      }
      for (const row of touched) Object.assign(row, patch);
    } else if (kind === "upsert") {
      const step = chain.find((s) => s.name === "upsert")!;
      const given = step.args[0];
      const conflict = String(
        (step.args[1] as { onConflict?: string } | undefined)?.onConflict ?? "",
      )
        .split(",")
        .map((column) => column.trim())
        .filter(Boolean);
      if (conflict.length === 0) {
        return {
          data: null,
          error: { message: "fake: upsert needs an onConflict column" },
        };
      }
      const made: Row[] = [];
      for (const item of Array.isArray(given) ? given : [given]) {
        const incoming = structuredClone(item as Row);
        const existing = rows.find((r) =>
          conflict.every((column) => r[column] === incoming[column]),
        );
        const row: Row = existing
          ? { ...existing, ...incoming }
          : { ...defaults(table), ...incoming };
        const check = brokenCheck(table, row);
        if (check) {
          return failure(
            "23514",
            `new row for relation "${table}" violates check constraint "${check}"`,
          );
        }
        const constraint = clash(row, existing);
        if (constraint) {
          return failure(
            "23505",
            `duplicate key value violates unique constraint "${constraint}"`,
          );
        }
        if (existing) Object.assign(existing, incoming);
        else rows.push(row);
        made.push(existing ?? row);
      }
      touched = made;
    } else {
      touched = rows.filter(matches);
    }

    // Every `order` of the chain, the first the most significant.
    const orders = chain.filter((step) => step.name === "order");
    touched = [...touched].sort((a, b) => {
      for (const step of orders) {
        const column = String(step.args[0]);
        const ascending =
          (step.args[1] as { ascending?: boolean } | undefined)?.ascending !==
          false;
        const result = order(column, a[column], b[column]);
        if (result !== 0) return ascending ? result : -result;
      }
      return 0;
    });
    // `range` is cut by `chainDb` itself, from the whole answer.
    const limit = chain.find((step) => step.name === "limit")?.args[0];
    if (typeof limit === "number") touched = touched.slice(0, limit);

    // A write with no `.select()` answers no rows, as PostgREST does.
    if (kind !== "select" && !chain.some((step) => step.name === "select")) {
      return { data: null, error: null };
    }

    // The columns asked for, and only those, as the database sends them.
    const asked = String(
      chain.find((step) => step.name === "select")?.args[0] ?? "*",
    );
    const items = asked.trim() === "*" ? null : selectItems(asked);
    const project = (row: Row): Row => {
      const out: Row = {};
      for (const column of items ?? Object.keys(row)) {
        if (!(column in row) && items) {
          if (/[()]/.test(column)) {
            throw new Error(`fake: unsupported embed ${column}`);
          }
          // A column the table does not have is an error in PostgREST.
          throw new Error(`fake: no column ${column} in ${table}`);
        }
        out[column] = isInstantColumn(column)
          ? asPostgresInstant(row[column])
          : structuredClone(row[column]);
      }
      return out;
    };
    let projected: Row[];
    try {
      projected = touched.map(project);
    } catch (error) {
      return {
        data: null,
        error: { code: "42703", message: (error as Error).message },
      };
    }

    if (chain.some((s) => s.name === "maybeSingle")) {
      return { data: projected[0] ?? null, error: null };
    }
    if (chain.some((s) => s.name === "single")) {
      return projected[0]
        ? { data: projected[0], error: null }
        : failure("PGRST116", "fake: no rows for single");
    }
    return { data: projected, error: null };
  });
  return { ...built, tables };
}
