import { describe, expect, test } from "bun:test";
import {
  buildScopeOptions,
  listCentsOf,
  serviceTitlesOf,
  tierLabelsOf,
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

describe("the services in the dashboard's language", () => {
  // `service_settings.title` is stored in English for every service.
  const services = [
    service("manual-therapies", "Manual Therapies"),
    service("facial-therapies", "Therapeutic Facials"),
    service("intravenous-therapy", "Intravenous Therapy", false),
    service("custom", "Masaje a medida"),
  ];
  const tiers = [
    tier("AAAA", "manual-therapies"),
    tier("BBBB", "facial-therapies"),
    tier("CCCC", "custom"),
  ];

  test("in Spanish the offered services read in Spanish, sorted by that name", () => {
    expect(
      buildScopeOptions(services, tiers, "es").map((s) => [s.id, s.title]),
    ).toEqual([
      ["facial-therapies", "Faciales terapéuticos"],
      ["custom", "Masaje a medida"],
      ["manual-therapies", "Terapias manuales"],
    ]);
  });
  test("in English they read as the dashboard names them", () => {
    expect(
      buildScopeOptions(services, tiers, "en").map((s) => s.title),
    ).toEqual(["Manual Therapies", "Masaje a medida", "Therapeutic Facials"]);
  });
  test("every title read, offered or not, in that language too", () => {
    expect(serviceTitlesOf(services, "es")).toEqual({
      "manual-therapies": "Terapias manuales",
      "facial-therapies": "Faciales terapéuticos",
      "intravenous-therapy": "Terapia IV",
      custom: "Masaje a medida",
    });
  });
  test("without a locale, the stored title", () => {
    expect(serviceTitlesOf(services)["manual-therapies"]).toBe(
      "Manual Therapies",
    );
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

describe("session types come in the order Settings keeps them (sort_order)", () => {
  const services = [service("manual", "Manual")];

  test("by sort_order, whatever the order the rows were read in", () => {
    const rows = [
      tier("c", "manual", { sort_order: 30, label: "Third" }),
      tier("a", "manual", { sort_order: 10, label: "First" }),
      tier("b", "manual", { sort_order: 20, label: "Second" }),
    ];
    expect(
      buildScopeOptions(services, rows)[0]!.tiers.map((t) => t.label),
    ).toEqual(["First", "Second", "Third"]);
    expect(
      buildScopeOptions(services, [...rows].reverse())[0]!.tiers.map(
        (t) => t.label,
      ),
    ).toEqual(["First", "Second", "Third"]);
  });

  test("negative and missing positions: a negative goes first and a missing one is read as 0", () => {
    const rows = [
      tier("z", "manual", { sort_order: 5, label: "Five" }),
      tier("n", "manual", { sort_order: null, label: "Nothing" }),
      tier("m", "manual", { sort_order: -1, label: "Minus one" }),
    ];
    expect(
      buildScopeOptions(services, rows)[0]!.tiers.map((t) => t.label),
    ).toEqual(["Minus one", "Nothing", "Five"]);
  });

  test("two with the same position keep the order they came in", () => {
    const rows = [
      tier("x", "manual", { sort_order: 1, label: "X" }),
      tier("y", "manual", { sort_order: 1, label: "Y" }),
    ];
    expect(
      buildScopeOptions(services, rows)[0]!.tiers.map((t) => t.label),
    ).toEqual(["X", "Y"]);
  });
});

describe("the name of every session type read, offered or not", () => {
  test("by id in lower case, including those of a service that is not offered", () => {
    const labels = tierLabelsOf([
      tier("AAAA", "manual", { label: "Soma " }),
      tier("BBBB", "off-sale", { label: "Withdrawn" }),
      tier("CCCC", "manual", { label: null }),
      tier("DDDD", "manual", { label: "  " }),
    ]);
    expect(labels).toEqual({ aaaa: "Soma", bbbb: "Withdrawn" });
  });
});
