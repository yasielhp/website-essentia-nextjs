import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import {
  fakeBookingsDb,
  type FakeTables,
} from "@/lib/bookings/fake-bookings-db";
import { giftsDb, paidGift, type Row } from "./fake-gifts-db";
import type { BookDeps } from "./book";

/**
 * A card redeemed from its own page, run for real over the desk's own booking
 * writer, with the database, the role check and the professionals' hours
 * replaced. `redeem_gift_card` is stood in for here (its own test is
 * `redeem-migration.test.ts`): what is under test is what is made for it, and
 * that nothing is left behind when it says no.
 */

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
  hours: { ...(await import("@/actions/availability")) },
  staff: { ...(await import("@/actions/tier-staff")) },
};

const ID = "11111111-1111-4111-8111-111111111111";
const TIER = "22222222-2222-4222-8222-222222222222";
const BUSY = "33333333-3333-4333-8333-333333333333";
const FREE = "44444444-4444-4444-8444-444444444444";
const ME = "77777777-7777-4777-8777-777777777777";
const WHEN = { id: ID, date: "2099-08-20", time: "10:00" };

let role = "staff";
let tables: FakeTables;
let gifts: ReturnType<typeof giftsDb>;
/** What the function of the database answers. */
let answer: { data: unknown; error: unknown };
let taken: Row[];
let work: (() => Promise<void>)[];
let events: Row[];
const announce = mock<(bookingId: string) => Promise<void>>(async () => {});
const staff = mock(async () =>
  [BUSY, FREE].map((id) => ({ id, name: "", jobTitle: null, avatarUrl: null })),
);

let bookGiftCardCore: typeof import("./book").bookGiftCardCore;

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => {
      const bookings = fakeBookingsDb(tables).db as unknown as {
        from: (table: string) => unknown;
      };
      const cards = gifts.db as unknown as { from: (table: string) => unknown };
      return {
        database: {
          from: (table: string) =>
            (table === "gift_cards" ? cards : bookings).from(table),
          rpc: async (_name: string, args: Row) => {
            taken.push(args);
            return answer;
          },
        },
      };
    },
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (_token: unknown, allowed: string[]) => {
      if (!allowed.includes(role)) {
        throw new real.guard.AuthError("forbidden", 403);
      }
      return { userId: ME, email: null, verifiedEmail: null, role };
    },
  }));
  mock.module("@/actions/tier-staff", () => ({ fetchTierStaff: staff }));
  mock.module("@/actions/availability", () => ({
    fetchAvailability: async ({ staffId }: { staffId: string }) => ({
      "2099-08-20": staffId === FREE ? ["10:00", "11:00"] : ["12:00"],
    }),
  }));
  ({ bookGiftCardCore } = await import("./book"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/actions/availability", () => real.hours);
  mock.module("@/actions/tier-staff", () => real.staff);
});

beforeEach(() => {
  role = "staff";
  answer = { data: "ok", error: null };
  taken = [];
  work = [];
  events = [];
  announce.mockClear();
  gifts = giftsDb([
    paidGift({ id: ID, tier_id: TIER, service_id: "manual-therapies" }),
  ]);
  tables = {
    bookings: [],
    service_tiers: [
      {
        id: TIER,
        service_id: "manual-therapies",
        duration_minutes: 30,
        price_eur: 70,
        price_center_eur: 70,
        price_suite_eur: 90,
      },
    ],
    staff_tiers: [],
    contacts: [],
    service_settings: [{ id: "manual-therapies", title: "Terapias manuales" }],
    booking_events: [],
  };
});

const book = (input: unknown = WHEN) =>
  bookGiftCardCore("token", input, {
    later: (run) => void work.push(run),
    recordEvent: (async (e: unknown) =>
      void events.push(e as Row)) as BookDeps["recordEvent"],
    announce,
  });

describe("redeeming a card for a day and an hour", () => {
  test("makes the booking from the card, waiting, with whoever is free, and hands it to the function", async () => {
    const reply = await book();
    expect(tables.bookings).toHaveLength(1);
    const row = tables.bookings[0]!;
    expect(reply).toEqual({ ok: true, bookingId: row.id as string });
    expect(row).toMatchObject({
      tier_id: TIER,
      staff_id: FREE,
      date: "2099-08-20",
      time: "10:00",
      location: "centro",
      first_name: "Lucía",
      last_name: "Destinataria",
      email: "lucia@example.test",
      // The function confirms it and marks it paid.
      status: "pending",
      payment_status: "pending",
      amount_paid_eur: 0,
      created_by_user_id: ME,
    });
    expect(taken).toEqual([
      { p_code: "ESS-ABCDEFGH", p_booking_id: row.id as string },
    ]);
  });

  test("the history and the notices come after the answer, with no code in them", async () => {
    await book();
    expect(announce).not.toHaveBeenCalled();
    await work[0]!();
    expect(announce.mock.calls).toEqual([[tables.bookings[0]!.id as string]]);
    expect(events.map((e) => e.event)).toEqual(["created", "edited"]);
    expect(JSON.stringify(events)).not.toContain("ESS-");
  });

  test("a refusal leaves no booking behind and tells nobody", async () => {
    for (const [data, error, said] of [
      ["used", null, "already_redeemed"],
      ["expired", null, "expired"],
      ["not_open", null, "failed"],
      [null, { code: "42883" }, "failed"],
    ] as const) {
      answer = { data, error };
      expect(await book()).toEqual({ ok: false, error: said });
      expect(tables.bookings).toEqual([]);
    }
    expect(work).toEqual([]);
  });

  test("an hour nobody has is refused before anything is written", async () => {
    expect(await book({ ...WHEN, time: "09:00" })).toEqual({
      ok: false,
      error: "slot_taken",
    });
    expect(tables.bookings).toEqual([]);
    expect(tables.contacts).toEqual([]);
    expect(taken).toEqual([]);
  });

  test("only a card that still works", async () => {
    for (const [over, said] of [
      [{ status: "redeemed" }, "already_redeemed"],
      [{ status: "cancelled" }, "not_redeemable"],
      [{ status: "pending", code: null }, "not_redeemable"],
      [{ expires_at: "2020-01-01" }, "expired"],
    ] as const) {
      gifts = giftsDb([paidGift({ id: ID, tier_id: TIER, ...over })]);
      expect(await book()).toEqual({ ok: false, error: said });
    }
    gifts = giftsDb([]);
    expect(await book()).toEqual({ ok: false, error: "not_found" });
    expect(tables.bookings).toEqual([]);
  });

  test("administrators and staff only, and nothing but the card, the day and the hour", async () => {
    role = "partner";
    expect(await book()).toEqual({ ok: false, error: "forbidden" });
    role = "admin";
    for (const input of [
      { ...WHEN, price: 0 },
      { ...WHEN, date: "2099-02-31" },
      { ...WHEN, time: "25:00" },
      { id: ID },
    ]) {
      expect(await book(input)).toEqual({ ok: false, error: "invalid" });
    }
    expect(tables.bookings).toEqual([]);
  });
});
