import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { argsOf, has } from "@/lib/campaigns/fake-db";
import { fakeCouponDb, type CouponTables, type Row } from "./fake-coupon-db";
import { newClientConditions } from "./eligibility";
import type { BuyerFacts } from "./facts";
import { bestCharge } from "./rules";
import {
  judgeCoupon,
  toPublicVerdict,
  type JudgeDeps,
  type JudgeInput,
  type LoadBuyerFacts,
} from "./validate";
import type {
  CouponRejection,
  CouponRow,
  CouponVerdict,
  PublicCouponReason,
} from "./types";

/**
 * Runs against `fakeCouponDb` and, for the personal conditions, a stand-in
 * for `loadBuyerFacts` (one test at the end runs the real one over the fake).
 * The `coupons` and `coupon_redemptions` tables are in the live database
 * (applied 2026-11-28), but nothing here touches them: see `fake-coupon-db.ts`
 * for what the fake answers and what only the real database can prove.
 */

const NOW = new Date("2026-12-01T10:00:00Z");
const SERVICE = "manual-therapies";
const TIER = "11111111-1111-4111-8111-111111111111";
const OTHER_TIER = "22222222-2222-4222-8222-222222222222";
const SEGMENT = "6f1c2a3e-1111-4222-8333-444455556661";
const PERSON = "6f1c2a3e-1111-4222-8333-444455556662";
const BOOKING = "00000000-0000-4000-8000-000000000001";
const ANA = "ana@x.com";

let errors: ReturnType<typeof spyOn>;
beforeEach(() => {
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

const coupon = (extra: Row = {}): Row => ({
  id: "cp-1",
  code: "WELCOME10",
  name: "Welcome",
  discount_type: "percent",
  discount_value: 10,
  service_ids: [],
  tier_ids: [],
  starts_at: null,
  ends_at: null,
  max_redemptions: null,
  max_per_client: 1,
  eligibility: { kind: "everyone" },
  active: true,
  ...extra,
});

const input = (extra: Partial<JudgeInput> = {}): JudgeInput => ({
  code: "WELCOME10",
  serviceId: SERVICE,
  tierId: TIER,
  listCents: 7_000,
  onlineDiscountPercent: 0,
  email: ANA,
  bookingId: BOOKING,
  now: NOW,
  ...extra,
});

/** What `loadBuyerFacts` would answer for a person: new, not subscribed. */
const buyer = (extra: Partial<BuyerFacts["facts"]> = {}, contactId = PERSON) =>
  ({
    contactId,
    facts: {
      language: "es",
      newsletter: false,
      serviceIds: [],
      bookingsCount: 0,
      lastBookingDate: null,
      ...extra,
    },
  }) satisfies BuyerFacts;

type Setup = {
  tables?: CouponTables;
  facts?: BuyerFacts | "failed" | Error;
  fail?: (table: string) => boolean;
  throws?: (table: string) => boolean;
};

/** Judges `input` against a coupon (and whatever else the test sets up). */
async function judge(
  row: Row | null,
  extra: Partial<JudgeInput> = {},
  setup: Setup = {},
) {
  const { db, log } = fakeCouponDb(
    { ...setup.tables, coupons: row ? [row] : [] },
    { fail: setup.fail, throws: setup.throws },
  );
  const asked: { email: string; excludeBookingId: string | null }[] = [];
  const loadFacts: LoadBuyerFacts = async (email, options) => {
    asked.push({ email, ...options });
    if (setup.facts instanceof Error) throw setup.facts;
    return setup.facts ?? buyer();
  };
  const deps: JudgeDeps = { db, loadFacts };
  const verdict = await judgeCoupon(input(extra), deps);
  return { verdict, log, asked };
}

/**
 * How many times the judge's catch-all logged. A deliberate fail-closed path
 * (a history that could not be read, a segment that is gone) must reach its
 * answer by its own branch: if it only got there because something threw and
 * the outer catch answered "could not check", this is what shows it.
 */
const unexpectedFailures = () =>
  errors.mock.calls.filter((call: unknown[]) =>
    String(call[0]).includes("unexpected failure"),
  ).length;

const refused = (verdict: CouponVerdict) =>
  verdict.ok ? null : { reason: verdict.reason, public: verdict.publicReason };

const redemption = (extra: Row = {}): Row => ({
  id: `r-${Math.random().toString(36).slice(2)}`,
  coupon_id: "cp-1",
  booking_id: `bk-${Math.random().toString(36).slice(2)}`,
  email: "other@y.com",
  ...extra,
});
const bookingRow = (id: string, status = "confirmed"): Row => ({ id, status });

describe("judgeCoupon: the code and the coupon", () => {
  test("a coupon that is on, for everyone, is accepted with its charge", async () => {
    const { verdict } = await judge(coupon());
    expect(verdict.ok).toBe(true);
    if (!verdict.ok) return;
    expect(verdict.coupon.code).toBe("WELCOME10");
    expect(verdict.charge).toEqual({
      chargeCents: 6_300,
      source: "coupon",
      couponDiscountCents: 700,
      onlineDiscountCents: 0,
      couponBeaten: false,
    });
  });

  test("what was typed is normalised: case, spaces at the edges", async () => {
    const { verdict, log } = await judge(coupon(), { code: "  welcome10 \n" });
    expect(verdict.ok).toBe(true);
    expect(argsOf(log[0]!.chain, "eq")).toEqual(["code", "WELCOME10"]);
  });

  test("a code that is not a code is not found, and nothing is read", async () => {
    for (const code of [
      undefined,
      null,
      42,
      "",
      "ab",
      "has space",
      "x".repeat(40),
    ]) {
      const { verdict, log } = await judge(coupon(), { code });
      expect(refused(verdict)).toEqual({
        reason: "not_found",
        public: "invalid",
      });
      expect(log).toHaveLength(0);
    }
  });

  test("a code nobody made is not found", async () => {
    const { verdict } = await judge(null);
    expect(refused(verdict)).toEqual({
      reason: "not_found",
      public: "invalid",
    });
  });

  test("a coupon read that fails could not be checked", async () => {
    const { verdict } = await judge(
      coupon(),
      {},
      { fail: (t) => t === "coupons" },
    );
    expect(refused(verdict)).toEqual({
      reason: "could_not_check",
      public: "could_not_check",
    });
    expect(unexpectedFailures()).toBe(0);
  });
});

describe("judgeCoupon: is it on", () => {
  test("switched off", async () => {
    const { verdict } = await judge(coupon({ active: false }));
    expect(refused(verdict)).toEqual({ reason: "inactive", public: "invalid" });
  });

  test("not started yet", async () => {
    const { verdict } = await judge(
      coupon({ starts_at: "2026-12-02T00:00:00Z" }),
    );
    expect(refused(verdict)).toEqual({
      reason: "not_started",
      public: "invalid",
    });
  });

  test("ended", async () => {
    const { verdict } = await judge(
      coupon({ ends_at: "2026-11-30T23:59:59Z" }),
    );
    expect(refused(verdict)).toEqual({ reason: "expired", public: "invalid" });
  });

  test("both ends are inclusive: at the very instant it still works", async () => {
    const atStart = await judge(coupon({ starts_at: NOW.toISOString() }));
    const atEnd = await judge(coupon({ ends_at: NOW.toISOString() }));
    expect(atStart.verdict.ok).toBe(true);
    expect(atEnd.verdict.ok).toBe(true);
  });

  test("a date that cannot be read is not live (it never means 'forever')", async () => {
    const { verdict } = await judge(coupon({ ends_at: "tomorrow" }));
    expect(verdict.ok).toBe(false);
  });

  test("a clock that is not a date could not be checked", async () => {
    const { verdict } = await judge(coupon(), { now: new Date("nope") });
    expect(refused(verdict)).toEqual({
      reason: "could_not_check",
      public: "could_not_check",
    });
  });
});

describe("judgeCoupon: the order of the checks, the first that fails answers", () => {
  const other = { tierId: OTHER_TIER, serviceId: "other-service" };
  const tierOnly = { tier_ids: [TIER] };

  test("expired AND for another treatment says expired", async () => {
    const { verdict } = await judge(
      coupon({ ...tierOnly, ends_at: "2026-11-30T00:00:00Z" }),
      other,
    );
    expect(refused(verdict)?.reason).toBe("expired");
  });

  test("off AND expired says off", async () => {
    const { verdict } = await judge(
      coupon({ active: false, ends_at: "2026-11-30T00:00:00Z" }),
    );
    expect(refused(verdict)?.reason).toBe("inactive");
  });

  test("another treatment AND below the minimum says another treatment", async () => {
    const { verdict } = await judge(
      coupon({ ...tierOnly, discount_type: "fixed", discount_value: 99_999 }),
      other,
    );
    expect(refused(verdict)?.reason).toBe("not_for_treatment");
  });

  test("below the minimum AND not eligible says below the minimum", async () => {
    const { verdict, asked } = await judge(
      coupon({
        discount_type: "fixed",
        discount_value: 99_999,
        eligibility: { kind: "conditions", conditions: newClientConditions() },
      }),
      {},
      { facts: buyer({ bookingsCount: 3 }) },
    );
    expect(refused(verdict)?.reason).toBe("below_minimum");
    expect(asked).toHaveLength(0);
  });

  test("not eligible AND used up says not eligible, and reads no uses", async () => {
    const { verdict, log } = await judge(
      coupon({
        max_redemptions: 1,
        eligibility: { kind: "conditions", conditions: newClientConditions() },
      }),
      {},
      {
        facts: buyer({ bookingsCount: 1 }),
        tables: {
          coupon_redemptions: [redemption({ booking_id: "bk-1" })],
          bookings: [bookingRow("bk-1")],
        },
      },
    );
    expect(refused(verdict)?.reason).toBe("not_eligible");
    expect(log.some((q) => q.table === "coupon_redemptions")).toBe(false);
  });

  test("used up AND her own limit says used up", async () => {
    const { verdict } = await judge(
      coupon({ max_redemptions: 1 }),
      {},
      {
        tables: {
          coupon_redemptions: [redemption({ booking_id: "bk-1", email: ANA })],
          bookings: [bookingRow("bk-1")],
        },
      },
    );
    expect(refused(verdict)?.reason).toBe("exhausted");
  });
});

describe("judgeCoupon: what it covers", () => {
  test("a listed session type, a listed service, and everything when both lists are empty", async () => {
    expect((await judge(coupon({ tier_ids: [TIER] }))).verdict.ok).toBe(true);
    expect((await judge(coupon({ service_ids: [SERVICE] }))).verdict.ok).toBe(
      true,
    );
    expect(
      (await judge(coupon(), { tierId: OTHER_TIER, serviceId: "anything" }))
        .verdict.ok,
    ).toBe(true);
  });

  test("another treatment: the team and the public both say it is not for it", async () => {
    const { verdict } = await judge(coupon({ tier_ids: [OTHER_TIER] }));
    expect(refused(verdict)).toEqual({
      reason: "not_for_treatment",
      public: "not_for_treatment",
    });
  });

  test("a coupon that would leave under 1 EUR does not apply to that treatment", async () => {
    const { verdict } = await judge(
      coupon({ discount_type: "fixed", discount_value: 6_950 }),
    );
    expect(refused(verdict)).toEqual({
      reason: "below_minimum",
      public: "not_for_treatment",
    });
    // One cent more to pay and it applies.
    const ok = await judge(
      coupon({ discount_type: "fixed", discount_value: 6_900 }),
    );
    expect(ok.verdict.ok).toBe(true);
  });

  test("a price that is not a price could not be checked (a bug of the caller, not 'below the minimum')", async () => {
    for (const listCents of [
      0,
      -5,
      70.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      const { verdict } = await judge(coupon(), { listCents });
      expect(refused(verdict)?.reason).toBe("could_not_check");
    }
  });
});

describe("judgeCoupon: who may use it", () => {
  const conditions = (options: Parameters<typeof newClientConditions>[0]) => ({
    eligibility: {
      kind: "conditions",
      conditions: newClientConditions(options),
    },
  });

  test("everyone: nothing is asked about her, not even her address", async () => {
    const { verdict, asked } = await judge(coupon(), { email: null });
    expect(verdict.ok).toBe(true);
    expect(asked).toHaveLength(0);
  });

  test("new clients only", async () => {
    const fresh = await judge(
      coupon(conditions({ newClients: true })),
      {},
      {
        facts: buyer({ bookingsCount: 0 }),
      },
    );
    expect(fresh.verdict.ok).toBe(true);
    const returning = await judge(
      coupon(conditions({ newClients: true })),
      {},
      {
        facts: buyer({ bookingsCount: 1 }),
      },
    );
    expect(refused(returning.verdict)).toEqual({
      reason: "not_eligible",
      public: "not_for_booking",
    });
  });

  test("newsletter subscribers only", async () => {
    const subscribed = await judge(
      coupon(conditions({ newClients: false, newsletterOnly: true })),
      {},
      { facts: buyer({ newsletter: true, bookingsCount: 5 }) },
    );
    expect(subscribed.verdict.ok).toBe(true);
    const not = await judge(
      coupon(conditions({ newClients: false, newsletterOnly: true })),
      {},
      { facts: buyer({ newsletter: false }) },
    );
    // The newsletter is all she lacks: that one is told apart, and told to her.
    expect(refused(not.verdict)).toEqual({
      reason: "needs_newsletter",
      public: "needs_newsletter",
    });
  });

  test("the newsletter is named only when it is ALL she lacks", async () => {
    const both = coupon(conditions({ newClients: true, newsletterOnly: true }));
    const unnamed = {
      reason: "not_eligible",
      public: "not_for_booking",
    } as const;
    // New and not subscribed: subscribing is enough, so she is told.
    expect(
      refused(
        (await judge(both, {}, { facts: buyer({ newsletter: false }) }))
          .verdict,
      ),
    ).toEqual({ reason: "needs_newsletter", public: "needs_newsletter" });
    // Not new and not subscribed: subscribing would not be enough.
    expect(
      refused(
        (
          await judge(
            both,
            {},
            { facts: buyer({ newsletter: false, bookingsCount: 2 }) },
          )
        ).verdict,
      ),
    ).toEqual(unnamed);
    // Not new, subscribed: it is not the newsletter she lacks.
    expect(
      refused(
        (
          await judge(
            both,
            {},
            { facts: buyer({ newsletter: true, bookingsCount: 2 }) },
          )
        ).verdict,
      ),
    ).toEqual(unnamed);
    // A coupon that does not ask for the newsletter never names it.
    expect(
      refused(
        (
          await judge(
            coupon(conditions({ newClients: true })),
            {},
            { facts: buyer({ newsletter: false, bookingsCount: 2 }) },
          )
        ).verdict,
      ),
    ).toEqual(unnamed);
  });

  test("a saved filter that asks for the newsletter names it the same way", async () => {
    const row = coupon({
      eligibility: { kind: "segment", segmentId: SEGMENT },
    });
    const tables = {
      campaign_segments: [
        {
          id: SEGMENT,
          conditions: {
            language: "any",
            newsletter: true,
            services: [],
            lastBooking: null,
            neverBooked: false,
          },
        },
      ],
    };
    const not = await judge(
      row,
      {},
      { tables, facts: buyer({ newsletter: false }) },
    );
    expect(refused(not.verdict)).toEqual({
      reason: "needs_newsletter",
      public: "needs_newsletter",
    });
    const yes = await judge(
      row,
      {},
      { tables, facts: buyer({ newsletter: true }) },
    );
    expect(yes.verdict.ok).toBe(true);
  });

  test("both at once: new AND subscribed", async () => {
    const both = coupon(conditions({ newClients: true, newsletterOnly: true }));
    expect(
      (await judge(both, {}, { facts: buyer({ newsletter: true }) })).verdict
        .ok,
    ).toBe(true);
    expect(
      (
        await judge(
          both,
          {},
          { facts: buyer({ newsletter: true, bookingsCount: 1 }) },
        )
      ).verdict.ok,
    ).toBe(false);
    expect(
      (await judge(both, {}, { facts: buyer({ newsletter: false }) })).verdict
        .ok,
    ).toBe(false);
  });

  test("the facts are asked for her normalised address and NEVER for a booking to leave out", async () => {
    const { asked } = await judge(coupon(conditions({ newClients: true })), {
      email: "  ANA@X.com ",
      bookingId: BOOKING,
    });
    // The booking id of the call is for the usage counts alone: a caller must
    // not be able to shape who counts as a new client with it.
    expect(asked).toEqual([{ email: ANA, excludeBookingId: null }]);
    const noBooking = await judge(coupon(conditions({ newClients: true })), {
      bookingId: undefined,
    });
    expect(noBooking.asked).toEqual([{ email: ANA, excludeBookingId: null }]);
  });

  test("personal conditions with no address fail closed, and ask nothing", async () => {
    for (const email of [null, "", "   "]) {
      const { verdict, asked } = await judge(
        coupon(conditions({ newClients: true })),
        { email },
      );
      expect(refused(verdict)?.reason).toBe("not_eligible");
      expect(asked).toHaveLength(0);
    }
  });

  test("a history that could not be read fails closed, by its own branch", async () => {
    const { verdict } = await judge(
      coupon(conditions({ newClients: true })),
      {},
      { facts: "failed" },
    );
    expect(refused(verdict)).toEqual({
      reason: "could_not_check",
      public: "could_not_check",
    });
    // Not by a TypeError caught on the way out: the judge answered on purpose.
    expect(unexpectedFailures()).toBe(0);
  });

  describe("a condition on the language", () => {
    const speaks = (language: "es" | "en") =>
      coupon({
        eligibility: {
          kind: "conditions",
          conditions: {
            ...newClientConditions({ newClients: false }),
            language,
          },
        },
      });
    const verdictFor = async (language: "es" | "en", spoken: string | null) =>
      (
        await judge(
          speaks(language),
          {},
          { facts: buyer({ language: spoken }) },
        )
      ).verdict;

    test("Spanish only: a Spanish speaker passes, an English one and an unknown one do not", async () => {
      expect((await verdictFor("es", "es")).ok).toBe(true);
      expect(refused(await verdictFor("es", "en"))?.reason).toBe(
        "not_eligible",
      );
      expect(refused(await verdictFor("es", null))?.reason).toBe(
        "not_eligible",
      );
    });

    test("English only: an unknown language is NOT read as English", async () => {
      expect((await verdictFor("en", "en")).ok).toBe(true);
      expect(refused(await verdictFor("en", "es"))?.reason).toBe(
        "not_eligible",
      );
      // A stranger with no contact, or a contact that never chose a language.
      expect(refused(await verdictFor("en", null))?.reason).toBe(
        "not_eligible",
      );
      expect(refused(await verdictFor("en", ""))?.reason).toBe("not_eligible");
    });

    test("a language other than Spanish still reads as English, as it does for campaigns", async () => {
      expect((await verdictFor("en", "fr")).ok).toBe(true);
      expect(refused(await verdictFor("es", "fr"))?.reason).toBe(
        "not_eligible",
      );
    });

    test("with no condition on the language, nobody is asked for one", async () => {
      const { verdict } = await judge(
        coupon(conditions({ newClients: true })),
        {},
        { facts: buyer({ language: null }) },
      );
      expect(verdict.ok).toBe(true);
    });

    test("a saved filter with a language asks for one as well", async () => {
      const row = coupon({
        eligibility: { kind: "segment", segmentId: SEGMENT },
      });
      const tables = {
        campaign_segments: [
          {
            id: SEGMENT,
            conditions: {
              language: "en",
              newsletter: null,
              services: [],
              lastBooking: null,
              neverBooked: false,
            },
          },
        ],
      };
      const stranger = await judge(
        row,
        {},
        {
          tables,
          facts: buyer({ language: null }),
        },
      );
      expect(refused(stranger.verdict)?.reason).toBe("not_eligible");
      const english = await judge(
        row,
        {},
        {
          tables,
          facts: buyer({ language: "en" }),
        },
      );
      expect(english.verdict.ok).toBe(true);
    });
  });

  test("an eligibility that cannot be read reaches nobody (never 'everyone')", async () => {
    for (const eligibility of [
      null,
      {},
      "everyone",
      { kind: "everybody" },
      { kind: "everyone", extra: 1 },
      { kind: "segment", segmentId: "not-a-uuid" },
      { kind: "conditions", conditions: { language: "any" } },
    ]) {
      const { verdict } = await judge(coupon({ eligibility }));
      expect(refused(verdict)).toEqual({
        reason: "eligibility_unreadable",
        public: "not_for_booking",
      });
    }
  });

  describe("a saved segment", () => {
    const segment = (conditions: unknown): Row => ({ id: SEGMENT, conditions });
    const forSegment = coupon({
      eligibility: { kind: "segment", segmentId: SEGMENT },
    });
    const filterNew = {
      language: "any",
      newsletter: null,
      services: [],
      lastBooking: null,
      neverBooked: true,
    };
    const listOf = (ids: string[]) => ({
      language: "any",
      newsletter: null,
      services: [],
      lastBooking: null,
      neverBooked: false,
      hasBooked: false,
      manualIds: ids,
      manualOnly: true,
    });

    test("a filter: whoever meets its conditions today", async () => {
      const tables = { campaign_segments: [segment(filterNew)] };
      const fresh = await judge(forSegment, {}, { tables, facts: buyer() });
      expect(fresh.verdict.ok).toBe(true);
      const returning = await judge(
        forSegment,
        {},
        {
          tables,
          facts: buyer({ bookingsCount: 2 }),
        },
      );
      expect(refused(returning.verdict)?.reason).toBe("not_eligible");
    });

    test("it reads the segment by its id", async () => {
      const { log } = await judge(
        forSegment,
        {},
        {
          tables: { campaign_segments: [segment(filterNew)] },
        },
      );
      const read = log.find((q) => q.table === "campaign_segments");
      expect(argsOf(read!.chain, "eq")).toEqual(["id", SEGMENT]);
    });

    test("a hand-made list: only the people picked, whatever they meet", async () => {
      const tables = { campaign_segments: [segment(listOf([PERSON]))] };
      // She is returning and unsubscribed: it does not matter, she is on it.
      const picked = await judge(
        forSegment,
        {},
        {
          tables,
          facts: buyer({ bookingsCount: 9, newsletter: false }, PERSON),
        },
      );
      expect(picked.verdict.ok).toBe(true);
      const notPicked = await judge(
        forSegment,
        {},
        {
          tables,
          facts: buyer({}, "6f1c2a3e-1111-4222-8333-44445555aaaa"),
        },
      );
      expect(refused(notPicked.verdict)).toEqual({
        reason: "not_eligible",
        public: "not_for_booking",
      });
    });

    test("a list does not know a person who has no contact", async () => {
      const { verdict } = await judge(
        forSegment,
        {},
        {
          tables: { campaign_segments: [segment(listOf([PERSON]))] },
          facts: { contactId: null, facts: buyer().facts },
        },
      );
      expect(refused(verdict)?.reason).toBe("not_eligible");
    });

    test("ids are compared as Postgres prints them, in lower case", async () => {
      const { verdict } = await judge(
        forSegment,
        {},
        {
          tables: {
            campaign_segments: [segment(listOf([PERSON.toUpperCase()]))],
          },
          facts: buyer({}, PERSON),
        },
      );
      expect(verdict.ok).toBe(true);
    });

    test("a deleted segment fails closed", async () => {
      const { verdict, asked } = await judge(
        forSegment,
        {},
        {
          tables: { campaign_segments: [] },
        },
      );
      expect(refused(verdict)).toEqual({
        reason: "eligibility_unreadable",
        public: "not_for_booking",
      });
      expect(asked).toHaveLength(0);
    });

    test("a segment whose conditions cannot be read fails closed", async () => {
      for (const conditions of [null, {}, "x", { language: "any" }]) {
        const { verdict } = await judge(
          forSegment,
          {},
          {
            tables: { campaign_segments: [segment(conditions)] },
          },
        );
        expect(refused(verdict)?.reason).toBe("eligibility_unreadable");
      }
    });

    test("a segment that cannot be read at all could not be checked", async () => {
      const { verdict } = await judge(
        forSegment,
        {},
        {
          fail: (t) => t === "campaign_segments",
        },
      );
      expect(refused(verdict)).toEqual({
        reason: "could_not_check",
        public: "could_not_check",
      });
      expect(unexpectedFailures()).toBe(0);
    });

    test("no address, no segment judgement", async () => {
      const { verdict, asked } = await judge(
        forSegment,
        { email: null },
        {
          tables: { campaign_segments: [segment(filterNew)] },
        },
      );
      expect(refused(verdict)?.reason).toBe("not_eligible");
      expect(asked).toHaveLength(0);
    });
  });
});

describe("judgeCoupon: new clients with the real facts", () => {
  const ANA_ID = PERSON;
  const contact: Row = {
    id: ANA_ID,
    email: ANA,
    preferred_language: "es",
    newsletter_subscribed: true,
    newsletter_unsubscribed_at: null,
  };
  const row = coupon({
    eligibility: { kind: "conditions", conditions: newClientConditions() },
  });
  const run = (bookings: Row[], bookingId: string | null = BOOKING) => {
    const { db } = fakeCouponDb({
      coupons: [row],
      contacts: [contact],
      bookings,
    });
    return judgeCoupon(input({ bookingId }), { db });
  };
  const b = (id: string, status: string, extra: Row = {}): Row => ({
    id,
    status,
    email: ANA,
    contact_id: ANA_ID,
    service_id: SERVICE,
    date: "2026-10-01",
    ...extra,
  });

  test("the booking she is paying, pending, does not make her a returning client", async () => {
    expect((await run([b(BOOKING, "pending")])).ok).toBe(true);
  });

  test("an abandoned draft and a cancelled booking leave her new", async () => {
    expect(
      (
        await run([
          b(BOOKING, "pending"),
          b("old-1", "draft"),
          b("old-2", "cancelled"),
        ])
      ).ok,
    ).toBe(true);
  });

  test("a confirmed booking of an earlier day makes her not new", async () => {
    const verdict = await run([b(BOOKING, "pending"), b("old-3", "confirmed")]);
    expect(refused(verdict)?.reason).toBe("not_eligible");
  });

  test("a confirmed booking under another spelling of her address does too", async () => {
    const verdict = await run([
      b(BOOKING, "pending"),
      b("old-4", "completed", { email: "ANA@X.COM", contact_id: null }),
    ]);
    expect(refused(verdict)?.reason).toBe("not_eligible");
  });

  test("passing a confirmed booking's id does NOT make a returning client look new", async () => {
    // The id is a caller's claim: whatever it names, her history is her own.
    const bookings = [b(BOOKING, "pending"), b("old-5", "confirmed")];
    expect(refused(await run(bookings, "old-5"))?.reason).toBe("not_eligible");
    expect(refused(await run(bookings, BOOKING))?.reason).toBe("not_eligible");
    // And with only that one confirmed booking, naming it changes nothing.
    expect(refused(await run([b("old-6", "completed")], "old-6"))?.reason).toBe(
      "not_eligible",
    );
  });

  test("a read that fails is 'could not check', never 'new'", async () => {
    const { db } = fakeCouponDb(
      { coupons: [row], contacts: [contact], bookings: [] },
      { fail: (t) => t === "bookings" },
    );
    const verdict = await judgeCoupon(input(), { db });
    expect(refused(verdict)?.reason).toBe("could_not_check");
    expect(unexpectedFailures()).toBe(0);
  });
});

describe("judgeCoupon: how many uses are left", () => {
  const live = (n: number, extra: Row = {}) =>
    Array.from({ length: n }, (_, i) =>
      redemption({ booking_id: `bk-${i}`, ...extra }),
    );
  const bookingsOf = (ids: string[], status = "confirmed") =>
    ids.map((id) => bookingRow(id, status));

  test("every use taken: exhausted (and the public hears 'not valid')", async () => {
    const { verdict } = await judge(
      coupon({ max_redemptions: 2 }),
      {},
      {
        tables: {
          coupon_redemptions: live(2),
          bookings: bookingsOf(["bk-0", "bk-1"]),
        },
      },
    );
    expect(refused(verdict)).toEqual({
      reason: "exhausted",
      public: "invalid",
    });
  });

  test("a use whose booking was cancelled is free again", async () => {
    const { verdict } = await judge(
      coupon({ max_redemptions: 2 }),
      {},
      {
        tables: {
          coupon_redemptions: live(2),
          bookings: [bookingRow("bk-0"), bookingRow("bk-1", "cancelled")],
        },
      },
    );
    expect(verdict.ok).toBe(true);
  });

  test("a pending, paid or completed booking holds its use", async () => {
    const { verdict } = await judge(
      coupon({ max_redemptions: 3 }),
      {},
      {
        tables: {
          coupon_redemptions: live(3),
          bookings: [
            bookingRow("bk-0", "pending"),
            bookingRow("bk-1", "confirmed"),
            bookingRow("bk-2", "completed"),
          ],
        },
      },
    );
    expect(refused(verdict)?.reason).toBe("exhausted");
  });

  test("her own booking's use is not counted against her (she came back from the bank)", async () => {
    const tables = {
      coupon_redemptions: [redemption({ booking_id: BOOKING, email: ANA })],
      bookings: [bookingRow(BOOKING, "pending")],
    };
    const mine = await judge(coupon({ max_redemptions: 1 }), {}, { tables });
    expect(mine.verdict.ok).toBe(true);
    // Another booking of hers is a different matter: it holds the only use.
    const another = await judge(
      coupon({ max_redemptions: 1 }),
      { bookingId: "bk-other" },
      { tables },
    );
    expect(refused(another.verdict)?.reason).toBe("exhausted");
  });

  test("a use whose booking cannot be seen still counts", async () => {
    const { verdict } = await judge(
      coupon({ max_redemptions: 1 }),
      {},
      {
        tables: { coupon_redemptions: live(1), bookings: [] },
      },
    );
    expect(refused(verdict)?.reason).toBe("exhausted");
  });

  describe("the booking embedded in a use, in every shape it can come back", () => {
    // PostgREST answers a to-one embed as an object, but the code must not
    // depend on it: an array (a to-many reading of the link), an empty one and
    // null all have to land on the safe side.
    const redemptionOf = (bookings: unknown, email = "other@y.com") =>
      redemption({ booking_id: "bk-1", email, bookings });

    const exhaustedBy = async (bookings: unknown) =>
      refused(
        (
          await judge(
            coupon({ max_redemptions: 1 }),
            {},
            {
              tables: { coupon_redemptions: [redemptionOf(bookings)] },
            },
          )
        ).verdict,
      )?.reason ?? null;

    test("an object: a cancelled booking frees the use, any other holds it", async () => {
      expect(await exhaustedBy({ status: "cancelled" })).toBeNull();
      expect(await exhaustedBy({ status: "pending" })).toBe("exhausted");
      expect(await exhaustedBy({ status: "confirmed" })).toBe("exhausted");
    });

    test("an array: its first booking decides", async () => {
      expect(await exhaustedBy([{ status: "cancelled" }])).toBeNull();
      expect(await exhaustedBy([{ status: "confirmed" }])).toBe("exhausted");
      expect(await exhaustedBy([{ status: "pending" }])).toBe("exhausted");
    });

    test("an empty array, null or a status that cannot be read: the use counts", async () => {
      expect(await exhaustedBy([])).toBe("exhausted");
      expect(await exhaustedBy(null)).toBe("exhausted");
      expect(await exhaustedBy([{ status: null }])).toBe("exhausted");
      expect(await exhaustedBy({ status: null })).toBe("exhausted");
    });

    test("the same on the per-client read (no total limit)", async () => {
      const hers = async (bookings: unknown) =>
        refused(
          (
            await judge(
              coupon(),
              {},
              {
                tables: { coupon_redemptions: [redemptionOf(bookings, ANA)] },
              },
            )
          ).verdict,
        )?.reason ?? null;
      expect(await hers([{ status: "cancelled" }])).toBeNull();
      expect(await hers({ status: "cancelled" })).toBeNull();
      expect(await hers([{ status: "confirmed" }])).toBe("client_limit");
      expect(await hers([])).toBe("client_limit");
      expect(await hers(null)).toBe("client_limit");
    });
  });

  test("no total limit: nobody is 'exhausted' however many uses there are", async () => {
    const { verdict, log } = await judge(
      coupon({ max_redemptions: null }),
      {},
      {
        tables: {
          coupon_redemptions: live(50),
          bookings: bookingsOf(live(50).map((r) => r.booking_id as string)),
        },
      },
    );
    expect(verdict.ok).toBe(true);
    // And only HER uses were read, not the coupon's whole history.
    const reads = log.filter((q) => q.table === "coupon_redemptions");
    expect(reads.length).toBeGreaterThan(0);
    for (const { chain } of reads) {
      expect(
        chain.filter((s) => s.name === "eq").map((s) => s.args[0]),
      ).toEqual(["coupon_id", "email"]);
    }
  });

  test("the per-client limit: her own live use, by her normalised address", async () => {
    const tables = {
      coupon_redemptions: [redemption({ booking_id: "bk-1", email: ANA })],
      bookings: [bookingRow("bk-1")],
    };
    const typed = await judge(coupon(), { email: "  ANA@x.com " }, { tables });
    expect(refused(typed.verdict)).toEqual({
      reason: "client_limit",
      public: "not_for_booking",
    });
    // The same under a total limit: one read, both counts.
    const limited = await judge(
      coupon({ max_redemptions: 10 }),
      {},
      { tables },
    );
    expect(refused(limited.verdict)?.reason).toBe("client_limit");
  });

  test("another person's use is not hers", async () => {
    const { verdict } = await judge(
      coupon({ max_redemptions: 10 }),
      {},
      {
        tables: {
          coupon_redemptions: [
            redemption({ booking_id: "bk-1", email: "bea@y.com" }),
          ],
          bookings: [bookingRow("bk-1")],
        },
      },
    );
    expect(verdict.ok).toBe(true);
  });

  test("her use whose booking was cancelled is free again", async () => {
    const { verdict } = await judge(
      coupon(),
      {},
      {
        tables: {
          coupon_redemptions: [redemption({ booking_id: "bk-1", email: ANA })],
          bookings: [bookingRow("bk-1", "cancelled")],
        },
      },
    );
    expect(verdict.ok).toBe(true);
  });

  test("a client allowed two uses may have a second, not a third", async () => {
    const mine = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        redemption({ booking_id: `bk-${i}`, email: ANA }),
      );
    const ids = ["bk-0", "bk-1"];
    const one = await judge(
      coupon({ max_per_client: 2 }),
      {},
      {
        tables: { coupon_redemptions: mine(1), bookings: bookingsOf(ids) },
      },
    );
    expect(one.verdict.ok).toBe(true);
    const two = await judge(
      coupon({ max_per_client: 2 }),
      {},
      {
        tables: { coupon_redemptions: mine(2), bookings: bookingsOf(ids) },
      },
    );
    expect(refused(two.verdict)?.reason).toBe("client_limit");
  });

  test("a coupon for everyone with no address: the per-client limit is left to the lock", async () => {
    const { verdict, log } = await judge(coupon({ max_redemptions: null }), {
      email: null,
    });
    expect(verdict.ok).toBe(true);
    expect(log.some((q) => q.table === "coupon_redemptions")).toBe(false);
    // The total limit does not need her address.
    const limited = await judge(
      coupon({ max_redemptions: 1 }),
      { email: null },
      {
        tables: { coupon_redemptions: live(1), bookings: bookingsOf(["bk-0"]) },
      },
    );
    expect(refused(limited.verdict)?.reason).toBe("exhausted");
  });

  test("the uses are read page by page, in a total order", async () => {
    const many = Array.from({ length: 1_200 }, (_, i) =>
      redemption({
        id: `r-${String(i).padStart(5, "0")}`,
        booking_id: `bk-${i}`,
      }),
    );
    const { verdict, log } = await judge(
      coupon({ max_redemptions: 1_200 }),
      {},
      {
        tables: {
          coupon_redemptions: many,
          bookings: bookingsOf(many.map((r) => r.booking_id as string)),
        },
      },
    );
    // 1 200 live uses of 1 200 allowed: only a read that goes past the first
    // thousand rows can see them all.
    expect(refused(verdict)?.reason).toBe("exhausted");
    const reads = log.filter((q) => q.table === "coupon_redemptions");
    for (const { chain } of reads) {
      expect(chain.filter((s) => s.name === "order").at(-1)?.args[0]).toBe(
        "id",
      );
      expect(has(chain, "range")).toBe(true);
    }
  });

  test("uses that cannot be read could not be checked", async () => {
    for (const setup of [
      { fail: (t: string) => t === "coupon_redemptions" },
      { throws: (t: string) => t === "coupon_redemptions" },
    ]) {
      const { verdict } = await judge(
        coupon({ max_redemptions: 5 }),
        {},
        setup,
      );
      expect(refused(verdict)).toEqual({
        reason: "could_not_check",
        public: "could_not_check",
      });
    }
  });

  test("a limit that is not a whole number is a bad row: could not be checked", async () => {
    for (const extra of [
      { max_redemptions: 0 },
      { max_redemptions: 1.5 },
      { max_redemptions: "3" },
      { max_per_client: 0 },
      { max_per_client: null },
    ]) {
      const { verdict } = await judge(coupon(extra));
      expect(refused(verdict)?.reason).toBe("could_not_check");
    }
  });
});

describe("judgeCoupon: what it charges", () => {
  test("the charge is exactly what bestCharge says, for a percent and for a fixed amount", async () => {
    for (const row of [
      coupon(),
      coupon({ discount_type: "fixed", discount_value: 1_500 }),
    ]) {
      for (const online of [0, 5, 10]) {
        const { verdict } = await judge(row, { onlineDiscountPercent: online });
        expect(verdict.ok).toBe(true);
        if (!verdict.ok) return;
        expect(verdict.charge).toEqual(
          bestCharge({
            listCents: 7_000,
            onlineDiscountPercent: online,
            coupon: verdict.coupon,
          }),
        );
      }
    }
  });

  test("the online discount beats the coupon: still accepted, flagged, not spent", async () => {
    const { verdict } = await judge(coupon(), { onlineDiscountPercent: 20 });
    expect(verdict.ok).toBe(true);
    if (!verdict.ok) return;
    expect(verdict.charge.couponBeaten).toBe(true);
    expect(verdict.charge.source).toBe("online");
    expect(verdict.charge.couponDiscountCents).toBe(0);
    expect(verdict.charge.chargeCents).toBe(5_600);
  });

  test("a tie goes to the online discount, flagged", async () => {
    const { verdict } = await judge(coupon(), { onlineDiscountPercent: 10 });
    if (!verdict.ok) throw new Error("expected ok");
    expect(verdict.charge).toMatchObject({
      source: "online",
      couponBeaten: true,
    });
  });

  test("the coupon wins when it is the lower price", async () => {
    const { verdict } = await judge(coupon({ discount_value: 30 }), {
      onlineDiscountPercent: 10,
    });
    if (!verdict.ok) throw new Error("expected ok");
    expect(verdict.charge).toMatchObject({
      source: "coupon",
      couponBeaten: false,
      chargeCents: 4_900,
    });
  });
});

describe("judgeCoupon: it never throws", () => {
  test("a stand-in for the facts that throws is 'could not check'", async () => {
    const { verdict } = await judge(
      coupon({
        eligibility: { kind: "conditions", conditions: newClientConditions() },
      }),
      {},
      { facts: new Error("boom") },
    );
    expect(refused(verdict)).toEqual({
      reason: "could_not_check",
      public: "could_not_check",
    });
    // This one WAS a surprise, and the catch-all says so.
    expect(unexpectedFailures()).toBe(1);
  });

  test("a coupon read that throws is 'could not check'", async () => {
    const { verdict } = await judge(
      coupon(),
      {},
      { throws: (t) => t === "coupons" },
    );
    expect(refused(verdict)?.reason).toBe("could_not_check");
  });

  test("a row of an unexpected shape does not escape as an exception", async () => {
    for (const bad of [
      coupon({ service_ids: null }),
      coupon({ tier_ids: "x" }),
      coupon({ discount_value: "10" }),
      coupon({ discount_type: "bogus" }),
    ]) {
      const { verdict } = await judge(bad);
      expect(verdict.ok).toBe(false);
    }
  });

  test("an input that is not what it says is refused, not thrown at", async () => {
    const hostile = {
      serviceId: undefined,
      tierId: null,
      email: 7,
      bookingId: {},
    } as unknown as Partial<JudgeInput>;
    const { verdict } = await judge(coupon({ tier_ids: [TIER] }), hostile);
    expect(verdict.ok).toBe(false);
  });
});

describe("judgeCoupon: the public never learns the condition", () => {
  // `needs_newsletter` is the one condition that IS named (owner's decision,
  // 2026-12-02), and only when it is all she lacks.
  const PUBLIC: PublicCouponReason[] = [
    "invalid",
    "not_for_treatment",
    "not_for_booking",
    "needs_newsletter",
    "could_not_check",
  ];

  test("two different personal conditions failing give the same public answer", async () => {
    const newOnly = await judge(
      coupon({
        eligibility: { kind: "conditions", conditions: newClientConditions() },
      }),
      {},
      { facts: buyer({ bookingsCount: 4 }) },
    );
    // New AND subscribed, asked by somebody who is neither: the newsletter is
    // not all she lacks, so it is not named either.
    const newAndSubscribed = await judge(
      coupon({
        eligibility: {
          kind: "conditions",
          conditions: newClientConditions({
            newClients: true,
            newsletterOnly: true,
          }),
        },
      }),
      {},
      { facts: buyer({ bookingsCount: 4, newsletter: false }) },
    );
    expect(newOnly.verdict).toMatchObject({
      reason: "not_eligible",
      publicReason: "not_for_booking",
    });
    expect(newAndSubscribed.verdict).toMatchObject({
      reason: "not_eligible",
      publicReason: "not_for_booking",
    });
    // The two public answers are identical, down to the last key.
    const publicOf = (v: CouponVerdict) =>
      v.ok ? null : { publicReason: v.publicReason };
    expect(publicOf(newOnly.verdict)).toEqual(
      publicOf(newAndSubscribed.verdict),
    );
  });

  test("the newsletter alone is the one condition the public is told, and the answer says nothing else", async () => {
    const { verdict } = await judge(
      coupon({
        eligibility: {
          kind: "conditions",
          conditions: newClientConditions({
            newClients: false,
            newsletterOnly: true,
          }),
        },
      }),
      {},
      { facts: buyer({ newsletter: false, bookingsCount: 4 }) },
    );
    expect(toPublicVerdict(verdict)).toEqual({
      ok: false,
      reason: "needs_newsletter",
    });
  });

  test("a code that does not exist, one that is off, early, ended or used up are one answer", async () => {
    const answers = new Set<string>();
    const cases: [Row | null, Row?][] = [
      [null],
      [coupon({ active: false })],
      [coupon({ starts_at: "2027-01-01T00:00:00Z" })],
      [coupon({ ends_at: "2026-01-01T00:00:00Z" })],
      [
        coupon({ max_redemptions: 1 }),
        {
          coupon_redemptions: [redemption({ booking_id: "bk-1" })],
          bookings: [bookingRow("bk-1")],
        },
      ],
    ];
    for (const [row, tables] of cases) {
      const { verdict } = await judge(row, {}, { tables });
      answers.add(String(refused(verdict)?.public));
    }
    expect([...answers]).toEqual(["invalid"]);
  });

  test("every refusal carries a public reason from the short list", async () => {
    const reasons = new Set<CouponRejection>();
    const runs: Promise<{ verdict: CouponVerdict }>[] = [
      judge(null),
      judge(coupon({ active: false })),
      judge(coupon({ tier_ids: [OTHER_TIER] })),
      judge(coupon({ discount_type: "fixed", discount_value: 99_999 })),
      judge(coupon({ eligibility: null })),
      judge(coupon(), { listCents: Number.NaN }),
    ];
    for (const { verdict } of await Promise.all(runs)) {
      expect(verdict.ok).toBe(false);
      if (verdict.ok) continue;
      reasons.add(verdict.reason);
      expect(PUBLIC).toContain(verdict.publicReason);
    }
    expect(reasons.size).toBeGreaterThanOrEqual(5);
  });
});

describe("toPublicVerdict: what the browser may hear", () => {
  // Everything the team keeps to itself: the coupon's internal name, who it is
  // for, its limits and the team's own word for a refusal.
  const FORBIDDEN = [
    "SECRET-NAME",
    "eligibility",
    "not_eligible",
    "client_limit",
    "exhausted",
    "max_redemptions",
    "max_per_client",
    "eligibility_unreadable",
    "below_minimum",
    "not_started",
    "inactive",
    "expired",
    "not_found",
  ];
  const secret = (extra: Row = {}) =>
    coupon({
      name: "SECRET-NAME",
      max_redemptions: 3,
      eligibility: { kind: "conditions", conditions: newClientConditions() },
      ...extra,
    });

  const leaks = (value: unknown) => {
    const text = JSON.stringify(value);
    return FORBIDDEN.filter((word) => text.includes(word));
  };

  test("an accepted coupon: exactly these fields, with the numbers of the charge", async () => {
    const { verdict } = await judge(secret(), {}, { facts: buyer() });
    const shown = toPublicVerdict(verdict);
    expect(Object.keys(shown).sort()).toEqual(
      [
        "code",
        "couponBeaten",
        "couponDiscountCents",
        "chargeCents",
        "discountType",
        "discountValue",
        "listCents",
        "ok",
        "onlineDiscountCents",
        "source",
      ].sort(),
    );
    expect(shown).toEqual({
      ok: true,
      code: "WELCOME10",
      discountType: "percent",
      discountValue: 10,
      listCents: 7_000,
      chargeCents: 6_300,
      couponDiscountCents: 700,
      onlineDiscountCents: 0,
      source: "coupon",
      couponBeaten: false,
    });
    expect(leaks(shown)).toEqual([]);
  });

  test("the list price is the charge plus what was taken off, whichever discount won", async () => {
    for (const online of [0, 10, 20]) {
      const { verdict } = await judge(
        coupon(),
        { onlineDiscountPercent: online },
        {},
      );
      const shown = toPublicVerdict(verdict);
      expect(shown).toMatchObject({ ok: true, listCents: 7_000 });
    }
    // The online discount wins: the coupon is flagged as beaten.
    const beaten = toPublicVerdict(
      (await judge(coupon(), { onlineDiscountPercent: 20 })).verdict,
    );
    expect(beaten).toMatchObject({
      ok: true,
      source: "online",
      couponBeaten: true,
      couponDiscountCents: 0,
      onlineDiscountCents: 1_400,
      chargeCents: 5_600,
    });
  });

  test("a fixed coupon says its amount in cents", async () => {
    const shown = toPublicVerdict(
      (await judge(coupon({ discount_type: "fixed", discount_value: 1_500 })))
        .verdict,
    );
    expect(shown).toMatchObject({
      discountType: "fixed",
      discountValue: 1_500,
      chargeCents: 5_500,
    });
  });

  test("a refusal: the public reason alone, whichever the team's reason was", async () => {
    const used = (n: number, email = "other@y.com") =>
      Array.from({ length: n }, (_, i) =>
        redemption({ booking_id: `bk-${i}`, email }),
      );
    const bookings = (n: number) =>
      Array.from({ length: n }, (_, i) => bookingRow(`bk-${i}`));

    const runs: {
      why: CouponRejection;
      shown: ReturnType<typeof toPublicVerdict>;
    }[] = [];
    const record = async (
      why: CouponRejection,
      ...args: Parameters<typeof judge>
    ) => {
      const { verdict } = await judge(...args);
      expect(refused(verdict)?.reason).toBe(why);
      runs.push({ why, shown: toPublicVerdict(verdict) });
    };
    await record(
      "not_eligible",
      secret(),
      {},
      { facts: buyer({ bookingsCount: 4 }) },
    );
    await record(
      "exhausted",
      secret({ max_redemptions: 3 }),
      {},
      {
        facts: buyer(),
        tables: { coupon_redemptions: used(3), bookings: bookings(3) },
      },
    );
    await record(
      "client_limit",
      secret({ max_redemptions: 5 }),
      {},
      {
        facts: buyer(),
        tables: {
          coupon_redemptions: [redemption({ booking_id: "bk-0", email: ANA })],
          bookings: bookings(1),
        },
      },
    );
    await record("not_found", null, {}, {});
    await record(
      "expired",
      secret({ ends_at: "2026-01-01T00:00:00Z" }),
      {},
      {},
    );
    await record("inactive", secret({ active: false }), {}, {});
    await record(
      "below_minimum",
      secret({ discount_type: "fixed", discount_value: 99_999 }),
      {},
      {},
    );
    await record(
      "eligibility_unreadable",
      secret({ eligibility: null }),
      {},
      {},
    );
    await record("could_not_check", secret(), { listCents: Number.NaN }, {});

    expect(runs).toHaveLength(9);
    for (const { shown } of runs) {
      expect(shown.ok).toBe(false);
      expect(Object.keys(shown).sort()).toEqual(["ok", "reason"]);
      expect(leaks(shown)).toEqual([]);
    }
    // Said in the few words the public gets.
    expect(runs.map((r) => (r.shown.ok ? null : r.shown.reason))).toEqual([
      "not_for_booking",
      "invalid",
      "not_for_booking",
      "invalid",
      "invalid",
      "invalid",
      "not_for_treatment",
      "not_for_booking",
      "could_not_check",
    ]);
  });

  test("it copies fields by name: whatever else a verdict carries stays behind", () => {
    const rowWithMore = {
      ...(secret() as unknown as CouponRow),
      internal_note: "do not show",
    };
    const carrying = {
      ok: true,
      coupon: rowWithMore,
      charge: bestCharge({
        listCents: 7_000,
        onlineDiscountPercent: 0,
        coupon: rowWithMore,
      }),
      reason: "not_eligible",
      secret: "SECRET-NAME",
    } as unknown as CouponVerdict;
    const shown = toPublicVerdict(carrying);
    expect(Object.keys(shown).sort()).toEqual([
      "chargeCents",
      "code",
      "couponBeaten",
      "couponDiscountCents",
      "discountType",
      "discountValue",
      "listCents",
      "ok",
      "onlineDiscountCents",
      "source",
    ]);
    expect(leaks(shown)).toEqual([]);
    expect(JSON.stringify(shown)).not.toContain("do not show");

    const refusedWithMore = {
      ok: false,
      reason: "client_limit",
      publicReason: "not_for_booking",
      coupon: rowWithMore,
    } as unknown as CouponVerdict;
    expect(toPublicVerdict(refusedWithMore)).toEqual({
      ok: false,
      reason: "not_for_booking",
    });
  });
});
