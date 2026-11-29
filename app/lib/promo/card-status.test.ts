import { describe, expect, test } from "bun:test";
import {
  cardStatusOf,
  loadWelcomeStatus,
  type WelcomeCardDeps,
} from "./card-status";
import type { PromoLoad } from "./editor-load";
import type { CouponsKnown } from "./form-warnings";
import { defaultPromoModal, type PromoModal } from "./schema";

/**
 * What the window's card in Settings says. It reuses the page's rules, so these
 * tests hold the card to what the page would say, and above all to the rule
 * that matters most: a status that could not be read is a FAILURE, never an
 * empty "off".
 */

const NOW = new Date("2026-12-10T12:00:00.000Z");
const V = "2026-12-01T09:00:00.000Z";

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
const ready = (
  over: Partial<Extract<PromoLoad, { kind: "ready" }>> = {},
): PromoLoad => ({
  kind: "ready",
  setting: setting(),
  updatedAt: V,
  unreadable: false,
  ...over,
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

describe("the status of a window that was read", () => {
  test("on, complete in both languages, naming a coupon that works", () => {
    expect(cardStatusOf(ready(), known(coupon()), NOW)).toEqual({
      kind: "ready",
      enabled: true,
      neverSaved: false,
      unreadable: false,
      complete: ["es", "en"],
      couponCode: "BIENVENIDA10",
      couponChecked: true,
      warnings: [],
      blocked: false,
      content: { es: text("Hola", "Reservar"), en: text("Hello", "Book") },
      delaySeconds: defaultPromoModal().delaySeconds,
      discount: { kind: "percent", value: 10 },
    });
  });

  test("the preview's discount is the named coupon's, said as the list says it; unknown, or not read, is none", () => {
    expect(
      cardStatusOf(
        ready(),
        known(coupon({ discountType: "fixed", discountValue: 1500 })),
        NOW,
      ),
    ).toMatchObject({ discount: { kind: "fixed", cents: 1500 } });
    expect(
      cardStatusOf(ready(), known(coupon({ code: "OTRO" })), NOW),
    ).toMatchObject({ discount: null });
    for (const coupons of [
      { status: "failed" },
      { status: "loading" },
    ] as CouponsKnown[]) {
      expect(cardStatusOf(ready(), coupons, NOW)).toMatchObject({
        discount: null,
      });
    }
    expect(
      cardStatusOf(
        ready({ setting: setting({ couponCode: null }) }),
        known(coupon()),
        NOW,
      ),
    ).toMatchObject({ discount: null });
  });

  test("the texts and the delay are the saved ones, for the preview", () => {
    const status = cardStatusOf(
      ready({
        setting: setting({
          delaySeconds: 12,
          content: {
            es: { ...text("Hola", "Reservar"), body: "Texto", url: "/es/x" },
            en: text("", ""),
          },
        }),
      }),
      known(coupon()),
      NOW,
    );
    expect(status).toMatchObject({
      delaySeconds: 12,
      content: {
        es: { title: "Hola", body: "Texto", button: "Reservar", url: "/es/x" },
        en: { title: "", button: "" },
      },
    });
  });

  test("off is off, and says so; the languages and the coupon are still told", () => {
    const status = cardStatusOf(
      ready({ setting: setting({ enabled: false }) }),
      known(coupon()),
      NOW,
    );
    expect(status).toMatchObject({
      kind: "ready",
      enabled: false,
      complete: ["es", "en"],
      couponCode: "BIENVENIDA10",
    });
  });

  test("the languages that can be shown are the complete ones, by the page's rule (a title and a button that can be SEEN)", () => {
    const blank = String.fromCodePoint(0x200b);
    const status = cardStatusOf(
      ready({
        setting: setting({
          content: { es: text("Hola", "Reservar"), en: text(blank, "Book") },
        }),
      }),
      known(coupon()),
      NOW,
    );
    expect(status).toMatchObject({
      kind: "ready",
      complete: ["es"],
    });
    const none = cardStatusOf(
      ready({ setting: setting({ content: defaultPromoModal().content }) }),
      known(coupon()),
      NOW,
    );
    expect(none).toMatchObject({ kind: "ready", complete: [] });
  });

  test("no coupon is no coupon, and there is nothing to check", () => {
    expect(
      cardStatusOf(
        ready({ setting: setting({ couponCode: null }) }),
        { status: "loading" },
        NOW,
      ),
    ).toMatchObject({
      couponCode: null,
      couponChecked: true,
      warnings: [],
    });
  });

  test("never saved, and a row that is not a window, are told apart from a window that is off", () => {
    expect(
      cardStatusOf(
        ready({
          setting: defaultPromoModal(),
          updatedAt: null,
        }),
        { status: "ready", coupons: [] },
        NOW,
      ),
    ).toMatchObject({ enabled: false, neverSaved: true, unreadable: false });
    expect(
      cardStatusOf(
        ready({ setting: defaultPromoModal(), unreadable: true }),
        { status: "ready", coupons: [] },
        NOW,
      ),
    ).toMatchObject({ enabled: false, neverSaved: false, unreadable: true });
  });

  test.each([
    ["inactive", { active: false }],
    ["not_started", { startsAt: "2027-01-01T00:00:00.000Z" }],
    ["expired", { endsAt: "2026-12-01T00:00:00.000Z" }],
    ["exhausted", { usesLeft: 0 }],
  ] as const)(
    "a coupon that is %s is a warning, from the same rule as the page's",
    (reason, over) => {
      expect(cardStatusOf(ready(), known(coupon(over)), NOW)).toMatchObject({
        warnings: [{ kind: "couponProblem", code: "BIENVENIDA10", reason }],
      });
    },
  );

  test("a coupon the list does not hold is unknown", () => {
    expect(
      cardStatusOf(ready(), known(coupon({ code: "OTRO" })), NOW),
    ).toMatchObject({
      warnings: [{ kind: "couponUnknown", code: "BIENVENIDA10" }],
    });
  });

  test("coupons that could not be read say nothing of the coupon, and the card says it was not checked", () => {
    for (const coupons of [
      { status: "failed" },
      { status: "loading" },
    ] as CouponsKnown[]) {
      expect(cardStatusOf(ready(), coupons, NOW)).toMatchObject({
        couponCode: "BIENVENIDA10",
        couponChecked: false,
        warnings: [],
      });
    }
  });

  test("a window that is on but whose dates say it is not showing is told", () => {
    expect(
      cardStatusOf(
        ready({ setting: setting({ endsAt: "2026-12-09T23:59:59.999Z" }) }),
        known(coupon()),
        NOW,
      ),
    ).toMatchObject({ warnings: [{ kind: "ended" }] });
    expect(
      cardStatusOf(
        ready({ setting: setting({ startsAt: "2027-01-01T00:00:00.000Z" }) }),
        known(coupon()),
        NOW,
      ),
    ).toMatchObject({ warnings: [{ kind: "notStarted" }] });
  });

  test("what the card's own lines already say is not said twice: no 'language missing', no 'nothing would show', no 'no coupon'", () => {
    const status = cardStatusOf(
      ready({
        setting: setting({
          couponCode: null,
          content: defaultPromoModal().content,
        }),
      }),
      known(),
      NOW,
    );
    expect(status).toMatchObject({ complete: [], warnings: [] });
  });
});

describe("a status that could not be read is a failure, never 'off'", () => {
  test("the page's own failure is the card's", () => {
    expect(cardStatusOf({ kind: "failed" }, known(), NOW)).toEqual({
      kind: "failed",
    });
  });
});

describe("reading it", () => {
  const V1 = "2026-12-01T09:00:00.000Z";
  const reply = (over: Record<string, unknown> = {}) => ({
    ok: true,
    setting: setting(),
    updatedAt: V1,
    unreadable: false,
    ...over,
  });
  const run = (over: Partial<WelcomeCardDeps> = {}) => {
    const calls = { coupons: 0, setting: 0 };
    const deps: WelcomeCardDeps = {
      readSetting: async () => {
        calls.setting++;
        return reply();
      },
      listCoupons: async () => {
        calls.coupons++;
        return { ok: true, coupons: [coupon()] };
      },
      now: () => NOW,
      ...over,
    };
    return { calls, status: loadWelcomeStatus(deps) };
  };

  test("a window that names a coupon reads the coupons, once, and judges it", async () => {
    const { calls, status } = run({
      listCoupons: async () => {
        return { ok: true, coupons: [coupon({ active: false })] };
      },
    });
    expect(await status).toMatchObject({
      kind: "ready",
      warnings: [
        { kind: "couponProblem", code: "BIENVENIDA10", reason: "inactive" },
      ],
    });
    expect(calls.setting).toBe(1);
  });

  test("one that names none does not pay for the coupons", async () => {
    const { calls, status } = run({
      readSetting: async () =>
        reply({ setting: setting({ couponCode: null }) }),
    });
    expect(await status).toMatchObject({ kind: "ready", couponCode: null });
    expect(calls.coupons).toBe(0);
  });

  test("a setting that cannot be read is a failure, and the coupons are not asked for", async () => {
    for (const readSetting of [
      async () => ({ ok: false, error: "failed" }),
      async () => ({ ok: false, error: "forbidden" }),
      async () => {
        throw new Error("fetch failed");
      },
      async () => undefined,
      async () => "<html>502</html>",
      async () => ({ ok: true }),
    ]) {
      const { calls, status } = run({ readSetting });
      expect(await status).toEqual({ kind: "failed" });
      expect(calls.coupons).toBe(0);
    }
  });

  test("coupons that cannot be read leave the status standing, said as unchecked, never as fine", async () => {
    for (const listCoupons of [
      async () => ({ ok: false, error: "timeout" }),
      async () => {
        throw new Error("network");
      },
      async () => undefined,
    ]) {
      const { status } = run({ listCoupons });
      expect(await status).toMatchObject({
        kind: "ready",
        couponCode: "BIENVENIDA10",
        couponChecked: false,
        warnings: [],
      });
    }
  });

  test("it never rejects, whatever the clock does", async () => {
    const { status } = run({
      now: () => {
        throw new Error("no clock");
      },
    });
    expect(await status).toEqual({ kind: "failed" });
  });

  test("it asks the clock at the end: a window judged at the moment the answers arrived", async () => {
    const seen: string[] = [];
    const { status } = run({
      now: () => {
        seen.push("now");
        return NOW;
      },
      readSetting: async () => {
        seen.push("setting");
        return reply();
      },
    });
    await status;
    expect(seen).toEqual(["setting", "now"]);
  });
});

describe("a window that is off says only that it is off", () => {
  const off = (over: Partial<PromoModal> = {}) =>
    ready({ setting: setting({ enabled: false, ...over }) });

  test("a coupon that would not work, or dates that have passed, change nothing for a window nobody sees: no warning, nothing 'unchecked'", () => {
    const status = cardStatusOf(
      off({ endsAt: "2026-12-09T23:59:59.999Z" }),
      known(coupon({ endsAt: "2026-12-01T00:00:00.000Z" })),
      NOW,
    );
    expect(status).toMatchObject({
      enabled: false,
      warnings: [],
      couponChecked: true,
      blocked: false,
    });
    for (const coupons of [
      { status: "failed" },
      { status: "loading" },
      known(coupon({ code: "OTRO" })),
    ] as CouponsKnown[]) {
      expect(cardStatusOf(off(), coupons, NOW)).toMatchObject({
        warnings: [],
        couponChecked: true,
        blocked: false,
      });
    }
  });

  test("its coupons are read for the preview's discount, and still nothing is said about the coupon", async () => {
    let listed = 0;
    const status = await loadWelcomeStatus({
      readSetting: async () => ({
        ok: true,
        setting: setting({ enabled: false }),
        updatedAt: V,
        unreadable: false,
      }),
      listCoupons: async () => {
        listed += 1;
        return { ok: true, coupons: [coupon({ active: false })] };
      },
      now: () => NOW,
    });
    expect(status).toMatchObject({
      kind: "ready",
      enabled: false,
      warnings: [],
      couponChecked: true,
      blocked: false,
      discount: { kind: "percent", value: 10 },
    });
    expect(listed).toBe(1);
  });
});

describe("a window that is on but cannot be seen now is blocked (the amber pill)", () => {
  test("a coupon that would not work, or one that does not exist", () => {
    expect(
      cardStatusOf(
        ready(),
        known(coupon({ endsAt: "2026-12-01T00:00:00.000Z" })),
        NOW,
      ),
    ).toMatchObject({ enabled: true, blocked: true });
    expect(
      cardStatusOf(ready(), known(coupon({ code: "OTRO" })), NOW),
    ).toMatchObject({ blocked: true });
  });

  test("dates that say it is not showing, or no language complete, or a row that is not a window", () => {
    expect(
      cardStatusOf(
        ready({ setting: setting({ endsAt: "2026-12-09T23:59:59.999Z" }) }),
        known(coupon()),
        NOW,
      ),
    ).toMatchObject({ blocked: true });
    expect(
      cardStatusOf(
        ready({ setting: setting({ content: defaultPromoModal().content }) }),
        known(coupon()),
        NOW,
      ),
    ).toMatchObject({ blocked: true });
  });

  test("one language missing is not blocked (the other still shows), and a window that works is not", () => {
    const blank = String.fromCodePoint(0x200b);
    expect(
      cardStatusOf(
        ready({
          setting: setting({
            content: { es: text("Hola", "Reservar"), en: text(blank, "Book") },
          }),
        }),
        known(coupon()),
        NOW,
      ),
    ).toMatchObject({ blocked: false });
    expect(cardStatusOf(ready(), known(coupon()), NOW)).toMatchObject({
      blocked: false,
    });
  });

  test("coupons that could not be read do not make it blocked: nothing is known against it", () => {
    expect(cardStatusOf(ready(), { status: "failed" }, NOW)).toMatchObject({
      blocked: false,
    });
  });
});
