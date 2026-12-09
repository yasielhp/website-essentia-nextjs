import { describe, expect, test } from "bun:test";
import {
  cardListOf,
  loadWelcomeData,
  rowOf,
  switchOutcome,
  WELCOME_SWITCH_ERROR_KEYS,
  windowsFrom,
  withEnabled,
  type WelcomeCardData,
  type WelcomeCardDeps,
} from "./card-status";
import type { CouponsKnown } from "./form-warnings";
import { defaultPromoModal, type PromoModal } from "./schema";
import type { PromoWindowSummary } from "./windows";

/**
 * What the windows' card in Settings says. It reuses each window's page's
 * rules, so these tests hold the card to what the page would say, and above
 * all to the rule that matters most: a list that could not be read is a
 * FAILURE, never an empty table.
 */

const NOW = new Date("2026-12-10T12:00:00.000Z");
const V = "2026-12-01T09:00:00.000Z";
const A = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";
const B = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const C = "1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8";

const text = (title: string, button: string) => ({
  eyebrow: "",
  title,
  body: "",
  button,
  url: "",
});
const setting = (over: Partial<PromoModal> = {}): PromoModal => ({
  ...defaultPromoModal(),
  name: "Bienvenida",
  enabled: true,
  couponCode: "BIENVENIDA10",
  content: { es: text("Hola", "Reservar"), en: text("Hello", "Book") },
  ...over,
});
const summary = (
  over: Partial<PromoModal> | null = {},
  id = A,
): PromoWindowSummary => ({
  id,
  name: over === null ? "Rota" : (over.name ?? "Bienvenida"),
  updatedAt: V,
  window: over === null ? null : setting(over),
});
const coupon = (over: Record<string, unknown> = {}) => ({
  code: "BIENVENIDA10",
  active: true,
  startsAt: null,
  endsAt: null,
  usesLeft: null,
  discountType: "percent" as const,
  discountValue: 10,
  ...over,
});
const known = (...coupons: ReturnType<typeof coupon>[]): CouponsKnown => ({
  status: "ready",
  coupons,
});
const row = (
  over: Partial<PromoModal> | null = {},
  coupons: CouponsKnown = known(coupon()),
) => rowOf(summary(over), coupons, NOW);

describe("the state of a row", () => {
  test("on, inside its dates, a language to show and a coupon that works: showing now", () => {
    expect(row()).toEqual({
      id: A,
      name: "Bienvenida",
      state: "showing",
      enabled: true,
      startsOn: null,
      endsOn: null,
      couponCode: "BIENVENIDA10",
      couponChecked: true,
      window: setting(),
      complete: ["es", "en"],
      discount: { kind: "percent", value: 10 },
    });
  });

  test("a window that asks for an address is showing like any other, and blocked when it has no coupon to send", () => {
    const capture = {
      content: {
        kind: "capture" as const,
        es: text("Hola", "ACTIVA"),
        en: text("Hello", "ACTIVATE"),
      },
    };
    expect(row(capture).state).toBe("showing");
    // A stored window with no coupon (the save refuses one that is on, so this
    // is a row edited by hand): nothing to send, so the site does not show it.
    expect(row({ ...capture, couponCode: null }).state).toBe("blocked");
    // The same without a coupon, as a button, is the announcement it always was.
    expect(row({ couponCode: null }).state).toBe("showing");
  });

  test("off is off, and nothing else is said of it: not its dates, not its coupon", () => {
    expect(row({ enabled: false }).state).toBe("off");
    expect(
      row(
        { enabled: false, endsAt: "2026-11-30T22:59:59.999Z" },
        known(coupon({ active: false })),
      ).state,
    ).toBe("off");
    expect(row({ enabled: false }, { status: "failed" }).couponChecked).toBe(
      true,
    );
  });

  test("on but not started yet: scheduled; on and over: ended (the dates come before what is missing)", () => {
    expect(row({ startsAt: "2026-12-31T23:00:00.000Z" }).state).toBe(
      "scheduled",
    );
    expect(row({ endsAt: "2026-12-09T22:59:59.999Z" }).state).toBe("ended");
    expect(
      row({
        startsAt: "2026-12-31T23:00:00.000Z",
        content: { es: text("", ""), en: text("", "") },
      }).state,
    ).toBe("scheduled");
  });

  test("both ends are inclusive, as on the site", () => {
    expect(row({ startsAt: NOW.toISOString() }).state).toBe("showing");
    expect(row({ endsAt: NOW.toISOString() }).state).toBe("showing");
  });

  test("on and inside its dates but nobody would see it: blocked", () => {
    expect(row({ content: { es: text("", ""), en: text("", "") } }).state).toBe(
      "blocked",
    );
    // A title of invisible characters is no title, by the page's own rule.
    expect(
      row({ content: { es: text("⠀", "X"), en: text("", "") } }).state,
    ).toBe("blocked");
    for (const reason of [
      { active: false },
      { startsAt: "2027-01-01T00:00:00.000Z" },
      { endsAt: "2026-12-01T00:00:00.000Z" },
      { usesLeft: 0 },
    ]) {
      expect(row({}, known(coupon(reason))).state).toBe("blocked");
    }
    expect(row({}, known(coupon({ code: "OTRO" }))).state).toBe("blocked");
  });

  test("one language is enough to show it; no coupon is no coupon to check", () => {
    expect(
      row({ content: { es: text("Hola", "Reservar"), en: text("", "") } }),
    ).toMatchObject({ state: "showing", complete: ["es"] });
    expect(row({ couponCode: null }, known())).toMatchObject({
      state: "showing",
      couponChecked: true,
      discount: null,
    });
  });

  test("coupons that could not be read say nothing against it: judged without the coupon, and said as unchecked", () => {
    for (const coupons of [
      { status: "failed" },
      { status: "loading" },
    ] as CouponsKnown[]) {
      expect(row({}, coupons)).toMatchObject({
        state: "showing",
        couponChecked: false,
        discount: null,
      });
    }
  });

  test("a row that is not a window cannot be read: no switch, nothing to judge", () => {
    expect(row(null)).toEqual({
      id: A,
      name: "Rota",
      state: "unreadable",
      enabled: null,
      startsOn: null,
      endsOn: null,
      couponCode: null,
      couponChecked: true,
      window: null,
      complete: [],
      discount: null,
    });
  });

  test("the dates are Canary days, the first and the last", () => {
    // In summer the Canaries are an hour ahead of UTC: 23:30 UTC is the next day there.
    expect(
      row({
        enabled: false,
        startsAt: "2026-06-30T23:30:00.000Z",
        endsAt: "2026-12-31T23:59:59.999Z",
      }),
    ).toMatchObject({ startsOn: "2026-07-01", endsOn: "2026-12-31" });
  });

  test("the discount is the named coupon's, said as the coupon list says it", () => {
    expect(
      row({}, known(coupon({ discountType: "fixed", discountValue: 1500 })))
        .discount,
    ).toEqual({ kind: "fixed", cents: 1500 });
  });
});

describe("the table and the window showing now", () => {
  const data = (
    windows: PromoWindowSummary[],
    coupons: CouponsKnown = known(coupon()),
  ): WelcomeCardData => ({ windows, coupons, at: NOW });

  test("one row per window, in the server's order (newest first), and the one showing now", () => {
    const list = cardListOf(
      data([
        summary({ name: "Enero", startsAt: "2027-01-01T00:00:00.000Z" }, B),
        summary({ name: "Bienvenida" }, A),
        summary({ name: "Vieja", enabled: false }, C),
      ]),
    );
    expect(list.rows.map((r) => [r.name, r.state])).toEqual([
      ["Enero", "scheduled"],
      ["Bienvenida", "showing"],
      ["Vieja", "off"],
    ]);
    expect(list.showing?.id).toBe(A);
    expect(list.couponsUnchecked).toBe(false);
  });

  test("none showing is none", () => {
    expect(cardListOf(data([summary({ enabled: false })])).showing).toBeNull();
    expect(cardListOf(data([])).showing).toBeNull();
    expect(cardListOf(data([])).rows).toEqual([]);
  });

  test("if two ever showed (a table edited by hand), the one with the latest start is drawn, as the site serves it", () => {
    const list = cardListOf(
      data([
        summary({ startsAt: "2026-12-01T00:00:00.000Z" }, A),
        summary({ startsAt: "2026-12-05T00:00:00.000Z" }, B),
        summary({ startsAt: null }, C),
      ]),
    );
    expect(list.showing?.id).toBe(B);
  });

  test("a window that is on with a coupon that could not be checked is said once, above the table", () => {
    expect(
      cardListOf(data([summary()], { status: "failed" })).couponsUnchecked,
    ).toBe(true);
    expect(
      cardListOf(data([summary({ enabled: false })], { status: "failed" }))
        .couponsUnchecked,
    ).toBe(false);
  });

  test("a switch that landed shows at once: only that window moves", () => {
    const before = data([summary({}, A), summary({ enabled: false }, B)]);
    const after = withEnabled(before, B, true);
    expect(after.windows[1]!.window?.enabled).toBe(true);
    expect(after.windows[0]).toBe(before.windows[0]);
    expect(before.windows[1]!.window?.enabled).toBe(false);
    // A row that cannot be read has no switch to move.
    const broken = data([summary(null, C)]);
    expect(withEnabled(broken, C, true)).toEqual(broken);
  });
});

describe("the answer of the list is checked, not trusted", () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: A,
    name: "Bienvenida",
    updatedAt: V,
    window: setting(),
    ...over,
  });

  test("a list that worked is the windows", () => {
    expect(windowsFrom({ ok: true, windows: [item()] })).toEqual([
      { id: A, name: "Bienvenida", updatedAt: V, window: setting() },
    ]);
    expect(windowsFrom({ ok: true, windows: [] })).toEqual([]);
  });

  test("a capture window left ON with no coupon (a save refuses it, a hand edit may not) still reads: blocked, with its switch to turn it off", () => {
    const stored = setting({
      couponCode: null,
      content: {
        kind: "capture",
        es: { ...text("Hola", "ACTIVA"), topLine: "Bienvenida", fineprint: "" },
        en: { ...text("Hello", "ACTIVATE"), topLine: "", fineprint: "" },
      },
    });
    const list = windowsFrom({ ok: true, windows: [item({ window: stored })] });
    expect(list?.[0]!.window).toEqual(stored);
    const read = rowOf(list![0]!, known(coupon()), NOW);
    expect(read.state).toBe("blocked");
    expect(read.enabled).toBe(true);
  });

  test("a window the schema refuses is listed as one that cannot be read", () => {
    expect(
      windowsFrom({ ok: true, windows: [item({ window: { enabled: 1 } })] }),
    ).toEqual([{ id: A, name: "Bienvenida", updatedAt: V, window: null }]);
  });

  test.each([
    ["it failed", { ok: false, error: "failed" }],
    ["it timed out", { ok: false, error: "timeout" }],
    ["nothing", undefined],
    ["null", null],
    ["a page of HTML", "<html>"],
    ["no list", { ok: true }],
    ["a list that is not one", { ok: true, windows: {} }],
    ["an item that is not an object", { ok: true, windows: [1] }],
    ["an item with no id", { ok: true, windows: [item({ id: undefined })] }],
    [
      "an id that is not a window's",
      { ok: true, windows: [item({ id: "x" })] },
    ],
    ["a name that is not text", { ok: true, windows: [item({ name: 3 })] }],
    ["no version", { ok: true, windows: [item({ updatedAt: null })] }],
  ] as const)("%s is a failure, never an empty table", (_name, reply) => {
    expect(windowsFrom(reply)).toBeNull();
  });
});

describe("reading it", () => {
  const deps = (
    over: Partial<WelcomeCardDeps> = {},
  ): WelcomeCardDeps & { couponCalls: number } => {
    const out = {
      couponCalls: 0,
      listWindows: async () => ({
        ok: true,
        windows: [
          {
            id: A,
            name: "Bienvenida",
            updatedAt: V,
            window: setting({ enabled: false }),
          },
        ],
      }),
      listCoupons: async () => {
        out.couponCalls++;
        return { ok: true, coupons: [coupon()] };
      },
      now: () => NOW,
      ...over,
    };
    return out;
  };

  test("windows that name a coupon read the coupons, once, whether they are on or off (the preview shows the discount)", async () => {
    const d = deps();
    const data = await loadWelcomeData(d);
    expect(d.couponCalls).toBe(1);
    expect(data?.coupons).toEqual(known(coupon()));
    expect(data?.at).toBe(NOW);
  });

  test("windows that name none do not pay for the coupons", async () => {
    const d = deps({
      listWindows: async () => ({
        ok: true,
        windows: [
          {
            id: A,
            name: "Solo anuncio",
            updatedAt: V,
            window: setting({ couponCode: null }),
          },
          { id: B, name: "Rota", updatedAt: V, window: null },
        ],
      }),
    });
    await loadWelcomeData(d);
    expect(d.couponCalls).toBe(0);
  });

  test("a list that cannot be read is a failure, and the coupons are not asked for", async () => {
    for (const listWindows of [
      async () => ({ ok: false, error: "failed" }),
      async () => {
        throw new Error("network");
      },
    ]) {
      const d = deps({ listWindows });
      expect(await loadWelcomeData(d)).toBeNull();
      expect(d.couponCalls).toBe(0);
    }
  });

  test("coupons that cannot be read leave the list standing, said as unchecked, never as fine", async () => {
    for (const listCoupons of [
      async () => ({ ok: false, error: "failed" }),
      async () => {
        throw new Error("network");
      },
    ]) {
      const data = await loadWelcomeData(deps({ listCoupons }));
      expect(data?.coupons).toEqual({ status: "failed" });
    }
  });

  test("it never rejects, whatever the clock does", async () => {
    expect(
      await loadWelcomeData(
        deps({
          now: () => {
            throw new Error("clock");
          },
        }),
      ),
    ).toBeNull();
    expect(
      await loadWelcomeData(deps({ now: () => new Date("nope") })),
    ).toBeNull();
  });

  test("it asks the clock at the end: the rows are judged at the moment the answers arrived", async () => {
    const order: string[] = [];
    await loadWelcomeData(
      deps({
        listWindows: async () => {
          order.push("windows");
          return {
            ok: true,
            windows: [{ id: A, name: "B", updatedAt: V, window: setting() }],
          };
        },
        listCoupons: async () => {
          order.push("coupons");
          return { ok: true, coupons: [] };
        },
        now: () => {
          order.push("now");
          return NOW;
        },
      }),
    );
    expect(order).toEqual(["windows", "coupons", "now"]);
  });
});

describe("what a press of a row's switch means", () => {
  test("it landed", () => {
    expect(
      switchOutcome({ ok: true, id: A, updatedAt: V, couponWarning: null }),
    ).toEqual({ kind: "done" });
  });

  test("an overlap names the other window when the server did, and the list is not read again (nothing moved)", () => {
    expect(
      switchOutcome({
        ok: false,
        error: "overlaps",
        field: "startsAt",
        overlapsWith: { id: B, name: " Navidad " },
      }),
    ).toEqual({
      kind: "refused",
      problem: "overlapsWith",
      clash: { id: B, name: "Navidad" },
      reread: false,
    });
    expect(switchOutcome({ ok: false, error: "overlaps" })).toEqual({
      kind: "refused",
      problem: "overlaps",
      clash: null,
      reread: false,
    });
  });

  test("a window that is gone, or an answer that never came, reads the list again", () => {
    expect(switchOutcome({ ok: false, error: "not_found" })).toMatchObject({
      problem: "notFound",
      reread: true,
    });
    expect(switchOutcome({ ok: false, error: "timeout" })).toMatchObject({
      problem: "timeout",
      reread: true,
    });
    // A call that threw (the network): it may have moved.
    expect(switchOutcome(undefined)).toMatchObject({
      problem: "timeout",
      reread: true,
    });
  });

  test("the other refusals are said by their reason, and nothing moves", () => {
    expect(switchOutcome({ ok: false, error: "unknown_coupon" })).toEqual({
      kind: "refused",
      problem: "unknownCoupon",
      clash: null,
      reread: false,
    });
    for (const error of ["forbidden", "failed"] as const) {
      expect(switchOutcome({ ok: false, error })).toMatchObject({
        problem: error,
        reread: false,
      });
    }
    for (const reply of [
      { ok: false, error: "invalid" },
      { ok: false, error: "teapot" },
      { ok: "true" },
    ]) {
      expect(switchOutcome(reply)).toMatchObject({ problem: "generic" });
    }
  });

  test("a window that asks for an address with no coupon is refused by name (the save's `invalid` on the coupon); any other `invalid` is generic", () => {
    expect(
      switchOutcome({ ok: false, error: "invalid", field: "couponCode" }),
    ).toEqual({
      kind: "refused",
      problem: "couponRequired",
      clash: null,
      reread: false,
    });
    expect(
      switchOutcome({ ok: false, error: "invalid", field: "startsAt" }),
    ).toMatchObject({ problem: "generic" });
  });

  test("every problem it can say has a key", () => {
    const said = new Set<string>();
    for (const reply of [
      { ok: false, error: "overlaps" },
      { ok: false, error: "overlaps", overlapsWith: { id: B, name: "X" } },
      { ok: false, error: "unknown_coupon" },
      { ok: false, error: "invalid", field: "couponCode" },
      { ok: false, error: "not_found" },
      { ok: false, error: "forbidden" },
      { ok: false, error: "failed" },
      { ok: false, error: "timeout" },
      { ok: false, error: "x" },
    ]) {
      const outcome = switchOutcome(reply);
      if (outcome.kind === "refused") said.add(outcome.problem);
    }
    expect([...said].sort()).toEqual([...WELCOME_SWITCH_ERROR_KEYS].sort());
  });
});
