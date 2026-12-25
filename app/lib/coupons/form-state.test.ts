import { describe, expect, test } from "bun:test";
import { newClientConditions, type CouponEligibility } from "./eligibility";
import {
  blockedErrors,
  canaryDayEnd,
  canaryDayOf,
  canaryDayStart,
  discountFromText,
  endDatePassed,
  halfTypedDates,
  emptyForm,
  formFromView,
  inputFromForm,
  isDirty,
  isRealDay,
  toggleId,
  toggleService,
  typedCode,
  VALIDATION_KEYS,
  type CouponFormState,
} from "./form-state";
import { COUPON_INT_MAX, couponInputSchema } from "./input";
import type { CouponView } from "./read";
import { buildScopeOptions } from "./scope-options";

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";
const TIER = "9b0c3d7a-1111-4222-8333-444455556666";
const SEGMENT = "0a1b2c3d-1111-4222-8333-444455556666";

/** A stored coupon as the server answers it (cents, UTC instants). */
function view(extra: Partial<CouponView> = {}): CouponView {
  return {
    id: ID,
    code: "BIENVENIDA10",
    name: "Bienvenida",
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
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    uses: 0,
    usesLeft: null,
    ...extra,
  };
}

/** The part of a view that the form edits: what the form sends must equal it. */
function editable(v: CouponView) {
  return {
    code: v.code,
    name: v.name,
    discountType: v.discountType,
    discountValue: v.discountValue,
    serviceIds: v.serviceIds,
    tierIds: v.tierIds,
    startsAt: v.startsAt,
    endsAt: v.endsAt,
    maxRedemptions: v.maxRedemptions,
    maxPerClient: v.maxPerClient,
    eligibility: v.eligibility,
    active: v.active,
  };
}

function filled(extra: Partial<CouponFormState> = {}): CouponFormState {
  return {
    ...emptyForm(),
    // A coupon whose choices are made: a new one starts with none.
    discountType: "percent",
    scope: "all",
    who: "everyone",
    newClients: true,
    code: "BIENVENIDA10",
    name: "Bienvenida",
    discountValue: "10",
    ...extra,
  };
}

describe("euros as typed, cents as sent", () => {
  test("a percent is a whole number from 1 to 99", () => {
    expect(discountFromText("percent", "10")).toEqual({ value: 10 });
    expect(discountFromText("percent", " 99 ")).toEqual({ value: 99 });
    for (const text of ["", "0", "100", "10.5", "10 %", "-3", "abc"]) {
      expect(discountFromText("percent", text)).toEqual({
        error: "percentRange",
      });
    }
  });

  test("a fixed amount is read the Spanish and the English way and sent in cents", () => {
    expect(discountFromText("fixed", "7,00")).toEqual({ value: 700 });
    expect(discountFromText("fixed", "7.5")).toEqual({ value: 750 });
    expect(discountFromText("fixed", "1.000,50")).toEqual({ value: 100050 });
    expect(discountFromText("fixed", "4.35")).toEqual({ value: 435 });
    expect(discountFromText("fixed", "7 €")).toEqual({ value: 700 });
  });

  test("a fixed amount that is no amount, zero, or a fraction of a cent is refused", () => {
    for (const text of ["", "0", "0,00", "abc", "7,555", "-5"]) {
      expect(discountFromText("fixed", text)).toEqual({
        error: "fixedInvalid",
      });
    }
  });

  test("an amount too large for the database is told apart", () => {
    expect(discountFromText("fixed", "99999999999")).toEqual({
      error: "fixedTooBig",
    });
  });
});

describe("a day in the Canaries and the instants that bound it", () => {
  test("in winter a day runs from its midnight to the last millisecond of it", () => {
    expect(canaryDayStart("2026-12-31")).toBe("2026-12-31T00:00:00.000Z");
    expect(canaryDayEnd("2026-12-31")).toBe("2026-12-31T23:59:59.999Z");
  });

  test("in summer the Canaries are an hour ahead of UTC, so the day starts the evening before in UTC", () => {
    expect(canaryDayStart("2026-07-15")).toBe("2026-07-14T23:00:00.000Z");
    expect(canaryDayEnd("2026-07-15")).toBe("2026-07-15T22:59:59.999Z");
  });

  test("the days the clocks change are 23 and 25 hours long, and the end still lands on their last moment", () => {
    // Spring forward: 2026-03-29, midnight to midnight is 23 hours.
    const springStart = Date.parse(canaryDayStart("2026-03-29")!);
    const springEnd = Date.parse(canaryDayEnd("2026-03-29")!);
    expect((springEnd + 1 - springStart) / 3_600_000).toBe(23);
    // Fall back: 2026-10-25 is 25 hours long.
    const fallStart = Date.parse(canaryDayStart("2026-10-25")!);
    const fallEnd = Date.parse(canaryDayEnd("2026-10-25")!);
    expect((fallEnd + 1 - fallStart) / 3_600_000).toBe(25);
  });

  test("an end of day goes back to the SAME day, and one millisecond later is the next", () => {
    for (const day of [
      "2026-01-01",
      "2026-03-28",
      "2026-03-29",
      "2026-03-30",
      "2026-07-15",
      "2026-10-24",
      "2026-10-25",
      "2026-10-26",
      "2026-12-31",
    ]) {
      const end = canaryDayEnd(day)!;
      const start = canaryDayStart(day)!;
      expect(canaryDayOf(end)).toBe(day);
      expect(canaryDayOf(start)).toBe(day);
      expect(canaryDayOf(new Date(Date.parse(end) + 1).toISOString())).not.toBe(
        day,
      );
      expect(
        canaryDayOf(new Date(Date.parse(start) - 1).toISOString()),
      ).not.toBe(day);
    }
  });

  test("the end of the last day of the year goes over into the next year without breaking", () => {
    expect(canaryDayEnd("2026-12-31")).toBe("2026-12-31T23:59:59.999Z");
    expect(canaryDayEnd("2028-02-28")).toBe("2028-02-28T23:59:59.999Z");
    expect(canaryDayEnd("2028-02-29")).toBe("2028-02-29T23:59:59.999Z");
  });

  test("a text that is no day is no bound", () => {
    for (const text of [
      "",
      "2026-02-30",
      "2026-13-01",
      "31/12/2026",
      "2026-1-1",
    ]) {
      expect(isRealDay(text)).toBe(false);
      expect(canaryDayStart(text)).toBeNull();
      expect(canaryDayEnd(text)).toBeNull();
    }
    expect(canaryDayOf(null)).toBe("");
    expect(canaryDayOf("not a date")).toBe("");
  });
});

describe("a stored coupon opens as a form and goes back as the same input", () => {
  const cases: [string, CouponView][] = [
    ["a plain percent for everyone", view()],
    [
      "a fixed amount, written back the Spanish way",
      view({ discountType: "fixed", discountValue: 700 }),
    ],
    [
      "services, a session type, limits and dates (in summer and in winter)",
      view({
        serviceIds: ["manual-therapies"],
        tierIds: [TIER],
        maxRedemptions: 50,
        maxPerClient: 2,
        startsAt: "2026-07-14T23:00:00.000Z",
        endsAt: "2026-12-31T23:59:59.999Z",
        active: false,
      }),
    ],
    [
      "new clients",
      view({
        eligibility: {
          kind: "conditions",
          conditions: newClientConditions({ newClients: true }),
        },
        eligibilityKey: "new",
      }),
    ],
    [
      "newsletter subscribers",
      view({
        eligibility: {
          kind: "conditions",
          conditions: newClientConditions({
            newClients: false,
            newsletterOnly: true,
          }),
        },
        eligibilityKey: "newsletter",
      }),
    ],
    [
      "new clients subscribed to the newsletter",
      view({
        eligibility: {
          kind: "conditions",
          conditions: newClientConditions({
            newClients: true,
            newsletterOnly: true,
          }),
        },
        eligibilityKey: "new_newsletter",
      }),
    ],
    [
      "a saved segment",
      view({
        eligibility: { kind: "segment", segmentId: SEGMENT },
        eligibilityKey: "segment",
      }),
    ],
    [
      "conditions the form cannot build, kept as they are",
      view({
        eligibility: {
          kind: "conditions",
          conditions: {
            ...newClientConditions({ newClients: true }),
            language: "es",
            services: ["manual-therapies"],
          },
        },
        eligibilityKey: "custom",
      }),
    ],
  ];

  for (const [name, stored] of cases) {
    for (const locale of ["es", "en"] as const) {
      test(`${name} (${locale})`, () => {
        const built = inputFromForm(formFromView(stored, locale));
        expect(built.ok).toBe(true);
        if (!built.ok) return;
        expect(built.input).toEqual(
          editable(stored) as unknown as typeof built.input,
        );
        // And the server's own schema accepts what the form sends, as it is.
        expect(couponInputSchema.safeParse(built.input).success).toBe(true);
      });
    }
  }

  test("the form shows the fixed amount as euros in the language of the screen", () => {
    const stored = view({ discountType: "fixed", discountValue: 1250 });
    expect(formFromView(stored, "es").discountValue).toBe("12,50");
    expect(formFromView(stored, "en").discountValue).toBe("12.50");
  });

  test("the dates show as Canary days", () => {
    const form = formFromView(
      view({
        startsAt: "2026-07-14T23:00:00.000Z",
        endsAt: "2026-12-31T23:59:59.999Z",
      }),
    );
    expect([form.startsOn, form.endsOn]).toEqual(["2026-07-15", "2026-12-31"]);
  });

  test("scope and who open as what the coupon is", () => {
    expect(formFromView(view()).scope).toBe("all");
    expect(formFromView(view({ serviceIds: ["x"] })).scope).toBe("some");
    expect(formFromView(view({ tierIds: [TIER] })).scope).toBe("some");
    expect(formFromView(view()).who).toBe("everyone");
    const both = formFromView(
      view({
        eligibility: {
          kind: "conditions",
          conditions: newClientConditions({
            newClients: true,
            newsletterOnly: true,
          }),
        },
        eligibilityKey: "new_newsletter",
      }),
    );
    expect([both.who, both.newClients, both.newsletterOnly]).toEqual([
      "conditions",
      true,
      true,
    ]);
  });

  test("a coupon holding a service AND one of its session types keeps both: they add up on the server", () => {
    const form = formFromView(
      view({ serviceIds: ["manual-therapies"], tierIds: [TIER] }),
    );
    const built = inputFromForm(form);
    expect(built.ok && built.input.serviceIds).toEqual(["manual-therapies"]);
    expect(built.ok && built.input.tierIds).toEqual([TIER]);
  });

  test("an end that is not the end of a day is kept as it came while its day is not touched, and re-derived when it is", () => {
    const stored = view({ endsAt: "2026-12-31T10:30:00.000Z" });
    const form = formFromView(stored);
    expect(form.endsOn).toBe("2026-12-31");
    const same = inputFromForm(form);
    expect(same.ok && same.input.endsAt).toBe("2026-12-31T10:30:00.000Z");
    const moved = inputFromForm({ ...form, endsOn: "2027-01-05" });
    expect(moved.ok && moved.input.endsAt).toBe("2027-01-05T23:59:59.999Z");
  });
});

describe("a coupon whose conditions cannot be read", () => {
  const unreadable = view({
    eligibility: null,
    eligibilityKey: "unreadable",
  });

  test("opens as unreadable, never as everyone", () => {
    const form = formFromView(unreadable);
    expect(form.who).toBe("unreadable");
    expect(form.who).not.toBe("everyone");
  });

  test("cannot be saved until somebody says who it is for", () => {
    const built = inputFromForm(formFromView(unreadable));
    expect(built).toEqual({
      ok: false,
      errors: { eligibility: "whoUnreadable" },
    });
  });

  test("choosing who it is for makes it savable", () => {
    const form = { ...formFromView(unreadable), who: "everyone" as const };
    const built = inputFromForm(form);
    expect(built.ok && built.input.eligibility).toEqual({ kind: "everyone" });
  });
});

describe("what the form refuses before anything is sent", () => {
  const errorsOf = (state: CouponFormState) => {
    const built = inputFromForm(state);
    return built.ok ? {} : built.errors;
  };

  test("a valid form builds the strict input", () => {
    const built = inputFromForm(filled({ code: "bienvenida10" }));
    expect(built.ok).toBe(true);
    expect(built.ok && built.input.code).toBe("BIENVENIDA10");
  });

  test("a code that is not a code, a name that is missing or too long", () => {
    expect(errorsOf(filled({ code: "ab" })).code).toBe("codeInvalid");
    expect(errorsOf(filled({ code: "HAS SPACE" })).code).toBe("codeInvalid");
    expect(errorsOf(filled({ name: "   " })).name).toBe("nameRequired");
    expect(errorsOf(filled({ name: "x".repeat(81) })).name).toBe("nameTooLong");
  });

  test("a discount the form can read is judged by its own rules", () => {
    expect(errorsOf(filled({ discountValue: "100" })).discountValue).toBe(
      "percentRange",
    );
    expect(
      errorsOf(filled({ discountType: "fixed", discountValue: "x" }))
        .discountValue,
    ).toBe("fixedInvalid");
  });

  test("'only some' with nothing ticked is NOT 'everything': it is refused", () => {
    expect(errorsOf(filled({ scope: "some" })).serviceIds).toBe("scopeEmpty");
    // and "everything" sends both lists empty even if the form still holds ticks
    const built = inputFromForm(
      filled({ scope: "all", serviceIds: ["a"], tierIds: [TIER] }),
    );
    expect(built.ok && [built.input.serviceIds, built.input.tierIds]).toEqual([
      [],
      [],
    ]);
  });

  test("conditions with both boxes empty restrict nobody, so they are refused", () => {
    expect(
      errorsOf(filled({ who: "conditions", newClients: false })).eligibility,
    ).toBe("conditionsEmpty");
    expect(errorsOf(filled({ who: "segment" })).eligibility).toBe(
      "segmentRequired",
    );
  });

  test("limits are whole numbers within bounds, and empty means no limit", () => {
    expect(errorsOf(filled({ maxRedemptions: "0" })).maxRedemptions).toBe(
      "maxRedemptionsInvalid",
    );
    expect(errorsOf(filled({ maxRedemptions: "2.5" })).maxRedemptions).toBe(
      "maxRedemptionsInvalid",
    );
    expect(errorsOf(filled({ maxPerClient: "" })).maxPerClient).toBe(
      "maxPerClientInvalid",
    );
    expect(errorsOf(filled({ maxPerClient: "1001" })).maxPerClient).toBe(
      "maxPerClientInvalid",
    );
    const none = inputFromForm(filled({ maxRedemptions: "" }));
    expect(none.ok && none.input.maxRedemptions).toBeNull();
  });

  test("dates: not a day, outside the years the database holds, or an end before the start", () => {
    expect(errorsOf(filled({ startsOn: "2026-02-30" })).startsAt).toBe(
      "dateInvalid",
    );
    expect(errorsOf(filled({ endsOn: "1999-12-31" })).endsAt).toBe("dateRange");
    expect(
      errorsOf(filled({ startsOn: "2026-12-31", endsOn: "2026-12-30" })).endsAt,
    ).toBe("endBeforeStart");
    // one day, start and end the same, is a whole day and is fine
    expect(
      inputFromForm(filled({ startsOn: "2026-12-31", endsOn: "2026-12-31" }))
        .ok,
    ).toBe(true);
  });

  test("every message the form can put under a field has a key", () => {
    for (const key of [
      "codeInvalid",
      "nameRequired",
      "nameTooLong",
      "percentRange",
      "fixedInvalid",
      "fixedTooBig",
      "scopeEmpty",
      "whoUnreadable",
      "conditionsEmpty",
      "segmentRequired",
      "maxRedemptionsInvalid",
      "maxPerClientInvalid",
      "dateInvalid",
      "dateRange",
      "endBeforeStart",
      "invalidField",
    ]) {
      expect(VALIDATION_KEYS).toContain(
        key as (typeof VALIDATION_KEYS)[number],
      );
    }
  });
});

describe("the code as it is typed", () => {
  test("capitals are made from ASCII letters only; what a code cannot hold is dropped as typed", () => {
    expect(typedCode("bienvenida-10")).toBe("BIENVENIDA-10");
    expect(typedCode("a b c")).toBe("ABC");
    expect(typedCode("ñandú_2")).toBe("AND_2");
  });

  test("a letter that upper-cases to a different word never becomes one: 'ß' is dropped, not turned into 'SS'", () => {
    expect(typedCode("straße")).toBe("STRAE");
    expect(typedCode("ı")).toBe("");
    expect(typedCode("ſale")).toBe("ALE");
  });

  test("it stops at the length the code can have", () => {
    expect(typedCode("A".repeat(40))).toHaveLength(32);
  });
});

describe("has the form been touched", () => {
  const stored = view({
    serviceIds: ["a", "b"],
    endsAt: "2026-12-31T10:30:00.000Z",
  });

  test("a form as it opened is clean, whatever order the ticks are in", () => {
    const initial = formFromView(stored);
    expect(isDirty(formFromView(stored), initial)).toBe(false);
    expect(isDirty({ ...initial, serviceIds: ["b", "a"] }, initial)).toBe(
      false,
    );
  });

  test("the instants the form remembers are not a change", () => {
    const initial = formFromView(stored);
    expect(isDirty({ ...initial, originalEndsAt: null }, initial)).toBe(false);
  });

  test("anything typed or picked is", () => {
    const initial = formFromView(stored);
    expect(isDirty({ ...initial, name: "Otro" }, initial)).toBe(true);
    expect(isDirty({ ...initial, who: "segment" }, initial)).toBe(true);
    expect(isDirty({ ...initial, active: false }, initial)).toBe(true);
    expect(isDirty({ ...initial, endsOn: "2027-01-01" }, initial)).toBe(true);
  });

  test("trailing spaces are not a change", () => {
    const initial = formFromView(stored);
    expect(isDirty({ ...initial, name: `${initial.name}  ` }, initial)).toBe(
      false,
    );
  });
});

describe("ticking a whole service", () => {
  const services = buildScopeOptions(
    [
      { id: "manual", title: "Manual", active: true },
      { id: "facial", title: "Facial", active: true },
    ],
    [
      {
        id: "AAAA",
        service_id: "manual",
        label: "Soma",
        duration_minutes: 60,
        price_eur: 80,
        price_center_eur: null,
        active: true,
        sort_order: 0,
      },
      {
        id: "BBBB",
        service_id: "facial",
        label: "Aurum",
        duration_minutes: 60,
        price_eur: 90,
        price_center_eur: null,
        active: true,
        sort_order: 0,
      },
    ],
  );

  test("takes out the session types of that service that were ticked on their own, and no others", () => {
    expect(
      toggleService(
        { serviceIds: [], tierIds: ["aaaa", "bbbb"] },
        "manual",
        services,
      ),
    ).toEqual({ serviceIds: ["manual"], tierIds: ["bbbb"] });
  });

  test("unticking it leaves the session types as they were", () => {
    expect(
      toggleService(
        { serviceIds: ["manual"], tierIds: ["aaaa"] },
        "manual",
        services,
      ),
    ).toEqual({ serviceIds: [], tierIds: ["aaaa"] });
  });

  test("toggleId adds and removes", () => {
    expect(toggleId(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleId(["a", "b"], "a")).toEqual(["b"]);
  });
});

describe("the eligibility held as it came", () => {
  test("custom conditions travel untouched", () => {
    const custom: CouponEligibility = {
      kind: "conditions",
      conditions: {
        ...newClientConditions({ newClients: true }),
        services: ["manual-therapies"],
      },
    };
    const form = formFromView(
      view({ eligibility: custom, eligibilityKey: "custom" }),
    );
    expect(form.who).toBe("custom");
    expect(form.customEligibility).toEqual(custom);
    const built = inputFromForm(form);
    expect(built.ok && built.input.eligibility).toEqual(custom);
  });
});

describe("the limits are whole numbers from 1: zero is named, not left to the generic message", () => {
  const errorsOf = (extra: Partial<CouponFormState>) => {
    const built = inputFromForm(filled(extra));
    return built.ok ? {} : built.errors;
  };

  test("0 uses per client is maxPerClientInvalid, and so are 00, spaces and a fraction", () => {
    for (const text of ["0", "00", " 0 ", "0.5", "-1", "abc"]) {
      expect(errorsOf({ maxPerClient: text })).toEqual({
        maxPerClient: "maxPerClientInvalid",
      });
    }
    expect(errorsOf({ maxPerClient: "1" })).toEqual({});
    expect(errorsOf({ maxPerClient: "1000" })).toEqual({});
  });

  test("0 total uses is maxRedemptionsInvalid, and so is anything past what the database holds", () => {
    for (const text of ["0", "00", " 0 ", "2147483648", "99999999999"]) {
      expect(errorsOf({ maxRedemptions: text })).toEqual({
        maxRedemptions: "maxRedemptionsInvalid",
      });
    }
    expect(errorsOf({ maxRedemptions: "2147483647" })).toEqual({});
    expect(errorsOf({ maxRedemptions: "" })).toEqual({});
    expect(errorsOf({ maxRedemptions: "   " })).toEqual({});
  });

  test("neither falls through to the generic 'invalidField' that the schema would give", () => {
    for (const extra of [{ maxPerClient: "0" }, { maxRedemptions: "0" }]) {
      expect(Object.values(errorsOf(extra))).not.toContain("invalidField");
    }
  });
});

describe("the largest amount the database holds, in cents", () => {
  test("the amount whose cents are exactly the limit is accepted and sent as that integer", () => {
    expect(discountFromText("fixed", "21474836.47")).toEqual({
      value: COUPON_INT_MAX,
    });
    expect(
      inputFromForm(
        filled({ discountType: "fixed", discountValue: "21474836,47" }),
      ).ok,
    ).toBe(true);
  });

  test("one cent more is 'too big', named, and never sent", () => {
    expect(discountFromText("fixed", "21474836.48")).toEqual({
      error: "fixedTooBig",
    });
    const built = inputFromForm(
      filled({ discountType: "fixed", discountValue: "21474836,48" }),
    );
    expect(built).toEqual({
      ok: false,
      errors: { discountValue: "fixedTooBig" },
    });
  });
});

describe("a date box the browser could not read", () => {
  test("a half-typed date reads as empty to the state, and the box's own flag is what names it", () => {
    expect(halfTypedDates({ startsOn: false, endsOn: false })).toEqual({});
    expect(halfTypedDates({ startsOn: true, endsOn: false })).toEqual({
      startsAt: "dateIncomplete",
    });
    expect(halfTypedDates({ startsOn: true, endsOn: true })).toEqual({
      startsAt: "dateIncomplete",
      endsAt: "dateIncomplete",
    });
  });

  test("it blocks a form that is otherwise valid, which would have been saved with an open end", () => {
    // The state holds "" for the end (that is all the box reports), and the
    // form on its own is fine.
    expect(inputFromForm(filled({ endsOn: "" })).ok).toBe(true);
    expect(
      blockedErrors(filled({ endsOn: "" }), { startsOn: false, endsOn: true }),
    ).toEqual({ endsAt: "dateIncomplete" });
  });

  test("and it comes with the form's other errors, so one press shows everything", () => {
    expect(
      blockedErrors(filled({ name: "" }), { startsOn: true, endsOn: false }),
    ).toEqual({ name: "nameRequired", startsAt: "dateIncomplete" });
  });

  test("a clean form with clean boxes is not blocked", () => {
    expect(
      blockedErrors(filled(), { startsOn: false, endsOn: false }),
    ).toBeNull();
  });
});

describe("an 'Until' day that has already passed (a line of information, never a refusal)", () => {
  // 10 December 2026, midday in the Canaries (winter: UTC).
  const now = new Date("2026-12-10T12:00:00.000Z");

  test("a day before today is passed", () => {
    expect(endDatePassed("2026-12-09", now)).toBe(true);
    expect(endDatePassed("2025-01-01", now)).toBe(true);
  });

  test("today is not: the coupon works until the END of that day", () => {
    expect(endDatePassed("2026-12-10", now)).toBe(false);
    expect(
      endDatePassed("2026-12-10", new Date("2026-12-10T23:59:59.999Z")),
    ).toBe(false);
    expect(
      endDatePassed("2026-12-10", new Date("2026-12-11T00:00:00.000Z")),
    ).toBe(true);
  });

  test("a later day is not", () => {
    expect(endDatePassed("2026-12-11", now)).toBe(false);
  });

  test("today is read in Canary time, not UTC: in summer, 23:30 UTC is already tomorrow there", () => {
    // 2026-07-14 23:30 UTC is 2026-07-15 00:30 in the Canaries (UTC+1).
    const lateUtc = new Date("2026-07-14T23:30:00.000Z");
    expect(endDatePassed("2026-07-14", lateUtc)).toBe(true);
    expect(endDatePassed("2026-07-15", lateUtc)).toBe(false);
  });

  test("an empty box, a half-typed one or a day that does not exist have nothing to say here", () => {
    for (const text of ["", "2026-02-30", "31/12/2026", "abc"]) {
      expect(endDatePassed(text, now)).toBe(false);
    }
  });

  test("a coupon with a past end can still be saved (it is how an old one is kept off)", () => {
    expect(inputFromForm(filled({ endsOn: "2020-01-01" })).ok).toBe(true);
  });
});

describe("a new coupon's choices start empty", () => {
  const written = {
    ...emptyForm(),
    code: "BIENVENIDA10",
    name: "Bienvenida",
    discountValue: "10",
  };

  test("no discount type, no 'applies to', no 'who', and no condition ticked", () => {
    expect(emptyForm()).toMatchObject({
      discountType: "",
      scope: "",
      who: "",
      newClients: false,
      newsletterOnly: false,
      segmentId: "",
    });
  });

  test("saving is refused on each: nothing empty becomes 'everything' or 'everyone'", () => {
    expect(inputFromForm(written)).toEqual({
      ok: false,
      errors: {
        discountType: "selectRequired",
        serviceIds: "selectRequired",
        eligibility: "selectRequired",
      },
    });
  });

  test("one choice left is enough to refuse", () => {
    const chosen = {
      ...written,
      discountType: "percent" as const,
      scope: "all" as const,
      who: "everyone" as const,
    };
    expect(inputFromForm(chosen).ok).toBe(true);
    for (const key of ["discountType", "scope", "who"] as const) {
      expect(inputFromForm({ ...chosen, [key]: "" }).ok).toBe(false);
    }
  });
});
