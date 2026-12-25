import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261225_gift_redeem_online.sql`, applied as it is
 * (twice) to a Postgres in memory over the real `gift_cards` migration and
 * stand-ins of `bookings` and `coupon_redemptions`, and called as the server
 * does (`service_role`). Two people racing for one card cannot be shown here
 * (PGlite is one session): the row locks decide that, and what is tested is
 * the second call after the first.
 */
const DIR = join(import.meta.dir, "..", "..", "..", "insforge", "migrations");
const file = (name: string) => readFileSync(join(DIR, name), "utf8");
const source = file("20261225_gift_redeem_online.sql");

const ESPIRA = "11111111-1111-4111-8111-111111111111";
const AURUM = "11111111-1111-4111-8111-222222222222";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const OTHER = "22222222-2222-4222-8222-333333333333";
const COUPON = "44444444-4444-4444-8444-444444444444";
const CODE = "ESS-ABCDEFGH";

let db: PGlite;
const one = async <T = Record<string, unknown>>(sql: string) =>
  (await db.query<T>(sql)).rows[0]!;

async function redeem(code = CODE, booking = BOOKING): Promise<string> {
  await db.exec("SET ROLE service_role");
  try {
    return (
      await db.query<{ answer: string }>(
        "SELECT redeem_gift_card($1, $2) AS answer",
        [code, booking],
      )
    ).rows[0]!.answer;
  } finally {
    await db.exec("RESET ROLE; SET ROLE app_owner");
  }
}

const booking = (id = BOOKING) =>
  one(
    `SELECT status, payment_status, payment_mode, amount_paid_eur::float AS paid,
            price_eur::float AS price, coupon_id
     FROM bookings WHERE id = '${id}'`,
  );
const card = () =>
  one("SELECT status, redeemed_booking_id, redeemed_at FROM gift_cards");

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE app_owner NOLOGIN;
    GRANT ALL ON SCHEMA public TO app_owner;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
      GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
      GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    GRANT USAGE ON SCHEMA auth TO app_owner;
    GRANT REFERENCES ON auth.users TO app_owner;
    SET ROLE app_owner;
    CREATE TABLE service_tiers (id uuid PRIMARY KEY, label text);
    INSERT INTO service_tiers VALUES ('${ESPIRA}', 'Espira'), ('${AURUM}', 'Aurum');
    CREATE TABLE bookings (
      id uuid PRIMARY KEY, tier_id uuid, status text, payment_status text,
      payment_mode text, price_eur numeric, amount_paid_eur numeric DEFAULT 0,
      coupon_id uuid,
      CONSTRAINT bookings_payment_mode_check
        CHECK (payment_mode IS NULL OR payment_mode IN ('deposit','full','bonus','none'))
    );
    CREATE TABLE coupon_redemptions (id int, booking_id uuid);
  `);
  await db.exec(file("20261207_gift_cards.sql"));
  await db.exec(file("20261225_gift_cards_desk.sql"));
  await db.exec(source);
  await db.exec(source);
}, 60_000);

beforeEach(async () => {
  await db.exec(`
    RESET ROLE; SET ROLE app_owner;
    DELETE FROM coupon_redemptions; DELETE FROM gift_cards; DELETE FROM bookings;
    INSERT INTO bookings (id, tier_id, status, payment_status, payment_mode, price_eur, coupon_id)
    VALUES ('${BOOKING}', '${ESPIRA}', 'pending', 'pending', 'full', 70, '${COUPON}'),
           ('${OTHER}', '${ESPIRA}', 'pending', 'pending', 'full', 70, NULL);
    INSERT INTO coupon_redemptions VALUES (1, '${BOOKING}'), (2, '${OTHER}');
    INSERT INTO gift_cards (tier_id, service_id, treatment_name, treatment_minutes,
      price_cents, sender_name, sender_email, recipient_name, recipient_email,
      locale, redsys_order, code, status, amount_paid_cents, paid_at, expires_at)
    VALUES ('${ESPIRA}', 'manual-therapies', 'Espira', 30, 7000, 'Ana',
      'ana@example.test', 'Lucía', 'lucia@example.test', 'es', '12345678G001',
      '${CODE}', 'paid', 7000, now(), (now() AT TIME ZONE 'Atlantic/Canary')::date);
  `);
});

afterAll(async () => {
  await db.close();
});

describe("the file", () => {
  test("says on its first line when it was applied", () => {
    expect(source.split("\n")[0]).toStartWith(
      "-- APPLIED to the live database on 2026-12-25",
    );
  });

  test("the function is the server's alone, and not a definer", async () => {
    expect(
      await one(`
        SELECT prosecdef,
          has_function_privilege('anon', oid, 'EXECUTE') AS anon,
          has_function_privilege('authenticated', oid, 'EXECUTE') AS authenticated,
          has_function_privilege('service_role', oid, 'EXECUTE') AS service
        FROM pg_proc WHERE proname = 'redeem_gift_card'`),
    ).toEqual({
      prosecdef: false,
      anon: false,
      authenticated: false,
      service: true,
    });
  });
});

describe("a good card", () => {
  test("on its last day it still pays: the booking is confirmed and paid with no money, its coupon and that use go", async () => {
    expect(await redeem()).toBe("ok");
    expect(await booking()).toEqual({
      status: "confirmed",
      payment_status: "paid",
      payment_mode: "gift",
      paid: 0,
      price: 70,
      coupon_id: null,
    });
    const after = await card();
    expect(after).toMatchObject({
      status: "redeemed",
      redeemed_booking_id: BOOKING,
    });
    expect(after.redeemed_at).not.toBeNull();
    expect(
      (await db.query("SELECT booking_id FROM coupon_redemptions")).rows,
    ).toEqual([{ booking_id: OTHER }]);
  });

  test("asked again for the same booking it says so; for another one it is used", async () => {
    expect(await redeem()).toBe("ok");
    expect(await redeem()).toBe("already");
    expect(await redeem(CODE, OTHER)).toBe("used");
    expect(await booking(OTHER)).toMatchObject({
      status: "pending",
      payment_mode: "full",
    });
  });

  test("after a payment the bank refused, too", async () => {
    await db.exec("UPDATE bookings SET payment_status = 'failed'");
    expect(await redeem()).toBe("ok");
  });

  test("a booking cancelled late keeps its card: it is spent", async () => {
    await redeem();
    await db.exec("UPDATE bookings SET status = 'cancelled'");
    expect(await redeem()).toBe("used");
  });
});

describe("what is refused writes nothing", () => {
  const refused = async (answer: string, code = CODE, id = BOOKING) => {
    const before = [
      (await db.query("SELECT * FROM bookings ORDER BY id")).rows,
      (await db.query("SELECT * FROM gift_cards")).rows,
      (await db.query("SELECT * FROM coupon_redemptions ORDER BY id")).rows,
    ];
    expect(await redeem(code, id)).toBe(answer);
    expect([
      (await db.query("SELECT * FROM bookings ORDER BY id")).rows,
      (await db.query("SELECT * FROM gift_cards")).rows,
      (await db.query("SELECT * FROM coupon_redemptions ORDER BY id")).rows,
    ]).toEqual(before);
  };

  test("a code nobody has, and a cancelled card", async () => {
    await refused("not_found", "ESS-ZZZZZZZZ");
    await db.exec("UPDATE gift_cards SET status = 'cancelled'");
    await refused("not_found");
  });

  test("a card past its last day", async () => {
    await db.exec("UPDATE gift_cards SET expires_at = expires_at - 1");
    await refused("expired");
  });

  test("a card for another session type", async () => {
    await db.exec(`UPDATE gift_cards SET tier_id = '${AURUM}'`);
    await refused("wrong_treatment");
  });

  test("a booking that is not waiting for its payment, or already has money", async () => {
    for (const set of [
      "status = 'draft'",
      "status = 'cancelled'",
      "status = 'confirmed'",
      "payment_status = 'paid'",
      "payment_status = NULL",
      "amount_paid_eur = 35",
    ]) {
      await db.exec(
        `UPDATE bookings SET status = 'pending', payment_status = 'pending', amount_paid_eur = 0;
         UPDATE bookings SET ${set}`,
      );
      await refused("not_open");
    }
    await refused("not_open", CODE, COUPON);
  });
});
