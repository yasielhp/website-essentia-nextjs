/**
 * An in-memory stand-in for the tables the coupon judge reads, for tests only:
 * nothing in the app imports this file. It sits on `chainDb` and answers the
 * query chains the code builds from a few arrays, the way PostgREST would.
 *
 * It knows exactly what the coupon modules use and REFUSES anything else
 * (`unsupported`), so a read built from a step this does not understand fails
 * the test instead of being quietly answered with every row:
 *   select (and the one embed, `bookings(status)` on `coupon_redemptions`),
 *   eq, neq, in, is, ilike, order, range, limit, maybeSingle, single.
 *
 * `ilike` is real: `%` and `_` are wildcards, a backslash escapes the next
 * character, and the match is case-blind, so a test can prove that `a_b@x.com`
 * is not found by an address that only looks like it. `range` is cut to a
 * thousand rows by `chainDb`, as the real database does.
 *
 * A column the code asks for must EXIST, as in Postgres (a `select`, a filter
 * or an `order` on a column the table does not have answers an error, not a
 * quiet `undefined`): `TABLE_COLUMNS` lists the columns of the tables it knows,
 * the two coupon tables as the migration defines them (a test reads the SQL
 * file and holds the two lists together) and the others as the live database
 * has them (read 2026-11-28, plus the `coupon_id` the migration adds to
 * `bookings`). A table with no list is not checked.
 *
 * The embed `bookings(status)` of a redemption is the booking found by
 * `booking_id`, as an object (PostgREST's to-one answer). A test that needs the
 * other answers an embed can give puts a `bookings` key on the redemption
 * itself: an object, an ARRAY (`[{ status }]`, or `[]` for none) or `null`,
 * and that is what comes back.
 *
 * Tables are NOT created or checked: the tests never touch the live database
 * (there is only one), so this fake is the only thing they stand on. The
 * migration was applied there on 2026-11-28, and what a fake cannot show was
 * checked against it with reads only: `bookings.coupon_id` and its type, the
 * constraints and the foreign keys, that the embed `bookings(status)` resolves
 * through the real server (`docs/plans/2026-11-28-coupons-apply.md`, sections
 * C and D). The other column types and PostgREST's own parsing of the filters
 * are still only seen when the code runs there.
 */

import { chainDb, type Query, type Step } from "@/lib/campaigns/fake-db";

export type Row = Record<string, unknown>;

export type CouponTables = {
  contacts?: Row[];
  bookings?: Row[];
  campaign_segments?: Row[];
  coupons?: Row[];
  coupon_redemptions?: Row[];
  /** Read by the public preview (`preview.ts`) for the price of a treatment. */
  service_tiers?: Row[];
  /** The `payments` row of settings, read by the preview for the online discount. */
  app_settings?: Row[];
};

/** `like` pattern to RegExp: `%` any run, `_` any one character, `\` escapes. */
export function likeToRegExp(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === "\\" && i + 1 < pattern.length) {
      source += escapeRegExp(pattern[++i]!);
    } else if (c === "%") {
      source += "[\\s\\S]*";
    } else if (c === "_") {
      source += "[\\s\\S]";
    } else {
      source += escapeRegExp(c);
    }
  }
  return new RegExp(`^${source}$`, "i");
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The columns of the tables the coupon code reads, for the check above.
 * `coupons` and `coupon_redemptions` are the migration's (a contract test
 * compares them with the file); the rest are the live ones.
 */
export const TABLE_COLUMNS: Record<string, readonly string[]> = {
  coupons: [
    "id",
    "code",
    "name",
    "discount_type",
    "discount_value",
    "service_ids",
    "tier_ids",
    "starts_at",
    "ends_at",
    "max_redemptions",
    "max_per_client",
    "eligibility",
    "active",
    "created_at",
    "updated_at",
    "created_by",
  ],
  coupon_redemptions: [
    "id",
    "coupon_id",
    "booking_id",
    "email",
    "contact_id",
    "code",
    "list_cents",
    "discount_cents",
    "final_cents",
    "created_at",
  ],
  contacts: [
    "id",
    "email",
    "first_name",
    "last_name",
    "phone",
    "user_id",
    "created_at",
    "updated_at",
    "status",
    "newsletter_subscribed",
    "preferred_language",
    "gender",
    "unsubscribe_token",
    "email_bounced_at",
    "newsletter_subscribed_at",
    "newsletter_unsubscribed_at",
    "birthdate",
    "whatsapp_opted_in_at",
    "whatsapp_opted_out_at",
    "whatsapp_marketing_opted_in_at",
    "whatsapp_unreachable_at",
  ],
  bookings: [
    "id",
    "user_id",
    "service_id",
    "service_title",
    "duration",
    "date",
    "time",
    "first_name",
    "last_name",
    "email",
    "phone",
    "status",
    "created_at",
    "contact_id",
    "tier_id",
    "price_eur",
    "payment_status",
    "stripe_session_id",
    "room_number",
    "hotel_reservation_number",
    "source",
    "location",
    "location_address",
    "created_by_user_id",
    "created_by_role",
    "notes",
    "partner_id",
    "google_event_id",
    "staff_id",
    "cancel_token",
    "reminder_sent_at",
    "payment_mode",
    "amount_paid_eur",
    "balance_settled_at",
    "balance_settled_method",
    "bonus_id",
    "whatsapp_reminder_sent_at",
    // Added by the coupons migration (applied to the live database 2026-11-28).
    "coupon_id",
  ],
  campaign_segments: [
    "id",
    "name",
    "conditions",
    "created_by",
    "created_at",
    "updated_at",
  ],
  service_tiers: [
    "id",
    "service_id",
    "label",
    "duration_minutes",
    "price_eur",
    "sort_order",
    "created_at",
    "color",
    "active",
    "stripe_product_id",
    "stripe_price_id",
    "stripe_synced_price",
    "price_center_eur",
    "price_suite_eur",
    "image_url",
  ],
};

/**
 * The names a `select` string asks for at its top level: `a, b, c(d)` gives
 * `a`, `b` and the embed `c` with its own columns. `*` and an alias
 * (`alias:column`) are read as PostgREST does.
 */
function selectedColumns(select: string): {
  columns: string[];
  embeds: { name: string; columns: string[] }[];
} {
  const columns: string[] = [];
  const embeds: { name: string; columns: string[] }[] = [];
  let depth = 0;
  let current = "";
  const flush = () => {
    const item = current.trim();
    current = "";
    if (!item) return;
    const embed = /^(\w+)\(([\s\S]*)\)$/.exec(item);
    if (embed) {
      embeds.push({
        name: embed[1]!,
        columns: embed[2]!
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean),
      });
    } else {
      columns.push(item.includes(":") ? item.split(":")[1]!.trim() : item);
    }
  };
  for (const c of select) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) flush();
    else current += c;
  }
  flush();
  return { columns, embeds };
}

/** The first column the chain names that the table does not have, or null. */
function unknownColumn(table: string, chain: Step[]): string | null {
  const known = TABLE_COLUMNS[table];
  if (!known) return null;
  const has = (c: string) => c === "*" || known.includes(c);
  for (const step of chain) {
    if (step.name === "select") {
      const { columns, embeds } = selectedColumns(String(step.args[0] ?? ""));
      const bad = columns.find((c) => !has(c));
      if (bad) return bad;
      for (const embed of embeds) {
        const target = TABLE_COLUMNS[embed.name];
        const missing = embed.columns.find(
          (c) => target && c !== "*" && !target.includes(c),
        );
        if (missing) return `${embed.name}.${missing}`;
      }
    } else if (
      ["eq", "neq", "in", "is", "ilike", "order"].includes(step.name)
    ) {
      const column = String(step.args[0]);
      if (!has(column)) return column;
    }
  }
  return null;
}

const SUPPORTED = new Set([
  "select",
  "eq",
  "neq",
  "in",
  "is",
  "ilike",
  "order",
  "range",
  "limit",
  "maybeSingle",
  "single",
]);

export function fakeCouponDb(
  tables: CouponTables,
  options: {
    /** Whether a read of this table answers with a database error. */
    fail?: (table: string) => boolean;
    /** Whether a read of this table throws instead of answering. */
    throws?: (table: string) => boolean;
  } = {},
): { db: ReturnType<typeof chainDb>["db"]; log: Query[] } {
  const built = chainDb((table, chain: Step[]) => {
    if (options.throws?.(table)) throw new Error(`fake: ${table} blew up`);
    if (options.fail?.(table)) {
      return { data: null, error: { message: `fake: ${table} failed` } };
    }
    const unsupported = chain.find((step) => !SUPPORTED.has(step.name));
    if (unsupported) {
      return {
        data: null,
        error: { message: `fake: unsupported ${unsupported.name}` },
      };
    }

    const missing = unknownColumn(table, chain);
    if (missing) {
      return {
        data: null,
        error: {
          message: `fake: column ${missing} does not exist on ${table}`,
        },
      };
    }

    let rows = [
      ...((tables as Record<string, Row[] | undefined>)[table] ?? []),
    ];
    for (const step of chain) {
      const [column, value] = step.args as [string, unknown];
      switch (step.name) {
        case "eq":
          rows = rows.filter((row) => row[column] === value);
          break;
        case "neq":
          rows = rows.filter((row) => row[column] !== value);
          break;
        case "in":
          rows = rows.filter((row) =>
            (value as unknown[]).includes(row[column]),
          );
          break;
        case "is":
          rows = rows.filter((row) => (row[column] ?? null) === value);
          break;
        case "ilike": {
          const pattern = likeToRegExp(String(value));
          rows = rows.filter(
            (row) =>
              typeof row[column] === "string" &&
              pattern.test(row[column] as string),
          );
          break;
        }
        default:
          break;
      }
    }

    // Every `order` of the chain, first one most significant, ascending.
    const orders = chain
      .filter((step) => step.name === "order")
      .map((step) => String(step.args[0]));
    rows.sort((a, b) => {
      for (const column of orders) {
        const x = String(a[column] ?? "");
        const y = String(b[column] ?? "");
        if (x !== y) return x < y ? -1 : 1;
      }
      return 0;
    });

    const limit = chain.find((step) => step.name === "limit")?.args[0];
    if (typeof limit === "number") rows = rows.slice(0, limit);

    // The one embed: a redemption's booking, as PostgREST gives a to-one link.
    const selected = String(
      chain.find((step) => step.name === "select")?.args[0] ?? "",
    );
    if (/\w+\(/.test(selected)) {
      if (
        table !== "coupon_redemptions" ||
        !/\bbookings\(status\)/.test(selected)
      ) {
        return {
          data: null,
          error: { message: `fake: unsupported embed in ${selected}` },
        };
      }
      rows = rows.map((row) => {
        // A redemption that carries its own `bookings` is answered as it is
        // (an object, an array or null); otherwise it is looked up.
        if ("bookings" in row) return row;
        const booking = (tables.bookings ?? []).find(
          (b) => b.id === row.booking_id,
        );
        return {
          ...row,
          bookings: booking ? { status: booking.status } : null,
        };
      });
    }

    if (
      chain.some(
        (step) => step.name === "maybeSingle" || step.name === "single",
      )
    ) {
      return { data: rows[0] ? { ...rows[0] } : null, error: null };
    }
    return { data: rows, error: null };
  });
  return built;
}
