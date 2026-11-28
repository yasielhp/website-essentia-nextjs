import { describe, expect, test } from "bun:test";
import { EMPTY_AUDIENCE, type SegmentConditions } from "@/types/campaign";
import { campaignAudienceSchema } from "@/lib/schemas";
import {
  couponEligibilitySchema,
  describeEligibilityKey,
  newClientConditions,
  parseEligibility,
  type CouponEligibility,
} from "./eligibility";

const SEGMENT = "6f1c2a3e-1111-4222-8333-444455556661";
const PERSON = "6f1c2a3e-1111-4222-8333-444455556662";

/** The conditions of a segment with nothing asked of anybody. */
const neutral = () => ({
  language: "any" as const,
  newsletter: null,
  services: [] as string[],
  lastBooking: null,
  neverBooked: false,
});

/** A value as the jsonb column hands it back. */
const viaJson = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));

describe("parseEligibility: what it reads", () => {
  test("everyone", () => {
    expect(parseEligibility({ kind: "everyone" })).toEqual({
      kind: "everyone",
    });
  });

  test("a saved segment, by its id", () => {
    expect(parseEligibility({ kind: "segment", segmentId: SEGMENT })).toEqual({
      kind: "segment",
      segmentId: SEGMENT,
    });
  });

  test("conditions in the shape of a segment's", () => {
    const value: CouponEligibility = {
      kind: "conditions",
      conditions: { ...neutral(), neverBooked: true, newsletter: true },
    };
    expect(parseEligibility(value)).toEqual(value);
  });

  test("conditions with the optional fields of a segment", () => {
    const value: CouponEligibility = {
      kind: "conditions",
      conditions: {
        ...neutral(),
        language: "es",
        services: ["manual-therapies"],
        lastBooking: { op: "gt", days: 90 },
        hasBooked: true,
      },
    };
    expect(parseEligibility(value)).toEqual(value);
  });
});

describe("parseEligibility: what it refuses", () => {
  test("what is not a value fails CLOSED: null, never 'everyone'", () => {
    for (const raw of [
      null,
      undefined,
      {},
      [],
      "",
      "everyone",
      '{"kind":"everyone"}',
      0,
      true,
      () => ({ kind: "everyone" }),
    ]) {
      expect(parseEligibility(raw)).toBeNull();
    }
  });

  test("an unknown kind, or none", () => {
    expect(parseEligibility({ kind: "vip" })).toBeNull();
    expect(parseEligibility({ kind: "Everyone" })).toBeNull();
    expect(parseEligibility({ everyone: true })).toBeNull();
  });

  test("one key too many at the top refuses the whole value", () => {
    expect(parseEligibility({ kind: "everyone", extra: 1 })).toBeNull();
    expect(
      parseEligibility({ kind: "segment", segmentId: SEGMENT, extra: 1 }),
    ).toBeNull();
    expect(
      parseEligibility({ kind: "conditions", conditions: neutral(), extra: 1 }),
    ).toBeNull();
  });

  test("a segment needs a real uuid", () => {
    expect(parseEligibility({ kind: "segment" })).toBeNull();
    expect(parseEligibility({ kind: "segment", segmentId: "" })).toBeNull();
    expect(parseEligibility({ kind: "segment", segmentId: "nope" })).toBeNull();
    expect(parseEligibility({ kind: "segment", segmentId: 7 })).toBeNull();
    expect(parseEligibility({ kind: "segment", segmentId: null })).toBeNull();
  });

  test("the nil uuid is not a segment", () => {
    expect(
      parseEligibility({
        kind: "segment",
        segmentId: "00000000-0000-0000-0000-000000000000",
      }),
    ).toBeNull();
  });

  test("a segment id comes out in lower case, so a pasted capital still finds it", () => {
    const upper = SEGMENT.replace(/[a-f]/g, (c) => c.toUpperCase());
    expect(upper).not.toBe(SEGMENT);
    expect(parseEligibility({ kind: "segment", segmentId: upper })).toEqual({
      kind: "segment",
      segmentId: SEGMENT,
    });
    // And the schema itself (what an action will parse) says the same.
    expect(
      couponEligibilitySchema.parse({ kind: "segment", segmentId: upper }),
    ).toEqual({ kind: "segment", segmentId: SEGMENT });
  });

  test("conditions are required for the conditions kind and must be whole", () => {
    expect(parseEligibility({ kind: "conditions" })).toBeNull();
    expect(
      parseEligibility({ kind: "conditions", conditions: null }),
    ).toBeNull();
    expect(parseEligibility({ kind: "conditions", conditions: {} })).toBeNull();
    const { language: _language, ...noLanguage } = neutral();
    void _language;
    expect(
      parseEligibility({ kind: "conditions", conditions: noLanguage }),
    ).toBeNull();
  });

  test("conditions with a wrong value are refused", () => {
    const bad = (patch: object) =>
      parseEligibility({
        kind: "conditions",
        conditions: { ...neutral(), ...patch },
      });
    expect(bad({ language: "fr" })).toBeNull();
    expect(bad({ newsletter: "yes" })).toBeNull();
    expect(bad({ neverBooked: "true" })).toBeNull();
    expect(bad({ services: "manual-therapies" })).toBeNull();
    expect(bad({ lastBooking: { op: "eq", days: 3 } })).toBeNull();
    expect(bad({ lastBooking: { op: "gt", days: 0 } })).toBeNull();
    expect(bad({ lastBooking: { op: "gt", days: 1.5 } })).toBeNull();
  });

  test("the services of conditions have the shape of a service id, and a coupon names few of them", () => {
    const withServices = (services: unknown) =>
      parseEligibility({
        kind: "conditions",
        conditions: { ...neutral(), services },
      });
    expect(
      withServices(["manual-therapies", "facial-therapies"]),
    ).not.toBeNull();
    expect(withServices(["a", "b_c", "D-9"])).not.toBeNull();
    // The characters an `in(...)` filter reads as syntax, and what is no id.
    for (const bad of [
      ["a,b"],
      ["a)"],
      ['a"b'],
      ["a b"],
      [""],
      ["-start-with-a-dash"],
      ["a".repeat(65)],
      [1],
      Array.from({ length: 21 }, (_, i) => `service-${i}`),
    ]) {
      expect(withServices(bad)).toBeNull();
    }
    expect(withServices(["a".repeat(64)])).not.toBeNull();
    expect(
      withServices(Array.from({ length: 20 }, (_, i) => `service-${i}`)),
    ).not.toBeNull();
  });

  test("an unknown key inside lastBooking is refused too, not silently dropped", () => {
    expect(
      parseEligibility({
        kind: "conditions",
        conditions: {
          ...neutral(),
          lastBooking: { op: "gt", days: 30, vip: true },
        },
      }),
    ).toBeNull();
    // A well-formed one reads back untouched.
    const ok = {
      kind: "conditions",
      conditions: { ...neutral(), lastBooking: { op: "lt", days: 30 } },
    };
    expect(parseEligibility(ok)).toEqual(ok as CouponEligibility);
  });

  test("an unknown key inside the conditions is refused, not dropped", () => {
    expect(
      parseEligibility({
        kind: "conditions",
        conditions: { ...neutral(), vip: true },
      }),
    ).toBeNull();
  });

  test("a hand-made list is not a condition: it is the segment kind", () => {
    expect(
      parseEligibility({
        kind: "conditions",
        conditions: { ...neutral(), manualIds: [PERSON], manualOnly: true },
      }),
    ).toBeNull();
    expect(
      parseEligibility({
        kind: "conditions",
        conditions: { ...neutral(), manualIds: [] },
      }),
    ).toBeNull();
    expect(
      parseEligibility({
        kind: "conditions",
        conditions: { ...neutral(), manualOnly: true },
      }),
    ).toBeNull();
  });

  test("the obsolete sendLocale has no place in a coupon", () => {
    expect(
      parseEligibility({
        kind: "conditions",
        conditions: { ...neutral(), sendLocale: "es" },
      }),
    ).toBeNull();
  });

  test("it never throws on a hostile value", () => {
    const hostile = {
      get kind(): string {
        throw new Error("boom");
      },
    };
    expect(parseEligibility(hostile)).toBeNull();
  });
});

describe("the schema", () => {
  test("it is the one the parser uses, with the same answers", () => {
    expect(
      couponEligibilitySchema.safeParse({ kind: "everyone" }).success,
    ).toBe(true);
    expect(couponEligibilitySchema.safeParse({ kind: "nobody" }).success).toBe(
      false,
    );
  });
});

describe("round trips through the jsonb column", () => {
  const values: CouponEligibility[] = [
    { kind: "everyone" },
    { kind: "segment", segmentId: SEGMENT },
    { kind: "conditions", conditions: newClientConditions() },
    {
      kind: "conditions",
      conditions: newClientConditions({
        newClients: false,
        newsletterOnly: true,
      }),
    },
    {
      kind: "conditions",
      conditions: newClientConditions({
        newClients: true,
        newsletterOnly: true,
      }),
    },
    {
      kind: "conditions",
      conditions: {
        ...neutral(),
        language: "en",
        services: ["a", "b"],
        lastBooking: { op: "lt", days: 30 },
      } as never,
    },
  ];

  test("what is stored reads back the same", () => {
    for (const value of values) {
      expect(parseEligibility(viaJson(value))).toEqual(value);
    }
  });

  test("reading is idempotent: what comes out reads back as itself", () => {
    for (const value of values) {
      const once = parseEligibility(viaJson(value));
      expect(parseEligibility(viaJson(once))).toEqual(once);
    }
  });
});

describe("the conditions a coupon stores (tripwire: a new required field in campaignAudienceSchema)", () => {
  // A coupon's conditions are derived from the campaign audience's schema. A
  // field added there as REQUIRED would make every stored coupon fail to
  // parse: it would read as unreadable and reach nobody, silently. If one of
  // these two fails, give the new field a default (or make it optional) in the
  // audience schema, or migrate the stored coupons, before it ships.
  test("a coupon stored with exactly today's required keys still reads", () => {
    const stored = {
      kind: "conditions",
      conditions: {
        language: "any",
        newsletter: null,
        services: [],
        lastBooking: null,
        neverBooked: true,
      },
    };
    expect(parseEligibility(stored)).toEqual(stored as CouponEligibility);
  });

  test("the audience schema requires only the keys the stored coupons carry", () => {
    const required = Object.entries(campaignAudienceSchema.shape)
      .filter(([, field]) => !field.isOptional())
      .map(([key]) => key)
      // A coupon never carries a list: `manualIds` is not part of it.
      .filter((key) => key !== "manualIds")
      .sort();
    expect(required).toEqual([
      "language",
      "lastBooking",
      "neverBooked",
      "newsletter",
      "services",
    ]);
  });
});

describe("newClientConditions", () => {
  test("new clients only, the other fields neutral", () => {
    expect(newClientConditions()).toEqual({
      language: "any",
      newsletter: null,
      services: [],
      lastBooking: null,
      neverBooked: true,
      hasBooked: false,
    });
    expect(newClientConditions({ newsletterOnly: false })).toEqual(
      newClientConditions(),
    );
  });

  test("new clients who are subscribed", () => {
    expect(newClientConditions({ newsletterOnly: true })).toMatchObject({
      neverBooked: true,
      newsletter: true,
    });
  });

  test("subscribers only, new or not", () => {
    expect(
      newClientConditions({ newClients: false, newsletterOnly: true }),
    ).toEqual({
      language: "any",
      newsletter: true,
      services: [],
      lastBooking: null,
      neverBooked: false,
      hasBooked: false,
    });
  });

  test("everything else is the neutral value of an empty audience", () => {
    const { manualIds, ...rest } = EMPTY_AUDIENCE;
    void manualIds;
    expect(newClientConditions({ newClients: false })).toEqual(
      rest as SegmentConditions,
    );
  });

  test("it carries no list and no obsolete key, so it is a value the schema accepts", () => {
    for (const options of [
      {},
      { newsletterOnly: true },
      { newClients: false, newsletterOnly: true },
      { newClients: false },
    ]) {
      const c = newClientConditions(options);
      expect("manualIds" in c).toBe(false);
      expect("manualOnly" in c).toBe(false);
      expect("sendLocale" in c).toBe(false);
      expect(parseEligibility({ kind: "conditions", conditions: c })).toEqual({
        kind: "conditions",
        conditions: c,
      });
    }
  });

  test("each call gives fresh arrays", () => {
    const a = newClientConditions();
    a.services.push("x");
    expect(newClientConditions().services).toEqual([]);
  });
});

describe("describeEligibilityKey", () => {
  const conditions = (c: object): CouponEligibility => ({
    kind: "conditions",
    conditions: { ...neutral(), ...c } as never,
  });

  test("the two things the dashboard offers, alone and together", () => {
    expect(describeEligibilityKey({ kind: "everyone" })).toBe("everyone");
    expect(describeEligibilityKey(conditions({ neverBooked: true }))).toBe(
      "new",
    );
    expect(describeEligibilityKey(conditions({ newsletter: true }))).toBe(
      "newsletter",
    );
    expect(
      describeEligibilityKey(
        conditions({ neverBooked: true, newsletter: true }),
      ),
    ).toBe("new_newsletter");
  });

  test("what newClientConditions builds is labelled by what it asks", () => {
    const key = (options: Parameters<typeof newClientConditions>[0]) =>
      describeEligibilityKey({
        kind: "conditions",
        conditions: newClientConditions(options),
      });
    expect(key({})).toBe("new");
    expect(key({ newsletterOnly: true })).toBe("new_newsletter");
    expect(key({ newClients: false, newsletterOnly: true })).toBe("newsletter");
    expect(key({ newClients: false })).toBe("everyone");
  });

  test("a saved segment, and a value nobody could read", () => {
    expect(
      describeEligibilityKey({ kind: "segment", segmentId: SEGMENT }),
    ).toBe("segment");
    expect(describeEligibilityKey(null)).toBe("unreadable");
  });

  test("any other condition is custom, even next to the two it knows", () => {
    expect(describeEligibilityKey(conditions({ language: "es" }))).toBe(
      "custom",
    );
    expect(
      describeEligibilityKey(conditions({ services: ["manual-therapies"] })),
    ).toBe("custom");
    expect(
      describeEligibilityKey(
        conditions({ lastBooking: { op: "gt", days: 30 } }),
      ),
    ).toBe("custom");
    expect(describeEligibilityKey(conditions({ hasBooked: true }))).toBe(
      "custom",
    );
    expect(
      describeEligibilityKey(
        conditions({ neverBooked: true, newsletter: true, language: "en" }),
      ),
    ).toBe("custom");
  });

  test("an absent hasBooked and a false one read alike", () => {
    // Stored jsonb written before the field existed has no `hasBooked`.
    expect(describeEligibilityKey(conditions({ neverBooked: true }))).toBe(
      "new",
    );
    expect(
      describeEligibilityKey(
        conditions({ neverBooked: true, hasBooked: false }),
      ),
    ).toBe("new");
  });

  test("a newsletter of false or null, and a never-booked of false, ask nothing", () => {
    expect(describeEligibilityKey(conditions({ newsletter: false }))).toBe(
      "everyone",
    );
    expect(describeEligibilityKey(conditions({ newsletter: null }))).toBe(
      "everyone",
    );
  });

  test("manualOnly alone (which the parser refuses) is never labelled as a plain filter", () => {
    expect(describeEligibilityKey(conditions({ manualOnly: true }))).toBe(
      "custom",
    );
  });

  test("manualIds alone (which the parser refuses) is never labelled as a plain filter", () => {
    expect(describeEligibilityKey(conditions({ manualIds: [PERSON] }))).toBe(
      "custom",
    );
    // An empty list picks nobody: it asks nothing more than a filter does.
    expect(describeEligibilityKey(conditions({ manualIds: [] }))).toBe(
      "everyone",
    );
  });

  test("a list inside conditions (which the parser refuses) is never labelled as a plain filter", () => {
    expect(
      describeEligibilityKey(
        conditions({ manualIds: [PERSON], manualOnly: true }),
      ),
    ).toBe("custom");
  });
});
