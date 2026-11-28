import { describe, expect, test } from "bun:test";
import {
  canSave,
  initialUi,
  reduce,
  type PromoEvent,
  type PromoUi,
} from "./form-outcome";
import { formFromSetting, type PromoFormState } from "./form-state";
import { defaultPromoModal } from "./schema";

/**
 * The page's state as a pure reducer: what a save's answer does to the errors,
 * the banner, the baseline and the version the next save names. These are the
 * decisions the screen would otherwise make in handlers over stale closures.
 */

const BASE = formFromSetting({
  ...defaultPromoModal(),
  couponCode: "BIENVENIDA10",
});
const V1 = "2026-12-01T09:00:00.000Z";
const V2 = "2026-12-02T09:00:00.000Z";

const start = (expectedAt: string | null = V1) => initialUi(BASE, expectedAt);
const apply = (ui: PromoUi, ...events: PromoEvent[]) =>
  events.reduce(reduce, ui);

const saved = (
  submitted: PromoFormState,
  updatedAt = V2,
  couponWarning: "inactive" | null = null,
  bounds: { startsAt: string | null; endsAt: string | null } = {
    startsAt: null,
    endsAt: null,
  },
): PromoEvent => ({
  type: "outcome",
  outcome: { kind: "saved", updatedAt, couponWarning },
  submitted,
  bounds,
});

describe("typing", () => {
  test("changes the form and clears the errors of the fields it touches, and the notice", () => {
    const ui = {
      ...start(),
      errors: {
        delaySeconds: "delayInvalid",
        startsAt: "dateInvalid",
      } as const,
      notice: "failed" as const,
    };
    const next = reduce(ui, {
      type: "edit",
      patch: { delaySeconds: "7" },
      clears: ["delaySeconds"],
    });
    expect(next.state.delaySeconds).toBe("7");
    expect(next.errors).toEqual({ startsAt: "dateInvalid" });
    expect(next.notice).toBeNull();
    expect(next.initial.delaySeconds).toBe("5");
  });
});

describe("a save", () => {
  test("starting clears the notice and the banner and marks it busy; a second start while busy is ignored", () => {
    const ui = {
      ...start(),
      notice: "failed" as const,
      banner: "maybe" as const,
    };
    const busy = reduce(ui, { type: "submit" });
    expect(busy).toMatchObject({
      submitting: true,
      notice: null,
      banner: null,
    });
    expect(reduce(busy, { type: "submit" })).toBe(busy);
  });

  test("landing: what was sent is the baseline, the version moves, the server's word about the coupon is kept", () => {
    const edited = { ...BASE, enabled: true, delaySeconds: "9" };
    const ui = apply(
      start(),
      { type: "edit", patch: { enabled: true, delaySeconds: "9" } },
      { type: "submit" },
      saved(edited, V2, "inactive", {
        startsAt: "2026-12-01T00:00:00.000Z",
        endsAt: null,
      }),
    );
    expect(ui.submitting).toBe(false);
    expect(ui.expectedAt).toBe(V2);
    expect(ui.serverWarning).toBe("inactive");
    expect(ui.initial.enabled).toBe(true);
    expect(ui.initial.delaySeconds).toBe("9");
    expect(ui.initial.originalStartsAt).toBe("2026-12-01T00:00:00.000Z");
    expect(ui.state.originalStartsAt).toBe("2026-12-01T00:00:00.000Z");
    expect(ui.errors).toEqual({});
  });

  test("landing never rewrites what is on screen now: only the instants kept", () => {
    const ui = apply(
      start(),
      { type: "submit" },
      // Typed after the save began (the form is disabled then, but the reducer must not depend on it).
      { type: "edit", patch: { delaySeconds: "30" } },
      saved(BASE),
    );
    expect(ui.state.delaySeconds).toBe("30");
    expect(ui.initial.delaySeconds).toBe("5");
  });

  test("the version only moves forward: an older answer never sets it back", () => {
    const ui = apply(start(V2), saved(BASE, V1));
    expect(ui.expectedAt).toBe(V2);
  });

  test("a first save moves the page from 'no row' to a version", () => {
    const ui = apply(start(null), saved(BASE, V2));
    expect(ui.expectedAt).toBe(V2);
  });

  test("refused: the errors go under their fields, the notice is said, and the page stays editable", () => {
    const ui = apply(
      start(),
      { type: "submit" },
      {
        type: "outcome",
        outcome: {
          kind: "refused",
          errors: { couponCode: "unknownCoupon" },
          notice: "failed",
        },
        submitted: BASE,
        bounds: { startsAt: null, endsAt: null },
      },
    );
    expect(ui.errors).toEqual({ couponCode: "unknownCoupon" });
    expect(ui.notice).toBe("failed");
    expect(ui.submitting).toBe(false);
    expect(canSave(ui)).toBe(true);
  });

  test("blocked: the errors show, nothing was busy", () => {
    const ui = reduce(start(), {
      type: "outcome",
      outcome: { kind: "blocked", errors: { endsAt: "dateIncomplete" } },
      submitted: BASE,
      bounds: { startsAt: null, endsAt: null },
    });
    expect(ui.errors).toEqual({ endsAt: "dateIncomplete" });
    expect(ui.submitting).toBe(false);
  });
});

describe("a save that did not say how it ended, or came too late", () => {
  const outcome = (kind: "maybe" | "stale"): PromoEvent => ({
    type: "outcome",
    outcome: { kind },
    submitted: BASE,
    bounds: { startsAt: null, endsAt: null },
  });

  test("maybe: a banner, and saving again stays possible (the version it names is refused if the first landed)", () => {
    const ui = apply(start(), { type: "submit" }, outcome("maybe"));
    expect(ui.banner).toBe("maybe");
    expect(ui.submitting).toBe(false);
    expect(canSave(ui)).toBe(true);
    expect(ui.expectedAt).toBe(V1);
  });

  test("stale: a banner, and Save stays off until the page is reloaded", () => {
    const ui = apply(start(), { type: "submit" }, outcome("stale"));
    expect(ui.banner).toBe("stale");
    expect(canSave(ui)).toBe(false);
    expect(reduce(ui, { type: "submit" })).toBe(ui);
  });
});

test("leaving on purpose is remembered, so nothing unsaved is asked about", () => {
  expect(reduce(start(), { type: "leave" }).leaving).toBe(true);
});

describe("what the server said about the coupon", () => {
  test("is dropped when a different coupon is chosen, kept when the same one is", () => {
    const ui = apply(start(), saved(BASE, V2, "inactive"));
    expect(ui.serverWarning).toBe("inactive");
    expect(
      reduce(ui, { type: "edit", patch: { delaySeconds: "6" } }).serverWarning,
    ).toBe("inactive");
    expect(
      reduce(ui, { type: "edit", patch: { couponCode: "BIENVENIDA10" } })
        .serverWarning,
    ).toBe("inactive");
    expect(
      reduce(ui, { type: "edit", patch: { couponCode: "OTRO" } }).serverWarning,
    ).toBeNull();
    expect(
      reduce(ui, { type: "edit", patch: { couponCode: "" } }).serverWarning,
    ).toBeNull();
  });
});
