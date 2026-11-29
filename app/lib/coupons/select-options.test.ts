import { describe, expect, test } from "bun:test";
import { createTranslator } from "next-intl";
import es from "../../../messages/es/dashboard.json";
import en from "../../../messages/en/dashboard.json";
import { buildScopeOptions, type TierRow } from "./scope-options";
import {
  changedIds,
  conditionChanges,
  conditionValue,
  scopeValues,
  serviceOptions,
  tierOptions,
  type ScopeWords,
} from "./select-options";
import { toggleId, toggleService } from "./form-state";

const wordsFor = (locale: "es" | "en"): ScopeWords => {
  const t = createTranslator({
    locale,
    messages: { dashboard: locale === "es" ? es : en },
    namespace: "dashboard.coupons.scope",
  });
  return {
    serviceDesc: t("serviceDesc"),
    tierOff: t("tierOff"),
    included: t("included"),
    minutes: (count) => t("minutes", { count }),
  };
};
const WORDS = wordsFor("es");

const tier = (
  id: string,
  serviceId: string,
  extra: Partial<TierRow> = {},
): TierRow => ({
  id,
  service_id: serviceId,
  label: id.toUpperCase(),
  duration_minutes: 60,
  price_eur: 80,
  price_center_eur: null,
  active: true,
  sort_order: 0,
  ...extra,
});

const SERVICES = buildScopeOptions(
  [
    { id: "manual", title: "Manual Therapies", active: true },
    { id: "facial", title: "Therapeutic Facials", active: true },
  ],
  [
    tier("soma", "manual", {
      sort_order: 0,
      label: "Soma",
      duration_minutes: 60,
    }),
    tier("pulse", "manual", {
      sort_order: 1,
      label: "Pulse",
      duration_minutes: 30,
    }),
    tier("aurum", "facial", {
      sort_order: 0,
      label: "Aurum",
      duration_minutes: null,
      active: false,
    }),
  ],
);

describe("one option per service", () => {
  test("its title, and what picking it means", () => {
    expect(serviceOptions(SERVICES, WORDS)).toEqual([
      {
        value: "manual",
        label: "Manual Therapies",
        desc: "Incluye todos sus tratamientos, ahora y en el futuro",
      },
      {
        value: "facial",
        label: "Therapeutic Facials",
        desc: "Incluye todos sus tratamientos, ahora y en el futuro",
      },
    ]);
  });

  test("in English", () => {
    expect(serviceOptions(SERVICES, wordsFor("en"))[0]!.desc).toBe(
      "Includes all its treatments, now and in the future",
    );
  });
});

describe("one option per treatment", () => {
  test("its label, and 'service · length' for a description", () => {
    const [soma, pulse] = tierOptions(SERVICES, [], WORDS);
    expect(soma).toEqual({
      value: "soma",
      label: "Soma",
      desc: "Manual Therapies · 60 min",
    });
    expect(pulse!.desc).toBe("Manual Therapies · 30 min");
  });

  test("a treatment whose length is unknown says only its service; one that is off carries 'Inactivo'", () => {
    const aurum = tierOptions(SERVICES, [], WORDS).find(
      (o) => o.value === "aurum",
    )!;
    expect(aurum.desc).toBe("Therapeutic Facials");
    expect(aurum.badge).toBe("Inactivo");
    expect(aurum.disabled).toBeUndefined();
  });

  test("picking a service makes ITS treatments disabled with 'Incluido', and no other", () => {
    const options = tierOptions(SERVICES, ["manual"], WORDS);
    const by = (id: string) => options.find((o) => o.value === id)!;
    expect(by("soma")).toMatchObject({ disabled: true, badge: "Incluido" });
    expect(by("pulse")).toMatchObject({ disabled: true, badge: "Incluido" });
    expect(by("aurum").disabled).toBeUndefined();
    expect(by("aurum").badge).toBe("Inactivo");
  });

  test("'included' wins over 'switched off' on a treatment of a picked service", () => {
    const aurum = tierOptions(SERVICES, ["facial"], WORDS).find(
      (o) => o.value === "aurum",
    )!;
    expect(aurum).toMatchObject({ disabled: true, badge: "Incluido" });
  });

  test("unpicking the service frees them again", () => {
    for (const option of tierOptions(SERVICES, [], WORDS)) {
      expect(option.disabled).toBeUndefined();
    }
  });
});

describe("what each select shows as chosen", () => {
  test("the coupon's own services that the read offers; what it does not offer is not here (it is the unknown box's)", () => {
    expect(scopeValues(SERVICES, ["manual", "gone"], []).services).toEqual([
      "manual",
    ]);
  });

  test("treatments offered and NOT covered by a picked service", () => {
    expect(scopeValues(SERVICES, [], ["soma", "aurum"]).tiers).toEqual([
      "soma",
      "aurum",
    ]);
    // the service covers soma: it is included, not chosen
    expect(scopeValues(SERVICES, ["manual"], ["soma", "aurum"]).tiers).toEqual([
      "aurum",
    ]);
  });

  test("a treatment that is not offered is not shown as chosen either", () => {
    expect(scopeValues(SERVICES, [], ["gone"]).tiers).toEqual([]);
  });
});

describe("what a select hands back becomes the toggles the form already has", () => {
  test("one id added, one id removed, nothing changed", () => {
    expect(changedIds(["a"], ["a", "b"])).toEqual(["b"]);
    expect(changedIds(["a", "b"], ["a"])).toEqual(["b"]);
    expect(changedIds(["a"], ["a"])).toEqual([]);
    expect(changedIds([], [])).toEqual([]);
  });

  test("a clear-all or a paste is said exactly: every id that moved, once", () => {
    expect(changedIds(["a", "b", "c"], [])).toEqual(["a", "b", "c"]);
    expect(changedIds(["a"], ["b", "b", "c"])).toEqual(["b", "c", "a"]);
  });

  // The whole path as the form runs it: the state's two lists, the select's
  // value from `scopeValues`, a click in a select (what it hands back), the
  // toggles applied the way the form applies them.
  const click = (
    state: { serviceIds: string[]; tierIds: string[] },
    select: "services" | "tiers",
    next: (current: string[]) => string[],
  ) => {
    const values = scopeValues(SERVICES, state.serviceIds, state.tierIds);
    let now = state;
    if (select === "services") {
      for (const id of changedIds(values.services, next(values.services))) {
        now = toggleService(now, id, SERVICES);
      }
    } else {
      for (const id of changedIds(values.tiers, next(values.tiers))) {
        now = { ...now, tierIds: toggleId(now.tierIds, id) };
      }
    }
    return now;
  };
  const start = { serviceIds: [] as string[], tierIds: [] as string[] };

  test("pick a service: it is in the list, and its treatments become disabled and are not chosen", () => {
    const after = click(start, "services", (c) => [...c, "manual"]);
    expect(after).toEqual({ serviceIds: ["manual"], tierIds: [] });
    const options = tierOptions(SERVICES, after.serviceIds, WORDS);
    expect(options.filter((o) => o.disabled).map((o) => o.value)).toEqual([
      "soma",
      "pulse",
    ]);
    expect(
      scopeValues(SERVICES, after.serviceIds, after.tierIds).tiers,
    ).toEqual([]);
  });

  test("pick a service when one of its treatments was already chosen alone: the treatment goes into the service, not twice", () => {
    const after = click(
      { serviceIds: [], tierIds: ["soma", "aurum"] },
      "services",
      (c) => [...c, "manual"],
    );
    expect(after).toEqual({ serviceIds: ["manual"], tierIds: ["aurum"] });
  });

  test("untick the service: its treatments are free again", () => {
    const after = click(
      { serviceIds: ["manual"], tierIds: [] },
      "services",
      (c) => c.filter((id) => id !== "manual"),
    );
    expect(after).toEqual({ serviceIds: [], tierIds: [] });
    expect(
      tierOptions(SERVICES, after.serviceIds, WORDS).some((o) => o.disabled),
    ).toBe(false);
  });

  test("pick a treatment alone, then another, then take one off", () => {
    let now = click(start, "tiers", (c) => [...c, "aurum"]);
    expect(now).toEqual({ serviceIds: [], tierIds: ["aurum"] });
    now = click(now, "tiers", (c) => [...c, "pulse"]);
    expect(now.tierIds).toEqual(["aurum", "pulse"]);
    now = click(now, "tiers", (c) => c.filter((id) => id !== "aurum"));
    expect(now).toEqual({ serviceIds: [], tierIds: ["pulse"] });
  });

  test("clear the services select: every service goes", () => {
    const after = click(
      { serviceIds: ["manual", "facial"], tierIds: [] },
      "services",
      () => [],
    );
    expect(after.serviceIds).toEqual([]);
  });

  test("a stored coupon holding a service AND one of its treatments keeps both when something else changes", () => {
    const held = { serviceIds: ["manual"], tierIds: ["soma"] };
    const after = click(held, "tiers", (c) => [...c, "aurum"]);
    expect(after).toEqual({
      serviceIds: ["manual"],
      tierIds: ["soma", "aurum"],
    });
  });

  test("an item the select does not hold (not offered) is never toggled by a click elsewhere", () => {
    const held = { serviceIds: ["gone"], tierIds: [] };
    const after = click(held, "services", (c) => [...c, "facial"]);
    expect(after.serviceIds).toEqual(["gone", "facial"]);
  });
});

describe("the conditions select", () => {
  test("its value is the two flags, in a fixed order", () => {
    expect(conditionValue(false, false)).toEqual([]);
    expect(conditionValue(true, false)).toEqual(["new"]);
    expect(conditionValue(false, true)).toEqual(["newsletter"]);
    expect(conditionValue(true, true)).toEqual(["new", "newsletter"]);
  });

  test("picking one tells the form that one; the other is not mentioned", () => {
    expect(conditionChanges(false, false, ["new"])).toEqual({
      newClients: true,
    });
    expect(conditionChanges(false, false, ["newsletter"])).toEqual({
      newsletterOnly: true,
    });
  });

  test("picking both, one after the other", () => {
    expect(conditionChanges(true, false, ["new", "newsletter"])).toEqual({
      newsletterOnly: true,
    });
    expect(conditionChanges(true, true, ["new", "newsletter"])).toEqual({});
  });

  test("taking one off, and clearing", () => {
    expect(conditionChanges(true, true, ["newsletter"])).toEqual({
      newClients: false,
    });
    expect(conditionChanges(true, true, [])).toEqual({
      newClients: false,
      newsletterOnly: false,
    });
    expect(conditionChanges(false, false, [])).toEqual({});
  });

  test("a value it does not know changes nothing", () => {
    expect(conditionChanges(true, false, ["new", "other"])).toEqual({});
  });
});
