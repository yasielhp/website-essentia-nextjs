import { describe, expect, test } from "bun:test";
import {
  canSave,
  discardQuestion,
  initialUi,
  laterOf,
  reduce,
  type FormEvent,
  type FormUi,
} from "./form-outcome";
import { emptyForm, type CouponFormState } from "./form-state";
import type { SubmitOutcome } from "./form-submit";

const V1 = "2026-11-28T14:40:00.123Z";
const V2 = "2026-11-28T15:05:30.456Z";
const V3 = "2026-11-28T16:00:00.000Z";
const BOUNDS = { startsAt: null, endsAt: "2026-12-31T23:59:59.999Z" };

const form = (extra: Partial<CouponFormState> = {}): CouponFormState => ({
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

/** An open edit form, as it opens. */
const open = (extra: Partial<CouponFormState> = {}, at: string | null = V1) =>
  initialUi(form(extra), at);

const outcome = (
  ui: FormUi,
  result: SubmitOutcome,
  creating = false,
  submitted: CouponFormState = ui.state,
): FormUi =>
  reduce(ui, {
    type: "outcome",
    outcome: result,
    creating,
    submitted,
    bounds: BOUNDS,
  });

/** What happens between pressing Save and the answer: the form is sending. */
const sending = (ui: FormUi) => reduce(ui, { type: "submit" });

describe("typing", () => {
  test("changes the state and takes away the errors of what was touched, and the notice", () => {
    let ui = open();
    ui = {
      ...ui,
      errors: { name: "nameRequired", code: "codeTaken" },
      notice: "invalid",
    };
    ui = reduce(ui, {
      type: "edit",
      patch: { name: "Otro" },
      clears: ["name"],
    });
    expect(ui.state.name).toBe("Otro");
    expect(ui.errors).toEqual({ code: "codeTaken" });
    expect(ui.notice).toBeNull();
    // the baseline does not move with what is typed
    expect(ui.initial.name).toBe("Bienvenida");
  });
});

describe("a save that lands", () => {
  test("an edit: the baseline and the live state take the code the server stored and the instants written, and the version moves forward", () => {
    let ui = sending(open());
    ui = outcome(ui, {
      kind: "saved",
      id: "i",
      code: "BIENVENIDA10",
      updatedAt: V2,
    });
    expect(ui.submitting).toBe(false);
    expect(ui.errors).toEqual({});
    expect(ui.expectedAt).toBe(V2);
    expect(ui.state.originalEndsAt).toBe(BOUNDS.endsAt);
    expect(ui.initial.originalEndsAt).toBe(BOUNDS.endsAt);
    expect(ui.leaving).toBe(false);
  });

  test("a new baseline is the form as it was SENT, so nothing says 'unsaved' afterwards", () => {
    const sent = form({ name: "Nuevo nombre" });
    let ui = reduce(open(), {
      type: "edit",
      patch: { name: "Nuevo nombre" },
    });
    ui = sending(ui);
    ui = outcome(
      ui,
      { kind: "saved", id: "i", code: "BIENVENIDA10", updatedAt: V2 },
      false,
      sent,
    );
    expect(ui.initial.name).toBe("Nuevo nombre");
    expect(ui.state.name).toBe("Nuevo nombre");
  });

  test("the code written is the server's, in capitals, in both the baseline and the screen", () => {
    let ui = sending(open({ code: "bienvenida10" }));
    ui = outcome(ui, {
      kind: "saved",
      id: "i",
      code: "BIENVENIDA10",
      updatedAt: V2,
    });
    expect(ui.state.code).toBe("BIENVENIDA10");
    expect(ui.initial.code).toBe("BIENVENIDA10");
  });

  test("saved twice from the same open form: the second names the version the first wrote", () => {
    let ui = sending(open());
    ui = outcome(ui, { kind: "saved", id: "i", code: "X", updatedAt: V2 });
    expect(ui.expectedAt).toBe(V2);
    expect(canSave(ui)).toBe(true);
    ui = sending(ui);
    ui = outcome(ui, { kind: "saved", id: "i", code: "X", updatedAt: V3 });
    expect(ui.expectedAt).toBe(V3);
  });

  test("an answer OLDER than the version held never sets it back", () => {
    let ui = sending(open({}, V3));
    ui = outcome(ui, { kind: "saved", id: "i", code: "X", updatedAt: V1 });
    expect(ui.expectedAt).toBe(V3);
  });

  test("an answer with no updatedAt turns the guard off for the next edit rather than keeping a version that is now old", () => {
    let ui = sending(open());
    ui = outcome(ui, { kind: "saved", id: "i", code: "X", updatedAt: null });
    expect(ui.expectedAt).toBeNull();
  });

  test("it never writes `active` from what it captured: the switch's value stays, on screen and in the baseline", () => {
    // The coupon was switched OFF while the save was in flight (the switch's
    // own write landed first), then the save answered.
    const sent = form({ active: true });
    let ui = sending(open({ active: true }));
    ui = reduce(ui, { type: "switched", active: false, updatedAt: V2 });
    ui = outcome(
      ui,
      { kind: "saved", id: "i", code: "X", updatedAt: V3 },
      false,
      sent,
    );
    expect(ui.state.active).toBe(false);
    expect(ui.initial.active).toBe(false);
    expect(ui.expectedAt).toBe(V3);
  });

  test("it does not undo what was typed in other fields while it ran", () => {
    let ui = sending(open());
    ui = reduce(ui, { type: "edit", patch: { name: "Escrito después" } });
    ui = outcome(ui, { kind: "saved", id: "i", code: "X", updatedAt: V2 });
    expect(ui.state.name).toBe("Escrito después");
  });

  test("a creation is leaving: the unsaved guard stands down and the button stays busy until the page is gone", () => {
    let ui = sending(initialUi(form(), null));
    ui = outcome(
      ui,
      { kind: "saved", id: "i", code: "X", updatedAt: V2 },
      true,
    );
    expect(ui.leaving).toBe(true);
    expect(ui.submitting).toBe(true);
    expect(canSave(ui)).toBe(false);
  });
});

describe("what a refusal does", () => {
  test("blocked: the field errors show and the form is free again", () => {
    let ui = sending(open());
    ui = outcome(ui, { kind: "blocked", errors: { name: "nameRequired" } });
    expect(ui.errors).toEqual({ name: "nameRequired" });
    expect(ui.submitting).toBe(false);
    expect(ui.notice).toBeNull();
  });

  test("code_taken: under the code, no notice, and the form can be corrected and sent again", () => {
    let ui = sending(open());
    ui = outcome(ui, {
      kind: "refused",
      errors: { code: "codeTaken" },
      notice: null,
    });
    expect(ui.errors).toEqual({ code: "codeTaken" });
    expect(ui.notice).toBeNull();
    expect(canSave(ui)).toBe(true);
  });

  test("invalid with a field: under that field; invalid without one: a notice", () => {
    let ui = sending(open());
    ui = outcome(ui, {
      kind: "refused",
      errors: { maxPerClient: "invalidField" },
      notice: null,
    });
    expect(ui.errors).toEqual({ maxPerClient: "invalidField" });
    expect(ui.notice).toBeNull();

    ui = sending(ui);
    expect(ui.errors).toEqual({ maxPerClient: "invalidField" });
    ui = outcome(ui, { kind: "refused", errors: {}, notice: "invalid" });
    expect(ui.errors).toEqual({});
    expect(ui.notice).toBe("invalid");
  });

  test("forbidden and failed are notices, the form stays as it was and can try again", () => {
    for (const notice of ["forbidden", "failed"] as const) {
      let ui = sending(open({ name: "Hecho a mano" }));
      ui = outcome(ui, { kind: "refused", errors: {}, notice });
      expect(ui.notice).toBe(notice);
      expect(ui.state.name).toBe("Hecho a mano");
      expect(canSave(ui)).toBe(true);
    }
  });

  test("a new press takes the notice and the banner away while it runs", () => {
    let ui = open();
    ui = { ...ui, notice: "failed", banner: "maybe" };
    ui = sending(ui);
    expect(ui.notice).toBeNull();
    expect(ui.banner).toBeNull();
    expect(ui.submitting).toBe(true);
  });
});

describe("an answer that may not have landed, and one that is stale", () => {
  test("a timeout on an EDIT: the banner says so, Save stays available (a second try is safe: if the first landed it is answered as stale)", () => {
    let ui = sending(open());
    ui = outcome(ui, { kind: "maybe" });
    expect(ui.banner).toBe("maybe");
    expect(ui.createMaybe).toBe(false);
    expect(canSave(ui)).toBe(true);
  });

  test("a timeout on a CREATION: Save goes off for good, because a second try could write a second coupon", () => {
    let ui = sending(initialUi(form(), null));
    ui = outcome(ui, { kind: "maybe" }, true);
    expect(ui.banner).toBe("maybe");
    expect(ui.createMaybe).toBe(true);
    expect(canSave(ui)).toBe(false);
    // and a press that comes anyway changes nothing
    expect(reduce(ui, { type: "submit" })).toEqual(ui);
  });

  test("stale: nothing was written, the banner asks for a reload and Save goes off (saving again would only be refused again)", () => {
    let ui = sending(open());
    ui = outcome(ui, { kind: "stale" });
    expect(ui.banner).toBe("stale");
    expect(canSave(ui)).toBe(false);
    expect(ui.expectedAt).toBe(V1);
    expect(ui.state.name).toBe("Bienvenida");
  });
});

describe("the switch and the save never overlap", () => {
  test("while the switch saves, Save is off; when it is done, it is back", () => {
    let ui = open();
    ui = reduce(ui, { type: "switching", busy: true });
    expect(canSave(ui)).toBe(false);
    expect(reduce(ui, { type: "submit" })).toEqual(ui);
    ui = reduce(ui, { type: "switching", busy: false });
    expect(canSave(ui)).toBe(true);
  });

  test("a switch moves the baseline and the screen to its state and the version to what it wrote, so the next save is not stale", () => {
    let ui = open({ active: true }, V1);
    ui = reduce(ui, { type: "switched", active: false, updatedAt: V2 });
    expect(ui.state.active).toBe(false);
    expect(ui.initial.active).toBe(false);
    expect(ui.expectedAt).toBe(V2);
  });

  test("a switch never sets the version back, and one with no updatedAt turns the guard off", () => {
    let ui = open({}, V3);
    ui = reduce(ui, { type: "switched", active: false, updatedAt: V1 });
    expect(ui.expectedAt).toBe(V3);
    ui = reduce(ui, { type: "switched", active: true, updatedAt: null });
    expect(ui.expectedAt).toBeNull();
  });

  test("a switch is not an unsaved change: it leaves the form clean", () => {
    let ui = open({ active: true });
    ui = reduce(ui, { type: "switched", active: false, updatedAt: V2 });
    expect(ui.state.active).toBe(ui.initial.active);
  });
});

describe("leaving on purpose", () => {
  test("marks the page as being left, so the guard that asks about unsaved changes stands down first", () => {
    const ui = reduce(open(), { type: "leave" });
    expect(ui.leaving).toBe(true);
  });
});

describe("which of two versions is later", () => {
  test("compared as instants, not as text", () => {
    expect(laterOf(null, V1)).toBe(V1);
    expect(laterOf(V1, V2)).toBe(V2);
    expect(laterOf(V2, V1)).toBe(V2);
    expect(laterOf(V2, V2)).toBe(V2);
    // The same instant written with another precision is not "later" by text.
    expect(laterOf("2026-11-28T15:05:30.9Z", "2026-11-28T15:05:30.456Z")).toBe(
      "2026-11-28T15:05:30.9Z",
    );
  });

  test("a version that cannot be read gives way to one that can", () => {
    expect(laterOf("not a date", V1)).toBe(V1);
    expect(laterOf(V1, "not a date")).toBe(V1);
  });
});

describe("every event leaves the baseline alone unless a write landed", () => {
  const events: FormEvent[] = [
    { type: "edit", patch: { name: "x" } },
    { type: "submit" },
    { type: "switching", busy: true },
    { type: "leave" },
  ];
  test("typing, pressing, switching busy and leaving", () => {
    for (const event of events) {
      expect(reduce(open(), event).initial).toEqual(open().initial);
    }
  });
});

describe("which 'discard your changes?' question is open", () => {
  test("none; Cancel's; a link the guard stopped", () => {
    expect(discardQuestion(false, null)).toBeNull();
    expect(discardQuestion(true, null)).toBe("cancel");
    expect(discardQuestion(false, "/dashboard/coupons")).toBe("link");
  });

  test("both at once is still ONE question, the link's: never two modals", () => {
    expect(discardQuestion(true, "/dashboard/coupons")).toBe("link");
  });

  test("a link with an empty address is still a link that was stopped", () => {
    expect(discardQuestion(false, "")).toBe("link");
  });
});
