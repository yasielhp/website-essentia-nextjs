import { describe, expect, test } from "bun:test";
import {
  describeEligibilityKey,
  newClientConditions,
} from "@/lib/coupons/eligibility";
import { isCouponLive } from "@/lib/coupons/rules";
import type { CouponView } from "@/lib/coupons/read";
import { decidePromoWindow, decidePublicPromo } from "@/lib/promo/public";
import { defaultPromoModal, type PromoModal } from "@/lib/promo/schema";
import { promoVersionOf } from "@/lib/promo/version";
import {
  COUPON_STATES,
  NO_NAMES,
  WINDOW_STATES,
  couponState,
  eurosOf,
  filterCoupons,
  filterWindows,
  shapeAppliesTo,
  shapeCoupon,
  shapeCouponDetail,
  shapeDiscount,
  shapeNoWindowShowing,
  shapeTotals,
  shapeUse,
  shapeWelcomeWindow,
  shapeWindowListItem,
  windowEntryOf,
  windowOpenNow,
  windowShowingNow,
  windowStateOf,
  type CouponLookups,
  type WindowCoupon,
  type WindowRead,
} from "./coupon-shape";

/**
 * The words an assistant is told about coupons and the welcome windows, over
 * plain values and a clock handed over. What these tests pin is that nothing
 * is re-derived: the state of a coupon IS `isCouponLive` plus the uses, what a
 * language of a window shows IS what the public route's own decision answers
 * for that row, and the window said to be showing IS the route's own choice.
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

// ── The welcome windows ─────────────────────────────────────────────────

const W1 = "d0000001-0000-4000-8000-000000000001";
const W2 = "d0000002-0000-4000-8000-000000000002";
const W3 = "d0000003-0000-4000-8000-000000000003";

const setting = (over: Partial<PromoModal> = {}): PromoModal => {
  const base = defaultPromoModal();
  return {
    ...base,
    name: "Bienvenida",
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
/** A window as the reads hand it over; `null` is a row the schema refuses. */
const saved = (
  s: PromoModal | null,
  over: Partial<WindowRead> = {},
): WindowRead => ({
  id: W1,
  name: s?.name ?? "Rota",
  updatedAt: "2026-12-01T10:00:00.000Z",
  window: s,
  ...over,
});
const found = (over: Partial<CouponView> = {}): WindowCoupon => ({
  kind: "found",
  coupon: view(over),
});
const english = {
  eyebrow: "Welcome",
  title: "10 % off",
  body: "Just for you",
  button: "Book",
  url: "",
};

describe("windowEntryOf", () => {
  test("it carries the row's id, and a window with no coupon reads none, a missing one is missing, a found one hands over the facts the public loader reads", () => {
    const s = setting();
    expect(windowEntryOf(W1, s, { kind: "none" })).toEqual({
      id: W1,
      setting: s,
      coupon: { kind: "unread" },
    });
    expect(
      windowEntryOf(W2, s, { kind: "missing", code: "WELCOME10" }),
    ).toEqual({ id: W2, setting: s, coupon: { kind: "missing" } });
    expect(
      windowEntryOf(
        W1,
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

describe("windowStateOf", () => {
  test("the first that applies: unreadable, off, scheduled, ended, then showing or blocked", () => {
    expect(windowStateOf(null, false, NOW)).toBe("unreadable");
    expect(windowStateOf(setting({ enabled: false }), false, NOW)).toBe("off");
    expect(
      windowStateOf(
        setting({ startsAt: "2026-12-20T00:00:00.000Z" }),
        false,
        NOW,
      ),
    ).toBe("scheduled");
    expect(
      windowStateOf(
        setting({ endsAt: "2026-12-01T00:00:00.000Z" }),
        false,
        NOW,
      ),
    ).toBe("ended");
    expect(windowStateOf(setting(), true, NOW)).toBe("showing");
    expect(windowStateOf(setting(), false, NOW)).toBe("blocked");
  });

  test("switched off wins over dates that have passed or not come", () => {
    for (const over of [
      { endsAt: "2026-12-01T00:00:00.000Z" },
      { startsAt: "2026-12-20T00:00:00.000Z" },
    ]) {
      expect(
        windowStateOf(setting({ enabled: false, ...over }), false, NOW),
      ).toBe("off");
    }
  });

  test("the dates are promoDatesState's, both ends inclusive: AT the end it is still inside, a millisecond later it has ended", () => {
    const s = setting({
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-31T23:59:59.999Z",
    });
    expect(windowStateOf(s, true, new Date("2026-12-01T00:00:00.000Z"))).toBe(
      "showing",
    );
    expect(windowStateOf(s, true, new Date("2026-12-31T23:59:59.999Z"))).toBe(
      "showing",
    );
    expect(windowStateOf(s, false, new Date("2027-01-01T00:00:00.000Z"))).toBe(
      "ended",
    );
    expect(windowStateOf(s, false, new Date("2026-11-30T23:59:59.999Z"))).toBe(
      "scheduled",
    );
  });

  test("every state is one of the list", () => {
    expect([...WINDOW_STATES].sort() as string[]).toEqual([
      "blocked",
      "ended",
      "off",
      "scheduled",
      "showing",
      "unreadable",
    ]);
  });
});

describe("windowOpenNow", () => {
  test("on, inside its dates and some language written; its coupon is not asked", () => {
    expect(windowOpenNow(setting(), NOW)).toBe(true);
    // A window whose coupon is gone may still be the one asked about.
    expect(windowOpenNow(setting({ couponCode: "GONE1" }), NOW)).toBe(true);
    expect(windowOpenNow(null, NOW)).toBe(false);
    expect(windowOpenNow(setting({ enabled: false }), NOW)).toBe(false);
    expect(
      windowOpenNow(setting({ startsAt: "2026-12-20T00:00:00.000Z" }), NOW),
    ).toBe(false);
    expect(
      windowOpenNow(setting({ endsAt: "2026-12-01T00:00:00.000Z" }), NOW),
    ).toBe(false);
    const blank = setting();
    blank.content.es = { ...blank.content.es, title: "", button: "" };
    expect(windowOpenNow(blank, NOW)).toBe(false);
    // English alone is enough.
    blank.content.en = { ...english };
    expect(windowOpenNow(blank, NOW)).toBe(true);
  });
});

describe("windowShowingNow", () => {
  const entry = (id: string, s: PromoModal, coupon: WindowCoupon = found()) =>
    windowEntryOf(id, s, coupon);

  test("none, or none that can show, is null", () => {
    expect(windowShowingNow([], NOW)).toBeNull();
    expect(
      windowShowingNow(
        [
          entry(W1, setting({ enabled: false })),
          entry(W2, setting({ startsAt: "2026-12-20T00:00:00.000Z" })),
          entry(W3, setting(), found({ active: false })),
        ],
        NOW,
      ),
    ).toBeNull();
  });

  test("the one open among windows to come and windows gone", () => {
    const shown = windowShowingNow(
      [
        entry(
          W1,
          setting({
            startsAt: "2026-11-01T00:00:00.000Z",
            endsAt: "2026-11-30T23:59:59.999Z",
          }),
        ),
        entry(
          W2,
          setting({
            startsAt: "2026-12-01T00:00:00.000Z",
            endsAt: "2026-12-31T23:59:59.999Z",
          }),
        ),
        entry(W3, setting({ startsAt: "2027-01-01T00:00:00.000Z" })),
      ],
      NOW,
    );
    expect(shown?.id).toBe(W2);
  });

  test("it is the route's own choice: of two open at once (the table forbids it), the later start, and the earlier when the later's coupon does not work", () => {
    const early = setting({ startsAt: "2026-12-01T00:00:00.000Z" });
    const late = setting({ startsAt: "2026-12-10T00:00:00.000Z" });
    const both = [entry(W1, early), entry(W2, late)];
    expect(windowShowingNow(both, NOW)?.id).toBe(W2);
    const reply = decidePublicPromo({ windows: both }, "es", NOW);
    const own = decidePromoWindow(both[1]!, "es", NOW);
    expect(reply.show && own.show && reply.version === own.version).toBe(true);
    expect(
      windowShowingNow(
        [entry(W1, early), entry(W2, late, found({ active: false }))],
        NOW,
      )?.id,
    ).toBe(W1);
  });

  test("a window written only in English is found through English", () => {
    const s = setting();
    s.content = {
      es: { eyebrow: "", title: "", body: "", button: "", url: "" },
      en: { ...english },
    };
    expect(windowShowingNow([entry(W3, s)], NOW)?.id).toBe(W3);
  });
});

describe("shapeWelcomeWindow", () => {
  const shape = (read: WindowRead, coupon: WindowCoupon, now = NOW) =>
    shapeWelcomeWindow(read, coupon, now) as Shaped;

  test("a row that is not a window is told apart, and its texts are not made up", () => {
    const shaped = shape(saved(null, { name: "Navidad" }), { kind: "none" });
    expect(shaped).toEqual({
      id: W1,
      name: "Navidad",
      unreadable: true,
      updated_at: "2026-12-01T10:00:00.000Z",
      state: "unreadable",
      shows_now: false,
      note: expect.stringContaining("not a window this site can read"),
      as_of: "2026-12-15T12:00:00.000Z",
    });
    expect(shaped.languages).toBeUndefined();
    expect(shaped.enabled).toBeUndefined();
    // A version that could not be read is none, not an empty string.
    expect(
      shape(saved(null, { updatedAt: "" }), { kind: "none" }).updated_at,
    ).toBeNull();
  });

  test("a window that works: the exact keys, its id and name, each language by itself", () => {
    const shaped = shape(saved(setting()), found());
    expect(Object.keys(shaped).sort()).toEqual([
      "as_of",
      "coupon",
      "dates_state",
      "delay_seconds",
      "enabled",
      "ends_at",
      "ends_on",
      "id",
      "kind",
      "languages",
      "name",
      "shows_now",
      "starts_at",
      "starts_on",
      "state",
      "unreadable",
      "updated_at",
    ]);
    expect(shaped).toMatchObject({
      id: W1,
      name: "Bienvenida",
      unreadable: false,
      updated_at: "2026-12-01T10:00:00.000Z",
      enabled: true,
      delay_seconds: 7,
      dates_state: "open",
      state: "showing",
      shows_now: true,
      as_of: "2026-12-15T12:00:00.000Z",
    });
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

  test("the version is the route's for THIS row: it hashes the row's id, so the same texts under another window are another version", () => {
    const s = setting();
    const one = shape(saved(s), found()).languages.es.version;
    const two = shape(saved(s, { id: W2 }), found()).languages.es.version;
    expect(one).not.toBe(two);
    expect(one).toBe(
      promoVersionOf(W1, s, "es", { type: "percent", value: 10 }),
    );
    const reply = decidePromoWindow(windowEntryOf(W2, s, found()), "es", NOW);
    expect(reply.show ? reply.version : null).toBe(two);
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
    const at = (s: PromoModal, coupon: WindowCoupon, now = NOW) =>
      shape(saved(s), coupon, now);
    expect(at(setting(), found()).languages.es.shows_now).toBe(true);
    // The coupon it announces is off, over, not started, used up or not there:
    // the window is on and inside its dates, but blocked.
    for (const coupon of [
      found({ active: false }),
      found({ endsAt: "2026-12-01T00:00:00.000Z" }),
      found({ startsAt: "2027-01-01T00:00:00.000Z" }),
      found({ maxRedemptions: 1, uses: 1, usesLeft: 0 }),
      { kind: "missing", code: "WELCOME10" } as WindowCoupon,
    ]) {
      const shaped = at(setting(), coupon);
      expect({
        coupon,
        shows: shaped.languages.es.shows_now,
        window: shaped.shows_now,
        state: shaped.state,
      }).toEqual({ coupon, shows: false, window: false, state: "blocked" });
    }
    // The window itself.
    const off = at(setting({ enabled: false }), found());
    expect([off.languages.es.shows_now, off.state]).toEqual([false, "off"]);
    const dated = setting({
      startsAt: "2026-12-20T00:00:00.000Z",
      endsAt: "2026-12-31T23:59:59.999Z",
    });
    const early = at(dated, found());
    expect([
      early.languages.es.shows_now,
      early.dates_state,
      early.state,
    ]).toEqual([false, "not_started", "scheduled"]);
    expect(
      at(dated, found(), new Date("2026-12-25T10:00:00.000Z")).languages.es
        .shows_now,
    ).toBe(true);
    const late = at(dated, found(), new Date("2027-01-01T00:00:00.000Z"));
    expect([late.dates_state, late.state]).toEqual(["ended", "ended"]);
    // A window with no coupon shows its text alone.
    expect(
      at(setting({ couponCode: null }), { kind: "none" }).languages.es
        .shows_now,
    ).toBe(true);
  });

  test("a window that is on with neither language written is blocked", () => {
    const s = setting();
    s.content.es = { ...s.content.es, title: "" };
    const shaped = shape(saved(s), found());
    expect([shaped.state, shaped.shows_now]).toEqual(["blocked", false]);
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

describe("shapeWindowListItem", () => {
  const item = (read: WindowRead, coupon: WindowCoupon, now = NOW) =>
    shapeWindowListItem(read, coupon, now) as Shaped;
  const KEYS = [
    "complete_languages",
    "coupon",
    "coupon_code",
    "dates_state",
    "enabled",
    "ends_at",
    "ends_on",
    "id",
    "kind",
    "name",
    "shows_now",
    "starts_at",
    "starts_on",
    "state",
    "updated_at",
  ];

  test("the exact keys of a window, with no texts", () => {
    const got = item(
      saved(
        setting({
          startsAt: "2026-12-01T00:00:00.000Z",
          endsAt: "2026-12-31T23:59:59.999Z",
        }),
      ),
      found(),
    );
    expect(Object.keys(got).sort()).toEqual(KEYS);
    expect(got).toEqual({
      id: W1,
      name: "Bienvenida",
      enabled: true,
      kind: "button",
      starts_at: "2026-12-01T00:00:00.000Z",
      ends_at: "2026-12-31T23:59:59.999Z",
      starts_on: "2026-12-01",
      ends_on: "2026-12-31",
      dates_state: "open",
      complete_languages: ["es"],
      coupon_code: "WELCOME10",
      coupon: (shapeWelcomeWindow(saved(setting()), found(), NOW) as Shaped)
        .coupon,
      state: "showing",
      shows_now: true,
      updated_at: "2026-12-01T10:00:00.000Z",
    });
  });

  test("a row that is not a window has the same keys, empty, and says so by its state", () => {
    const got = item(saved(null, { name: "Rota", updatedAt: "" }), {
      kind: "none",
    });
    expect(Object.keys(got).sort()).toEqual(KEYS);
    expect(got).toEqual({
      id: W1,
      name: "Rota",
      enabled: null,
      kind: null,
      starts_at: null,
      ends_at: null,
      starts_on: null,
      ends_on: null,
      dates_state: null,
      complete_languages: [],
      coupon_code: null,
      coupon: null,
      state: "unreadable",
      shows_now: false,
      updated_at: null,
    });
  });

  test("its state and shows_now are the single window's, case by case", () => {
    const cases: [PromoModal | null, WindowCoupon, string][] = [
      [setting(), found(), "showing"],
      [setting({ couponCode: null }), { kind: "none" }, "showing"],
      [setting(), found({ active: false }), "blocked"],
      [setting(), { kind: "missing", code: "WELCOME10" }, "blocked"],
      [setting({ enabled: false }), found(), "off"],
      [setting({ startsAt: "2026-12-20T00:00:00.000Z" }), found(), "scheduled"],
      [setting({ endsAt: "2026-12-01T00:00:00.000Z" }), found(), "ended"],
      [null, { kind: "none" }, "unreadable"],
    ];
    for (const [s, coupon, state] of cases) {
      const listed = item(saved(s), coupon);
      const single = shapeWelcomeWindow(saved(s), coupon, NOW) as Shaped;
      expect({
        state: listed.state,
        shows: listed.shows_now,
      }).toEqual({ state, shows: single.shows_now });
      expect(single.state).toBe(state);
      expect(listed.shows_now).toBe(state === "showing");
    }
  });
});

describe("filterWindows", () => {
  const reads = [
    saved(setting({ name: "Navidad" }), { id: W1 }),
    saved(setting({ name: "Bienvenida · apertura" }), { id: W2 }),
    saved(null, { id: W3, name: "Campaña rota" }),
  ];

  test("no search is every window, in the order given", () => {
    expect(filterWindows(reads, undefined).map((r) => r.id)).toEqual([
      W1,
      W2,
      W3,
    ]);
    expect(filterWindows(reads, "  ").map((r) => r.id)).toEqual([W1, W2, W3]);
  });

  test("a part of the name, case and accents ignored, unreadable rows included", () => {
    expect(filterWindows(reads, "NAVI").map((r) => r.id)).toEqual([W1]);
    expect(filterWindows(reads, "apertura").map((r) => r.id)).toEqual([W2]);
    expect(filterWindows(reads, "campana").map((r) => r.id)).toEqual([W3]);
    expect(filterWindows(reads, "verano")).toEqual([]);
  });
});

describe("shapeNoWindowShowing", () => {
  test("says nothing shows, and nothing else; the sentence says whether any window exists", () => {
    const none = shapeNoWindowShowing(0, NOW);
    expect(none).toEqual({
      shows_now: false,
      note: expect.stringContaining("There is no welcome window"),
      as_of: "2026-12-15T12:00:00.000Z",
    });
    const some = shapeNoWindowShowing(3, NOW);
    expect(Object.keys(some).sort()).toEqual(["as_of", "note", "shows_now"]);
    expect(some.note).toContain("list_welcome_windows");
  });
});

describe("the kind of window, as the assistants read it", () => {
  const shape = (read: WindowRead, coupon: WindowCoupon, now = NOW) =>
    shapeWelcomeWindow(read, coupon, now) as Shaped;
  const item = (read: WindowRead, coupon: WindowCoupon, now = NOW) =>
    shapeWindowListItem(read, coupon, now) as Shaped;
  const captureSetting = () =>
    setting({
      content: {
        kind: "capture",
        es: {
          eyebrow: "TU PRIMER MOMENTO DE BIENESTAR",
          title: "−10 %",
          body: "",
          button: "ACTIVA TU 10 %",
          url: "/es/bienestar",
          topLine: "Bienvenida a Essentia",
          fineprint: "Válido en sesiones individuales.",
        },
        en: { eyebrow: "", title: "", body: "", button: "", url: "" },
      },
    });

  test("a window with no kind is a button, and says so", () => {
    expect(shape(saved(setting()), found()).kind).toBe("button");
    expect(item(saved(setting()), found()).kind).toBe("button");
  });

  test("a capture window says capture, shows its two lines, leads nowhere (an address left in the row is not reported) and its languages carry no code", () => {
    const shaped = shape(saved(captureSetting()), found()) as unknown as {
      kind: string;
      languages: Record<
        string,
        { url: string | null; top_line?: string; fineprint?: string }
      >;
    };
    expect(shaped.kind).toBe("capture");
    expect(shaped.languages.es!.top_line).toBe("Bienvenida a Essentia");
    expect(shaped.languages.es!.fineprint).toBe(
      "Válido en sesiones individuales.",
    );
    expect(shaped.languages.es!.url).toBeNull();
    expect(item(saved(captureSetting()), found()).kind).toBe("capture");
  });

  test("a button window's languages have no top line or small print keys: its answer is the one it always was", () => {
    const shaped = shape(saved(setting()), found()) as unknown as {
      languages: Record<string, Record<string, unknown>>;
    };
    expect("top_line" in shaped.languages.es!).toBe(false);
    expect("fineprint" in shaped.languages.es!).toBe(false);
  });

  test("a row that cannot be read has a kind of null: nothing is guessed", () => {
    expect(
      item(saved(null, { name: "Rota" }), { kind: "none" }).kind,
    ).toBeNull();
  });
});
