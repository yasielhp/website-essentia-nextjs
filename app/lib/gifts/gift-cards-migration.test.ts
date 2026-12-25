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
 * `insforge/migrations/20261207_gift_cards.sql`, applied as it is (twice: it
 * can be run again) to a Postgres in memory that has the roles Supabase has:
 *
 *   - `app_owner`    the owner of the tables (`postgres` on the VPS);
 *   - `anon`, `authenticated`  the browser's two roles, holding every
 *     privilege on every new table BY DEFAULT, as Supabase's default
 *     privileges give them (so what the file revokes is real);
 *   - `service_role` NOT the owner, with BYPASSRLS and, like the browser's
 *     roles, EVERY privilege by default, as the VPS's default privileges give
 *     it (seen on 2026-12-07): what it can do afterwards is what the file
 *     left it, so "never deletes" is the file's doing;
 *   - `stranger`     a role nobody granted anything: what PUBLIC would give.
 *
 * Then each role does what the code does, and what it must not be able to do.
 * What it cannot show: two notifications racing for one card (PGlite is one
 * session; the conditional UPDATE and the unique constraints decide them, and
 * the sequential repeat is what is tested).
 */
const FILE = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "insforge",
  "migrations",
  "20261207_gift_cards.sql",
);
const source = readFileSync(FILE, "utf8");
const desk = readFileSync(
  join(FILE, "..", "20261225_gift_cards_desk.sql"),
  "utf8",
);

const MEMBER = "33333333-3333-4333-8333-333333333333";

let db: PGlite;

type Role = "anon" | "authenticated" | "service_role" | "stranger";

/** The SQLSTATE a statement fails with, "none" if it does not. */
async function sqlstate(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? "no code";
  }
}

/** Runs as one role (never the owner), and always comes back to the owner. */
async function as<T>(role: Role, run: () => Promise<T>): Promise<T> {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  try {
    return await run();
  } finally {
    await db.exec("RESET ROLE; SET ROLE app_owner");
  }
}

const rows = async <T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> => (await db.query<T>(sql, params)).rows;

const TIER = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";

let counter = 0;

/** A new pending card, as the checkout writes it. */
function pending(over: Record<string, unknown> = {}): Record<string, unknown> {
  counter += 1;
  return {
    tier_id: TIER,
    service_id: "manual-therapies",
    treatment_name: "Espira",
    treatment_minutes: 30,
    price_cents: 7000,
    sender_name: "Ana",
    sender_email: "ana@example.test",
    recipient_name: "Lucía",
    recipient_email: "lucia@example.test",
    message: "Para ti",
    deliver_on: null,
    locale: "es",
    redsys_order: `1234567${counter}G001`,
    ...over,
  };
}

/** `INSERT` of the given columns, as an object, returning the id. */
async function insert(card: Record<string, unknown>): Promise<string> {
  const keys = Object.keys(card);
  const result = await rows<{ id: string }>(
    `INSERT INTO public.gift_cards (${keys.join(", ")}) VALUES (${keys
      .map((_, i) => `$${i + 1}`)
      .join(", ")}) RETURNING id`,
    keys.map((key) => card[key]),
  );
  return result[0]!.id;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE stranger NOLOGIN;
    CREATE ROLE app_owner NOLOGIN;
    GRANT ALL ON SCHEMA public TO app_owner;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, stranger;
    ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
      GRANT ALL ON TABLES TO anon, authenticated, service_role;
    SET ROLE app_owner;
    RESET ROLE;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    GRANT USAGE ON SCHEMA auth TO app_owner;
    GRANT REFERENCES ON auth.users TO app_owner;
    INSERT INTO auth.users VALUES ('${MEMBER}');
    SET ROLE app_owner;
    CREATE TABLE service_tiers (id uuid PRIMARY KEY, label text);
    CREATE TABLE bookings (id uuid PRIMARY KEY);
    INSERT INTO service_tiers VALUES ('${TIER}', 'Espira');
    INSERT INTO bookings VALUES ('${BOOKING}');
  `);
  await db.exec(source);
  await db.exec(source);
  await db.exec(desk);
  await db.exec(desk);
}, 60_000);

beforeEach(async () => {
  await db.exec(
    "RESET ROLE; SET ROLE app_owner; DELETE FROM gift_cards; INSERT INTO bookings VALUES ('" +
      BOOKING +
      "') ON CONFLICT DO NOTHING",
  );
});

afterAll(async () => {
  await db.close();
});

describe("the file", () => {
  test("says on its first line that it is applied", () => {
    expect(source.split("\n")[0]).toMatch(
      /^-- APPLIED to the live database on 2026-12-07 /,
    );
  });

  test("runs in one transaction and has a rollback block", () => {
    expect(source).toMatch(/^BEGIN;$/m);
    expect(source).toMatch(/^COMMIT;$/m);
    expect(source).toMatch(/^-- ROLLBACK/m);
  });

  test("creates no function and touches no other table", () => {
    expect(source).not.toMatch(/CREATE (OR REPLACE )?FUNCTION/i);
    expect(source).not.toMatch(/ALTER TABLE (public\.)?bookings/i);
    expect(source).not.toMatch(/ALTER TABLE (public\.)?service_tiers/i);
  });

  test("applied twice leaves the table and its indexes once", async () => {
    expect(
      await rows(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = 'gift_cards'",
      ),
    ).toHaveLength(1);
    expect(
      await rows(
        "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'gift_cards' ORDER BY 1",
      ),
    ).toEqual([
      { indexname: "gift_cards_code_key" },
      { indexname: "gift_cards_created_idx" },
      { indexname: "gift_cards_due_idx" },
      { indexname: "gift_cards_pkey" },
      { indexname: "gift_cards_receipt_idx" },
      { indexname: "gift_cards_redsys_order_key" },
    ]);
  });
});

describe("row level security and privileges", () => {
  test("RLS is on and no policy exists", async () => {
    expect(
      await rows(
        "SELECT relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = 'gift_cards'",
      ),
    ).toEqual([{ relrowsecurity: true }]);
    expect(
      await rows(
        "SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'gift_cards'",
      ),
    ).toEqual([]);
  });

  test("the browser's two roles hold no privilege at all, not even SELECT", async () => {
    for (const role of ["anon", "authenticated", "stranger"]) {
      for (const privilege of [
        "SELECT",
        "INSERT",
        "UPDATE",
        "DELETE",
        "TRUNCATE",
        "REFERENCES",
        "TRIGGER",
      ]) {
        const [row] = await rows<{ allowed: boolean }>(
          "SELECT has_table_privilege($1, 'public.gift_cards', $2) AS allowed",
          [role, privilege],
        );
        expect({ role, privilege, allowed: row!.allowed }).toEqual({
          role,
          privilege,
          allowed: false,
        });
      }
    }
  });

  test("the service key reads, inserts and updates, and never deletes", async () => {
    const id = await as("service_role", () => insert(pending()));
    expect(
      await as("service_role", () =>
        rows("SELECT id FROM public.gift_cards WHERE id = $1", [id]),
      ),
    ).toHaveLength(1);
    expect(
      await as("service_role", () =>
        rows("UPDATE public.gift_cards SET status = 'failed' WHERE id = $1", [
          id,
        ]),
      ),
    ).toEqual([]);
    expect(
      await sqlstate(() =>
        as("service_role", () =>
          rows("DELETE FROM public.gift_cards WHERE id = $1", [id]),
        ),
      ),
    ).toBe("42501");
  });

  test("the browser's roles are refused every statement", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      expect(
        await sqlstate(() =>
          as(role, () => rows("SELECT id FROM public.gift_cards")),
        ),
      ).toBe("42501");
      expect(await sqlstate(() => as(role, () => insert(pending())))).toBe(
        "42501",
      );
      expect(
        await sqlstate(() =>
          as(role, () => rows("UPDATE public.gift_cards SET status = 'paid'")),
        ),
      ).toBe("42501");
      expect(
        await sqlstate(() =>
          as(role, () => rows("DELETE FROM public.gift_cards")),
        ),
      ).toBe("42501");
    }
  });

  test("with RLS the only thing in the way, a role that could read still sees nothing", async () => {
    await insert(pending());
    // The owner is exempt from its own table's RLS unless forced, so the
    // check is on the policy side: with RLS on and no policy, a role with
    // SELECT (granted here only for the test) reads no row.
    await db.exec("GRANT SELECT ON public.gift_cards TO stranger");
    try {
      expect(
        await as("stranger", () => rows("SELECT id FROM public.gift_cards")),
      ).toEqual([]);
    } finally {
      await db.exec("REVOKE SELECT ON public.gift_cards FROM stranger");
    }
  });
});

describe("the table's own rules", () => {
  test("a new card is pending, with no code and no expiry", async () => {
    const id = await insert(pending());
    const [card] = await rows<Record<string, unknown>>(
      "SELECT status, code, paid_at, expires_at, delivered_at, payment_flag FROM public.gift_cards WHERE id = $1",
      [id],
    );
    expect(card).toEqual({
      status: "pending",
      code: null,
      paid_at: null,
      expires_at: null,
      delivered_at: null,
      payment_flag: null,
    });
  });

  test("the bank's order number is unique", async () => {
    await insert(pending({ redsys_order: "99999999G001" }));
    expect(
      await sqlstate(() => insert(pending({ redsys_order: "99999999G001" }))),
    ).toBe("23505");
  });

  test("the code is unique, well formed and has no look-alike character", async () => {
    const a = await insert(pending());
    const b = await insert(pending());
    const set = (id: string, code: string) =>
      rows("UPDATE public.gift_cards SET code = $2 WHERE id = $1", [id, code]);
    expect(await sqlstate(() => set(a, "ESS-ABCDEFGH"))).toBe("none");
    expect(await sqlstate(() => set(b, "ESS-ABCDEFGH"))).toBe("23505");
    for (const bad of [
      "ESS-ABCDEFG",
      "ESS-ABCDEFGHJ",
      "ess-ABCDEFGH",
      "ESS-ABCDEF0H",
      "ESS-ABCDEFOH",
      "ESS-ABCDEF1H",
      "ESS-ABCDEFIH",
      "ESS-ABCDEFLH",
    ]) {
      expect(await sqlstate(() => set(b, bad))).toBe("23514");
    }
  });

  test("two cards without a code do not clash", async () => {
    await insert(pending());
    expect(await sqlstate(() => insert(pending()))).toBe("none");
  });

  test("a paid card has its code, its payment time and its expiry", async () => {
    const id = await insert(pending());
    const pay = (set: string) =>
      rows(`UPDATE public.gift_cards SET ${set} WHERE id = $1`, [id]);
    expect(await sqlstate(() => pay("status = 'paid'"))).toBe("23514");
    expect(
      await sqlstate(() => pay("status = 'paid', code = 'ESS-ABCDEFGH'")),
    ).toBe("23514");
    expect(
      await sqlstate(() =>
        pay(
          "status = 'paid', code = 'ESS-ABCDEFGH', paid_at = now(), expires_at = '2027-12-07'",
        ),
      ),
    ).toBe("none");
    for (const status of ["delivered", "redeemed"]) {
      expect(
        await sqlstate(() => pay(`status = '${status}', redeemed_at = now()`)),
      ).toBe("none");
    }
  });

  test("a redeemed card says when", async () => {
    const id = await insert(pending());
    expect(
      await sqlstate(() =>
        rows(
          "UPDATE public.gift_cards SET status = 'redeemed', code = 'ESS-ABCDEFGH', paid_at = now(), expires_at = '2027-12-07' WHERE id = $1",
          [id],
        ),
      ),
    ).toBe("23514");
  });

  test("the status is one of six", async () => {
    expect(await sqlstate(() => insert(pending({ status: "refunded" })))).toBe(
      "23514",
    );
    for (const status of ["pending", "cancelled", "failed"]) {
      expect(await sqlstate(() => insert(pending({ status })))).toBe("none");
    }
  });

  test("the webhook's write: one conditional update records the whole payment", async () => {
    const id = await insert(pending());
    const claim = () =>
      rows<{ id: string }>(
        `UPDATE public.gift_cards
            SET status = 'paid', amount_paid_cents = 7000, paid_at = now(),
                code = 'ESS-ABCDEFGH', expires_at = '2027-12-07'
          WHERE id = $1 AND status = 'pending'
        RETURNING id`,
        [id],
      );
    expect(await as("service_role", claim)).toHaveLength(1);
    // A repeat of the notification finds nothing to claim.
    expect(await as("service_role", claim)).toHaveLength(0);
  });

  test("the treatment, the price and the people are required, and bounded", async () => {
    for (const over of [
      { treatment_name: "" },
      { treatment_name: "x".repeat(201) },
      { treatment_minutes: 0 },
      { price_cents: 0 },
      { price_cents: -1 },
      { sender_name: "" },
      { recipient_name: "" },
      { sender_email: "" },
      { recipient_email: "" },
      { message: "x".repeat(501) },
      { locale: "fr" },
      { amount_paid_cents: -1 },
      { payment_flag: "weird" },
    ]) {
      expect(await sqlstate(() => insert(pending(over)))).toBe("23514");
    }
    expect(
      await sqlstate(() => insert(pending({ message: "x".repeat(500) }))),
    ).toBe("none");
    expect(await sqlstate(() => insert(pending({ message: null })))).toBe(
      "none",
    );
  });

  test("a required column cannot be left out", async () => {
    for (const column of [
      "tier_id",
      "service_id",
      "locale",
      "redsys_order",
      "price_cents",
    ]) {
      const card = pending();
      delete card[column];
      expect(await sqlstate(() => insert(card))).toBe("23502");
    }
  });

  test("the treatment is the session type's, and it cannot be deleted from under a card", async () => {
    expect(await sqlstate(() => insert(pending({ tier_id: BOOKING })))).toBe(
      "23503",
    );
    await insert(pending());
    expect(
      await sqlstate(() =>
        rows("DELETE FROM service_tiers WHERE id = $1", [TIER]),
      ),
    ).toBe("23001");
  });

  test("deleting the booking a card was redeemed against only forgets the link", async () => {
    const id = await insert(pending({ redeemed_booking_id: BOOKING }));
    await rows("DELETE FROM bookings WHERE id = $1", [BOOKING]);
    expect(
      await rows(
        "SELECT redeemed_booking_id FROM public.gift_cards WHERE id = $1",
        [id],
      ),
    ).toEqual([{ redeemed_booking_id: null }]);
  });
});

describe("the desk's columns (20261225_gift_cards_desk.sql)", () => {
  test("says on its first line when it was applied, in one transaction, with a rollback", () => {
    expect(desk.split("\n")[0]).toMatch(
      /^-- APPLIED to the live database on 2026-12-25 /,
    );
    expect(desk).toMatch(/^BEGIN;$/m);
    expect(desk).toMatch(/^COMMIT;$/m);
    expect(desk).toMatch(/^-- ROLLBACK/m);
  });

  test("both are optional: a card bought online has neither", async () => {
    const id = await insert(pending());
    expect(
      await rows(
        "SELECT paid_method, created_by FROM public.gift_cards WHERE id = $1",
        [id],
      ),
    ).toEqual([{ paid_method: null, created_by: null }]);
  });

  test("the service key writes a desk card; the method is one of four", async () => {
    for (const paid_method of ["cash", "card", "transfer", "other"]) {
      expect(
        await sqlstate(() =>
          as("service_role", () =>
            insert(pending({ paid_method, created_by: MEMBER })),
          ),
        ),
      ).toBe("none");
    }
    expect(
      await sqlstate(() => insert(pending({ paid_method: "bizum" }))),
    ).toBe("23514");
  });

  test("the browser's roles still read nothing of them", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      expect(
        await sqlstate(() =>
          as(role, () =>
            rows("SELECT paid_method, created_by FROM public.gift_cards"),
          ),
        ),
      ).toBe("42501");
    }
  });

  test("the member must exist, and leaving keeps the card", async () => {
    expect(await sqlstate(() => insert(pending({ created_by: BOOKING })))).toBe(
      "23503",
    );
    const id = await insert(pending({ created_by: MEMBER }));
    await db.exec(`RESET ROLE; DELETE FROM auth.users; SET ROLE app_owner`);
    expect(
      await rows("SELECT created_by FROM public.gift_cards WHERE id = $1", [
        id,
      ]),
    ).toEqual([{ created_by: null }]);
  });
});
