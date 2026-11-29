import type { PreviewCouponResult } from "./preview";
import {
  outcomeOfPreview,
  outcomeOfSet,
  type CouponOutcome,
} from "./step-outcome";
import type {
  CouponEvent,
  CouponInputs,
  CouponStepState,
  CouponTask,
} from "./step-state";
import type { SetBookingCouponResult } from "./types";

/**
 * Asking the server what the reducer (`step-state.ts`) decided to ask: the
 * preview, or a change to the booking and then the preview. Pure but for the
 * two calls it is handed, so a test can answer them with whatever the server
 * can say, including nothing at all.
 *
 * Both calls are server actions the browser makes; a REJECTED promise is the
 * transport failing (the action does not throw on its own), which is "could
 * not check": a rejection must never leave the step stuck in "checking", and
 * it must never read as an answer either way. So this function never throws
 * and always settles.
 *
 * Browser side: it imports types only.
 */

export type CouponTaskDeps = {
  previewCoupon: (input: unknown) => Promise<PreviewCouponResult>;
  setBookingCoupon: (input: unknown) => Promise<SetBookingCouponResult>;
  /** The browser's own time limit on a whole task; the default is `COUPON_TASK_DEADLINE_MS`. */
  deadlineMs?: number;
};

/**
 * How long the browser waits for the server about a coupon, a whole task (a
 * change to the booking and then the figures) at most. The two actions have
 * limits of their own on the server, but a page's server actions run one at a
 * time and the call can be held up before it even starts, or the connection can
 * stall: the step would stay "checking", with the button to the bank off, for
 * as long as the network chose. Past this, the answer is "could not check" (the
 * normal price and a notice, the rule of doubt), and whatever the server says
 * later is thrown away.
 */
export const COUPON_TASK_DEADLINE_MS = 8000;

const COULD_NOT_CHECK: Extract<CouponOutcome, { kind: "refused" }> = {
  kind: "refused",
  notice: "couldNotCheck",
  keepStored: true,
  notOpen: false,
};

/**
 * What the preview is asked: exactly the keys its strict schema takes, and the
 * booking's id only when the form holds a booking (a draft or one waiting for
 * its payment). The server honours it only for the browser that holds its
 * claim.
 */
function previewInput(code: string, inputs: CouponInputs) {
  return {
    code,
    serviceId: inputs.serviceId,
    tierId: inputs.tierId,
    email: inputs.email.trim(),
    bookingId: inputs.bookingId,
  };
}

async function preview(
  deps: CouponTaskDeps,
  code: string,
  inputs: CouponInputs,
): Promise<CouponOutcome> {
  try {
    return outcomeOfPreview(
      await deps.previewCoupon(previewInput(code, inputs)),
    );
  } catch {
    return COULD_NOT_CHECK;
  }
}

export async function runCouponTask(
  deps: CouponTaskDeps,
  task: CouponTask,
  code: string | null,
  inputs: CouponInputs,
): Promise<CouponOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<CouponOutcome>((resolve) => {
    timer = setTimeout(
      () =>
        // A removal that did not answer is unknown, and she asked for it to
        // go: her copy is dropped, as for any other failure of a removal.
        resolve(
          task === "remove"
            ? { ...COULD_NOT_CHECK, keepStored: false }
            : COULD_NOT_CHECK,
        ),
      deps.deadlineMs ?? COUPON_TASK_DEADLINE_MS,
    );
  });
  try {
    return await Promise.race([runTask(deps, task, code, inputs), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function runTask(
  deps: CouponTaskDeps,
  task: CouponTask,
  code: string | null,
  inputs: CouponInputs,
): Promise<CouponOutcome> {
  switch (task) {
    case "preview":
      return code === null ? COULD_NOT_CHECK : preview(deps, code, inputs);

    case "apply_then_preview": {
      // Only a booking the form holds can be changed.
      if (code === null || inputs.bookingId === null) return COULD_NOT_CHECK;
      let step;
      try {
        step = outcomeOfSet(
          await deps.setBookingCoupon({ bookingId: inputs.bookingId, code }),
          "apply",
        );
      } catch {
        // Not known whether the booking took it: the normal price and a
        // notice (`step-outcome.ts`, the rule of doubt).
        return COULD_NOT_CHECK;
      }
      // The change went through: the figures are the preview's, asked with the
      // booking's id so its own use is not counted against her.
      return step.kind === "recheck" ? preview(deps, code, inputs) : step;
    }

    case "remove": {
      if (inputs.bookingId === null) return COULD_NOT_CHECK;
      try {
        const step = outcomeOfSet(
          await deps.setBookingCoupon({
            bookingId: inputs.bookingId,
            code: null,
          }),
          "remove",
        );
        // A removal never asks for figures: with no coupon the price is the
        // normal one.
        return step.kind === "recheck" ? { kind: "removed" } : step;
      } catch {
        return { ...COULD_NOT_CHECK, keepStored: false };
      }
    }
  }
}

/**
 * Starts the question the state is waiting on, once. This is the whole of what
 * the form's effect does, here so the sequence (ask, answer, discard the stale
 * answer) can be run against the real reducer and a fake server in a test.
 *
 *  - Each question is started ONCE: `launched` remembers the number of the
 *    last one, so an effect that runs again for the same state (a second
 *    render, React's strict mode) asks nothing twice.
 *  - Nothing is cancelled. A question that is no longer wanted is not stopped,
 *    its answer is thrown away by the reducer (it carries the number it was
 *    asked under); cancelling would be how a step ends up waiting for an
 *    answer that never comes.
 *  - `onNotOpen` is told whenever the server says the booking is no longer
 *    hers to change, stale or not: that is a fact about the booking, not about
 *    the question.
 */
export function launchDue({
  state,
  inputs,
  deps,
  launched,
  dispatch,
  onNotOpen,
}: {
  state: CouponStepState;
  inputs: CouponInputs;
  deps: CouponTaskDeps;
  launched: { current: number };
  dispatch: (event: CouponEvent) => void;
  onNotOpen: () => void;
}): void {
  if (state.phase !== "checking" || state.task === null) return;
  if (launched.current === state.request) return;
  launched.current = state.request;
  const { request, task, code } = state;
  void runCouponTask(deps, task, code, inputs)
    .then((outcome) => {
      if (outcome.kind === "refused" && outcome.notOpen) onNotOpen();
      dispatch({ type: "RESOLVED", request, outcome });
    })
    // `runCouponTask` settles whatever the server does; this is only so a bug
    // can never leave an unhandled rejection or a step stuck "checking".
    .catch(() => {
      dispatch({ type: "RESOLVED", request, outcome: COULD_NOT_CHECK });
    });
}
