import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  COUPON_CODE_PATTERN,
  MIN_CHARGE_CENTS,
  couponDiscountCents,
} from "./rules";

/**
 * The coupons migration is applied by hand, to the one live database, through
 * a filter that drops the comments and BEGIN/COMMIT (CLAUDE.md). What the
 * file DOES is tested on a local Postgres in `reserve-coupon.test.ts`; this
 * file reads what it SAYS, which a run cannot show: the tables and the
 * function are closed to the browser's roles, the function is not a definer,
 * the lock comes before the counts and in the order that cannot deadlock, no
 * session setting is sent (the CLI refuses `SET LOCAL lock_timeout`), and the
 * numbers agree with
 * `rules.ts`. Every assertion reads what the CLI is SENT, not the file,
 * because the comments in it name the very things the file must not do
 * (SECURITY DEFINER, CREATE POLICY, GRANT).
 */
const FILE = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "insforge",
  "migrations",
  "20261128_coupons.sql",
);
const raw = readFileSync(FILE, "utf8");

/** What CLAUDE.md's command sends: no comment line, no BEGIN; and no COMMIT;. */
const sent = raw
  .split("\n")
  .filter((line) => !line.startsWith("--") && !/^(BEGIN|COMMIT);$/.test(line))
  .join("\n");

/** The same text on one line, so a layout change does not break a match. */
const flat = sent.replace(/\s+/g, " ").trim();

/** The bodies of the two functions, between their `$$` marks, each on one line. */
const bodies = [...sent.matchAll(/AS \$\$([\s\S]*?)\$\$;/g)].map((match) =>
  match[1].replace(/\s+/g, " ").trim(),
);
/** The body of `reserve_coupon`, the first. */
const body = (() => {
  if (!bodies[0]) throw new Error("reserve_coupon's body not found");
  return bodies[0];
})();
/** The body of `release_coupon_use`, the second. */
const releaseBody = (() => {
  if (!bodies[1]) throw new Error("release_coupon_use's body not found");
  return bodies[1];
})();

describe("the coupons migration: the file and the filter", () => {
  // The first line says when the file was applied to the live database (the
  // sibling migrations' tests pin theirs the same way).
  test("it says when it was applied", () => {
    expect(raw.split("\n")[0]).toStartWith(
      "-- APPLIED to the live database on 20",
    );
    expect(raw.split("\n")[0]).toBe(
      '-- APPLIED to the live database on 2026-11-28, and verified (see "Verify afterwards" below). (Was: NOT APPLIED.)',
    );
  });

  test("it is one transaction", () => {
    expect(/^BEGIN;$/m.test(raw)).toBe(true);
    expect(/^COMMIT;$/m.test(raw)).toBe(true);
    expect(raw.indexOf("\nBEGIN;\n")).toBeLessThan(raw.indexOf("\nCOMMIT;\n"));
  });

  test("what is sent opens with a statement, never a comment, and holds no comment at all", () => {
    // A string that opens with `--` is read by the CLI as an option and
    // nothing is applied, which looks like success.
    expect(sent.trimStart().startsWith("--")).toBe(false);
    // Not even one inside a statement: the filter only strips whole lines.
    expect(sent).not.toContain("--");
    expect(/^\s*(BEGIN|COMMIT);\s*$/m.test(sent)).toBe(false);
  });

  test("nothing in the sent text changes session configuration: the live CLI refuses it", () => {
    // `SET LOCAL lock_timeout` was tried and the CLI answers "Changing SQL
    // session configuration is not allowed", so the whole string would fail.
    // The `SET search_path` of the function is a function attribute, fine.
    expect(sent).not.toMatch(/^\s*SET\s+(LOCAL\s+)?lock_timeout/im);
    expect(sent).not.toMatch(/set_config/i);
    expect(sent.trimStart().startsWith("CREATE TABLE")).toBe(true);
  });

  test("the function body keeps its own BEGIN (the filter only takes `BEGIN;`)", () => {
    expect(/^BEGIN$/m.test(sent)).toBe(true);
    expect(/^END$/m.test(sent)).toBe(true);
  });

  test("both tables and both functions survive the filter", () => {
    expect(sent).toContain("CREATE TABLE IF NOT EXISTS coupons (");
    expect(sent).toContain("CREATE TABLE IF NOT EXISTS coupon_redemptions (");
    expect(sent).toContain("CREATE OR REPLACE FUNCTION reserve_coupon(");
    expect(sent).toContain("CREATE OR REPLACE FUNCTION release_coupon_use(");
    // Two functions, each with its two marks.
    expect(sent.match(/\$\$/g)).toHaveLength(4);
    expect(bodies).toHaveLength(2);
  });

  test("the rollback is the last block, in the order each object points at the next", () => {
    const tail = raw.slice(raw.lastIndexOf("\nCOMMIT;\n"));
    const commands = [
      "DROP FUNCTION IF EXISTS release_coupon_use(uuid);",
      "DROP FUNCTION IF EXISTS reserve_coupon(uuid, uuid, text, integer, integer, integer);",
      "DROP INDEX IF EXISTS bookings_coupon_id_idx;",
      "ALTER TABLE bookings DROP COLUMN IF EXISTS coupon_id;",
      "DROP TABLE IF EXISTS coupon_redemptions;",
      "DROP TABLE IF EXISTS coupons;",
    ];
    const positions = commands.map((command) => tail.indexOf(command));
    expect(positions.every((position) => position > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    // It is all comment: nothing of it is ever sent.
    for (const command of commands) {
      expect(sent).not.toContain(command);
    }
  });
});

describe("the coupons migration: closed to the browser's roles", () => {
  test.each(["coupons", "coupon_redemptions"])(
    "%s: row level security on, and anon and authenticated lose their writes",
    (table) => {
      expect(sent).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sent).toContain(
        `REVOKE INSERT, UPDATE, DELETE ON ${table} FROM anon, authenticated;`,
      );
    },
  );

  test("no policy is created, so row level security with no policy is what closes the reads", () => {
    expect(sent).not.toMatch(/\b(CREATE|ALTER|DROP)\s+POLICY\b/i);
    expect(sent).not.toMatch(/\bDISABLE\s+ROW\s+LEVEL\s+SECURITY\b/i);
    expect(sent).not.toMatch(/\bNO\s+FORCE\s+ROW\s+LEVEL\s+SECURITY\b/i);
  });

  test("reserve_coupon loses EXECUTE for PUBLIC, anon and authenticated, by its exact signature", () => {
    expect(flat).toContain(
      "REVOKE EXECUTE ON FUNCTION reserve_coupon(uuid, uuid, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;",
    );
  });

  test("the revoked signature is the created one (a changed argument list would leave the new function open)", () => {
    const created = /CREATE OR REPLACE FUNCTION reserve_coupon\(([^)]*)\)/.exec(
      flat,
    );
    expect(created).not.toBeNull();
    const types = created![1]
      .split(",")
      .map((argument) => argument.trim().split(" ")[1]);
    expect(types).toEqual([
      "uuid",
      "uuid",
      "text",
      "integer",
      "integer",
      "integer",
    ]);
    const revoked = /REVOKE EXECUTE ON FUNCTION reserve_coupon\(([^)]*)\)/.exec(
      flat,
    );
    expect(revoked![1].split(",").map((type) => type.trim())).toEqual(types);
  });

  test("release_coupon_use loses EXECUTE for PUBLIC, anon and authenticated, by its exact signature, and the created one is the revoked one", () => {
    expect(flat).toContain(
      "REVOKE EXECUTE ON FUNCTION release_coupon_use(uuid) FROM PUBLIC, anon, authenticated;",
    );
    const created =
      /CREATE OR REPLACE FUNCTION release_coupon_use\(([^)]*)\)/.exec(flat);
    expect(created).not.toBeNull();
    expect(created![1].trim()).toBe("p_booking_id uuid");
    // One REVOKE per function: nothing is left open by a signature that moved.
    expect(flat.match(/REVOKE EXECUTE ON FUNCTION/g)).toHaveLength(2);
  });

  test("nothing is granted: the owner keeps its own EXECUTE, which is the service key's", () => {
    expect(sent).not.toMatch(/\bGRANT\b/i);
  });

  test("no SECURITY DEFINER: it runs as the service key and needs no more", () => {
    expect(sent).not.toMatch(/SECURITY\s+DEFINER/i);
    expect(raw).not.toMatch(/^\s*SECURITY\s+DEFINER/im);
  });

  test("it is VOLATILE (the default): the counts after the lock must see what the last holder committed", () => {
    expect(sent).not.toMatch(/\b(STABLE|IMMUTABLE)\b/i);
    expect(flat).toContain("LANGUAGE plpgsql");
    expect(flat).toContain("RETURNS text");
  });
});

describe("the coupons migration: the tables", () => {
  test("one coupon per booking, and the use goes with its booking", () => {
    expect(flat).toContain(
      "booking_id uuid NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE",
    );
  });

  test("a coupon that is used or chosen is never deleted from under a booking (the amount she saw is the amount charged)", () => {
    expect(flat).toContain(
      "coupon_id uuid NOT NULL REFERENCES coupons(id) ON DELETE RESTRICT",
    );
    expect(flat).toContain(
      "ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES coupons(id) ON DELETE RESTRICT;",
    );
    // A deleted contact only empties a link.
    expect(flat).toContain(
      "contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL",
    );
  });

  test("the arrays have the types of what they point at (a text service, a uuid session type)", () => {
    expect(flat).toMatch(/service_ids text\[\] NOT NULL DEFAULT '\{\}'/);
    expect(flat).toMatch(/tier_ids uuid\[\] NOT NULL DEFAULT '\{\}'/);
  });

  test("the code is unique, upper case and 3 to 32 long", () => {
    expect(flat).toContain(
      "code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{3,32}$')",
    );
  });

  test("the discount is checked as a pair: a percent of 1 to 99, or cents above zero", () => {
    expect(flat).toContain(
      "CHECK ( (discount_type = 'percent' AND discount_value BETWEEN 1 AND 99) OR (discount_type = 'fixed' AND discount_value > 0) )",
    );
    expect(flat).toContain(
      "discount_type text NOT NULL CHECK (discount_type IN ('percent', 'fixed'))",
    );
    expect(flat).toContain("discount_value integer NOT NULL");
  });

  test("the dates, the limits and the eligibility are checked", () => {
    expect(flat).toContain(
      "starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at",
    );
    expect(flat).toContain(
      "max_redemptions integer CHECK (max_redemptions IS NULL OR max_redemptions > 0)",
    );
    expect(flat).toContain(
      "max_per_client integer NOT NULL DEFAULT 1 CHECK (max_per_client >= 1)",
    );
    // A missing `kind` makes `->>` NULL, and a CHECK lets NULL through.
    expect(flat).toContain(
      "jsonb_typeof(eligibility) = 'object' AND COALESCE(eligibility->>'kind', '') IN ('everyone', 'conditions', 'segment')",
    );
    expect(flat).toContain(`DEFAULT '{"kind":"everyone"}'::jsonb`);
  });

  test("a redemption is a photo in cents: at least 1 EUR left to pay, and list = discount + final", () => {
    expect(flat).toContain(
      "discount_cents > 0 AND final_cents >= 100 AND list_cents = discount_cents + final_cents",
    );
    for (const column of ["list_cents", "discount_cents", "final_cents"]) {
      expect(flat).toContain(`${column} integer NOT NULL`);
    }
  });

  test("the e-mail is stored normalised, and the table refuses anything else", () => {
    expect(flat).toContain(
      "email text NOT NULL CHECK (email <> '' AND email = lower(btrim(email)))",
    );
  });

  test("there is no status column: a use counts while its booking is not cancelled", () => {
    const redemptions =
      /CREATE TABLE IF NOT EXISTS coupon_redemptions \(([\s\S]*?)\n\);/.exec(
        sent,
      );
    expect(redemptions).not.toBeNull();
    expect(redemptions![1]).not.toMatch(/\bstatus\b/i);
  });

  test("the counts are served by one index on (coupon_id, email), and the booking's column by a partial one", () => {
    expect(flat).toContain(
      "CREATE INDEX IF NOT EXISTS coupon_redemptions_coupon_email_idx ON coupon_redemptions (coupon_id, email);",
    );
    expect(flat).toContain(
      "CREATE INDEX IF NOT EXISTS bookings_coupon_id_idx ON bookings (coupon_id) WHERE coupon_id IS NOT NULL;",
    );
  });

  test("it is additive: the only change to bookings is one nullable column with no default", () => {
    const alters = flat.match(/ALTER TABLE bookings [^;]*;/g) ?? [];
    expect(alters).toHaveLength(1);
    expect(alters[0]).toBe(
      "ALTER TABLE bookings ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES coupons(id) ON DELETE RESTRICT;",
    );
    expect(flat).not.toMatch(/\b(DROP|TRUNCATE)\b/i);
    expect(flat).not.toMatch(/\bUPDATE\s+\w+\s+SET\b/i);
    // The only delete is the one of `release_coupon_use`: a booking's own use.
    expect(flat.match(/\bDELETE FROM\b/gi)).toHaveLength(1);
    expect(releaseBody).toContain(
      "DELETE FROM coupon_redemptions WHERE booking_id = p_booking_id;",
    );
  });
});

describe("the coupons migration: reserve_coupon", () => {
  test("it locks the coupon first and the booking second, both FOR NO KEY UPDATE, and only then counts", () => {
    // NO KEY UPDATE, not UPDATE: a foreign key check takes KEY SHARE on the
    // row it points at, which FOR UPDATE conflicts with (a deadlock against
    // a writer holding the booking and waiting for the coupon).
    expect(body).not.toMatch(/\bFOR UPDATE\b/);
    expect(body).not.toMatch(/\bFOR (SHARE|KEY SHARE)\b/);
    expect(body.match(/FOR NO KEY UPDATE/g)).toHaveLength(2);
    const coupon = body.indexOf(
      "FROM coupons WHERE id = p_coupon_id FOR NO KEY UPDATE",
    );
    const booking = body.indexOf(
      "FROM bookings WHERE id = p_booking_id FOR NO KEY UPDATE",
    );
    expect(coupon).toBeGreaterThan(0);
    expect(booking).toBeGreaterThan(coupon);
    expect(body.indexOf("count(*)")).toBeGreaterThan(booking);
    // The two locks are statements of their own, read before any answer.
    expect(body.indexOf("RETURN 'inactive'")).toBeGreaterThan(booking);
  });

  test("the booking must be pending with a payment still to make, and it is the booking's own e-mail: anything else raises", () => {
    expect(body).toContain(
      "IF NOT FOUND OR v_booking.status IS DISTINCT FROM 'pending'",
    );
    expect(body).toContain(
      "OR COALESCE(v_booking.payment_status NOT IN ('pending', 'failed'), true)",
    );
    expect(body).toContain(
      "OR lower(btrim(v_booking.email)) IS DISTINCT FROM v_email THEN RAISE EXCEPTION",
    );
    expect(body).toContain("USING ERRCODE = 'check_violation'");
    // A raise, never a new answer for a caller to forget.
    expect(body.match(/RETURN '/g)).toHaveLength(8);
  });

  test("the booking must carry THIS coupon: another one, or none, is the answer `changed` (never a raise), after the booking guard and before anything about the coupon", () => {
    expect(body).toContain(
      "IF v_booking.coupon_id IS DISTINCT FROM p_coupon_id THEN RETURN 'changed'; END IF;",
    );
    // After the guard that raises, before the coupon's own state and any write.
    const raise = body.indexOf("USING ERRCODE = 'check_violation'");
    const changed = body.indexOf("RETURN 'changed'");
    expect(raise).toBeGreaterThan(0);
    expect(changed).toBeGreaterThan(raise);
    expect(changed).toBeLessThan(body.indexOf("IF NOT v_coupon.active"));
    expect(changed).toBeLessThan(
      body.indexOf("INSERT INTO coupon_redemptions"),
    );
    expect(changed).toBeLessThan(body.indexOf("count(*)"));
    // It reads the booking the lock returned, not a second read of the table.
    expect(body.match(/FROM bookings WHERE/g)).toHaveLength(1);
  });

  test("it answers each refusal, in the order the rules read them, and `ok` at the end", () => {
    const answers = [
      "'not_found'",
      "'changed'",
      "'inactive'",
      "'not_started'",
      "'expired'",
      "'exhausted'",
      "'client_limit'",
      "'ok'",
    ];
    const positions = answers.map((answer) => body.indexOf(`RETURN ${answer}`));
    expect(positions.every((position) => position > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  test("the window is closed at both ends: `now() < starts_at` is early, `now() > ends_at` is late, never `>=`", () => {
    expect(body).toContain(
      "IF v_coupon.starts_at IS NOT NULL AND now() < v_coupon.starts_at THEN",
    );
    expect(body).toContain(
      "IF v_coupon.ends_at IS NOT NULL AND now() > v_coupon.ends_at THEN",
    );
  });

  test("a use is live while its booking is not cancelled, and the caller's own booking is never counted", () => {
    // Both counts: the coupon's total and the e-mail's.
    expect(body.match(/b\.status <> 'cancelled'/g)).toHaveLength(2);
    expect(body.match(/r\.booking_id <> p_booking_id/g)).toHaveLength(2);
    expect(
      body.match(/JOIN bookings b ON b\.id = r\.booking_id/g),
    ).toHaveLength(2);
  });

  test("the per-client count is by the normalised e-mail, the same one it stores", () => {
    expect(body).toContain("v_email text := lower(btrim(p_email))");
    expect(body).toContain("AND r.email = v_email");
    expect(body).toMatch(/VALUES \( p_coupon_id, p_booking_id, v_email,/);
  });

  test("the totals are only counted when there is a limit, and the limits are `>=`", () => {
    expect(body).toContain("IF v_coupon.max_redemptions IS NOT NULL THEN");
    expect(body).toContain("IF v_live >= v_coupon.max_redemptions THEN");
    expect(body).toContain("IF v_live >= v_coupon.max_per_client THEN");
  });

  test("the contact comes from the locked booking, and the code is the coupon's, as it was at that moment", () => {
    expect(body).toContain("v_booking.contact_id,");
    expect(body).toContain("v_coupon.code");
  });

  test("a second call for the same booking REPLACES its use, coupon included", () => {
    const upsert = /ON CONFLICT \(booking_id\) DO UPDATE SET ([^;]*);/.exec(
      body,
    );
    expect(upsert).not.toBeNull();
    const set = upsert![1];
    for (const column of [
      "coupon_id",
      "email",
      "contact_id",
      "code",
      "list_cents",
      "discount_cents",
      "final_cents",
    ]) {
      expect(set).toContain(`${column} = EXCLUDED.${column}`);
    }
    // The booking is the key: it never moves to another one.
    expect(set).not.toContain("booking_id");
  });

  test("it fixes its search path, and reads and writes only these tables", () => {
    expect(flat).toContain("SET search_path = public, pg_catalog");
    const touched = new Set(
      [...body.matchAll(/\b(?:FROM|JOIN|INTO)\s+([a-z_]+)/g)]
        .map((match) => match[1])
        // `IS DISTINCT FROM p_coupon_id` is a comparison, not a table.
        .filter((name) => !name.startsWith("v_") && !name.startsWith("p_")),
    );
    expect([...touched].sort()).toEqual([
      "bookings",
      "coupon_redemptions",
      "coupons",
    ]);
  });
});

describe("the coupons migration: release_coupon_use", () => {
  test("it locks the booking only while it carries no coupon, FOR NO KEY UPDATE, and deletes only if it got the lock", () => {
    // The statement that decides and the lock are ONE: the WHERE is read
    // again once the lock is got, so a coupon applied in the meantime stops
    // the delete. A lock first and a separate test of `coupon_id` after it
    // would test the old snapshot.
    expect(releaseBody).toContain(
      "PERFORM 1 FROM bookings WHERE id = p_booking_id AND coupon_id IS NULL FOR NO KEY UPDATE;",
    );
    expect(releaseBody).toContain("IF FOUND THEN");
    expect(releaseBody.match(/FOR NO KEY UPDATE/g)).toHaveLength(1);
    expect(releaseBody).not.toMatch(/\bFOR UPDATE\b/);
    expect(releaseBody).not.toMatch(/\bFOR (SHARE|KEY SHARE)\b/);
    expect(releaseBody.indexOf("IF FOUND")).toBeGreaterThan(
      releaseBody.indexOf("FOR NO KEY UPDATE"),
    );
    expect(releaseBody.indexOf("DELETE FROM")).toBeGreaterThan(
      releaseBody.indexOf("IF FOUND"),
    );
  });

  test("it deletes one booking's row and nothing else, and takes no other lock (so it cannot deadlock with the reservation)", () => {
    expect(releaseBody.match(/DELETE FROM/g)).toHaveLength(1);
    expect(releaseBody).toContain(
      "DELETE FROM coupon_redemptions WHERE booking_id = p_booking_id;",
    );
    // The coupon is never touched: the reservation locks it first and the
    // booking second, and this takes the booking alone.
    expect(releaseBody).not.toMatch(/\bcoupons\b/);
    expect(releaseBody).not.toMatch(/\bINSERT\b|\bUPDATE\s+\w+\s+SET\b/);
    const touched = new Set(
      [...releaseBody.matchAll(/\b(?:FROM|JOIN|INTO)\s+([a-z_]+)/g)].map(
        (match) => match[1],
      ),
    );
    expect([...touched].sort()).toEqual(["bookings", "coupon_redemptions"]);
  });

  test("it returns nothing, is not a definer, is volatile by default, and fixes its search path", () => {
    expect(flat).toMatch(
      /CREATE OR REPLACE FUNCTION release_coupon_use\(p_booking_id uuid\) RETURNS void LANGUAGE plpgsql SET search_path = public, pg_catalog AS \$\$/,
    );
    expect(releaseBody).not.toMatch(/\bRAISE\b/);
    // A booking that is not there is a no-op, never an answer to forget.
    expect(releaseBody).not.toMatch(/\bRETURN\b/);
  });
});

describe("the coupons migration agrees with rules.ts", () => {
  test("the least left to pay in the SQL is MIN_CHARGE_CENTS", () => {
    const sql = /final_cents >= (\d+)/.exec(flat);
    expect(sql).not.toBeNull();
    expect(Number(sql![1])).toBe(MIN_CHARGE_CENTS);
  });

  test("the code's shape in the SQL is COUPON_CODE_PATTERN", () => {
    const sql = /code ~ '([^']+)'/.exec(flat);
    expect(sql).not.toBeNull();
    expect(sql![1]).toBe(COUPON_CODE_PATTERN.source);
  });

  test("the percent range in the SQL is the range rules.ts applies", () => {
    const sql =
      /discount_type = 'percent' AND discount_value BETWEEN (\d+) AND (\d+)/.exec(
        flat,
      );
    expect(sql).not.toBeNull();
    const [low, high] = [Number(sql![1]), Number(sql![2])];
    expect([low, high]).toEqual([1, 99]);
    // A price big enough that no minimum charge gets in the way.
    const list = 10_000_000;
    const applies = (value: number) =>
      couponDiscountCents(
        { discount_type: "percent", discount_value: value },
        list,
      ) !== null;
    expect(applies(low)).toBe(true);
    expect(applies(high)).toBe(true);
    expect(applies(low - 1)).toBe(false);
    expect(applies(high + 1)).toBe(false);
  });

  test("a fixed amount must be above zero in both", () => {
    expect(flat).toContain("discount_type = 'fixed' AND discount_value > 0");
    const applies = (value: number) =>
      couponDiscountCents(
        { discount_type: "fixed", discount_value: value },
        10_000,
      ) !== null;
    expect(applies(1)).toBe(true);
    expect(applies(0)).toBe(false);
    expect(applies(-1)).toBe(false);
  });
});
