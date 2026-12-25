import { describe, expect, test } from "bun:test";
import {
  canDelete,
  canSave,
  initialUi,
  reduce,
  type PromoEvent,
  type PromoUi,
} from "./form-outcome";
import { formFromSetting, type PromoFormState } from "./form-state";
import type { PromoSubmitOutcome } from "./form-submit";
import { defaultPromoModal } from "./schema";

/**
 * The page's state as a pure reducer: what a save's answer does to the errors,
 * the banner, the baseline, the window and the version the next save names,
 * and how a delete is asked, run and answered. These are the decisions the
 * screen would otherwise make in handlers over stale closures.
 */

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";
const NEW_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const BASE = formFromSetting({
  ...defaultPromoModal(),
  name: "Bienvenida",
  couponCode: "BIENVENIDA10",
});
const V1 = "2026-12-01T09:00:00.000Z";
const V2 = "2026-12-02T09:00:00.000Z";

/** The page of window ID, shown version V1 (or a new page: `windowId` null). */
const start = (expectedAt: string | null = V1, windowId: string | null = ID) =>
  initialUi(BASE, expectedAt, windowId);
const fresh = () => initialUi(BASE, null, null);
const apply = (ui: PromoUi, ...events: PromoEvent[]) =>
  events.reduce(reduce, ui);

const outcome = (o: PromoSubmitOutcome, submitted = BASE): PromoEvent => ({
  type: "outcome",
  outcome: o,
  submitted,
  bounds: { startsAt: null, endsAt: null },
});

const saved = (
  submitted: PromoFormState,
  updatedAt = V2,
  couponWarning: "inactive" | null = null,
  bounds: { startsAt: string | null; endsAt: string | null } = {
    startsAt: null,
    endsAt: null,
  },
  { created = false, id = ID }: { created?: boolean; id?: string } = {},
): PromoEvent => ({
  type: "outcome",
  outcome: { kind: "saved", created, id, updatedAt, couponWarning },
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

  test("the name is a field like the others: typing clears its own error", () => {
    const ui = { ...start(), errors: { name: "nameRequired" } as const };
    const next = reduce(ui, {
      type: "edit",
      patch: { name: "Enero" },
      clears: ["name"],
    });
    expect(next.state.name).toBe("Enero");
    expect(next.errors).toEqual({});
  });
});

describe("an overlap refusal", () => {
  const clashed = () =>
    apply(
      start(),
      { type: "submit" },
      outcome({
        kind: "refused",
        errors: { startsAt: "overlaps", endsAt: "overlaps" },
        notice: "overlaps",
        clash: { id: NEW_ID, name: "Navidad" },
      }),
    );

  test("marks both dates, says the notice and keeps the window it named", () => {
    const ui = clashed();
    expect(ui.errors).toEqual({ startsAt: "overlaps", endsAt: "overlaps" });
    expect(ui.notice).toBe("overlaps");
    expect(ui.clash).toEqual({ id: NEW_ID, name: "Navidad" });
    expect(ui.submitting).toBe(false);
    expect(canSave(ui)).toBe(true);
  });

  test.each([
    ["the switch", { enabled: false }],
    ["the start", { startsOn: "2027-01-01" }],
    ["the end", { endsOn: "2027-01-31" }],
  ] as const)(
    "changing %s answers it: the marks, the notice and the name go",
    (_what, patch) => {
      const next = reduce(clashed(), { type: "edit", patch });
      expect(next.errors).toEqual({});
      expect(next.notice).toBeNull();
      expect(next.clash).toBeNull();
    },
  );

  test("changing anything else leaves the dates marked (only the notice goes, as for every edit)", () => {
    const next = reduce(clashed(), {
      type: "edit",
      patch: { delaySeconds: "9" },
    });
    expect(next.errors).toEqual({ startsAt: "overlaps", endsAt: "overlaps" });
    expect(next.notice).toBeNull();
  });

  test("a date that is wrong for another reason keeps its own error when the switch moves", () => {
    const ui = {
      ...clashed(),
      errors: { startsAt: "dateInvalid", endsAt: "overlaps" } as const,
    };
    expect(
      reduce(ui, { type: "edit", patch: { enabled: false } }).errors,
    ).toEqual({ startsAt: "dateInvalid" });
  });

  test("a new save forgets the name it said", () => {
    expect(reduce(clashed(), { type: "submit" }).clash).toBeNull();
  });
});

describe("a save of a window that exists", () => {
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
    expect(ui.leaving).toBe(false);
    expect(ui.windowId).toBe(ID);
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

  test("refused: the errors go under their fields, the notice is said, and the page stays editable", () => {
    const ui = apply(
      start(),
      { type: "submit" },
      outcome({
        kind: "refused",
        errors: { couponCode: "unknownCoupon" },
        notice: "failed",
        clash: null,
      }),
    );
    expect(ui.errors).toEqual({ couponCode: "unknownCoupon" });
    expect(ui.notice).toBe("failed");
    expect(ui.submitting).toBe(false);
    expect(canSave(ui)).toBe(true);
  });

  test("blocked: the errors show, nothing was busy", () => {
    const ui = reduce(
      start(),
      outcome({ kind: "blocked", errors: { endsAt: "dateIncomplete" } }),
    );
    expect(ui.errors).toEqual({ endsAt: "dateIncomplete" });
    expect(ui.submitting).toBe(false);
  });

  test("maybe: a banner, and saving again stays possible (the version it names is refused if the first landed)", () => {
    const ui = apply(start(), { type: "submit" }, outcome({ kind: "maybe" }));
    expect(ui.banner).toBe("maybe");
    expect(ui.createMaybe).toBe(false);
    expect(ui.submitting).toBe(false);
    expect(canSave(ui)).toBe(true);
    expect(ui.expectedAt).toBe(V1);
  });

  test("stale: a banner, and Save stays off until the page is reloaded", () => {
    const ui = apply(start(), { type: "submit" }, outcome({ kind: "stale" }));
    expect(ui.banner).toBe("stale");
    expect(canSave(ui)).toBe(false);
    expect(reduce(ui, { type: "submit" })).toBe(ui);
  });
});

describe("a creation", () => {
  test("a new page holds no window and no version", () => {
    expect(fresh()).toMatchObject({ windowId: null, expectedAt: null });
    expect(canDelete(fresh())).toBe(false);
  });

  test("landing: the page holds the new window and its version, leaves for it, and Save stays busy until it is gone", () => {
    const ui = apply(
      fresh(),
      { type: "submit" },
      saved(BASE, V2, null, undefined, { created: true, id: NEW_ID }),
    );
    expect(ui.windowId).toBe(NEW_ID);
    expect(ui.expectedAt).toBe(V2);
    expect(ui.leaving).toBe(true);
    expect(ui.submitting).toBe(true);
    // No second press: the first one is still "running" until the page goes.
    expect(canSave(ui)).toBe(false);
    expect(reduce(ui, { type: "submit" })).toBe(ui);
  });

  test("what was sent is the baseline, so nothing is unsaved while it leaves", () => {
    const named = { ...BASE, name: "Enero" };
    const ui = apply(
      fresh(),
      { type: "edit", patch: { name: "Enero" } },
      { type: "submit" },
      saved(named, V2, null, undefined, { created: true, id: NEW_ID }),
    );
    expect(ui.initial.name).toBe("Enero");
    expect(ui.state.name).toBe("Enero");
  });

  test("one that got no answer is not tried again from this form: Save stays off and the banner sends her to the list", () => {
    const ui = apply(fresh(), { type: "submit" }, outcome({ kind: "maybe" }));
    expect(ui.banner).toBe("maybe");
    expect(ui.createMaybe).toBe(true);
    expect(canSave(ui)).toBe(false);
    expect(reduce(ui, { type: "submit" })).toBe(ui);
    // Typing does not lift it: the window may already exist.
    expect(
      canSave(reduce(ui, { type: "edit", patch: { delaySeconds: "6" } })),
    ).toBe(false);
  });

  test("a refusal (the form, a coupon, an overlap) leaves it a new page that can be saved again", () => {
    const ui = apply(
      fresh(),
      { type: "submit" },
      outcome({
        kind: "refused",
        errors: { startsAt: "overlaps", endsAt: "overlaps" },
        notice: "overlaps",
        clash: null,
      }),
    );
    expect(ui.windowId).toBeNull();
    expect(canSave(ui)).toBe(true);
  });
});

describe("a delete", () => {
  test("is asked first, and only for a window that exists", () => {
    expect(reduce(fresh(), { type: "deleteAsk" }).deletion.asked).toBe(false);
    const asked = reduce(start(), { type: "deleteAsk" });
    expect(asked.deletion).toEqual({ asked: true, busy: false, problem: null });
  });

  test("'no' closes the question and changes nothing else", () => {
    const ui = apply(start(), { type: "deleteAsk" }, { type: "deleteCancel" });
    expect(ui.deletion.asked).toBe(false);
    expect(ui.state).toEqual(start().state);
  });

  test("while it runs, the question cannot be dismissed and Save is off; nor can it start while a save runs", () => {
    const running = apply(
      start(),
      { type: "deleteAsk" },
      { type: "deleteStart" },
    );
    expect(running.deletion.busy).toBe(true);
    expect(canSave(running)).toBe(false);
    expect(canDelete(running)).toBe(false);
    expect(reduce(running, { type: "deleteCancel" })).toBe(running);
    expect(reduce(running, { type: "submit" })).toBe(running);

    const saving = apply(start(), { type: "deleteAsk" }, { type: "submit" });
    expect(reduce(saving, { type: "deleteStart" })).toBe(saving);
    expect(canDelete(saving)).toBe(false);
  });

  test("it cannot start without the question", () => {
    expect(reduce(start(), { type: "deleteStart" })).toEqual(start());
  });

  test("done: the page leaves for the list, the question still busy until it is gone", () => {
    const ui = apply(
      start(),
      { type: "deleteAsk" },
      { type: "deleteStart" },
      { type: "deleteOutcome", outcome: { kind: "deleted" } },
    );
    expect(ui.leaving).toBe(true);
    expect(ui.deletion).toEqual({ asked: true, busy: true, problem: null });
  });

  test("refused: the question stays open with the reason, ready to try again", () => {
    const ui = apply(
      start(),
      { type: "deleteAsk" },
      { type: "deleteStart" },
      {
        type: "deleteOutcome",
        outcome: { kind: "refused", problem: "maybe" },
      },
    );
    expect(ui.leaving).toBe(false);
    expect(ui.deletion).toEqual({
      asked: true,
      busy: false,
      problem: "maybe",
    });
    const again = reduce(ui, { type: "deleteStart" });
    expect(again.deletion).toEqual({ asked: true, busy: true, problem: null });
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

describe("the switch of the window's state", () => {
  const typed: PromoEvent = { type: "edit", patch: { name: "Otra" } };
  const on = (updatedAt: string | null = V2): PromoEvent => ({
    type: "switched",
    enabled: true,
    updatedAt,
  });

  test("while it runs nothing else does: no save, no delete, no second press", () => {
    const ui = apply(start(), { type: "switchStart" });
    expect(ui.switching).toBe(true);
    expect(canSave(ui)).toBe(false);
    expect(canDelete(ui)).toBe(false);
    expect(reduce(ui, { type: "submit" })).toBe(ui);
    expect(reduce(ui, { type: "switchStart" })).toBe(ui);
  });

  test("it does not start on a window that is not saved, or while a save runs", () => {
    expect(apply(fresh(), { type: "switchStart" }).switching).toBe(false);
    expect(
      apply(start(), { type: "submit" }, { type: "switchStart" }).switching,
    ).toBe(false);
  });

  test("landed: the state moves on screen and in the baseline, what is typed stays, and the next save names its version", () => {
    const ui = apply(start(), typed, { type: "switchStart" }, on());
    expect(ui.initial).toEqual({ ...BASE, enabled: true });
    expect(ui.state).toEqual({ ...BASE, enabled: true, name: "Otra" });
    expect(ui.expectedAt).toBe(V2);
    expect(canSave(ui)).toBe(true);
  });

  test("the version never goes back, and an answer without one keeps the one held", () => {
    expect(apply(start(V2), { type: "switchStart" }, on(V1)).expectedAt).toBe(
      V2,
    );
    expect(apply(start(V1), { type: "switchStart" }, on(null)).expectedAt).toBe(
      V1,
    );
  });

  test("refused: everything stays as it was", () => {
    const before = apply(start(), typed);
    expect(
      apply(before, { type: "switchStart" }, { type: "switchFailed" }),
    ).toEqual(before);
  });

  test("switching off answers an overlap: its marks and its notice go, other errors stay", () => {
    const refused = apply(
      start(),
      { type: "submit" },
      outcome({
        kind: "refused",
        errors: {
          startsAt: "overlaps",
          endsAt: "overlaps",
          name: "nameRequired",
        },
        notice: "overlaps",
        clash: { id: NEW_ID, name: "Navidad" },
      }),
    );
    const ui = apply(
      refused,
      { type: "switchStart" },
      { type: "switched", enabled: false, updatedAt: V2 },
    );
    expect(ui.errors).toEqual({ name: "nameRequired" });
    expect(ui.notice).toBeNull();
    expect(ui.clash).toBeNull();
  });

  test("a window that changed under the form still cannot be saved after a switch", () => {
    const ui = apply(
      start(),
      { type: "submit" },
      outcome({ kind: "stale" }),
      { type: "switchStart" },
      on(),
    );
    expect(ui.banner).toBe("stale");
    expect(canSave(ui)).toBe(false);
  });
});
