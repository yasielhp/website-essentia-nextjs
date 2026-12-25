import { describe, expect, test } from "bun:test";
import { createTranslator } from "next-intl";
import es from "../../../messages/es/dashboard.json";
import en from "../../../messages/en/dashboard.json";
import { emptyForm, type CouponFormState } from "./form-state";
import {
  makeFormat,
  neverApplies,
  summarize,
  type SummaryNames,
} from "./form-summary";
import { buildScopeOptions } from "./scope-options";

/** The summary in the words of the real dashboard copy, so the sentence is held to it. */
function sentence(
  state: CouponFormState,
  locale: "es" | "en",
  names: Partial<SummaryNames> = {},
) {
  const t = createTranslator({
    locale,
    messages: { dashboard: locale === "es" ? es : en },
    namespace: "dashboard.coupons.summary",
  });
  return summarize(
    state,
    { services: {}, tiers: {}, segments: {}, ...names },
    (key, values) => t(key as never, values as never) as string,
    makeFormat(locale),
  );
}

const base = (extra: Partial<CouponFormState> = {}): CouponFormState => ({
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
});

const TIER_A = "aaaaaaaa-1111-4222-8333-444455556666";
const TIER_B = "bbbbbbbb-1111-4222-8333-444455556666";

describe("the sentence of the summary", () => {
  test("a percent off everything, once per client, until a day: the example of the brief", () => {
    const state = base({
      scope: "some",
      serviceIds: ["manual-therapies"],
      endsOn: "2026-12-31",
    });
    expect(
      sentence(state, "es", {
        services: { "manual-therapies": "Terapias manuales" },
      }),
    ).toBe(
      "10 % de descuento en Terapias manuales, una vez por clienta, hasta el 31 dic 2026",
    );
    expect(
      sentence(state, "en", {
        services: { "manual-therapies": "Manual Therapies" },
      }),
    ).toBe("10% off Manual Therapies, once per client, until 31 Dec 2026");
  });

  test("a fixed amount is money in the language of the screen", () => {
    const state = base({ discountType: "fixed", discountValue: "7" });
    expect(sentence(state, "es")).toContain("7,00");
    expect(sentence(state, "es")).toContain("de descuento en todo");
    expect(sentence(state, "en")).toContain("€7.00 off everything");
  });

  test("limits, who and dates are each said when they are set", () => {
    const state = base({
      maxRedemptions: "50",
      maxPerClient: "2",
      who: "conditions",
      newClients: true,
      newsletterOnly: true,
      startsOn: "2026-12-01",
      endsOn: "2026-12-31",
    });
    const text = sentence(state, "es")!;
    expect(text).toContain("2 veces por clienta");
    expect(text).toContain("hasta 50 usos en total");
    expect(text).toContain("clientas nuevas suscritas a la newsletter");
    expect(text).toContain("del 1 dic 2026 al 31 dic 2026");
    expect(sentence(state, "en")).toContain("up to 50 uses in total");
  });

  test("the total of uses is a plural: one use, five uses (and in English)", () => {
    expect(sentence(base({ maxRedemptions: "1" }), "es")).toContain(
      "hasta 1 uso en total",
    );
    expect(sentence(base({ maxRedemptions: "5" }), "es")).toContain(
      "hasta 5 usos en total",
    );
    expect(sentence(base({ maxRedemptions: "1" }), "en")).toContain(
      "up to 1 use in total",
    );
    expect(sentence(base({ maxRedemptions: "5" }), "en")).toContain(
      "up to 5 uses in total",
    );
  });

  test("nothing chosen to apply to is said in plain words, in both languages", () => {
    const state = base({ scope: "some" });
    expect(sentence(state, "es")).toContain("sin elegir a qué se aplica");
    expect(sentence(state, "en")).toContain("nothing chosen yet");
  });

  test("only a start date says 'from'", () => {
    expect(sentence(base({ startsOn: "2026-12-01" }), "en")).toContain(
      "from 1 Dec 2026",
    );
  });

  test("a segment is named when its name is known and said plainly when not", () => {
    const state = base({ who: "segment", segmentId: "s1" });
    expect(sentence(state, "es", { segments: { s1: "VIP" } })).toContain(
      "«VIP»",
    );
    expect(sentence(state, "es")).toContain("solo para un segmento");
  });

  test("more than three names are counted, not listed", () => {
    const state = base({
      scope: "some",
      serviceIds: ["a", "b"],
      tierIds: [TIER_A, TIER_B],
    });
    expect(sentence(state, "es")).toContain("2 servicios y 2 tratamientos");
    expect(sentence(state, "en")).toContain("2 services and 2 treatments");
  });

  test("names that are not known are counted instead of printed as ids", () => {
    const state = base({ scope: "some", serviceIds: ["gone"] });
    expect(sentence(state, "es")).toContain("1 servicio");
    expect(sentence(state, "es")).not.toContain("gone");
  });

  test("custom and unreadable conditions are said, never hidden", () => {
    expect(sentence(base({ who: "unreadable" }), "es")).toContain(
      "no se pueden leer",
    );
    expect(sentence(base({ who: "custom" }), "en")).toContain(
      "custom conditions",
    );
  });

  test("there is no sentence until the discount is a figure", () => {
    expect(sentence(base({ discountValue: "" }), "es")).toBeNull();
    expect(sentence(base({ discountValue: "150" }), "es")).toBeNull();
  });
});

describe("treatments the discount would never apply to", () => {
  const services = buildScopeOptions(
    [{ id: "manual", title: "Manual", active: true }],
    [
      {
        id: "AAAA",
        service_id: "manual",
        label: "Cheap",
        duration_minutes: 30,
        price_eur: 5,
        price_center_eur: null,
        active: true,
        sort_order: 0,
      },
      {
        id: "BBBB",
        service_id: "manual",
        label: "Dear",
        duration_minutes: 60,
        price_eur: 80,
        price_center_eur: null,
        active: true,
        sort_order: 1,
      },
      {
        id: "CCCC",
        service_id: "manual",
        label: "Off",
        duration_minutes: 60,
        price_eur: 1,
        price_center_eur: null,
        active: false,
        sort_order: 2,
      },
      {
        id: "DDDD",
        service_id: "manual",
        label: "No price",
        duration_minutes: 60,
        price_eur: null,
        price_center_eur: null,
        active: true,
        sort_order: 3,
      },
    ],
  );

  test("a fixed amount near a cheap price blocks that treatment and no other", () => {
    expect(
      neverApplies(
        base({ discountType: "fixed", discountValue: "4,50" }),
        services,
      ),
    ).toEqual({ covered: 2, blocked: 1 });
  });

  test("a fixed amount that blocks every covered treatment is said as such", () => {
    expect(
      neverApplies(
        base({ discountType: "fixed", discountValue: "500" }),
        services,
      ),
    ).toEqual({ covered: 2, blocked: 2 });
  });

  test("a percent that leaves under a euro on a cheap price blocks it (95 % of 5 € leaves 25 cents, of 80 € it leaves 4 €)", () => {
    expect(neverApplies(base({ discountValue: "95" }), services)).toEqual({
      covered: 2,
      blocked: 1,
    });
  });

  test("a modest discount blocks nothing", () => {
    expect(neverApplies(base({ discountValue: "10" }), services)).toEqual({
      covered: 2,
      blocked: 0,
    });
  });

  test("only what the coupon covers counts: one session type, or a whole service", () => {
    expect(
      neverApplies(
        base({
          scope: "some",
          tierIds: ["bbbb"],
          discountType: "fixed",
          discountValue: "4,50",
        }),
        services,
      ),
    ).toEqual({ covered: 1, blocked: 0 });
    expect(
      neverApplies(
        base({
          scope: "some",
          serviceIds: ["manual"],
          discountType: "fixed",
          discountValue: "4,50",
        }),
        services,
      ),
    ).toEqual({ covered: 2, blocked: 1 });
  });

  test("nothing to say while the discount is no figure, nothing was read, or nothing covered has a price", () => {
    expect(neverApplies(base({ discountValue: "" }), services)).toBeNull();
    expect(neverApplies(base(), null)).toBeNull();
    expect(
      neverApplies(base({ scope: "some", tierIds: ["dddd"] }), services),
    ).toBeNull();
  });
});
