import type { PreviewCouponOk } from "./preview";
import { normalizeCouponCode } from "./rules";
import {
  outcomeOfRefusal,
  type CouponNoticeKey,
  type CouponOutcome,
} from "./step-outcome";
import type { PublicCouponReason } from "./types";

/**
 * The coupon of the payment step as a pure reducer: what she holds, what the
 * server last said about it, and whether the step may take her to the bank. The
 * component dispatches what happens; what each thing does is here, so the rules
 * the step must keep are tested without a browser.
 *
 * THE RULES
 *  - The code she holds is `code`. It is sent to the last step ONLY while its
 *    answer is on screen (`applied` or `beaten`), never while it is being
 *    checked, never after it failed, never after she removed it
 *    (`couponView().codeToSend`).
 *  - A FAILED CODE IS NOT KEPT AS APPLIED: `code` goes to null, the figures
 *    return to the normal price, and the code she tried is only remembered to
 *    be written back in the field (`rejected`).
 *  - AN ANSWER COUNTS ONLY FOR THE LATEST QUESTION. Every question bumps
 *    `request` and an answer carries the number it was asked under, so the
 *    slow answer to an old question (another treatment, another address, a code
 *    she has since removed) is thrown away instead of drawn.
 *  - THE FIGURES BELONG TO WHAT THEY WERE ASKED FOR. When the treatment, the
 *    address or the booking changes (`contextKey`), the held figures are
 *    dropped on the spot and the code is asked about again; until the new
 *    answer is there the step is `busy` and the total is the normal price,
 *    never the old coupon's number against a new treatment's price.
 *  - THE STEP IS BUSY while a question is in flight, and while it has not yet
 *    asked what it is about to (`contextKey` behind the inputs): the button
 *    that takes her to the bank is disabled, because the next server action
 *    queues behind the preview for up to three seconds and a click in that
 *    time would send a code nobody has checked.
 *  - It asks only while the payment step is on screen (`key` is null otherwise):
 *    the preview's brake counts how many different addresses one visitor
 *    tries, and an address being corrected on the details step must not spend
 *    it.
 *
 * Browser side: statement-level `import type` from server modules only.
 */

/** The longest code (`COUPON_CODE_PATTERN` is `{3,32}`; a test holds them together). */
export const COUPON_CODE_MAX_LENGTH = 32;

/**
 * What she types, as it is kept in the field: ASCII letters, digits, `_` and
 * `-` only, in capitals, at most 32. Everything else (a space from a paste, an
 * accent, markup) is dropped as it is typed, so the field can never hold what
 * no code spells. This is for the field only: the server judges the code again.
 */
export function typedCodeInput(raw: string): string {
  return raw
    .replace(/[^A-Za-z0-9_-]/g, "")
    .toUpperCase()
    .slice(0, COUPON_CODE_MAX_LENGTH);
}

/** What a question about a coupon is asked of. */
export type CouponInputs = {
  serviceId: string;
  tierId: string;
  email: string;
  /** The booking this browser is paying (draft or pending), when it has one. */
  bookingId: string | null;
};

/** Loose on purpose: the details step has already checked the address properly. */
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * What the answers are for, as one string, or null when nothing can be asked
 * (no treatment, no usable address). The address is compared as the server
 * compares it (trimmed, lower-cased), so changing a capital re-asks nothing.
 */
export function inputsKey(inputs: CouponInputs | null): string | null {
  if (!inputs) return null;
  const email = inputs.email.trim().toLowerCase();
  if (!inputs.serviceId || !inputs.tierId || !LOOKS_LIKE_EMAIL.test(email)) {
    return null;
  }
  return [inputs.serviceId, inputs.tierId, email, inputs.bookingId ?? ""].join(
    "|",
  );
}

/** What the running question is: only a preview, or a change to the booking first. */
export type CouponTask = "preview" | "apply_then_preview" | "remove";

export type CouponPhase = "idle" | "checking" | "applied" | "beaten" | "error";

export type CouponStepState = {
  /** The code she holds; null when she holds none or it failed. */
  code: string | null;
  phase: CouponPhase;
  /** What the question in flight is (only while `checking`). */
  task: CouponTask | null;
  /** The server's figures for `code`: only in `applied` and `beaten`. */
  preview: PreviewCouponOk | null;
  /** Why the last code did not work (only in `error`). */
  notice: CouponNoticeKey | null;
  /** The refusal came from a payment that was not made: "nothing was charged". */
  nothingCharged: boolean;
  /** The last code that did not work, to write back in the field. */
  rejected: string | null;
  /** How many questions have been started: an answer counts for the latest only. */
  request: number;
  /** The `inputsKey` the held figures were asked for; null when the step is not on screen. */
  contextKey: string | null;
  /** The browser's copy of the code is to be dropped (see `persistOf`). */
  dropStored: boolean;
};

export const INITIAL_COUPON_STATE: CouponStepState = {
  code: null,
  phase: "idle",
  task: null,
  preview: null,
  notice: null,
  nothingCharged: false,
  rejected: null,
  request: 0,
  contextKey: null,
  dropStored: false,
};

export type CouponEvent =
  /**
   * The step came on screen, left it, or what it is about changed. `key` is the
   * new `inputsKey` (null: not on screen, or nothing can be asked). `stored` is
   * the code the browser keeps, used only when she holds none.
   */
  | {
      type: "SYNC";
      key: string | null;
      stored: string | null;
      /**
       * The booking already waits for its payment. A preview cannot say whether
       * the BOOKING carries the coupon, and the button to the bank skips the
       * last step (which compares what the booking carries with what was
       * shown), so a code held for a pending booking is put on it first
       * (`setBookingCoupon`, a compare-and-set that says the same thing twice)
       * and only then shown.
       */
      bookingPending: boolean;
    }
  /** She pressed Apply (or Enter) on `text`. `bookingPending`: the booking already waits for its payment. */
  | { type: "APPLY"; text: string; bookingPending: boolean }
  /** She pressed Remove. */
  | { type: "REMOVE"; bookingPending: boolean }
  /** She closed the field after a refusal: forget the code that failed. */
  | { type: "DISMISS" }
  /** The answer to the question asked under `request`. */
  | { type: "RESOLVED"; request: number; outcome: CouponOutcome }
  /**
   * The last step or the checkout said the coupon does not work. `key`: the
   * inputs the form is in after the call (a booking written afresh has a new
   * id), so the change is not read as a new question that wipes the notice.
   */
  | {
      type: "REFUSED";
      reason: PublicCouponReason;
      nothingCharged: boolean;
      key: string | null;
    }
  /** The price may have changed under her: ask again for the code she holds. */
  | { type: "RECHECK"; key: string | null; bookingPending: boolean };

/**
 * What she does to the coupon (apply, remove, close the field), or null when
 * it is not taken: while the confirmation is in flight the coupon is not hers
 * to change. The confirmation's own answer (`REFUSED`, `RECHECK`) acts on the
 * code the booking was confirmed with; a code typed in that time would be one
 * the booking never got, and the answer would act on it.
 */
export function userEvent(
  frozen: boolean,
  event: Extract<CouponEvent, { type: "APPLY" | "REMOVE" | "DISMISS" }>,
): CouponEvent | null {
  return frozen ? null : event;
}

/** No code, nothing said. */
const CLEARED = {
  code: null,
  phase: "idle",
  task: null,
  preview: null,
  notice: null,
  nothingCharged: false,
  rejected: null,
} as const satisfies Partial<CouponStepState>;

export function couponReducer(
  state: CouponStepState,
  event: CouponEvent,
): CouponStepState {
  switch (event.type) {
    case "SYNC": {
      if (event.key === state.contextKey) return state;
      const next: CouponStepState = {
        ...state,
        contextKey: event.key,
        request: state.request + 1,
        // Whatever was held was asked for something else.
        preview: null,
        notice: null,
        nothingCharged: false,
        task: null,
      };
      // Not on screen: nothing in flight survives, and what she holds is
      // asked about again when the step comes back.
      if (event.key === null) return { ...next, phase: "idle" };
      const code = state.code ?? event.stored;
      if (code === null) return { ...next, phase: "idle", rejected: null };
      return {
        ...next,
        code,
        phase: "checking",
        // On a booking that waits for its payment the figures are only shown
        // once the booking is known to carry the code.
        task: event.bookingPending ? "apply_then_preview" : "preview",
        rejected: null,
        dropStored: false,
      };
    }

    case "APPLY": {
      if (state.phase === "checking") return state;
      if (event.text.trim() === "") {
        return { ...state, ...CLEARED, phase: "error", notice: "empty" };
      }
      const code = normalizeCouponCode(event.text);
      if (code === null) {
        // Not even the shape of a code: nothing to ask the server.
        return {
          ...state,
          ...CLEARED,
          phase: "error",
          notice: "invalid",
          rejected: typedCodeInput(event.text),
        };
      }
      return {
        ...state,
        ...CLEARED,
        code,
        phase: "checking",
        task: event.bookingPending ? "apply_then_preview" : "preview",
        request: state.request + 1,
        dropStored: false,
      };
    }

    case "REMOVE": {
      if (state.phase === "checking") return state;
      if (!event.bookingPending) {
        // Before the booking waits for its payment the coupon is only in the
        // form: removing it is local, and final.
        return {
          ...state,
          ...CLEARED,
          request: state.request + 1,
          dropStored: true,
        };
      }
      return {
        ...state,
        phase: "checking",
        task: "remove",
        preview: null,
        notice: null,
        nothingCharged: false,
        request: state.request + 1,
      };
    }

    case "DISMISS":
      if (state.phase !== "error") return state;
      return { ...state, ...CLEARED, dropStored: true };

    case "RESOLVED": {
      if (state.phase !== "checking" || event.request !== state.request) {
        return state;
      }
      const { outcome } = event;
      switch (outcome.kind) {
        case "applied":
        case "beaten":
          return {
            ...state,
            phase: outcome.kind,
            task: null,
            preview: outcome.preview,
            notice: null,
            nothingCharged: false,
            rejected: null,
            dropStored: false,
          };
        case "removed":
          return { ...state, ...CLEARED, dropStored: true };
        case "refused":
          return {
            ...state,
            phase: "error",
            task: null,
            code: null,
            preview: null,
            notice: outcome.notice,
            nothingCharged: false,
            rejected: state.code,
            dropStored: !outcome.keepStored,
          };
      }
      return state;
    }

    case "REFUSED": {
      const outcome = outcomeOfRefusal(event.reason);
      if (outcome.kind !== "refused") return state;
      return {
        ...state,
        phase: "error",
        task: null,
        code: null,
        preview: null,
        notice: outcome.notice,
        nothingCharged: event.nothingCharged,
        rejected: state.code ?? state.rejected,
        // Whatever was in flight is for a coupon that no longer applies.
        request: state.request + 1,
        contextKey: event.key,
        dropStored: !outcome.keepStored,
      };
    }

    case "RECHECK":
      if (state.code === null) return state;
      return {
        ...state,
        phase: "checking",
        task: event.bookingPending ? "apply_then_preview" : "preview",
        preview: null,
        notice: null,
        nothingCharged: false,
        request: state.request + 1,
        contextKey: event.key,
        dropStored: false,
      };
  }
}

/** What the step shows and what the button may do, from the state and the inputs now. */
export type CouponView = {
  /** Which line the coupon row draws. */
  line: "prompt" | "checking" | "applied" | "beaten" | "error";
  /** The code the line is about: held, or the one that failed. */
  code: string | null;
  /** The button to the bank is off. */
  busy: boolean;
  /**
   * The confirmation is in flight: the coupon cannot be changed (the field and
   * its buttons are off), so nothing can hold a code the booking never got.
   */
  frozen: boolean;
  /** The code the last step is sent: only one whose answer is on screen. */
  codeToSend: string | null;
  /** The held code's answer is "the online discount is as good or better". */
  beaten: boolean;
  /**
   * What the page shows as the total, in cents, while a code's answer is on
   * screen: the figure the checkout is told to expect. Null with no coupon in
   * play (an ordinary request carries no expectation).
   */
  chargeCents: number | null;
  /** The figures to draw instead of the normal price; null: the normal price. */
  preview: PreviewCouponOk | null;
  notice: CouponNoticeKey | null;
  nothingCharged: boolean;
  /** What to write back in the field after a refusal. */
  rejected: string | null;
};

/**
 * The view of the state against the inputs of THIS render (`currentKey`, from
 * `inputsKey`). While the state has not caught up with them (the render before
 * the effect that syncs them) it is `busy` and shows no figures, so a render in
 * between can never offer the bank a code nobody has asked about.
 */
export function couponView(
  state: CouponStepState,
  currentKey: string | null,
  frozen = false,
): CouponView {
  const base = {
    notice: state.notice,
    nothingCharged: state.nothingCharged,
    rejected: state.rejected,
    frozen,
  };
  const behind = state.contextKey !== currentKey;
  // A question in flight, or a code held that has not been asked about for
  // THESE inputs yet (the render before the effect that syncs them): the button
  // waits. With NO code held there is nothing to wait for (what is shown is
  // the normal price, and no code is sent), so the step does not flash a
  // disabled button on every arrival.
  if (state.phase === "checking" || (behind && state.code !== null)) {
    return {
      ...base,
      line: state.code ? "checking" : "prompt",
      code: state.code,
      busy: true,
      codeToSend: null,
      beaten: false,
      chargeCents: null,
      preview: null,
      notice: null,
      nothingCharged: false,
    };
  }
  if (behind) {
    return {
      ...base,
      line: "prompt",
      code: null,
      busy: false,
      codeToSend: null,
      beaten: false,
      chargeCents: null,
      preview: null,
      notice: null,
      nothingCharged: false,
    };
  }
  if (state.phase === "applied" || state.phase === "beaten") {
    return {
      ...base,
      line: state.phase,
      code: state.code,
      busy: false,
      codeToSend: state.code,
      beaten: state.phase === "beaten",
      chargeCents: state.preview?.chargeCents ?? null,
      preview: state.preview,
    };
  }
  return {
    ...base,
    line: state.phase === "error" ? "error" : "prompt",
    code: state.phase === "error" ? state.rejected : null,
    busy: false,
    codeToSend: null,
    beaten: false,
    chargeCents: null,
    preview: null,
  };
}

/** What the browser's copy of the code is told to do. */
export type Persist =
  { kind: "write"; code: string } | { kind: "clear" } | null;

/**
 * Keep the code once the server has confirmed it works (applied, or beaten:
 * still her code, and the online discount may change); drop it when it was
 * removed or refused for a reason that will not change. Anything else (a check
 * in flight, a transient failure) leaves what is kept as it is.
 *
 * One refusal WRITES the code: `needsNewsletter`. The code is real and all she
 * lacks is the newsletter, which she gives two steps back, in her details;
 * kept, the step asks about it again when she comes forward, and a code she
 * typed is applied without being typed twice. (`notice` and `rejected` are
 * optional so a caller that only knows the three first fields still reads.)
 */
export function persistOf(
  state: Pick<CouponStepState, "phase" | "code" | "dropStored"> &
    Partial<Pick<CouponStepState, "notice" | "rejected">>,
): Persist {
  if ((state.phase === "applied" || state.phase === "beaten") && state.code) {
    return { kind: "write", code: state.code };
  }
  if (state.dropStored) return { kind: "clear" };
  if (
    state.phase === "error" &&
    state.notice === "needsNewsletter" &&
    state.rejected
  ) {
    return { kind: "write", code: state.rejected };
  }
  return null;
}
