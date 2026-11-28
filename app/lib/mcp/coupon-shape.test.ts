import { describe, expect, test } from "bun:test";
import {
  describeEligibilityKey,
  newClientConditions,
} from "@/lib/coupons/eligibility";
import { isCouponLive } from "@/lib/coupons/rules";
import type { CouponView } from "@/lib/coupons/read";
import { defaultPromoModal, type PromoModal } from "@/lib/promo/schema";
import {
  COUPON_STATES,
  NO_NAMES,
  couponState,
  eurosOf,
  filterCoupons,
  promoSnapshotOf,
  shapeAppliesTo,
  shapeCoupon,
  shapeCouponDetail,
  shapeDiscount,
  shapeTotals,
  shapeUse,
  shapeWelcomeWindow,
  type CouponLookups,
  type WindowCoupon,
  type WindowRead,
} from "./coupon-shape";

/**
 * The words an assistant is told about coupons and the welcome window, over
 * plain values and a clock handed over. What these tests pin is that nothing
 * is re-derived: the state of a coupon IS `isCouponLive` plus the uses, and
 * what a language of the window shows IS what the public route's own decision
 * answers.
 */

/** What a shape answers, read by key; the assertions that pin its keys are the typing. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Shaped = any;

const NOW = new Date("2026-12-15T12:00:00.000Z");
const SEGMENT = "6f1c2a3e-1111-4222-8333-444455556661";
const TIER = "7a2d3b4f-2222-4333-8444-555566667777";

const view = (over: Partial<CouponView> = {}): CouponView => ({
  id: "c0000001-0000-4000-8000-000000000001",
  code: "WELCOME10",
  name: "Welcome",
  discountType: "percent",
  discountValue: 10,
  serviceIds: [],
  tierIds: [],
  startsAt: null,
  endsAt: null,
  maxRedemptions: null,
  maxPerClient: 1,
  eligibility: { kind: "everyone" },
  eligibilityKey: "everyone",
  segmentMissing: false,
  active: true,
  createdAt: "2026-11-01T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
  uses: 0,
  usesLeft: null,
  ...over,
});

const lookups = (over: Partial<CouponLookups> = {}): CouponLookups => ({
  scope: { services: new Map(), tiers: new Map() },
  segments: new Map(),
  ...over,
});

describe("eurosOf", () => {
  test("cents become euros once, with no float dust", () => {
    expect(eurosOf(0)).toBe(0);
    expect(eurosOf(500)).toBe(5);
    expect(eurosOf(1999)).toBe(19.99);
    expect(eurosOf(7)).toBe(0.07);
    // The classic: 4.35 * 100 is not a whole number, 435 / 100 is 4.35.
    expect(eurosOf(435)).toBe(4.35);
  });
});

describe("couponState", () => {
  test("it is the dashboard's own judgement: off, not started, over, used up, otherwise active", () => {
    expect(couponState(view(), NOW)).toBe("active");
    expect(couponState(view({ active: false }), NOW)).toBe("inactive");
    expect(
      couponState(view({ startsAt: "2027-01-01T00:00:00.000Z" }), NOW),
    ).toBe("not_started");
    expect(couponState(view({ endsAt: "2026-12-14T23:59:59.999Z" }), NOW)).toBe(
      "expired",
    );
    expect(couponState(view({ maxRedemptions: 3, usesLeft: 0 }), NOW)).toBe(
      "exhausted",
    );
    expect(COUPON_STATES).toEqual([
      "active",
      "inactive",
      "not_started",
      "expired",
      "exhausted",
    ]);
  });

  test("switched off wins over everything else, and the order is the page's", () => {
    const everything = view({
      active: false,
      startsAt: "2027-01-01T00:00:00.000Z",
      endsAt: "2026-01-01T00:00:00.000Z",
      usesLeft: 0,
      maxRedemptions: 1,
    });
    expect(couponState(everything, NOW)).toBe("inactive");
    expect(couponState({ ...everything, active: true }, NOW)).toBe(
      "not_started",
    );
  });

  test("both ends are inclusive, as isCouponLive says: AT the end it still works, a millisecond later it is over", () => {
    const end = "2026-12-15T12:00:00.000Z";
    expect(couponState(view({ endsAt: end }), NOW)).toBe("active");
    expect(
      couponState(view({ endsAt: end }), new Date(NOW.getTime() + 1)),
    ).toBe("expired");
    const start = "2026-12-15T12:00:00.000Z";
    expect(couponState(view({ startsAt: start }), NOW)).toBe("active");
    expect(
      couponState(view({ startsAt: start }), new Date(NOW.getTime() - 1)),
    ).toBe("not_started");
  });

  test("it agrees with isCouponLive for every combination of switch and dates", () => {
    const dates = [
      null,
      "2026-01-01T00:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
    ];
    for (const active of [true, false]) {
      for (const startsAt of dates) {
        for (const endsAt of dates) {
          const coupon = view({ active, startsAt, endsAt });
          const live = isCouponLive(
            { active, starts_at: startsAt, ends_at: endsAt },
            NOW,
          );
          // Live by the rules means active here (no limit in play).
          expect({ active, startsAt, endsAt, live }).toEqual({
            active,
            startsAt,
            endsAt,
            live: couponState(coupon, NOW) === "active",
          });
        }
      }
    }
  });

  test("a date that cannot be read is not active", () => {
    expect(couponState(view({ endsAt: "someday" }), NOW)).not.toBe("active");
    expect(couponState(view({ startsAt: "someday" }), NOW)).not.toBe("active");
  });
});

describe("shapeDiscount", () => {
  test("a percent is a plain number and a fixed amount is in euros", () => {
    expect(shapeDiscount(view())).toEqual({ type: "percent", percent: 10 });
    expect(
      shapeDiscount(view({ discountType: "fixed", discountValue: 1250 })),
    ).toEqual({ type: "fixed", amount_eur: 12.5 });
  });
});

describe("shapeAppliesTo", () => {
  test("no scope is everything", () => {
    expect(shapeAppliesTo(view(), NO_NAMES.scope)).toEqual({
      everything: true,
      services: [],
      treatments: [],
    });
  });

  test("a scope names its services and session types, with their ids, and keeps the id when no name is known", () => {
    const scope = {
      services: new Map([["manual-therapies", "Manual therapies"]]),
      tiers: new Map([
        [TIER, { label: "Deep tissue", service: "Manual therapies" }],
      ]),
    };
    expect(
      shapeAppliesTo(
        view({
          serviceIds: ["manual-therapies", "gone-service"],
          tierIds: [TIER, "99999999-9999-4999-8999-999999999999"],
        }),
        scope,
      ),
    ).toEqual({
      everything: false,
      services: [
        { id: "manual-therapies", name: "Manual therapies" },
        { id: "gone-service", name: null },
      ],
      treatments: [
        { id: TIER, name: "Deep tissue", service: "Manual therapies" },
        {
          id: "99999999-9999-4999-8999-999999999999",
          name: null,
          service: null,
        },
      ],
    });
  });

  test("a session type id is found whatever its case", () => {
    const scope = {
      services: new Map<string, string>(),
      tiers: new Map([[TIER, { label: "Deep tissue", service: null }]]),
    };
    expect(
      shapeAppliesTo(view({ tierIds: [TIER.toUpperCase()] }), scope)
        .treatments[0]?.name,
    ).toBe("Deep tissue");
  });
});

describe("shapeCoupon", () => {
  test("the exact keys, and the labels of who may use it", () => {
    const shaped = shapeCoupon(view(), lookups(), NOW);
    expect(Object.keys(shaped).sort()).toEqual([
      "active",
      "applies_to",
      "code",
      "discount",
      "ends_at",
      "ends_on",
      "id",
      "max_per_client",
      "max_redemptions",
      "name",
      "segment",
      "segment_missing",
      "starts_at",
      "starts_on",
      "state",
      "uses",
      "uses_left",
      "who",
    ]);
    const whoOf = (over: Partial<CouponView>) =>
      shapeCoupon(view(over), lookups(), NOW).who;
    const conditions = (
      options: Parameters<typeof newClientConditions>[0],
    ): Partial<CouponView> => {
      const eligibility = {
        kind: "conditions" as const,
        conditions: newClientConditions(options),
      };
      return {
        eligibility,
        eligibilityKey: describeEligibilityKey(eligibility),
      };
    };
    expect(whoOf({})).toBe("everyone");
    expect(whoOf(conditions({ newClients: true }))).toBe("new_clients");
    expect(whoOf(conditions({ newClients: false, newsletterOnly: true }))).toBe(
      "newsletter",
    );
    expect(whoOf(conditions({ newClients: true, newsletterOnly: true }))).toBe(
      "new_clients_and_newsletter",
    );
    expect(whoOf({ eligibility: null, eligibilityKey: "unreadable" })).toBe(
      "unreadable",
    );
    expect(whoOf({ eligibilityKey: "custom" })).toBe("custom");
  });

  test("a segment is named, and one that is gone keeps its id with no name", () => {
    const segment = view({
      eligibility: { kind: "segment", segmentId: SEGMENT },
      eligibilityKey: "segment",
    });
    const named = shapeCoupon(
      segment,
      lookups({ segments: new Map([[SEGMENT, "Clientes ES"]]) }),
      NOW,
    );
    expect(named.who).toBe("segment");
    expect(named.segment).toEqual({ id: SEGMENT, name: "Clientes ES" });
    expect(named.segment_missing).toBe(false);

    const gone = shapeCoupon(
      { ...segment, segmentMissing: true },
      lookups(),
      NOW,
    );
    expect(gone.segment).toEqual({ id: SEGMENT, name: null });
    expect(gone.segment_missing).toBe(true);
  });

  test("the validity is both the instant and the Canary calendar day, open on a side with no date", () => {
    const shaped = shapeCoupon(
      view({
        // The Canaries are UTC+1 in summer: 23:30 UTC on the 30th of June is
        // already the 1st of July there.
        startsAt: "2026-06-30T23:30:00.000Z",
        endsAt: "2026-12-31T23:59:59.999Z",
      }),
      lookups(),
      NOW,
    );
    expect(shaped.starts_at).toBe("2026-06-30T23:30:00.000Z");
    expect(shaped.starts_on).toBe("2026-07-01");
    expect(shaped.ends_on).toBe("2026-12-31");
    const open = shapeCoupon(view(), lookups(), NOW);
    expect([
      open.starts_at,
      open.starts_on,
      open.ends_at,
      open.ends_on,
    ]).toEqual([null, null, null, null]);
  });

  test("the uses and what is left are the view's, never negative", () => {
    const shaped = shapeCoupon(
      view({ maxRedemptions: 2, uses: 3, usesLeft: 0 }),
      lookups(),
      NOW,
    );
    expect([shaped.uses, shaped.uses_left, shaped.state]).toEqual([
      3,
      0,
      "exhausted",
    ]);
  });
});

describe("shapeCouponDetail", () => {
  test("adds the conditions, the dates, who made it and the totals in euros", () => {
    const conditions = newClientConditions({ newClients: true });
    const shaped = shapeCouponDetail(
      view({
        eligibility: { kind: "conditions", conditions },
        eligibilityKey: "new",
      }),
      lookups(),
      NOW,
      {
        createdBy: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        totals: { uses: 3, discountCents: 2_100, paidCents: 18_900 },
      },
    );
    expect(shaped.conditions).toEqual(conditions);
    expect(shaped.created_at).toBe("2026-11-01T09:00:00.000Z");
    expect(shaped.updated_at).toBe("2026-11-02T09:00:00.000Z");
    expect(shaped.created_by).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(shaped.totals).toEqual({
      uses: 3,
      discount_eur: 21,
      paid_eur: 189,
    });
  });

  test("a coupon for everyone has no conditions, and one whose maker is gone has no creator", () => {
    const shaped = shapeCouponDetail(view(), lookups(), NOW, {
      createdBy: null,
      totals: { uses: 0, discountCents: 0, paidCents: 0 },
    });
    expect(shaped.conditions).toBeNull();
    expect(shaped.created_by).toBeNull();
  });
});

describe("shapeTotals and shapeUse", () => {
  test("totals are summed in cents and divided once", () => {
    // Three uses of 3.33 take 9.99, not 9.989999999999998.
    expect(shapeTotals({ uses: 3, discountCents: 999, paidCents: 30 })).toEqual(
      { uses: 3, discount_eur: 9.99, paid_eur: 0.3 },
    );
  });

  test("a use says what was charged in euros and whether it still counts", () => {
    expect(
      shapeUse({
        id: "r1",
        bookingId: "b1",
        email: "ana@x.com",
        code: "WELCOME10",
        listCents: 7_000,
        discountCents: 700,
        finalCents: 6_300,
        createdAt: "2026-11-20T10:00:00.000Z",
        bookingStatus: "cancelled",
        live: false,
      }),
    ).toEqual({
      id: "r1",
      booking_id: "b1",
      email: "ana@x.com",
      code: "WELCOME10",
      list_eur: 70,
      discount_eur: 7,
      final_eur: 63,
      used_at: "2026-11-20T10:00:00.000Z",
      booking_status: "cancelled",
      live: false,
    });
  });
});

describe("filterCoupons", () => {
  const coupons = [
    view({ id: "1", code: "WELCOME10", name: "Bienvenida" }),
    view({ id: "2", code: "OFF", name: "Apagado", active: false }),
    view({
      id: "3",
      code: "OLD",
      name: "Pasado",
      endsAt: "2026-01-01T00:00:00.000Z",
    }),
    view({
      id: "4",
      code: "FULL",
      name: "Agotado",
      maxRedemptions: 1,
      usesLeft: 0,
    }),
    view({
      id: "5",
      code: "SOON",
      name: "Pronto",
      startsAt: "2027-01-01T00:00:00.000Z",
    }),
  ];
  const ids = (filter: Parameters<typeof filterCoupons>[1]) =>
    filterCoupons(coupons, filter, NOW).map((c) => c.id);

  test("by the derived state, and all (or nothing) is everything", () => {
    expect(ids({ status: "active" })).toEqual(["1"]);
    expect(ids({ status: "inactive" })).toEqual(["2"]);
    expect(ids({ status: "expired" })).toEqual(["3"]);
    expect(ids({ status: "exhausted" })).toEqual(["4"]);
    expect(ids({ status: "not_started" })).toEqual(["5"]);
    expect(ids({ status: "all" })).toEqual(["1", "2", "3", "4", "5"]);
    expect(ids({})).toEqual(["1", "2", "3", "4", "5"]);
  });

  test("a search is a part of the code or of the name, with case and accents ignored", () => {
    expect(ids({ search: "welc" })).toEqual(["1"]);
    expect(ids({ search: "BIENVENIDA" })).toEqual(["1"]);
    expect(ids({ search: "  agota " })).toEqual(["4"]);
    expect(ids({ search: "nothing like it" })).toEqual([]);
    expect(ids({ search: "" })).toEqual(["1", "2", "3", "4", "5"]);
  });

  test("status and search together narrow each other", () => {
    expect(ids({ status: "inactive", search: "welc" })).toEqual([]);
    expect(ids({ status: "inactive", search: "off" })).toEqual(["2"]);
  });
});

// ── The welcome window ──────────────────────────────────────────────────

const setting = (over: Partial<PromoModal> = {}): PromoModal => {
  const base = defaultPromoModal();
  return {
    ...base,
    enabled: true,
    couponCode: "WELCOME10",
    delaySeconds: 7,
    content: {
      es: {
        eyebrow: "Bienvenida",
        title: "10 % menos",
        body: "Solo para ti",
        button: "Reservar",
        url: "",
      },
      en: { eyebrow: "", title: "", body: "", button: "", url: "" },
    },
    ...over,
  };
};
const saved = (s: PromoModal): WindowRead => ({
  setting: s,
  updatedAt: "2026-12-01T10:00:00.000Z",
  unreadable: false,
});
const found = (over: Partial<CouponView> = {}): WindowCoupon => ({
  kind: "found",
  coupon: view(over),
});

describe("promoSnapshotOf", () => {
  test("a window with no coupon reads none, a missing one is missing, a found one hands over the facts the public loader reads", () => {
    const s = setting();
    expect(promoSnapshotOf(s, { kind: "none" }).coupon).toEqual({
      kind: "unread",
    });
    expect(
      promoSnapshotOf(s, { kind: "missing", code: "WELCOME10" }).coupon,
    ).toEqual({ kind: "missing" });
    expect(
      promoSnapshotOf(
        s,
        found({
          discountType: "fixed",
          discountValue: 500,
          maxRedemptions: 5,
          uses: 2,
          usesLeft: 3,
          startsAt: "2026-12-01T00:00:00.000Z",
          endsAt: "2026-12-31T23:59:59.999Z",
        }),
      ).coupon,
    ).toEqual({
      kind: "found",
      facts: {
        code: "WELCOME10",
        active: true,
        starts_at: "2026-12-01T00:00:00.000Z",
        ends_at: "2026-12-31T23:59:59.999Z",
        discount_type: "fixed",
        discount_value: 500,
        max_redemptions: 5,
        liveUses: 2,
      },
    });
  });
});

describe("shapeWelcomeWindow", () => {
  const shape = (read: WindowRead, coupon: WindowCoupon, now = NOW) =>
    shapeWelcomeWindow(read, coupon, NO_NAMES, now) as Shaped;

  test("never saved says so, and nothing else", () => {
    const shaped = shape(
      { setting: defaultPromoModal(), updatedAt: null, unreadable: false },
      { kind: "none" },
    );
    expect(shaped).toEqual({
      saved: false,
      unreadable: false,
      updated_at: null,
      note: expect.stringContaining("never been saved"),
    });
  });

  test("a stored value that is not a window is told apart, and its texts are not made up", () => {
    const shaped = shape(
      {
        setting: defaultPromoModal(),
        updatedAt: "2026-12-01T10:00:00.000Z",
        unreadable: true,
      },
      { kind: "none" },
    );
    expect(shaped).toEqual({
      saved: true,
      unreadable: true,
      updated_at: "2026-12-01T10:00:00.000Z",
      note: expect.stringContaining("not a window"),
    });
    expect(shaped.languages).toBeUndefined();
  });

  test("a window that works: the exact keys, each language by itself", () => {
    const shaped = shape(saved(setting()), found());
    expect(Object.keys(shaped).sort()).toEqual([
      "as_of",
      "coupon",
      "dates_state",
      "delay_seconds",
      "enabled",
      "ends_at",
      "ends_on",
      "languages",
      "saved",
      "starts_at",
      "starts_on",
      "unreadable",
      "updated_at",
    ]);
    expect(shaped.enabled).toBe(true);
    expect(shaped.delay_seconds).toBe(7);
    expect(shaped.dates_state).toBe("open");
    expect(shaped.as_of).toBe("2026-12-15T12:00:00.000Z");
    const es = shaped.languages.es;
    expect(Object.keys(es).sort()).toEqual([
      "body",
      "button",
      "complete",
      "eyebrow",
      "shows_now",
      "title",
      "url",
      "version",
    ]);
    expect(es).toMatchObject({
      complete: true,
      shows_now: true,
      title: "10 % menos",
      button: "Reservar",
      url: null,
    });
    expect(es.version).toMatch(/^[0-9a-f]{16}$/);
    // English has no title and no button: not complete, not shown, no version.
    expect(shaped.languages.en).toMatchObject({
      complete: false,
      shows_now: false,
      version: null,
      url: null,
    });
    expect(Object.keys(shaped.languages).sort()).toEqual(["en", "es"]);
  });

  test("a button address is passed on as written", () => {
    const s = setting();
    s.content.es.url = "/es/reserva";
    expect(shape(saved(s), found()).languages.es.url).toBe("/es/reserva");
  });

  test("the coupon is reported with its own state and warning", () => {
    const state = (over: Partial<CouponView>) =>
      shape(saved(setting()), found(over)).coupon;
    expect(state({})).toEqual({
      code: "WELCOME10",
      found: true,
      id: "c0000001-0000-4000-8000-000000000001",
      name: "Welcome",
      discount: { type: "percent", percent: 10 },
      state: "active",
      uses_left: null,
      warning: null,
    });
    expect(state({ active: false })).toMatchObject({
      state: "inactive",
      warning: "inactive",
    });
    expect(state({ endsAt: "2026-12-01T00:00:00.000Z" })).toMatchObject({
      state: "expired",
      warning: "expired",
    });
    expect(state({ maxRedemptions: 1, usesLeft: 0 })).toMatchObject({
      state: "exhausted",
      warning: "exhausted",
      uses_left: 0,
    });
    expect(
      shape(saved(setting()), { kind: "missing", code: "GONE1" }).coupon,
    ).toEqual({
      code: "GONE1",
      found: false,
      id: null,
      name: null,
      discount: null,
      state: null,
      uses_left: null,
      warning: "missing",
    });
    expect(
      shape(saved(setting({ couponCode: null })), { kind: "none" }).coupon,
    ).toBeNull();
  });

  test("shows_now is the public route's decision: a coupon that does not work shows no window, and neither does a window that is off or outside its dates", () => {
    const es = (s: PromoModal, coupon: WindowCoupon, at = NOW) =>
      shape(saved(s), coupon, at).languages.es;
    expect(es(setting(), found()).shows_now).toBe(true);
    // The coupon it announces is off, over, used up or not there.
    for (const over of [
      { active: false },
      { endsAt: "2026-12-01T00:00:00.000Z" },
      { startsAt: "2027-01-01T00:00:00.000Z" },
      { maxRedemptions: 1, uses: 1, usesLeft: 0 },
    ]) {
      expect({ over, shows: es(setting(), found(over)).shows_now }).toEqual({
        over,
        shows: false,
      });
    }
    expect(
      es(setting(), { kind: "missing", code: "WELCOME10" }).shows_now,
    ).toBe(false);
    // The window itself.
    expect(es(setting({ enabled: false }), found()).shows_now).toBe(false);
    const dated = setting({
      startsAt: "2026-12-20T00:00:00.000Z",
      endsAt: "2026-12-31T23:59:59.999Z",
    });
    expect(es(dated, found()).shows_now).toBe(false);
    expect(shape(saved(dated), found()).dates_state).toBe("not_started");
    expect(
      es(dated, found(), new Date("2026-12-25T10:00:00.000Z")).shows_now,
    ).toBe(true);
    expect(
      shape(saved(dated), found(), new Date("2027-01-01T00:00:00.000Z"))
        .dates_state,
    ).toBe("ended");
    // A window with no coupon shows its text alone.
    expect(es(setting({ couponCode: null }), { kind: "none" }).shows_now).toBe(
      true,
    );
  });

  test("a switched-off window still reports the coupon it names and its warning", () => {
    const shaped = shape(
      saved(setting({ enabled: false })),
      found({ active: false }),
    );
    expect(shaped.enabled).toBe(false);
    expect(shaped.coupon).toMatchObject({ warning: "inactive" });
    expect(shaped.languages.es.shows_now).toBe(false);
    expect(shaped.languages.es.version).toBeNull();
  });

  test("the dates are inclusive and are given as Canary days too", () => {
    const shaped = shape(
      saved(
        setting({
          startsAt: "2026-12-01T00:00:00.000Z",
          endsAt: "2026-12-31T23:59:59.999Z",
        }),
      ),
      found(),
    );
    expect([shaped.starts_on, shaped.ends_on]).toEqual([
      "2026-12-01",
      "2026-12-31",
    ]);
    // AT the last instant it still shows (the same rule as the coupon's).
    const at = new Date("2026-12-31T23:59:59.999Z");
    expect(
      shape(saved(setting({ endsAt: "2026-12-31T23:59:59.999Z" })), found(), at)
        .languages.es.shows_now,
    ).toBe(true);
  });
});
