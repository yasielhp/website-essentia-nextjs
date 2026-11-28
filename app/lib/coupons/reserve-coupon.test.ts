import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  COUPON_CODE_PATTERN,
  MIN_CHARGE_CENTS,
  couponDiscountCents,
} from "./rules";

/**
 * What the coupons migration DOES, run on a real Postgres in memory (PGlite):
 * the exact string CLAUDE.md sends (comments and BEGIN/COMMIT stripped), applied
 * twice, on stand-ins for the tables it points at (`auth.users`, `contacts`,
 * `bookings`, with the types and the default privileges read on the live
 * database on 2026-11-28). Then the function is called the way the checkout
 * will call it.
 *
 * What it cannot show: two transactions racing for the last use, or a release
 * racing a reservation (`release_coupon_use` takes the booking's lock and
 * re-reads `coupon_id` once it has it). PGlite is one session; the locks are
 * pinned as text in `migration.test.ts` and raced on the real database in the
 * approved test of the design (section 12).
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

/** What CLAUDE.md's command sends: no comment line, no BEGIN; and no COMMIT;. */
const sent = readFileSync(FILE, "utf8")
  .split("\n")
  .filter((line) => !line.startsWith("--") && !/^(BEGIN|COMMIT);$/.test(line))
  .join("\n");

const NIL = "00000000-0000-0000-0000-000000000000";

let db: PGlite;

async function q<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

/** The SQLSTATE a statement fails with, "none" if it does not. */
async function sqlstate(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? "no code";
  }
}

/** Runs as one of the browser's roles, and always comes back. */
async function as<T>(
  role: "anon" | "authenticated",
  run: () => Promise<T>,
): Promise<T> {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  try {
    return await run();
  } finally {
    await db.exec("RESET ROLE; SET ROLE project_admin");
  }
}

let sequence = 0;

async function newBooking(
  o: {
    email?: string;
    status?: string;
    paymentStatus?: string;
    contactId?: string | null;
  } = {},
): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO bookings (email, status, payment_status, contact_id)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [
      o.email ?? "ana@x.com",
      o.status ?? "pending",
      o.paymentStatus ?? "pending",
      o.contactId ?? null,
    ],
  );
  return rows[0].id;
}

async function newCoupon(
  o: {
    code?: string;
    type?: "percent" | "fixed";
    value?: number;
    maxRedemptions?: number | null;
    maxPerClient?: number;
    active?: boolean;
    startsAt?: string | null;
    endsAt?: string | null;
  } = {},
): Promise<string> {
  sequence += 1;
  const rows = await q<{ id: string }>(
    `INSERT INTO coupons (code, name, discount_type, discount_value,
       max_redemptions, max_per_client, active, starts_at, ends_at)
     VALUES ($1, 'test', $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      o.code ?? `CODE${sequence}`,
      o.type ?? "percent",
      o.value ?? 10,
      o.maxRedemptions ?? null,
      o.maxPerClient ?? 1,
      o.active ?? true,
      o.startsAt ?? null,
      o.endsAt ?? null,
    ],
  );
  return rows[0].id;
}

/**
 * What the checkout asks of the database, WITHOUT the booking carrying the
 * coupon first: a call that read the coupon before another tab moved it. The
 * function answers `changed` unless the booking's `coupon_id` is this coupon.
 */
async function reserveStale(
  coupon: string,
  booking: string,
  email = "ana@x.com",
  list: number | null = 10_000,
  discount: number | null = 1_000,
  final: number | null = 9_000,
): Promise<string> {
  const rows = await q<{ r: string }>(
    "SELECT reserve_coupon($1, $2, $3, $4, $5, $6) AS r",
    [coupon, booking, email, list, discount, final],
  );
  return rows[0].r;
}

/**
 * What the application does: the booking carries the coupon (`setBookingCoupon`
 * wrote it) and then the checkout reserves it. A coupon that does not exist is
 * not carried (the foreign key would refuse it), and the call goes on to answer
 * `not_found`.
 */
async function reserve(
  coupon: string,
  booking: string,
  email = "ana@x.com",
  list: number | null = 10_000,
  discount: number | null = 1_000,
  final: number | null = 9_000,
): Promise<string> {
  await q(
    `UPDATE bookings SET coupon_id = c.id FROM coupons c
     WHERE c.id = $1 AND bookings.id = $2`,
    [coupon, booking],
  );
  return reserveStale(coupon, booking, email, list, discount, final);
}

async function release(booking: string): Promise<void> {
  await q("SELECT release_coupon_use($1)", [booking]);
}

/** Makes the booking carry the coupon, as `setBookingCoupon` does. */
async function carry(booking: string, coupon: string | null): Promise<void> {
  await q("UPDATE bookings SET coupon_id = $1 WHERE id = $2", [
    coupon,
    booking,
  ]);
}

const redemptions = () =>
  q<Record<string, unknown>>(
    `SELECT booking_id, coupon_id, email, contact_id, code,
            list_cents, discount_cents, final_cents
     FROM coupon_redemptions ORDER BY booking_id`,
  );

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE project_admin NOLOGIN BYPASSRLS;
    GRANT ALL ON SCHEMA public TO project_admin;
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    CREATE SCHEMA auth AUTHORIZATION project_admin;
    ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
    SET ROLE project_admin;
    CREATE TABLE auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
    CREATE TABLE contacts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text
    );
    CREATE TABLE bookings (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
      service_id text NOT NULL DEFAULT 'manual-therapies',
      tier_id uuid,
      status text NOT NULL DEFAULT 'pending',
      payment_status text NOT NULL DEFAULT 'pending'
        CHECK (payment_status IN ('pending', 'deposit_paid', 'paid', 'failed', 'refunded')),
      email text NOT NULL
    );
  `);
  // The string the CLI is sent, and a second time: it can be run again.
  await db.exec(sent);
  await db.exec(sent);
}, 60_000);

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.exec(
    "TRUNCATE coupon_redemptions, bookings, coupons, contacts RESTART IDENTITY CASCADE",
  );
});

describe("applying the file", () => {
  test("both tables, the column and the function exist, with the types of the live schema", async () => {
    const columns = await q<{ t: string; c: string; ty: string; n: string }>(
      `SELECT table_name AS t, column_name AS c, data_type AS ty, is_nullable AS n
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND ((table_name IN ('coupons', 'coupon_redemptions'))
           OR (table_name = 'bookings' AND column_name = 'coupon_id'))
       ORDER BY 1, 2`,
    );
    const shape = Object.fromEntries(
      columns.map((column) => [
        `${column.t}.${column.c}`,
        `${column.ty}/${column.n}`,
      ]),
    );
    expect(shape).toEqual({
      "bookings.coupon_id": "uuid/YES",
      "coupon_redemptions.booking_id": "uuid/NO",
      "coupon_redemptions.code": "text/NO",
      "coupon_redemptions.contact_id": "uuid/YES",
      "coupon_redemptions.coupon_id": "uuid/NO",
      "coupon_redemptions.created_at": "timestamp with time zone/NO",
      "coupon_redemptions.discount_cents": "integer/NO",
      "coupon_redemptions.email": "text/NO",
      "coupon_redemptions.final_cents": "integer/NO",
      "coupon_redemptions.id": "uuid/NO",
      "coupon_redemptions.list_cents": "integer/NO",
      "coupons.active": "boolean/NO",
      "coupons.code": "text/NO",
      "coupons.created_at": "timestamp with time zone/NO",
      "coupons.created_by": "uuid/YES",
      "coupons.discount_type": "text/NO",
      "coupons.discount_value": "integer/NO",
      "coupons.ends_at": "timestamp with time zone/YES",
      "coupons.eligibility": "jsonb/NO",
      "coupons.id": "uuid/NO",
      "coupons.max_per_client": "integer/NO",
      "coupons.max_redemptions": "integer/YES",
      "coupons.name": "text/NO",
      "coupons.service_ids": "ARRAY/NO",
      "coupons.starts_at": "timestamp with time zone/YES",
      "coupons.tier_ids": "ARRAY/NO",
      "coupons.updated_at": "timestamp with time zone/NO",
    });
    const arrays = await q<{ c: string; u: string }>(
      `SELECT column_name AS c, udt_name AS u FROM information_schema.columns
       WHERE table_name = 'coupons' AND column_name IN ('service_ids', 'tier_ids')
       ORDER BY 1`,
    );
    expect(arrays).toEqual([
      { c: "service_ids", u: "_text" },
      { c: "tier_ids", u: "_uuid" },
    ]);
  });

  test("the six indexes, the bookings one partial", async () => {
    const indexes = await q<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND indexname LIKE '%coupon%' ORDER BY 1`,
    );
    expect(indexes.map((index) => index.indexname)).toEqual([
      "bookings_coupon_id_idx",
      "coupon_redemptions_booking_id_key",
      "coupon_redemptions_coupon_email_idx",
      "coupon_redemptions_pkey",
      "coupons_code_key",
      "coupons_pkey",
    ]);
    expect(indexes[0].indexdef).toContain("WHERE (coupon_id IS NOT NULL)");
    expect(indexes[2].indexdef).toContain("(coupon_id, email)");
  });

  test("it is not a definer, it is volatile, its path is fixed and only the owner may run it", async () => {
    const [fn] = await q<{
      prosecdef: boolean;
      provolatile: string;
      proacl: string;
      proconfig: string[];
    }>(
      `SELECT prosecdef, provolatile, proacl::text, proconfig
       FROM pg_proc WHERE proname = 'reserve_coupon'`,
    );
    expect(fn.prosecdef).toBe(false);
    expect(fn.provolatile).toBe("v");
    expect(fn.proacl).toBe("{project_admin=X/project_admin}");
    expect(fn.proconfig).toEqual(["search_path=public, pg_catalog"]);
  });
});

describe("reserve_coupon: the counts", () => {
  test("a one-use coupon goes to the first booking, and the second is exhausted", async () => {
    const coupon = await newCoupon({ maxRedemptions: 1 });
    const first = await newBooking({ email: "ana@x.com" });
    const second = await newBooking({ email: "bea@x.com" });
    expect(await reserve(coupon, first, "ana@x.com")).toBe("ok");
    expect(await reserve(coupon, second, "bea@x.com")).toBe("exhausted");
    expect((await redemptions()).map((row) => row.booking_id)).toEqual([first]);
  });

  test("the same booking asking again (back from the bank) is ok and keeps ONE row, with the new amounts", async () => {
    const coupon = await newCoupon({ maxRedemptions: 1 });
    const booking = await newBooking();
    expect(
      await reserve(coupon, booking, "ana@x.com", 10_000, 1_000, 9_000),
    ).toBe("ok");
    expect(
      await reserve(coupon, booking, "ana@x.com", 12_000, 1_200, 10_800),
    ).toBe("ok");
    const rows = await redemptions();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      list_cents: 12_000,
      discount_cents: 1_200,
      final_cents: 10_800,
    });
  });

  test("a cancelled booking frees its use", async () => {
    const coupon = await newCoupon({ maxRedemptions: 1 });
    const first = await newBooking({ email: "ana@x.com" });
    const second = await newBooking({ email: "bea@x.com" });
    await reserve(coupon, first, "ana@x.com");
    expect(await reserve(coupon, second, "bea@x.com")).toBe("exhausted");
    await q("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [first]);
    expect(await reserve(coupon, second, "bea@x.com")).toBe("ok");
  });

  test("a booking brought back to life takes its use again (known: a coupon can end one over)", async () => {
    const coupon = await newCoupon({ maxRedemptions: 1 });
    const first = await newBooking({ email: "ana@x.com" });
    const second = await newBooking({ email: "bea@x.com" });
    await reserve(coupon, first, "ana@x.com");
    await q("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [first]);
    await reserve(coupon, second, "bea@x.com");
    await q("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [first]);
    const [live] = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM coupon_redemptions r
       JOIN bookings b ON b.id = r.booking_id
       WHERE b.status <> 'cancelled'`,
    );
    expect(live.n).toBe(2);
  });

  test("the per-client limit is by the normalised e-mail, across different bookings", async () => {
    const coupon = await newCoupon({ maxPerClient: 1 });
    const first = await newBooking({ email: "Ana@X.com" });
    const second = await newBooking({ email: " ana@x.COM " });
    const other = await newBooking({ email: "bea@x.com" });
    expect(await reserve(coupon, first, "ana@x.com")).toBe("ok");
    expect(await reserve(coupon, second, "ana@x.com")).toBe("client_limit");
    expect(await reserve(coupon, other, "bea@x.com")).toBe("ok");
  });

  test("two per client lets a second booking through and refuses the third", async () => {
    const coupon = await newCoupon({ maxPerClient: 2 });
    const bookings = [
      await newBooking(),
      await newBooking(),
      await newBooking(),
    ];
    expect(await reserve(coupon, bookings[0])).toBe("ok");
    expect(await reserve(coupon, bookings[1])).toBe("ok");
    expect(await reserve(coupon, bookings[2])).toBe("client_limit");
  });

  test("with no total limit it is never exhausted", async () => {
    const coupon = await newCoupon({ maxRedemptions: null, maxPerClient: 1 });
    for (const email of ["a@x.com", "b@x.com", "c@x.com", "d@x.com"]) {
      expect(await reserve(coupon, await newBooking({ email }), email)).toBe(
        "ok",
      );
    }
  });

  test("the total is checked before the per-client limit", async () => {
    const coupon = await newCoupon({ maxRedemptions: 1, maxPerClient: 1 });
    const first = await newBooking();
    const second = await newBooking();
    await reserve(coupon, first);
    expect(await reserve(coupon, second)).toBe("exhausted");
  });

  test("swapping the coupon on one booking replaces its row and frees the old coupon's use", async () => {
    const oldCoupon = await newCoupon({ code: "OLDONE", maxRedemptions: 1 });
    const newer = await newCoupon({ code: "NEWONE", maxRedemptions: 1 });
    const booking = await newBooking({ email: "ana@x.com" });
    const other = await newBooking({ email: "bea@x.com" });
    expect(await reserve(oldCoupon, booking, "ana@x.com")).toBe("ok");
    expect(
      await reserve(newer, booking, "ana@x.com", 10_000, 2_000, 8_000),
    ).toBe("ok");
    const rows = await redemptions();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      booking_id: booking,
      coupon_id: newer,
      code: "NEWONE",
      discount_cents: 2_000,
      final_cents: 8_000,
    });
    expect(await reserve(oldCoupon, other, "bea@x.com")).toBe("ok");
  });

  test("a failed payment may try again: a pending booking with a failed payment is open", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking({ paymentStatus: "failed" });
    expect(await reserve(coupon, booking)).toBe("ok");
  });
});

describe("reserve_coupon: what is stored", () => {
  test("the e-mail normalised, the contact of the booking, the code as it was, the amounts", async () => {
    const [contact] = await q<{ id: string }>(
      "INSERT INTO contacts (email) VALUES ('ana@x.com') RETURNING id",
    );
    const coupon = await newCoupon({ code: "SPRING10" });
    const booking = await newBooking({
      email: "ana@x.com",
      contactId: contact.id,
    });
    expect(await reserve(coupon, booking, "  Ana@X.com ")).toBe("ok");
    expect(await redemptions()).toEqual([
      {
        booking_id: booking,
        coupon_id: coupon,
        email: "ana@x.com",
        contact_id: contact.id,
        code: "SPRING10",
        list_cents: 10_000,
        discount_cents: 1_000,
        final_cents: 9_000,
      },
    ]);
  });

  test("a booking with no contact gets a redemption with none", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking({ contactId: null });
    await reserve(coupon, booking);
    expect((await redemptions())[0].contact_id).toBeNull();
  });
});

describe("reserve_coupon: the coupon's state", () => {
  test("an unknown coupon is not_found, and a coupon that is off is inactive, writing nothing", async () => {
    const booking = await newBooking();
    const off = await newCoupon({ active: false });
    expect(await reserve(NIL, booking)).toBe("not_found");
    expect(await reserve(off, booking)).toBe("inactive");
    expect(await redemptions()).toEqual([]);
  });

  test("not_found is judged before the booking: an unknown coupon on a settled booking is still not_found", async () => {
    const settled = await newBooking({ status: "confirmed" });
    expect(await reserve(NIL, settled)).toBe("not_found");
  });

  test("both ends of the window are INCLUDED, and one microsecond past either is refused", async () => {
    // now() is the transaction's start, so inside one transaction the coupon's
    // dates can be set to the very instant the function reads.
    await db.exec("BEGIN");
    try {
      const at = async (
        column: "starts_at" | "ends_at",
        offset: string,
      ): Promise<string> => {
        sequence += 1;
        const [row] = await q<{ id: string }>(
          `INSERT INTO coupons (code, name, discount_type, discount_value, ${column})
           VALUES ($1, 'window', 'percent', 10, now() + $2::interval) RETURNING id`,
          [`WIN${sequence}`, offset],
        );
        return reserve(row.id, await newBooking());
      };
      expect(await at("starts_at", "0 microseconds")).toBe("ok");
      expect(await at("starts_at", "1 microsecond")).toBe("not_started");
      expect(await at("ends_at", "0 microseconds")).toBe("ok");
      expect(await at("ends_at", "-1 microsecond")).toBe("expired");
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  test("an open window in the past and in the future", async () => {
    const booking = await newBooking();
    const past = await newCoupon({
      startsAt: "2000-01-01T00:00:00Z",
      endsAt: "2001-01-01T00:00:00Z",
    });
    const future = await newCoupon({ startsAt: "2999-01-01T00:00:00Z" });
    const open = await newCoupon({
      startsAt: "2000-01-01T00:00:00Z",
      endsAt: "2999-01-01T00:00:00Z",
    });
    expect(await reserve(past, booking)).toBe("expired");
    expect(await reserve(future, booking)).toBe("not_started");
    expect(await reserve(open, booking)).toBe("ok");
  });
});

describe("reserve_coupon: the booking guard raises, and nothing moves", () => {
  test.each([
    ["a cancelled booking", { status: "cancelled" }],
    ["a confirmed booking", { status: "confirmed" }],
    ["a draft", { status: "draft" }],
    ["a completed booking", { status: "completed" }],
    ["a pending booking already paid", { paymentStatus: "paid" }],
    [
      "a pending booking with a deposit paid",
      { paymentStatus: "deposit_paid" },
    ],
    ["a pending booking refunded", { paymentStatus: "refunded" }],
  ])("%s never gets a redemption", async (_label, init) => {
    const coupon = await newCoupon();
    const booking = await newBooking(init);
    expect(await sqlstate(() => reserve(coupon, booking))).toBe("23514");
    expect(await redemptions()).toEqual([]);
  });

  test("a booking that is not there raises", async () => {
    const coupon = await newCoupon();
    expect(await sqlstate(() => reserve(coupon, NIL))).toBe("23514");
    expect(await redemptions()).toEqual([]);
  });

  test("a use is never REWRITTEN once the booking is settled", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    await reserve(coupon, booking, "ana@x.com", 10_000, 1_000, 9_000);
    const before = await redemptions();
    for (const status of ["confirmed", "cancelled"]) {
      await q("UPDATE bookings SET status = $1 WHERE id = $2", [
        status,
        booking,
      ]);
      expect(
        await sqlstate(() =>
          reserve(coupon, booking, "ana@x.com", 20_000, 5_000, 15_000),
        ),
      ).toBe("23514");
    }
    expect(await redemptions()).toEqual(before);
  });

  test("the e-mail must be the booking's own, whatever the case or the spaces", async () => {
    const coupon = await newCoupon({ maxPerClient: 1 });
    const booking = await newBooking({ email: "Ana@X.com" });
    expect(await sqlstate(() => reserve(coupon, booking, "bea@x.com"))).toBe(
      "23514",
    );
    expect(await redemptions()).toEqual([]);
    expect(await reserve(coupon, booking, "  ANA@x.com  ")).toBe("ok");
  });

  test("a NULL e-mail raises", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    expect(
      await sqlstate(() =>
        q("SELECT reserve_coupon($1, $2, NULL, 10000, 1000, 9000)", [
          coupon,
          booking,
        ]),
      ),
    ).toBe("23514");
    expect(await redemptions()).toEqual([]);
  });

  test("the function only strips ASCII spaces: a tab or a no-break space is the caller's to remove", async () => {
    // normalizeEmail (app/utils/contact.ts) trims all whitespace; the caller
    // must pass the address already normalised, or this raises.
    const coupon = await newCoupon();
    const booking = await newBooking({ email: "ana@x.com" });
    expect(await sqlstate(() => reserve(coupon, booking, "\tana@x.com"))).toBe(
      "23514",
    );
    expect(await sqlstate(() => reserve(coupon, booking, "ana@x.com "))).toBe(
      "23514",
    );
    expect(await redemptions()).toEqual([]);
  });
});

describe("reserve_coupon: the booking must carry the coupon being reserved", () => {
  test("a stale reservation after the other tab swapped to B and reserved B answers `changed` and leaves B's use untouched", async () => {
    const a = await newCoupon({ code: "COUPONA" });
    const b = await newCoupon({ code: "COUPONB", maxPerClient: 1 });
    const booking = await newBooking({ email: "ana@x.com" });
    // The checkout of tab 1 read coupon A... and tab 2 swapped to B and took
    // its use before tab 1's call reached the database.
    expect(await reserve(b, booking, "ana@x.com", 10_000, 2_000, 8_000)).toBe(
      "ok",
    );
    const before = await redemptions();
    expect(before).toHaveLength(1);
    expect(await reserveStale(a, booking)).toBe("changed");
    // B's row is exactly what it was: not replaced by A's.
    expect(await redemptions()).toEqual(before);
    expect(before[0]).toMatchObject({
      coupon_id: b,
      code: "COUPONB",
      discount_cents: 2_000,
      final_cents: 8_000,
    });
  });

  test("so B's per-client limit holds: a second booking of the same client on B is `client_limit`, which a replaced row would have let through", async () => {
    const a = await newCoupon({ code: "COUPONA" });
    const b = await newCoupon({ code: "COUPONB", maxPerClient: 1 });
    const first = await newBooking({ email: "ana@x.com" });
    const second = await newBooking({ email: "ana@x.com" });
    expect(await reserve(b, first)).toBe("ok");
    expect(await reserveStale(a, first)).toBe("changed");
    // B's use is still hers, on the first booking.
    expect(await reserve(b, second)).toBe("client_limit");
    expect((await redemptions()).map((row) => row.booking_id)).toEqual([first]);
  });

  test("a stale reservation after the coupon was REMOVED answers `changed` and leaves no use that no booking carries", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    await carry(booking, coupon);
    // Tab 2 took it off before tab 1's call arrived.
    await carry(booking, null);
    expect(await reserveStale(coupon, booking)).toBe("changed");
    expect(await redemptions()).toEqual([]);
  });

  test("a booking that never chose any coupon is the same: `changed`, nothing written", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    expect(await reserveStale(coupon, booking)).toBe("changed");
    expect(await redemptions()).toEqual([]);
  });

  test("when the booking carries the coupon the answer is what it always was", async () => {
    const coupon = await newCoupon({ maxRedemptions: 1 });
    const booking = await newBooking();
    await carry(booking, coupon);
    expect(await reserveStale(coupon, booking)).toBe("ok");
    expect(await redemptions()).toHaveLength(1);
  });

  test("it is an answer and never a raise, and it is read AFTER the booking guard and BEFORE the coupon's own state", async () => {
    const a = await newCoupon({ code: "COUPONA", active: false });
    const b = await newCoupon({ code: "COUPONB" });
    // A coupon that is off, on a booking that carries another one: the
    // booking has moved, so `changed` and not `inactive`.
    const open = await newBooking();
    await carry(open, b);
    expect(await reserveStale(a, open)).toBe("changed");
    // A booking that is not open still RAISES, whatever it carries.
    const paid = await newBooking({ paymentStatus: "paid" });
    await carry(paid, b);
    expect(await sqlstate(() => reserveStale(a, paid))).toBe("23514");
    // And an unknown coupon is `not_found` before anything about the booking.
    expect(await reserveStale(NIL, open)).toBe("not_found");
  });
});

describe("reserve_coupon: bad amounts raise 23514 and write nothing", () => {
  test.each([
    ["under 1 EUR left to pay", 5_000, 4_950, 50],
    [
      "exactly one cent short of the minimum",
      10_000,
      10_000 - (MIN_CHARGE_CENTS - 1),
      MIN_CHARGE_CENTS - 1,
    ],
    ["amounts that do not add up", 10_000, 1_000, 8_000],
    ["nothing taken off", 10_000, 0, 10_000],
    ["a negative discount", 10_000, -500, 10_500],
  ])("%s", async (_label, list, discount, final) => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    expect(
      await sqlstate(() =>
        reserve(coupon, booking, "ana@x.com", list, discount, final),
      ),
    ).toBe("23514");
    expect(await redemptions()).toEqual([]);
  });

  test("the minimum itself is accepted", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    expect(
      await reserve(
        coupon,
        booking,
        "ana@x.com",
        10_000,
        10_000 - MIN_CHARGE_CENTS,
        MIN_CHARGE_CENTS,
      ),
    ).toBe("ok");
  });

  test("a NULL amount raises and writes nothing", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    expect(
      await sqlstate(() =>
        reserve(coupon, booking, "ana@x.com", null, 1_000, 9_000),
      ),
    ).toBe("23502");
    expect(await redemptions()).toEqual([]);
  });
});

describe("the tables: every CHECK and key", () => {
  type Row = {
    code: string;
    name: string;
    type: string;
    value: number;
    services: string;
    tiers: string;
    starts: string | null;
    ends: string | null;
    maxRedemptions: number | null;
    maxPerClient: number;
    eligibility: string;
  };
  const base: Row = {
    code: "VALIDCODE",
    name: "a name",
    type: "percent",
    value: 10,
    services: "{}",
    tiers: "{}",
    starts: null,
    ends: null,
    maxRedemptions: null,
    maxPerClient: 1,
    eligibility: '{"kind":"everyone"}',
  };
  const insert = (over: Partial<Row>) => {
    const r = { ...base, ...over };
    return q(
      `INSERT INTO coupons (code, name, discount_type, discount_value, service_ids,
         tier_ids, starts_at, ends_at, max_redemptions, max_per_client, eligibility)
       VALUES ($1, $2, $3, $4, $5::text[], $6::uuid[], $7, $8, $9, $10, $11::jsonb)`,
      [
        r.code,
        r.name,
        r.type,
        r.value,
        r.services,
        r.tiers,
        r.starts,
        r.ends,
        r.maxRedemptions,
        r.maxPerClient,
        r.eligibility,
      ],
    );
  };

  test.each<[string, Partial<Row>]>([
    ["percent 0", { value: 0 }],
    ["percent 100", { value: 100 }],
    ["percent -5", { value: -5 }],
    ["fixed 0", { type: "fixed", value: 0 }],
    ["fixed -1", { type: "fixed", value: -1 }],
    ["an unknown type", { type: "free" }],
    ["a lower case code", { code: "abc" }],
    ["a 2-character code", { code: "AB" }],
    ["a 33-character code", { code: "A".repeat(33) }],
    ["a code with a space", { code: "AB C" }],
    ["a code with an accent", { code: "ÑANDÚ" }],
    ["a code with a trailing newline", { code: "ABC\n" }],
    ["a blank name", { name: "   " }],
    ["an 81-character name", { name: "n".repeat(81) }],
    [
      "ends at the instant it starts",
      { starts: "2026-12-01T00:00:00Z", ends: "2026-12-01T00:00:00Z" },
    ],
    [
      "ends before it starts",
      { starts: "2026-12-02T00:00:00Z", ends: "2026-12-01T00:00:00Z" },
    ],
    ["no redemptions allowed", { maxRedemptions: 0 }],
    ["no use per client", { maxPerClient: 0 }],
    ["an eligibility that is an empty object", { eligibility: "{}" }],
    ["an eligibility with no kind", { eligibility: '{"foo":1}' }],
    ["an eligibility that is an array", { eligibility: "[]" }],
    ["an eligibility that is JSON null", { eligibility: "null" }],
    ["an eligibility kind that is a number", { eligibility: '{"kind":5}' }],
    ["an eligibility kind that is null", { eligibility: '{"kind":null}' }],
    ["an unknown eligibility kind", { eligibility: '{"kind":"vip"}' }],
    ["a NULL among the services", { services: "{a,NULL}" }],
    ["a NULL among the session types", { tiers: "{NULL}" }],
  ])("coupons refuses %s", async (_label, over) => {
    expect(await sqlstate(() => insert(over))).toBe("23514");
  });

  test.each<[string, Partial<Row>]>([
    ["percent 1", { value: 1 }],
    ["percent 99", { value: 99 }],
    ["fixed 1 cent", { type: "fixed", value: 1 }],
    ["a code of 3", { code: "A_B" }],
    ["a code of 32 with digits and dashes", { code: "A-9_".repeat(8) }],
    [
      "a window of one second",
      { starts: "2026-12-01T00:00:00Z", ends: "2026-12-01T00:00:01Z" },
    ],
    ["only an end", { ends: "2026-12-01T00:00:00Z" }],
    [
      "eligibility by conditions",
      { eligibility: '{"kind":"conditions","conditions":{}}' },
    ],
    [
      "eligibility by segment",
      { eligibility: '{"kind":"segment","segmentId":"x"}' },
    ],
    [
      "services and session types",
      { services: "{manual-therapies,facial}", tiers: `{${NIL}}` },
    ],
  ])("coupons accepts %s", async (_label, over) => {
    expect(await sqlstate(() => insert(over))).toBe("none");
  });

  test("a code is unique", async () => {
    await insert({});
    expect(await sqlstate(() => insert({}))).toBe("23505");
  });

  test("a new coupon is on, for everybody, for everything, once per client", async () => {
    await q(
      "INSERT INTO coupons (code, name, discount_type, discount_value) VALUES ('DEFAULTS', 'd', 'percent', 5)",
    );
    const [row] = await q<Record<string, unknown>>(
      `SELECT eligibility, service_ids, tier_ids, max_per_client, max_redemptions,
              active, starts_at, ends_at, created_by FROM coupons`,
    );
    expect(row).toEqual({
      eligibility: { kind: "everyone" },
      service_ids: [],
      tier_ids: [],
      max_per_client: 1,
      max_redemptions: null,
      active: true,
      starts_at: null,
      ends_at: null,
      created_by: null,
    });
  });

  const redemption = (
    over: Record<string, unknown>,
    booking: string,
    coupon: string,
  ) => {
    const r = {
      email: "ana@x.com",
      list: 10_000,
      discount: 1_000,
      final: 9_000,
      ...over,
    };
    return q(
      `INSERT INTO coupon_redemptions (coupon_id, booking_id, email, code, list_cents, discount_cents, final_cents)
       VALUES ($1, $2, $3, 'X', $4, $5, $6)`,
      [coupon, booking, r.email, r.list, r.discount, r.final],
    );
  };

  test.each<[string, Record<string, unknown>]>([
    ["an e-mail in capitals", { email: "Ana@x.com" }],
    ["an e-mail with a space around it", { email: " ana@x.com" }],
    ["an empty e-mail", { email: "" }],
    [
      "less than the minimum left to pay",
      { list: 10_000, discount: 10_000 - 99, final: 99 },
    ],
    ["no discount", { list: 10_000, discount: 0, final: 10_000 }],
    ["amounts that do not add up", { final: 8_999 }],
  ])("a redemption refuses %s", async (_label, over) => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    expect(await sqlstate(() => redemption(over, booking, coupon))).toBe(
      "23514",
    );
  });

  test("a booking has one redemption, even written by hand", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    await redemption({}, booking, coupon);
    expect(await sqlstate(() => redemption({}, booking, coupon))).toBe("23505");
  });

  test("a redemption goes with its booking; a coupon a booking points at, or one that was used, cannot be deleted", async () => {
    const used = await newCoupon();
    const chosen = await newCoupon();
    const free = await newCoupon();
    const booking = await newBooking();
    const other = await newBooking();
    await reserve(used, booking);
    await q("UPDATE bookings SET coupon_id = $1 WHERE id = $2", [
      chosen,
      other,
    ]);
    // ON DELETE RESTRICT (SQLSTATE 23001) on both: nothing silently empties
    // the coupon a client was shown.
    expect(
      await sqlstate(() => q("DELETE FROM coupons WHERE id = $1", [used])),
    ).toBe("23001");
    expect(
      await sqlstate(() => q("DELETE FROM coupons WHERE id = $1", [chosen])),
    ).toBe("23001");
    expect(
      await sqlstate(() => q("DELETE FROM coupons WHERE id = $1", [free])),
    ).toBe("none");
    await q("DELETE FROM bookings WHERE id = $1", [booking]);
    expect(await redemptions()).toEqual([]);
    expect(
      await sqlstate(() => q("DELETE FROM coupons WHERE id = $1", [used])),
    ).toBe("none");
  });

  test("a deleted contact only empties the link", async () => {
    const [contact] = await q<{ id: string }>(
      "INSERT INTO contacts (email) VALUES ('ana@x.com') RETURNING id",
    );
    const coupon = await newCoupon();
    const booking = await newBooking({ contactId: contact.id });
    await reserve(coupon, booking);
    await q("DELETE FROM contacts WHERE id = $1", [contact.id]);
    expect((await redemptions())[0].contact_id).toBeNull();
  });
});

describe("closed to the browser's roles", () => {
  test("row level security is on for both, and no policy exists", async () => {
    const tables = await q<{ relname: string; relrowsecurity: boolean }>(
      `SELECT relname, relrowsecurity FROM pg_class
       WHERE relnamespace = 'public'::regnamespace
         AND relname IN ('coupons', 'coupon_redemptions') ORDER BY 1`,
    );
    expect(tables).toEqual([
      { relname: "coupon_redemptions", relrowsecurity: true },
      { relname: "coupons", relrowsecurity: true },
    ]);
    expect(
      await q(
        "SELECT * FROM pg_policies WHERE tablename IN ('coupons', 'coupon_redemptions')",
      ),
    ).toEqual([]);
  });

  test.each(["anon", "authenticated"] as const)(
    "%s reads nothing, writes nothing, and cannot call the function",
    async (role) => {
      const coupon = await newCoupon({ code: "SECRETONE" });
      const booking = await newBooking();
      await reserve(coupon, booking);
      expect(await redemptions()).toHaveLength(1);

      await as(role, async () => {
        // SELECT is granted, and row level security with no policy answers zero rows.
        expect(await q("SELECT * FROM coupons")).toEqual([]);
        expect(await q("SELECT * FROM coupon_redemptions")).toEqual([]);
        for (const statement of [
          "INSERT INTO coupons (code, name, discount_type, discount_value) VALUES ('HACKED', 'n', 'percent', 99)",
          "UPDATE coupons SET active = false",
          "DELETE FROM coupons",
          "INSERT INTO coupon_redemptions (coupon_id, booking_id, email, code, list_cents, discount_cents, final_cents) VALUES (gen_random_uuid(), gen_random_uuid(), 'a@x.com', 'X', 10000, 1000, 9000)",
          "UPDATE coupon_redemptions SET discount_cents = 1",
          "DELETE FROM coupon_redemptions",
        ]) {
          expect(await sqlstate(() => q(statement))).toBe("42501");
        }
        expect(await sqlstate(() => reserve(coupon, booking))).toBe("42501");
      });
      expect(await redemptions()).toHaveLength(1);
    },
  );

  test("the table-level privileges: the browser roles keep SELECT only, the owner everything", async () => {
    const rows = await q<{
      tbl: string;
      role: string;
      s: boolean;
      i: boolean;
      u: boolean;
      d: boolean;
    }>(
      `SELECT t.tbl, r.role,
              has_table_privilege(r.role, t.tbl, 'SELECT') AS s,
              has_table_privilege(r.role, t.tbl, 'INSERT') AS i,
              has_table_privilege(r.role, t.tbl, 'UPDATE') AS u,
              has_table_privilege(r.role, t.tbl, 'DELETE') AS d
       FROM (VALUES ('public.coupons'), ('public.coupon_redemptions')) AS t(tbl)
       CROSS JOIN (VALUES ('anon'), ('authenticated'), ('project_admin')) AS r(role)
       ORDER BY 1, 2`,
    );
    expect(rows).toHaveLength(6);
    for (const row of rows) {
      const owner = row.role === "project_admin";
      expect([row.s, row.i, row.u, row.d]).toEqual([true, owner, owner, owner]);
    }
  });
});

describe("release_coupon_use: a booking that carries no coupon stops holding a use, and only then", () => {
  test("it is not a definer, returns nothing, fixes its path, and only the owner may run it", async () => {
    const [fn] = await q<{
      prosecdef: boolean;
      provolatile: string;
      proacl: string;
      proconfig: string[];
      ret: string;
    }>(
      `SELECT prosecdef, provolatile, proacl::text, proconfig,
              pg_get_function_result(oid) AS ret
       FROM pg_proc WHERE proname = 'release_coupon_use'`,
    );
    expect(fn.prosecdef).toBe(false);
    expect(fn.provolatile).toBe("v");
    expect(fn.ret).toBe("void");
    expect(fn.proacl).toBe("{project_admin=X/project_admin}");
    expect(fn.proconfig).toEqual(["search_path=public, pg_catalog"]);
  });

  test("a booking with no coupon loses its row (the use of an earlier order, now priced without it)", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    await reserve(coupon, booking);
    expect(await redemptions()).toHaveLength(1);
    // She took the coupon off (`setBookingCoupon` writes `coupon_id` and
    // never the use): the booking carries no coupon, and the row goes.
    await carry(booking, null);
    await release(booking);
    expect(await redemptions()).toEqual([]);
    // And the coupon is free again for somebody else's one-use turn.
    const other = await newBooking({ email: "bea@x.com" });
    expect(await reserve(coupon, other, "bea@x.com")).toBe("ok");
  });

  test("a booking that carries a coupon KEEPS its row: a live use is never freed", async () => {
    const coupon = await newCoupon({ maxRedemptions: 1 });
    const booking = await newBooking();
    await reserve(coupon, booking);
    // Another tab applied the coupon and reserved between the checkout's
    // write and its release: the row is a live use.
    await carry(booking, coupon);
    await release(booking);
    expect(await redemptions()).toHaveLength(1);
    // So the coupon stays used up for everybody else.
    const other = await newBooking({ email: "bea@x.com" });
    expect(await reserve(coupon, other, "bea@x.com")).toBe("exhausted");
  });

  test("whichever coupon the booking carries, it keeps the row (even another coupon's)", async () => {
    const first = await newCoupon();
    const second = await newCoupon();
    const booking = await newBooking();
    await reserve(first, booking);
    await carry(booking, second);
    await release(booking);
    expect(await redemptions()).toHaveLength(1);
  });

  test("a booking that is not there is a no-op, never an error, and nobody else's row moves", async () => {
    const coupon = await newCoupon({ maxPerClient: 2 });
    const booking = await newBooking();
    await reserve(coupon, booking);
    expect(await sqlstate(() => release(NIL))).toBe("none");
    expect(await redemptions()).toHaveLength(1);
  });

  test("it deletes that booking's row and no other, and a booking with no row is a no-op", async () => {
    const coupon = await newCoupon({ maxPerClient: 2 });
    const mine = await newBooking({ email: "ana@x.com" });
    const hers = await newBooking({ email: "ana@x.com" });
    const bare = await newBooking({ email: "ana@x.com" });
    await reserve(coupon, mine);
    await reserve(coupon, hers);
    await release(bare);
    expect(await redemptions()).toHaveLength(2);
    await carry(mine, null);
    await release(mine);
    expect((await redemptions()).map((row) => row.booking_id)).toEqual([hers]);
  });

  test("it is idempotent: a retry of the same request deletes nothing more and raises nothing", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    await reserve(coupon, booking);
    await carry(booking, null);
    await release(booking);
    expect(await sqlstate(() => release(booking))).toBe("none");
    expect(await redemptions()).toEqual([]);
  });

  test("it does not look at the booking's state: a settled booking with no coupon is released too (the checkout only calls it for an open one)", async () => {
    const coupon = await newCoupon();
    const booking = await newBooking();
    await reserve(coupon, booking);
    await q("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [
      booking,
    ]);
    await carry(booking, null);
    await release(booking);
    expect(await redemptions()).toEqual([]);
  });

  test.each(["anon", "authenticated"] as const)(
    "%s cannot call it, and the row is still there",
    async (role) => {
      const coupon = await newCoupon();
      const booking = await newBooking();
      await reserve(coupon, booking);
      await as(role, async () => {
        expect(await sqlstate(() => release(booking))).toBe("42501");
      });
      expect(await redemptions()).toHaveLength(1);
    },
  );

  test("EXECUTE is closed to PUBLIC, anon and authenticated, open to the owner", async () => {
    const rows = await q<{ role: string; can: boolean }>(
      `SELECT r.role, has_function_privilege(r.role, p.oid, 'EXECUTE') AS can
       FROM pg_proc p
       CROSS JOIN (VALUES ('anon'), ('authenticated'), ('project_admin')) AS r(role)
       WHERE p.proname = 'release_coupon_use' ORDER BY 1`,
    );
    expect(rows).toEqual([
      { role: "anon", can: false },
      { role: "authenticated", can: false },
      { role: "project_admin", can: true },
    ]);
  });
});

describe("the migration agrees with rules.ts, run for run", () => {
  test("a percent is accepted by the database exactly when rules.ts applies it", async () => {
    for (const value of [-1, 0, 1, 50, 99, 100, 101]) {
      const rule =
        couponDiscountCents(
          { discount_type: "percent", discount_value: value },
          10_000_000,
        ) !== null;
      sequence += 1;
      const database =
        (await sqlstate(() =>
          q(
            "INSERT INTO coupons (code, name, discount_type, discount_value) VALUES ($1, 'p', 'percent', $2)",
            [`PCT${sequence}`, value],
          ),
        )) === "none";
      expect({ value, database }).toEqual({ value, database: rule });
    }
  });

  test("a fixed amount is accepted by the database exactly when rules.ts applies it", async () => {
    for (const value of [-1, 0, 1, 500]) {
      const rule =
        couponDiscountCents(
          { discount_type: "fixed", discount_value: value },
          10_000,
        ) !== null;
      sequence += 1;
      const database =
        (await sqlstate(() =>
          q(
            "INSERT INTO coupons (code, name, discount_type, discount_value) VALUES ($1, 'f', 'fixed', $2)",
            [`FIX${sequence}`, value],
          ),
        )) === "none";
      expect({ value, database }).toEqual({ value, database: rule });
    }
  });

  test("what is left to pay: the database and rules.ts draw the line at the same cent", async () => {
    const list = 10_000;
    for (const left of [
      MIN_CHARGE_CENTS - 1,
      MIN_CHARGE_CENTS,
      MIN_CHARGE_CENTS + 1,
    ]) {
      const discount = list - left;
      const rule =
        couponDiscountCents(
          { discount_type: "fixed", discount_value: discount },
          list,
        ) !== null;
      const coupon = await newCoupon();
      const booking = await newBooking();
      const database =
        (await sqlstate(() =>
          reserve(coupon, booking, "ana@x.com", list, discount, left),
        )) === "none";
      expect({ left, database }).toEqual({ left, database: rule });
    }
  });

  test("a code is accepted by the database exactly when COUPON_CODE_PATTERN matches it", async () => {
    for (const code of [
      "ABC",
      "AB",
      "A".repeat(32),
      "A".repeat(33),
      "abc",
      "AB C",
      "A_B-C",
      "ÑANDÚ",
      "ABC\n",
      "A.B",
      "0-9",
      "",
    ]) {
      const rule = COUPON_CODE_PATTERN.test(code);
      const database =
        (await sqlstate(() =>
          q(
            "INSERT INTO coupons (code, name, discount_type, discount_value) VALUES ($1, 'c', 'percent', 5)",
            [code],
          ),
        )) === "none";
      expect({ code, database }).toEqual({ code, database: rule });
    }
  });
});
