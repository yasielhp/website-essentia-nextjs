import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PreviewCouponOk } from "./preview";
import { COUPON_CODE_PATTERN } from "./rules";
import type { CouponOutcome } from "./step-outcome";
import {
  COUPON_CODE_MAX_LENGTH,
  INITIAL_COUPON_STATE,
  couponReducer,
  couponView,
  inputsKey,
  persistOf,
  typedCodeInput,
  userEvent,
  type CouponEvent,
  type CouponInputs,
  type CouponStepState,
} from "./step-state";

const OK: PreviewCouponOk = {
  ok: true,
  code: "BIENVENIDA10",
  discountType: "percent",
  discountValue: 10,
  listCents: 7000,
  chargeCents: 6300,
  couponDiscountCents: 700,
  onlineDiscountCents: 0,
  source: "coupon",
  couponBeaten: false,
};

const INPUTS: CouponInputs = {
  serviceId: "manual-therapies",
  tierId: "11111111-1111-4111-8111-111111111111",
  email: "Ana@Example.com ",
  bookingId: null,
};
const KEY = inputsKey(INPUTS)!;

const run = (events: CouponEvent[], from = INITIAL_COUPON_STATE) =>
  events.reduce(couponReducer, from);

const applied: CouponOutcome = { kind: "applied", preview: OK };
const refused = (
  notice: "invalid" | "notForTreatment" | "couldNotCheck" | "needsNewsletter",
  keepStored = notice !== "invalid",
): CouponOutcome => ({ kind: "refused", notice, keepStored, notOpen: false });

/** The step on screen with a code applied, as a user finds it. */
function appliedState(): CouponStepState {
  const asked = run([
    { type: "SYNC", key: KEY, stored: null, bookingPending: false },
    { type: "APPLY", text: "bienvenida10", bookingPending: false },
  ]);
  return run(
    [{ type: "RESOLVED", request: asked.request, outcome: applied }],
    asked,
  );
}

describe("the field", () => {
  test("it keeps ASCII letters, digits, '_' and '-', in capitals, at most 32", () => {
    expect(typedCodeInput("bienvenida10")).toBe("BIENVENIDA10");
    expect(typedCodeInput(" ab c-d_e ")).toBe("ABC-D_E");
    expect(typedCodeInput("ÑANDÚ ß ı ſ 😀 <b>x</b>")).toBe("ANDBXB");
    expect(typedCodeInput("A".repeat(50))).toBe("A".repeat(32));
  });

  test("its length is the pattern's: 32 passes it and 33 does not", () => {
    expect(COUPON_CODE_MAX_LENGTH).toBe(32);
    expect(COUPON_CODE_PATTERN.test("A".repeat(COUPON_CODE_MAX_LENGTH))).toBe(
      true,
    );
    expect(
      COUPON_CODE_PATTERN.test("A".repeat(COUPON_CODE_MAX_LENGTH + 1)),
    ).toBe(false);
  });
});

describe("what the answers are for", () => {
  test("the treatment, the address (as the server compares it) and the booking make the key", () => {
    expect(KEY).toBe(
      "manual-therapies|11111111-1111-4111-8111-111111111111|ana@example.com|",
    );
    expect(inputsKey({ ...INPUTS, email: " ANA@example.com" })).toBe(KEY);
    expect(inputsKey({ ...INPUTS, bookingId: "b-1" })).not.toBe(KEY);
    expect(inputsKey({ ...INPUTS, tierId: "other" })).not.toBe(KEY);
  });

  test("with nothing that can be asked (no treatment, an address that is not one) there is no key", () => {
    expect(inputsKey(null)).toBeNull();
    expect(inputsKey({ ...INPUTS, tierId: "" })).toBeNull();
    expect(inputsKey({ ...INPUTS, serviceId: "" })).toBeNull();
    expect(inputsKey({ ...INPUTS, email: "ana" })).toBeNull();
    expect(inputsKey({ ...INPUTS, email: "" })).toBeNull();
  });
});

describe("coming to the step", () => {
  test("with nothing held and nothing kept, nothing is asked", () => {
    const s = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
    ]);
    expect(s.phase).toBe("idle");
    expect(couponView(s, KEY)).toMatchObject({
      line: "prompt",
      busy: false,
      codeToSend: null,
    });
  });

  test("a code kept in the browser (a link, the promotion window) is asked about like a typed one", () => {
    const s = run([
      { type: "SYNC", key: KEY, stored: "BIENVENIDA10", bookingPending: false },
    ]);
    expect(s).toMatchObject({
      code: "BIENVENIDA10",
      phase: "checking",
      task: "preview",
    });
    expect(couponView(s, KEY)).toMatchObject({
      line: "checking",
      busy: true,
      codeToSend: null,
    });
  });

  test("a code she already holds is not replaced by the kept one", () => {
    const left = run(
      [{ type: "SYNC", key: null, stored: null, bookingPending: false }],
      appliedState(),
    );
    const back = run(
      [{ type: "SYNC", key: KEY, stored: "OTHER", bookingPending: false }],
      left,
    );
    expect(back.code).toBe("BIENVENIDA10");
  });

  test("the same key again changes nothing: no second question", () => {
    const s = run([
      { type: "SYNC", key: KEY, stored: "BIENVENIDA10", bookingPending: false },
    ]);
    expect(
      run(
        [
          {
            type: "SYNC",
            key: KEY,
            stored: "BIENVENIDA10",
            bookingPending: false,
          },
        ],
        s,
      ),
    ).toBe(s);
  });
});

describe("pressing Apply", () => {
  const onStep = run([
    { type: "SYNC", key: KEY, stored: null, bookingPending: false },
  ]);

  test("a code goes to checking, in capitals, and asks the preview", () => {
    const s = run(
      [{ type: "APPLY", text: " bienvenida10 ", bookingPending: false }],
      onStep,
    );
    expect(s).toMatchObject({
      code: "BIENVENIDA10",
      phase: "checking",
      task: "preview",
      request: onStep.request + 1,
    });
  });

  test("on a booking that already waits for its payment it changes the booking first", () => {
    const s = run(
      [{ type: "APPLY", text: "BIENVENIDA10", bookingPending: true }],
      onStep,
    );
    expect(s.task).toBe("apply_then_preview");
  });

  test("nothing typed says so, and asks nothing", () => {
    const s = run(
      [{ type: "APPLY", text: "  ", bookingPending: false }],
      onStep,
    );
    expect(s).toMatchObject({
      phase: "error",
      notice: "empty",
      code: null,
      request: onStep.request,
    });
  });

  test("something that cannot be a code (too short) is 'not valid' on the spot, and asks nothing", () => {
    const s = run(
      [{ type: "APPLY", text: "ab", bookingPending: false }],
      onStep,
    );
    expect(s).toMatchObject({
      phase: "error",
      notice: "invalid",
      code: null,
      rejected: "AB",
      request: onStep.request,
    });
  });

  test("a press while a check is in flight is ignored", () => {
    const checking = run(
      [{ type: "APPLY", text: "FIRST1", bookingPending: false }],
      onStep,
    );
    expect(
      run(
        [{ type: "APPLY", text: "SECOND2", bookingPending: false }],
        checking,
      ),
    ).toBe(checking);
  });
});

describe("the answer", () => {
  const asked = run([
    { type: "SYNC", key: KEY, stored: null, bookingPending: false },
    { type: "APPLY", text: "bienvenida10", bookingPending: false },
  ]);

  test("applied: the code is held, its figures are the screen's, and it is what the last step is sent", () => {
    const s = run(
      [{ type: "RESOLVED", request: asked.request, outcome: applied }],
      asked,
    );
    expect(s.phase).toBe("applied");
    expect(couponView(s, KEY)).toMatchObject({
      line: "applied",
      busy: false,
      codeToSend: "BIENVENIDA10",
      beaten: false,
      preview: OK,
    });
  });

  test("beaten: the code is still held and sent (the server judges it again), flagged as beaten", () => {
    const beaten = {
      ...OK,
      source: "online",
      couponBeaten: true,
      onlineDiscountCents: 700,
    } as PreviewCouponOk;
    const s = run(
      [
        {
          type: "RESOLVED",
          request: asked.request,
          outcome: { kind: "beaten", preview: beaten },
        },
      ],
      asked,
    );
    expect(couponView(s, KEY)).toMatchObject({
      line: "beaten",
      busy: false,
      codeToSend: "BIENVENIDA10",
      beaten: true,
      preview: beaten,
    });
  });

  test("a refusal is NOT kept as applied: no code held, none sent, the normal price, the code written back in the field", () => {
    const s = run(
      [
        {
          type: "RESOLVED",
          request: asked.request,
          outcome: refused("notForTreatment"),
        },
      ],
      asked,
    );
    expect(s).toMatchObject({
      phase: "error",
      code: null,
      preview: null,
      notice: "notForTreatment",
      rejected: "BIENVENIDA10",
    });
    expect(couponView(s, KEY)).toMatchObject({
      line: "error",
      busy: false,
      codeToSend: null,
      preview: null,
      code: "BIENVENIDA10",
      notice: "notForTreatment",
    });
  });

  test("a STALE answer is thrown away: the slow answer to a question that was replaced does not draw", () => {
    // She applied FIRST1, changed her mind and removed it, applied SECOND2: the
    // answer for FIRST1 arrives last.
    const first = run(
      [{ type: "APPLY", text: "FIRST1", bookingPending: false }],
      run([{ type: "SYNC", key: KEY, stored: null, bookingPending: false }]),
    );
    const second = run(
      [
        { type: "RESOLVED", request: first.request, outcome: applied },
        { type: "REMOVE", bookingPending: false },
        { type: "APPLY", text: "SECOND2", bookingPending: false },
      ],
      first,
    );
    expect(second).toMatchObject({ code: "SECOND2", phase: "checking" });
    const late = run(
      [{ type: "RESOLVED", request: first.request, outcome: applied }],
      second,
    );
    expect(late).toBe(second);
  });

  test("an answer to a question asked under another key is stale too: it never draws against the new treatment", () => {
    const other = inputsKey({
      ...INPUTS,
      tierId: "22222222-2222-4222-8222-222222222222",
    });
    const changed = run(
      [{ type: "SYNC", key: other, stored: null, bookingPending: false }],
      asked,
    );
    expect(changed.request).toBeGreaterThan(asked.request);
    expect(changed.phase).toBe("checking");
    const late = run(
      [{ type: "RESOLVED", request: asked.request, outcome: applied }],
      changed,
    );
    expect(late).toBe(changed);
    expect(couponView(late, other)).toMatchObject({
      busy: true,
      preview: null,
    });
  });

  test("an answer that arrives when nothing is being asked is ignored", () => {
    const s = appliedState();
    expect(
      run(
        [{ type: "RESOLVED", request: s.request, outcome: refused("invalid") }],
        s,
      ),
    ).toBe(s);
  });
});

describe("the button to the bank", () => {
  test("it is off while a check is in flight and on once the answer is drawn", () => {
    const asked = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "BIENVENIDA10", bookingPending: false },
    ]);
    expect(couponView(asked, KEY).busy).toBe(true);
    const done = run(
      [{ type: "RESOLVED", request: asked.request, outcome: applied }],
      asked,
    );
    expect(couponView(done, KEY).busy).toBe(false);
  });

  test("it is off in the render BEFORE the step has caught up with what it is about, WHEN a code is held: a code nobody has asked about is never offered", () => {
    const s = appliedState();
    const newKey = inputsKey({ ...INPUTS, email: "bea@example.com" });
    // The inputs changed this render; the effect has not synced them yet.
    expect(couponView(s, newKey)).toMatchObject({
      busy: true,
      codeToSend: null,
      preview: null,
      beaten: false,
      chargeCents: null,
    });
  });

  test("with NO code held there is nothing to wait for: no disabled button on arrival, nothing to send, and the price shown is the price charged", () => {
    // The first render of the step: the state has not synced yet.
    const view = couponView(INITIAL_COUPON_STATE, KEY);
    expect(view.busy).toBe(false);
    expect(view).toMatchObject({
      line: "prompt",
      codeToSend: null,
      preview: null,
      chargeCents: null,
    });
    // Nor after a refusal, when the inputs move on.
    const refusedState = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "NOPE12", bookingPending: false },
    ]);
    const failed = run(
      [
        {
          type: "RESOLVED",
          request: refusedState.request,
          outcome: refused("invalid"),
        },
      ],
      refusedState,
    );
    const newKey = inputsKey({ ...INPUTS, email: "bea@example.com" });
    expect(couponView(failed, newKey)).toMatchObject({
      busy: false,
      line: "prompt",
      codeToSend: null,
      notice: null,
    });
  });

  test("a question in flight still holds the button, held code or not", () => {
    const asking = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "BIENVENIDA10", bookingPending: false },
    ]);
    expect(couponView(asking, KEY).busy).toBe(true);
  });

  test("a failed question leaves it on, with no code to send: she may pay the normal price", () => {
    const asked = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "BIENVENIDA10", bookingPending: false },
    ]);
    const failed = run(
      [
        {
          type: "RESOLVED",
          request: asked.request,
          outcome: refused("couldNotCheck"),
        },
      ],
      asked,
    );
    expect(couponView(failed, KEY)).toMatchObject({
      busy: false,
      codeToSend: null,
      notice: "couldNotCheck",
    });
  });
});

describe("what she is asked about follows what she changes", () => {
  test("another treatment, another address or another booking drops the held figures on the spot and asks again", () => {
    for (const change of [
      { tierId: "22222222-2222-4222-8222-222222222222" },
      { email: "bea@example.com" },
      { bookingId: "33333333-3333-4333-8333-333333333333" },
    ]) {
      const key = inputsKey({ ...INPUTS, ...change });
      const s = run(
        [{ type: "SYNC", key, stored: null, bookingPending: false }],
        appliedState(),
      );
      expect(s).toMatchObject({
        code: "BIENVENIDA10",
        phase: "checking",
        task: "preview",
        preview: null,
      });
      expect(couponView(s, key)).toMatchObject({
        busy: true,
        preview: null,
        codeToSend: null,
      });
    }
  });

  test("leaving the step discards the question in flight, and coming back asks again for the code she holds", () => {
    const asked = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "BIENVENIDA10", bookingPending: false },
    ]);
    const left = run(
      [{ type: "SYNC", key: null, stored: null, bookingPending: false }],
      asked,
    );
    expect(left).toMatchObject({ phase: "idle", code: "BIENVENIDA10" });
    // The answer to the question asked before she left is stale.
    expect(
      run(
        [{ type: "RESOLVED", request: asked.request, outcome: applied }],
        left,
      ),
    ).toBe(left);
    const back = run(
      [{ type: "SYNC", key: KEY, stored: null, bookingPending: false }],
      left,
    );
    expect(back).toMatchObject({ phase: "checking", code: "BIENVENIDA10" });
  });

  test("a code kept in the browser after a refusal that depends on the treatment is tried again when the treatment changes", () => {
    const asked = run([
      { type: "SYNC", key: KEY, stored: "BIENVENIDA10", bookingPending: false },
    ]);
    const refusedState = run(
      [
        {
          type: "RESOLVED",
          request: asked.request,
          outcome: refused("notForTreatment"),
        },
      ],
      asked,
    );
    expect(persistOf(refusedState)).toBeNull();
    const other = inputsKey({
      ...INPUTS,
      tierId: "22222222-2222-4222-8222-222222222222",
    });
    const again = run(
      [
        {
          type: "SYNC",
          key: other,
          stored: "BIENVENIDA10",
          bookingPending: false,
        },
      ],
      refusedState,
    );
    expect(again).toMatchObject({ code: "BIENVENIDA10", phase: "checking" });
  });
});

describe("removing the coupon", () => {
  test("before the booking waits for its payment it is local, and final: no code, the normal price, the browser's copy dropped", () => {
    const s = run([{ type: "REMOVE", bookingPending: false }], appliedState());
    expect(s).toMatchObject({
      code: null,
      phase: "idle",
      preview: null,
      dropStored: true,
    });
    expect(couponView(s, KEY)).toMatchObject({
      line: "prompt",
      busy: false,
      codeToSend: null,
      preview: null,
    });
    expect(persistOf(s)).toEqual({ kind: "clear" });
  });

  test("a removal makes the answer to the question before it stale", () => {
    const asked = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "BIENVENIDA10", bookingPending: false },
    ]);
    const done = run(
      [{ type: "RESOLVED", request: asked.request, outcome: applied }],
      asked,
    );
    const removed = run([{ type: "REMOVE", bookingPending: false }], done);
    expect(
      run(
        [{ type: "RESOLVED", request: asked.request, outcome: applied }],
        removed,
      ),
    ).toBe(removed);
  });

  test("on a booking that waits for its payment it goes through the booking first, and she waits for it", () => {
    const s = run([{ type: "REMOVE", bookingPending: true }], appliedState());
    expect(s).toMatchObject({ phase: "checking", task: "remove" });
    expect(couponView(s, KEY)).toMatchObject({ busy: true, codeToSend: null });
    const done = run(
      [{ type: "RESOLVED", request: s.request, outcome: { kind: "removed" } }],
      s,
    );
    expect(done).toMatchObject({ code: null, phase: "idle", dropStored: true });
  });

  test("a removal that did not answer shows the normal price and the notice, and the code is written back in the field", () => {
    const s = run([{ type: "REMOVE", bookingPending: true }], appliedState());
    const done = run(
      [
        {
          type: "RESOLVED",
          request: s.request,
          outcome: {
            kind: "refused",
            notice: "couldNotCheck",
            keepStored: false,
            notOpen: false,
          },
        },
      ],
      s,
    );
    expect(couponView(done, KEY)).toMatchObject({
      line: "error",
      preview: null,
      codeToSend: null,
      notice: "couldNotCheck",
      code: "BIENVENIDA10",
    });
    expect(persistOf(done)).toEqual({ kind: "clear" });
  });

  test("a press while a check is in flight is ignored", () => {
    const s = run([{ type: "REMOVE", bookingPending: true }], appliedState());
    expect(run([{ type: "REMOVE", bookingPending: true }], s)).toBe(s);
  });

  test("closing the field after a refusal forgets the code that failed, and only then", () => {
    const asked = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "NOPE12", bookingPending: false },
    ]);
    const failed = run(
      [
        {
          type: "RESOLVED",
          request: asked.request,
          outcome: refused("invalid"),
        },
      ],
      asked,
    );
    expect(failed.phase).toBe("error");
    const closed = run([{ type: "DISMISS" }], failed);
    expect(closed).toMatchObject({
      phase: "idle",
      rejected: null,
      notice: null,
      dropStored: true,
    });
    // With a code applied, Dismiss does nothing: Remove is the way.
    const held = appliedState();
    expect(run([{ type: "DISMISS" }], held)).toBe(held);
  });
});

describe("the last step or the checkout says the coupon does not work", () => {
  test("the code is dropped, the figures return to the normal price and the notice says why", () => {
    const s = run(
      [
        {
          type: "REFUSED",
          reason: "not_for_booking",
          nothingCharged: false,
          key: KEY,
        },
      ],
      appliedState(),
    );
    expect(couponView(s, KEY)).toMatchObject({
      line: "error",
      busy: false,
      codeToSend: null,
      preview: null,
      notice: "notForBooking",
      nothingCharged: false,
    });
    // Kept in the browser: it depends on the booking, not on the code.
    expect(persistOf(s)).toBeNull();
  });

  test("a coupon the bank-side check killed says 'nothing was charged'", () => {
    const s = run(
      [{ type: "REFUSED", reason: "invalid", nothingCharged: true, key: KEY }],
      appliedState(),
    );
    expect(couponView(s, KEY)).toMatchObject({
      notice: "invalid",
      nothingCharged: true,
    });
    expect(persistOf(s)).toEqual({ kind: "clear" });
  });

  test("the form's inputs change in the same move (a booking written afresh): the notice is not wiped as if it were a new question", () => {
    const newKey = inputsKey({
      ...INPUTS,
      bookingId: "33333333-3333-4333-8333-333333333333",
    });
    const s = run(
      [
        {
          type: "REFUSED",
          reason: "invalid",
          nothingCharged: true,
          key: newKey,
        },
        { type: "SYNC", key: newKey, stored: null, bookingPending: false },
      ],
      appliedState(),
    );
    expect(s.notice).toBe("invalid");
    expect(couponView(s, newKey).busy).toBe(false);
  });

  test("a question in flight when it arrives is stale", () => {
    const held = appliedState();
    const asking = run(
      [{ type: "RECHECK", key: KEY, bookingPending: false }],
      held,
    );
    const refusedState = run(
      [{ type: "REFUSED", reason: "invalid", nothingCharged: false, key: KEY }],
      asking,
    );
    expect(
      run(
        [{ type: "RESOLVED", request: asking.request, outcome: applied }],
        refusedState,
      ),
    ).toBe(refusedState);
  });

  test("the price may have changed under her: the code she holds is asked about again, and she waits", () => {
    const s = run(
      [{ type: "RECHECK", key: KEY, bookingPending: false }],
      appliedState(),
    );
    expect(s).toMatchObject({
      phase: "checking",
      task: "preview",
      preview: null,
    });
    expect(couponView(s, KEY)).toMatchObject({ busy: true, codeToSend: null });
    // With no code held there is nothing to ask.
    const none = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
    ]);
    expect(
      run([{ type: "RECHECK", key: KEY, bookingPending: false }], none),
    ).toBe(none);
  });
});

describe("what the browser keeps", () => {
  test("a code is written once the server has confirmed it, and only then", () => {
    const asked = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "BIENVENIDA10", bookingPending: false },
    ]);
    expect(persistOf(asked)).toBeNull();
    expect(persistOf(appliedState())).toEqual({
      kind: "write",
      code: "BIENVENIDA10",
    });
  });

  test("a code that cannot work is dropped, one that depends on the moment is left as it is", () => {
    const asked = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "BIENVENIDA10", bookingPending: false },
    ]);
    const answer = (outcome: CouponOutcome) =>
      run([{ type: "RESOLVED", request: asked.request, outcome }], asked);
    expect(persistOf(answer(refused("invalid")))).toEqual({ kind: "clear" });
    expect(persistOf(answer(refused("couldNotCheck")))).toBeNull();
    expect(persistOf(answer(refused("notForTreatment")))).toBeNull();
  });

  test("a code refused only for the newsletter is WRITTEN, so it is asked about again when she comes back from her details", () => {
    const asked = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "bienvenida10", bookingPending: false },
    ]);
    const told = run(
      [
        {
          type: "RESOLVED",
          request: asked.request,
          outcome: refused("needsNewsletter"),
        },
      ],
      asked,
    );
    expect(told).toMatchObject({
      phase: "error",
      notice: "needsNewsletter",
      code: null,
      rejected: "BIENVENIDA10",
    });
    // A code she TYPED is kept, in its normalised form.
    expect(persistOf(told)).toEqual({ kind: "write", code: "BIENVENIDA10" });
    // She goes back (the step leaves the screen) and forward again: the step
    // asks about that code by itself.
    const away = run(
      [{ type: "SYNC", key: null, stored: null, bookingPending: false }],
      told,
    );
    const back = run(
      [
        {
          type: "SYNC",
          key: KEY,
          stored: "BIENVENIDA10",
          bookingPending: false,
        },
      ],
      away,
    );
    expect(back).toMatchObject({ phase: "checking", code: "BIENVENIDA10" });
    // Closing the notice forgets it, like any other refusal.
    expect(persistOf(run([{ type: "DISMISS" }], told))).toEqual({
      kind: "clear",
    });
    // The three fields a caller always had are still enough to ask.
    expect(
      persistOf({ phase: "error", code: null, dropStored: false }),
    ).toBeNull();
  });

  test("applying a new code after a drop lifts the drop", () => {
    const dropped = run(
      [{ type: "REMOVE", bookingPending: false }],
      appliedState(),
    );
    expect(dropped.dropStored).toBe(true);
    const again = run(
      [{ type: "APPLY", text: "OTHER12", bookingPending: false }],
      dropped,
    );
    expect(again.dropStored).toBe(false);
    expect(persistOf(again)).toBeNull();
  });
});

describe("the module is safe for the browser's side", () => {
  test("its imports from the server's modules are types only", () => {
    const source = readFileSync(join(import.meta.dir, "step-state.ts"), "utf8");
    const imports = [
      ...source.matchAll(/^import\s+([^;]*?)from\s+["']([^"']+)["']/gm),
    ];
    const real = imports.filter((m) => !/^type\s/.test(m[1]!)).map((m) => m[2]);
    expect(real.sort()).toEqual(["./rules", "./step-outcome"]);
  });
});

describe("a booking that already waits for its payment", () => {
  test("a code held (typed, kept in the browser or applied before) is put ON THE BOOKING before any figure is shown, whenever the step comes on screen", () => {
    const stored = run([
      { type: "SYNC", key: KEY, stored: "BIENVENIDA10", bookingPending: true },
    ]);
    expect(stored).toMatchObject({
      code: "BIENVENIDA10",
      phase: "checking",
      task: "apply_then_preview",
      preview: null,
    });
    expect(couponView(stored, KEY)).toMatchObject({
      busy: true,
      preview: null,
      codeToSend: null,
      chargeCents: null,
    });

    // Back, then Next: the code she holds is applied to the booking again.
    const left = run(
      [{ type: "SYNC", key: null, stored: null, bookingPending: true }],
      appliedState(),
    );
    const back = run(
      [{ type: "SYNC", key: KEY, stored: null, bookingPending: true }],
      left,
    );
    expect(back).toMatchObject({
      code: "BIENVENIDA10",
      task: "apply_then_preview",
      preview: null,
    });
  });

  test("an address or treatment that changes on such a booking asks the same way", () => {
    const key = inputsKey({
      ...INPUTS,
      bookingId: "33333333-3333-4333-8333-333333333333",
    });
    const s = run(
      [{ type: "SYNC", key, stored: null, bookingPending: true }],
      appliedState(),
    );
    expect(s.task).toBe("apply_then_preview");
  });

  test("with no code there is nothing to put on it: nothing is asked", () => {
    const s = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: true },
    ]);
    expect(s).toMatchObject({ phase: "idle", task: null, code: null });
    expect(couponView(s, KEY).busy).toBe(false);
  });

  test("a price that changed under her (RECHECK) puts the code on the booking again before showing the figures", () => {
    const s = run(
      [{ type: "RECHECK", key: KEY, bookingPending: true }],
      appliedState(),
    );
    expect(s).toMatchObject({
      phase: "checking",
      task: "apply_then_preview",
      preview: null,
    });
    expect(couponView(s, KEY)).toMatchObject({ busy: true, preview: null });
  });

  test("a booking that does not wait yet only asks for the figures", () => {
    expect(
      run(
        [{ type: "RECHECK", key: KEY, bookingPending: false }],
        appliedState(),
      ).task,
    ).toBe("preview");
  });
});

describe("while the confirmation is in flight", () => {
  test("nothing she does to the coupon is taken: apply, remove and close are dropped, and the view says it is frozen", () => {
    for (const event of [
      { type: "APPLY", text: "OTHER12", bookingPending: false },
      { type: "REMOVE", bookingPending: false },
      { type: "DISMISS" },
    ] as const) {
      expect(userEvent(true, event)).toBeNull();
      expect(userEvent(false, event)).toBe(event);
    }
    expect(couponView(appliedState(), KEY, true).frozen).toBe(true);
    expect(couponView(appliedState(), KEY).frozen).toBe(false);
  });

  test("the code the confirmation acts on is the one it was confirmed with: a refusal drops THAT code and nothing is left to ask about", () => {
    const s = run(
      [{ type: "REFUSED", reason: "invalid", nothingCharged: true, key: KEY }],
      appliedState(),
    );
    expect(s.code).toBeNull();
    // A following SYNC with nothing kept launches nothing.
    const key = inputsKey({
      ...INPUTS,
      tierId: "22222222-2222-4222-8222-222222222222",
    });
    const next = run(
      [{ type: "SYNC", key, stored: null, bookingPending: true }],
      s,
    );
    expect(next).toMatchObject({ phase: "idle", task: null, code: null });
  });
});

describe("the total the checkout is told to expect", () => {
  test("it is the figure on screen while a coupon's answer is, and nothing otherwise", () => {
    expect(couponView(appliedState(), KEY).chargeCents).toBe(6300);
    const beatenPreview = {
      ...OK,
      source: "online",
      couponBeaten: true,
      onlineDiscountCents: 700,
    } as PreviewCouponOk;
    const asked = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "BIENVENIDA10", bookingPending: false },
    ]);
    const beaten = run(
      [
        {
          type: "RESOLVED",
          request: asked.request,
          outcome: { kind: "beaten", preview: beatenPreview },
        },
      ],
      asked,
    );
    expect(couponView(beaten, KEY).chargeCents).toBe(6300);
    // A check in flight, a refusal, a removal, no code: no expectation.
    expect(couponView(asked, KEY).chargeCents).toBeNull();
    expect(
      couponView(
        run([{ type: "REMOVE", bookingPending: false }], appliedState()),
        KEY,
      ).chargeCents,
    ).toBeNull();
    expect(couponView(INITIAL_COUPON_STATE, KEY).chargeCents).toBeNull();
  });
});

describe("what the browser keeps, in the cases that were not held", () => {
  test("a code whose answer beat the coupon is still her code: kept", () => {
    expect(
      persistOf({ phase: "beaten", code: "BIENVENIDA10", dropStored: false }),
    ).toEqual({ kind: "write", code: "BIENVENIDA10" });
  });

  test("closing the field after a refusal drops her copy", () => {
    const asked = run([
      { type: "SYNC", key: KEY, stored: null, bookingPending: false },
      { type: "APPLY", text: "NOPE12", bookingPending: false },
    ]);
    const failed = run(
      [
        {
          type: "RESOLVED",
          request: asked.request,
          outcome: refused("couldNotCheck"),
        },
      ],
      asked,
    );
    // A transient failure keeps her copy until she closes the field.
    expect(persistOf(failed)).toBeNull();
    expect(persistOf(run([{ type: "DISMISS" }], failed))).toEqual({
      kind: "clear",
    });
  });
});
