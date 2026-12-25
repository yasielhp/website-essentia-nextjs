import { describe, expect, test } from "bun:test";
import { emptyForm, type CouponFormState } from "./form-state";
import { neverApplies } from "./form-summary";
import { buildScopeOptions } from "./scope-options";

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
