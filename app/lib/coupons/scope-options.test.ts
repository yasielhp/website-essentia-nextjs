import { describe, expect, test } from "bun:test";
import {
  buildScopeOptions,
  listCentsOf,
  tiersById,
  unknownScope,
  type ServiceRow,
  type TierRow,
} from "./scope-options";

const service = (
  id: string,
  title: string | null,
  active = true,
): ServiceRow => ({
  id,
  title,
  active,
});
const tier = (
  id: string,
  serviceId: string | null,
  extra: Partial<TierRow> = {},
): TierRow => ({
  id,
  service_id: serviceId,
  label: id,
  duration_minutes: 60,
  price_eur: 80,
  price_center_eur: null,
  active: true,
  sort_order: 0,
  ...extra,
});

describe("a session type's price", () => {
  test("is what the website charges, else the centre's, in whole cents", () => {
    expect(listCentsOf(80, null)).toBe(8000);
    expect(listCentsOf(null, 65.5)).toBe(6550);
    expect(listCentsOf(80, 65)).toBe(8000);
  });
  test("a numeric that arrives as text is read; 4.35 is 435, not 434.99…", () => {
    expect(listCentsOf("80.00", null)).toBe(8000);
    expect(listCentsOf(4.35, null)).toBe(435);
  });
  test("nothing, zero, a negative or text that is no number is no price", () => {
    for (const v of [null, undefined, 0, -5, "", "abc", NaN]) {
      expect(listCentsOf(v, null)).toBeNull();
    }
  });
});

describe("the services and session types the form offers", () => {
  const services = [
    service("manual-therapies", "Manual Therapies"),
    service("breathing", "Breathing", false),
    service("red-light", "Red Light"),
    service("facial", null),
  ];
  const tiers = [
    tier("AAAA", "manual-therapies", { sort_order: 2, label: "Soma" }),
    tier("BBBB", "manual-therapies", {
      sort_order: 1,
      label: "Pulse",
      active: false,
    }),
    tier("CCCC", "breathing"),
    tier("DDDD", "facial", { price_eur: null, price_center_eur: null }),
    tier("EEEE", null),
  ];
  const offered = buildScopeOptions(services, tiers);

  test("only services that are on sale and have session types, by title", () => {
    expect(offered.map((s) => s.id)).toEqual(["facial", "manual-therapies"]);
  });
  test("a service with no title is shown by its id", () => {
    expect(offered[0]!.title).toBe("facial");
  });
  test("session types in Settings' order, ids in lower case, off ones kept and marked", () => {
    const manual = offered.find((s) => s.id === "manual-therapies")!;
    expect(manual.tiers.map((t) => [t.id, t.label, t.active])).toEqual([
      ["bbbb", "Pulse", false],
      ["aaaa", "Soma", true],
    ]);
  });
  test("a session type with no price has none, rather than a zero", () => {
    expect(offered[0]!.tiers[0]!.listCents).toBeNull();
    expect(offered[1]!.tiers[0]!.listCents).toBe(8000);
  });
  test("every session type is found by id", () => {
    expect([...tiersById(offered).keys()].sort()).toEqual([
      "aaaa",
      "bbbb",
      "dddd",
    ]);
  });
});

describe("what a coupon names that is not offered", () => {
  const offered = buildScopeOptions(
    [service("manual-therapies", "Manual")],
    [tier("aaaa", "manual-therapies")],
  );
  test("is told apart, by id, and what is offered is not", () => {
    expect(
      unknownScope(offered, ["manual-therapies", "gone"], ["aaaa", "zzzz"]),
    ).toEqual({ serviceIds: ["gone"], tierIds: ["zzzz"] });
  });
  test("while nothing could be read everything the coupon names is unknown, never dropped", () => {
    expect(unknownScope([], ["a"], ["b"])).toEqual({
      serviceIds: ["a"],
      tierIds: ["b"],
    });
  });
});
