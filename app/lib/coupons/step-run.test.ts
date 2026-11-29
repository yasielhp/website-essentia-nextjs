import { describe, expect, test } from "bun:test";
import type { PreviewCouponOk, PreviewCouponResult } from "./preview";
import {
  COUPON_TASK_DEADLINE_MS,
  launchDue,
  runCouponTask,
  type CouponTaskDeps,
} from "./step-run";
import {
  INITIAL_COUPON_STATE,
  couponReducer,
  couponView,
  inputsKey,
  type CouponEvent,
  type CouponInputs,
} from "./step-state";
import type { SetBookingCouponResult } from "./types";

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

const BOOKING = "33333333-3333-4333-8333-333333333333";
const INPUTS: CouponInputs = {
  serviceId: "manual-therapies",
  tierId: "11111111-1111-4111-8111-111111111111",
  email: " ana@example.com ",
  bookingId: null,
};

type Call = { name: string; input: unknown };

function fakes(
  answers: {
    preview?: PreviewCouponResult | "throws";
    set?: SetBookingCouponResult | "throws";
  } = {},
) {
  const calls: Call[] = [];
  const deps: CouponTaskDeps = {
    previewCoupon: (input) => {
      calls.push({ name: "preview", input });
      if (answers.preview === "throws") return Promise.reject(new Error("net"));
      return Promise.resolve(answers.preview ?? OK);
    },
    setBookingCoupon: (input) => {
      calls.push({ name: "set", input });
      if (answers.set === "throws") return Promise.reject(new Error("net"));
      return Promise.resolve(answers.set ?? { ok: true, applied: true });
    },
  };
  return { deps, calls };
}

describe("the preview", () => {
  test("asks with exactly the keys its strict schema takes: the code, the treatment, the address trimmed, and the booking's id or null", async () => {
    const { deps, calls } = fakes();
    const outcome = await runCouponTask(
      deps,
      "preview",
      "BIENVENIDA10",
      INPUTS,
    );
    expect(outcome).toEqual({ kind: "applied", preview: OK });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.input).toEqual({
      code: "BIENVENIDA10",
      serviceId: "manual-therapies",
      tierId: "11111111-1111-4111-8111-111111111111",
      email: "ana@example.com",
      bookingId: null,
    });
  });

  test("the booking's id goes along when the form holds a booking", async () => {
    const { deps, calls } = fakes();
    await runCouponTask(deps, "preview", "BIENVENIDA10", {
      ...INPUTS,
      bookingId: BOOKING,
    });
    expect(calls[0]!.input).toMatchObject({ bookingId: BOOKING });
  });

  test("a transport failure (a rejected promise) is 'could not check', never a hang and never a discount", async () => {
    const { deps } = fakes({ preview: "throws" });
    expect(
      await runCouponTask(deps, "preview", "BIENVENIDA10", INPUTS),
    ).toEqual({
      kind: "refused",
      notice: "couldNotCheck",
      keepStored: true,
      notOpen: false,
    });
  });

  test("every public refusal comes out as its notice", async () => {
    const { deps } = fakes({
      preview: { ok: false, reason: "not_for_booking" },
    });
    expect(
      await runCouponTask(deps, "preview", "BIENVENIDA10", INPUTS),
    ).toMatchObject({ kind: "refused", notice: "notForBooking" });
  });

  test("with no code there is nothing to ask", async () => {
    const { deps, calls } = fakes();
    await runCouponTask(deps, "preview", null, INPUTS);
    expect(calls).toEqual([]);
  });
});

describe("applying to a booking that waits for its payment", () => {
  const WITH_BOOKING = { ...INPUTS, bookingId: BOOKING };

  test("the booking is changed first, then the preview is asked WITH the booking's id for the figures", async () => {
    const { deps, calls } = fakes();
    const outcome = await runCouponTask(
      deps,
      "apply_then_preview",
      "BIENVENIDA10",
      WITH_BOOKING,
    );
    expect(outcome).toEqual({ kind: "applied", preview: OK });
    expect(calls.map((c) => c.name)).toEqual(["set", "preview"]);
    expect(calls[0]!.input).toEqual({
      bookingId: BOOKING,
      code: "BIENVENIDA10",
    });
    expect(calls[1]!.input).toMatchObject({ bookingId: BOOKING });
  });

  test("a refusal stops there: the preview is not asked, and the booking is told to be no longer hers when it says so", async () => {
    const { deps, calls } = fakes({ set: { ok: false, reason: "not_open" } });
    const outcome = await runCouponTask(
      deps,
      "apply_then_preview",
      "BIENVENIDA10",
      WITH_BOOKING,
    );
    expect(outcome).toMatchObject({ kind: "refused", notOpen: true });
    expect(calls.map((c) => c.name)).toEqual(["set"]);
  });

  test("the booking took the change but the check of its figures did not answer: the normal price and a notice, the rule of doubt", async () => {
    const { deps, calls } = fakes({ preview: "throws" });
    const outcome = await runCouponTask(
      deps,
      "apply_then_preview",
      "BIENVENIDA10",
      WITH_BOOKING,
    );
    expect(outcome).toMatchObject({ kind: "refused", notice: "couldNotCheck" });
    expect(calls.map((c) => c.name)).toEqual(["set", "preview"]);
  });

  test("the change did not answer (transport): unknown, so the preview is NOT asked as if it had applied", async () => {
    const { deps, calls } = fakes({ set: "throws" });
    const outcome = await runCouponTask(
      deps,
      "apply_then_preview",
      "BIENVENIDA10",
      WITH_BOOKING,
    );
    expect(outcome).toMatchObject({ kind: "refused", notice: "couldNotCheck" });
    expect(calls.map((c) => c.name)).toEqual(["set"]);
  });

  test("with no booking in the form there is no booking to change: nothing is asked", async () => {
    const { deps, calls } = fakes();
    const outcome = await runCouponTask(
      deps,
      "apply_then_preview",
      "BIENVENIDA10",
      INPUTS,
    );
    expect(outcome).toMatchObject({ kind: "refused", notice: "couldNotCheck" });
    expect(calls).toEqual([]);
  });
});

describe("removing from a booking that waits for its payment", () => {
  const WITH_BOOKING = { ...INPUTS, bookingId: BOOKING };

  test("the booking is told to carry none, and no figures are asked for: the price is the normal one", async () => {
    const { deps, calls } = fakes({ set: { ok: true, applied: false } });
    expect(
      await runCouponTask(deps, "remove", "BIENVENIDA10", WITH_BOOKING),
    ).toEqual({ kind: "removed" });
    expect(calls).toEqual([
      { name: "set", input: { bookingId: BOOKING, code: null } },
    ]);
  });

  test("a removal that did not answer is unknown: the normal price, the notice, and her copy is dropped", async () => {
    for (const set of [
      "throws" as const,
      { ok: false, reason: "could_not_check" } as SetBookingCouponResult,
    ]) {
      const { deps } = fakes({ set });
      expect(
        await runCouponTask(deps, "remove", "BIENVENIDA10", WITH_BOOKING),
      ).toEqual({
        kind: "refused",
        notice: "couldNotCheck",
        keepStored: false,
        notOpen: false,
      });
    }
  });

  test("`not_open` says the booking is no longer hers", async () => {
    const { deps } = fakes({ set: { ok: false, reason: "not_open" } });
    expect(
      await runCouponTask(deps, "remove", "BIENVENIDA10", WITH_BOOKING),
    ).toMatchObject({ kind: "refused", notOpen: true });
  });
});

/**
 * The step as the form runs it: the real reducer, `launchDue` after every
 * change of state (what the form's effect does), and a server that answers
 * when the test says so.
 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function harness(initial: CouponInputs = INPUTS) {
  let inputs = initial;
  let state = INITIAL_COUPON_STATE;
  const launched = { current: -1 };
  const asked: {
    name: "preview" | "set";
    input: unknown;
    answer: ReturnType<typeof deferred<never>>;
  }[] = [];
  let notOpenTold = 0;
  const deps: CouponTaskDeps = {
    previewCoupon: (input) => {
      const answer = deferred<PreviewCouponResult>();
      asked.push({ name: "preview", input, answer: answer as never });
      return answer.promise;
    },
    setBookingCoupon: (input) => {
      const answer = deferred<SetBookingCouponResult>();
      asked.push({ name: "set", input, answer: answer as never });
      return answer.promise;
    },
  };
  const run = () =>
    launchDue({
      state,
      inputs,
      deps,
      launched,
      dispatch,
      onNotOpen: () => void notOpenTold++,
    });
  function dispatch(event: CouponEvent) {
    state = couponReducer(state, event);
    run();
  }
  return {
    asked,
    dispatch,
    /** The render that follows a change of state, with no change: the effect runs again. */
    rerender: run,
    /** The treatment, the address or the booking changed, and the step is on screen. */
    onStep(
      next: Partial<CouponInputs> = {},
      stored: string | null = null,
      bookingPending = false,
    ) {
      inputs = { ...inputs, ...next };
      dispatch({
        type: "SYNC",
        key: inputsKey(inputs),
        stored,
        bookingPending,
      });
    },
    leave: () =>
      dispatch({
        type: "SYNC",
        key: null,
        stored: null,
        bookingPending: false,
      }),
    get state() {
      return state;
    },
    view: () => couponView(state, inputsKey(inputs)),
    get notOpenTold() {
      return notOpenTold;
    },
  };
}

describe("the step run against the real reducer, with a server that answers when it is told to", () => {
  test("a typed code: the button waits while the preview is in flight, and the answer is drawn", async () => {
    const h = harness();
    h.onStep();
    h.dispatch({ type: "APPLY", text: "bienvenida10", bookingPending: false });
    expect(h.view()).toMatchObject({ busy: true, codeToSend: null });
    expect(h.asked.map((a) => a.name)).toEqual(["preview"]);
    h.asked[0]!.answer.resolve(OK as never);
    await flush();
    expect(h.view()).toMatchObject({
      line: "applied",
      busy: false,
      codeToSend: "BIENVENIDA10",
      preview: OK,
    });
  });

  test("a code kept in the browser is asked about when the step comes on screen, like a typed one", async () => {
    const h = harness();
    h.onStep({}, "BIENVENIDA10");
    expect(h.asked).toHaveLength(1);
    expect(h.view().busy).toBe(true);
    h.asked[0]!.answer.resolve(OK as never);
    await flush();
    expect(h.view().line).toBe("applied");
  });

  test("an effect that runs again for the same state asks nothing twice", async () => {
    const h = harness();
    h.onStep({}, "BIENVENIDA10");
    h.rerender();
    h.rerender();
    expect(h.asked).toHaveLength(1);
  });

  test("another treatment while a check is in flight: the old answer is thrown away, and the new one is what is drawn", async () => {
    const h = harness();
    h.onStep({}, "BIENVENIDA10");
    const old = h.asked[0]!;
    h.onStep({ tierId: "22222222-2222-4222-8222-222222222222" });
    expect(h.asked).toHaveLength(2);
    // The old treatment's answer arrives late and says "applied".
    old.answer.resolve(OK as never);
    await flush();
    expect(h.view()).toMatchObject({
      busy: true,
      preview: null,
      codeToSend: null,
    });
    // The new one says the coupon does not apply to it.
    h.asked[1]!.answer.resolve({
      ok: false,
      reason: "not_for_treatment",
    } as never);
    await flush();
    expect(h.view()).toMatchObject({
      line: "error",
      busy: false,
      preview: null,
      codeToSend: null,
      notice: "notForTreatment",
    });
  });

  test("another address or booking asks again, and the figures held for the old one are gone at once", async () => {
    const h = harness();
    h.onStep({}, "BIENVENIDA10");
    h.asked[0]!.answer.resolve(OK as never);
    await flush();
    expect(h.view().preview).toEqual(OK);
    h.onStep({ bookingId: BOOKING });
    expect(h.view()).toMatchObject({ busy: true, preview: null });
    expect(h.asked[1]!.input).toMatchObject({ bookingId: BOOKING });
  });

  test("leaving the step discards the question; coming back asks again", async () => {
    const h = harness();
    h.onStep({}, "BIENVENIDA10");
    const first = h.asked[0]!;
    h.leave();
    first.answer.resolve(OK as never);
    await flush();
    expect(h.state.phase).toBe("idle");
    expect(h.state.preview).toBeNull();
    h.onStep();
    expect(h.asked).toHaveLength(2);
    expect(h.view().busy).toBe(true);
  });

  test("the transport failing leaves the step usable: the normal price and 'could not check', never stuck", async () => {
    const h = harness();
    h.onStep({}, "BIENVENIDA10");
    h.asked[0]!.answer.reject(new Error("network"));
    await flush();
    expect(h.view()).toMatchObject({
      line: "error",
      busy: false,
      codeToSend: null,
      preview: null,
      notice: "couldNotCheck",
    });
  });

  test("on a booking that waits for its payment, apply changes the booking first and then asks for the figures", async () => {
    const h = harness({ ...INPUTS, bookingId: BOOKING });
    h.onStep();
    h.dispatch({ type: "APPLY", text: "BIENVENIDA10", bookingPending: true });
    expect(h.asked.map((a) => a.name)).toEqual(["set"]);
    expect(h.view().busy).toBe(true);
    h.asked[0]!.answer.resolve({ ok: true, applied: true } as never);
    await flush();
    expect(h.asked.map((a) => a.name)).toEqual(["set", "preview"]);
    expect(h.view().busy).toBe(true);
    h.asked[1]!.answer.resolve(OK as never);
    await flush();
    expect(h.view()).toMatchObject({ line: "applied", busy: false });
  });

  test("removing from such a booking waits for the booking, and leaves the normal price", async () => {
    const h = harness({ ...INPUTS, bookingId: BOOKING });
    h.onStep({}, "BIENVENIDA10");
    h.asked[0]!.answer.resolve(OK as never);
    await flush();
    h.dispatch({ type: "REMOVE", bookingPending: true });
    expect(h.asked.at(-1)).toMatchObject({
      name: "set",
      input: { bookingId: BOOKING, code: null },
    });
    expect(h.view()).toMatchObject({ busy: true, codeToSend: null });
    h.asked.at(-1)!.answer.resolve({ ok: true, applied: false } as never);
    await flush();
    expect(h.view()).toMatchObject({
      line: "prompt",
      busy: false,
      codeToSend: null,
      preview: null,
    });
    expect(h.state.dropStored).toBe(true);
  });

  test("`not_open` is told to the form even when its question was already replaced: it is a fact about the booking", async () => {
    const h = harness({ ...INPUTS, bookingId: BOOKING });
    h.onStep();
    h.dispatch({ type: "APPLY", text: "BIENVENIDA10", bookingPending: true });
    const stale = h.asked[0]!;
    h.leave();
    stale.answer.resolve({ ok: false, reason: "not_open" } as never);
    await flush();
    expect(h.notOpenTold).toBe(1);
    expect(h.state.phase).toBe("idle");
  });
});

describe("a booking that already waits for its payment, run against the real reducer", () => {
  const PENDING = { ...INPUTS, bookingId: BOOKING };

  test("coming back to the step with a code kept: the booking is told FIRST, and no figure is shown before it answered", async () => {
    const h = harness(PENDING);
    h.onStep({}, "BIENVENIDA10", true);
    expect(h.asked.map((a) => a.name)).toEqual(["set"]);
    expect(h.asked[0]!.input).toEqual({
      bookingId: BOOKING,
      code: "BIENVENIDA10",
    });
    // Before it answers: nothing to show, nothing to send, the button waits.
    expect(h.view()).toMatchObject({
      busy: true,
      preview: null,
      codeToSend: null,
      chargeCents: null,
    });
    h.asked[0]!.answer.resolve({ ok: true, applied: true } as never);
    await flush();
    // Told: now, and only now, the figures are asked for.
    expect(h.asked.map((a) => a.name)).toEqual(["set", "preview"]);
    expect(h.view()).toMatchObject({ busy: true, preview: null });
    h.asked[1]!.answer.resolve(OK as never);
    await flush();
    expect(h.view()).toMatchObject({
      line: "applied",
      busy: false,
      codeToSend: "BIENVENIDA10",
      chargeCents: 6300,
    });
  });

  test("the booking that CANNOT take the coupon (the judge says no) never shows a figure: the normal price and the notice", async () => {
    const h = harness(PENDING);
    h.onStep({}, "BIENVENIDA10", true);
    h.asked[0]!.answer.resolve({ ok: false, reason: "invalid" } as never);
    await flush();
    expect(h.asked.map((a) => a.name)).toEqual(["set"]);
    expect(h.view()).toMatchObject({
      line: "error",
      busy: false,
      preview: null,
      codeToSend: null,
      notice: "invalid",
    });
  });

  test("back and forward on such a booking applies the code again, never a plain preview", async () => {
    const h = harness(PENDING);
    h.onStep({}, "BIENVENIDA10", true);
    h.asked[0]!.answer.resolve({ ok: true, applied: true } as never);
    await flush();
    h.asked[1]!.answer.resolve(OK as never);
    await flush();
    h.leave();
    h.onStep({}, null, true);
    expect(h.asked.map((a) => a.name)).toEqual(["set", "preview", "set"]);
    expect(h.view()).toMatchObject({ busy: true, preview: null });
  });

  test("`changed` from the checkout: the code is put on the booking again, and the figures are the new ones", async () => {
    const h = harness(PENDING);
    h.onStep({}, "BIENVENIDA10", true);
    h.asked[0]!.answer.resolve({ ok: true, applied: true } as never);
    await flush();
    h.asked[1]!.answer.resolve(OK as never);
    await flush();
    // The checkout said the price moved.
    h.dispatch({
      type: "RECHECK",
      key: inputsKey(PENDING),
      bookingPending: true,
    });
    expect(h.asked.map((a) => a.name)).toEqual(["set", "preview", "set"]);
    expect(h.view()).toMatchObject({
      busy: true,
      preview: null,
      codeToSend: null,
    });
    h.asked[2]!.answer.resolve({ ok: true, applied: false } as never);
    await flush();
    const beaten = {
      ...OK,
      source: "online",
      couponBeaten: true,
      onlineDiscountCents: 700,
    } as PreviewCouponOk;
    h.asked[3]!.answer.resolve(beaten as never);
    await flush();
    expect(h.view()).toMatchObject({
      line: "beaten",
      busy: false,
      chargeCents: 6300,
    });
  });

  test("a coupon the checkout refused is dropped, and the next arrival at the step asks nothing", async () => {
    const h = harness(PENDING);
    h.onStep({}, "BIENVENIDA10", true);
    h.asked[0]!.answer.resolve({ ok: true, applied: true } as never);
    await flush();
    h.asked[1]!.answer.resolve(OK as never);
    await flush();
    h.dispatch({
      type: "REFUSED",
      reason: "invalid",
      nothingCharged: true,
      key: inputsKey(PENDING),
    });
    expect(h.state.code).toBeNull();
    const before = h.asked.length;
    h.leave();
    h.onStep({}, null, true);
    expect(h.asked).toHaveLength(before);
    expect(h.view().busy).toBe(false);
  });
});

describe("the browser's own time limit", () => {
  const never = () => new Promise<never>(() => {});
  const INPUTS_WITH_BOOKING = { ...INPUTS, bookingId: BOOKING };

  test("a server that never answers is 'could not check' at the limit: the normal price and a notice, never a hang", async () => {
    const deps: CouponTaskDeps = {
      previewCoupon: never,
      setBookingCoupon: never,
      deadlineMs: 20,
    };
    const started = Date.now();
    expect(
      await runCouponTask(deps, "preview", "BIENVENIDA10", INPUTS),
    ).toEqual({
      kind: "refused",
      notice: "couldNotCheck",
      keepStored: true,
      notOpen: false,
    });
    expect(Date.now() - started).toBeLessThan(500);
  });

  test("the same for a change to the booking that never answers, and for the figures after it", async () => {
    const stuckSet: CouponTaskDeps = {
      previewCoupon: async () => OK,
      setBookingCoupon: never,
      deadlineMs: 20,
    };
    expect(
      await runCouponTask(
        stuckSet,
        "apply_then_preview",
        "BIENVENIDA10",
        INPUTS_WITH_BOOKING,
      ),
    ).toMatchObject({
      kind: "refused",
      notice: "couldNotCheck",
      keepStored: true,
    });
    const stuckPreview: CouponTaskDeps = {
      previewCoupon: never,
      setBookingCoupon: async () => ({ ok: true, applied: true }),
      deadlineMs: 20,
    };
    expect(
      await runCouponTask(
        stuckPreview,
        "apply_then_preview",
        "BIENVENIDA10",
        INPUTS_WITH_BOOKING,
      ),
    ).toMatchObject({ kind: "refused", notice: "couldNotCheck" });
  });

  test("a removal that never answers is unknown, and her copy of the code is dropped: she asked for it to go", async () => {
    const deps: CouponTaskDeps = {
      previewCoupon: never,
      setBookingCoupon: never,
      deadlineMs: 20,
    };
    expect(
      await runCouponTask(deps, "remove", "BIENVENIDA10", INPUTS_WITH_BOOKING),
    ).toEqual({
      kind: "refused",
      notice: "couldNotCheck",
      keepStored: false,
      notOpen: false,
    });
  });

  test("an answer inside the limit is the answer, and the timer does not outlive it", async () => {
    const deps: CouponTaskDeps = {
      previewCoupon: async () => OK,
      setBookingCoupon: never,
      deadlineMs: 5000,
    };
    const started = Date.now();
    expect(
      await runCouponTask(deps, "preview", "BIENVENIDA10", INPUTS),
    ).toEqual({
      kind: "applied",
      preview: OK,
    });
    // It returned at once, not at the limit.
    expect(Date.now() - started).toBeLessThan(500);
  });

  test("the default limit is seconds, not minutes", () => {
    expect(COUPON_TASK_DEADLINE_MS).toBe(8000);
  });

  test("run in the step: the late answer is discarded, and the button comes back", async () => {
    let state = INITIAL_COUPON_STATE;
    const launched = { current: -1 };
    const asked: ReturnType<typeof deferred<PreviewCouponResult>>[] = [];
    const deps: CouponTaskDeps = {
      previewCoupon: () => {
        const answer = deferred<PreviewCouponResult>();
        asked.push(answer);
        return answer.promise;
      },
      setBookingCoupon: never,
      deadlineMs: 20,
    };
    const inputs = INPUTS;
    function dispatch(event: CouponEvent) {
      state = couponReducer(state, event);
      launchDue({
        state,
        inputs,
        deps,
        launched,
        dispatch,
        onNotOpen: () => {},
      });
    }
    dispatch({
      type: "SYNC",
      key: inputsKey(inputs),
      stored: "BIENVENIDA10",
      bookingPending: false,
    });
    expect(couponView(state, inputsKey(inputs)).busy).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(couponView(state, inputsKey(inputs))).toMatchObject({
      line: "error",
      busy: false,
      notice: "couldNotCheck",
      codeToSend: null,
      preview: null,
    });
    // The server answers at last: nothing changes.
    const before = state;
    asked[0]!.resolve(OK);
    await flush();
    expect(state).toBe(before);
  });
});
