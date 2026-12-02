"use client";

import { useEffect, useMemo, useReducer, useRef } from "react";
import { setBookingCoupon } from "@/actions/booking-coupon";
import { previewCoupon } from "@/actions/coupon-preview";
import {
  clearAppliedCode,
  readAppliedCode,
  writeAppliedCode,
} from "@/lib/coupons/applied-code";
import { launchDue } from "@/lib/coupons/step-run";
import {
  INITIAL_COUPON_STATE,
  couponReducer,
  couponView,
  inputsKey,
  persistOf,
  userEvent,
  type CouponInputs,
  type CouponView,
} from "@/lib/coupons/step-state";
import type { PublicCouponReason } from "@/lib/coupons/types";

/**
 * The coupon of the payment step, wired to the form: the reducer
 * (`app/lib/coupons/step-state.ts`) decides everything, and this only carries
 * out what it asks. It lives in the form, not in the step, because the button
 * to the bank and the last step both need it and the step is gone from the page
 * when she goes back.
 *
 *  - It asks only while the step is on screen (`active`) and there is
 *    something to ask about, and asks again when the treatment, the address or
 *    the booking changes.
 *  - Each question is started once (`launched`), under the number the reducer
 *    gave it; the answer comes back with that number, and an old one is
 *    discarded there. Nothing here is cancelled: a cancelled question would
 *    leave the reducer waiting for an answer that never comes.
 *  - What the browser keeps follows the state (`persistOf`): written once the
 *    server has confirmed the code, dropped when it was removed or cannot work,
 *    and written too when all she lacks is the newsletter (`needsNewsletter`).
 *  - A coupon link (`urlCode`) is written to the browser's copy at once, so
 *    the step asks about it like a code typed.
 *
 * A visitor who comes back through the bank's cancel URL
 * (`?payment=cancel&bookingId=`) has that booking released at once by the
 * booking form (`releaseAbandonedBooking`), its use with it, so starting again
 * does not run into her own use. KNOWN, AND A PRODUCT DECISION (not fixed
 * here): one who leaves the bank some other way (closes the tab) and starts a
 * NEW booking within ~30 minutes is refused a one-use-per-client coupon
 * (`client_limit`, which the public hears as `not_for_booking`: «No está
 * disponible para esta reserva») because her pending booking still holds the
 * use. The form does not resume the pending booking nor supersede it.
 */

type Options = {
  /** The payment step is on screen. */
  active: boolean;
  serviceId: string;
  tierId: string;
  email: string;
  /** The booking this browser is paying (draft or pending), when it has one. */
  bookingId: string | null;
  /** The booking already waits for its payment: changing the coupon changes the booking. */
  bookingPending: boolean;
  /**
   * The confirmation is in flight. The coupon cannot be changed while it is
   * (the controls are off, and what is asked of the hook is ignored), and the
   * step does not re-ask about what the confirmation itself is changing: the
   * answer of the confirmation says what the booking carries, and the hook is
   * told it (`refuse`, `recheck`). Otherwise a code typed in that time could be
   * the one that a "price changed" answer then acts on, a code the booking
   * never got.
   */
  frozen: boolean;
  /** The code of `?cupon=`, when the page was opened from a coupon link. */
  urlCode: string | null;
  /** A change to the booking was refused because it is no longer hers to change. */
  onBookingNotOpen: () => void;
};

export type CouponStep = {
  view: CouponView;
  apply: (text: string) => void;
  remove: () => void;
  dismiss: () => void;
  /** The last step or the checkout said the coupon does not work. */
  refuse: (
    reason: PublicCouponReason,
    options: { nothingCharged: boolean; bookingId: string | null },
  ) => void;
  /** The price may have changed under her: ask again. */
  recheck: (options: { bookingId: string | null }) => void;
};

export function useCouponStep({
  active,
  serviceId,
  tierId,
  email,
  bookingId,
  bookingPending,
  frozen,
  urlCode,
  onBookingNotOpen,
}: Options): CouponStep {
  const inputs = useMemo<CouponInputs>(
    () => ({ serviceId, tierId, email, bookingId }),
    [serviceId, tierId, email, bookingId],
  );
  const key = active ? inputsKey(inputs) : null;
  const [state, dispatch] = useReducer(couponReducer, INITIAL_COUPON_STATE);
  const view = couponView(state, key, frozen);

  // A coupon link keeps its code for the step to find. The browser's copy is
  // the way it travels, but a browser that will not keep one (a private
  // window) must not lose a link: `linked` is the same code in memory, taken
  // by the first question the step asks and not offered again, so a coupon
  // she removes does not come back when she returns to the step.
  const linked = useRef<string | null>(null);
  useEffect(() => {
    if (!urlCode) return;
    linked.current = urlCode;
    writeAppliedCode(urlCode);
  }, [urlCode]);

  // The step came on screen, left it, or what it is about changed. Not while
  // the confirmation is in flight (see `frozen`): it is picked up the moment
  // that ends, and is no change at all if the confirmation's own answer
  // already moved the step to these inputs.
  useEffect(() => {
    if (frozen) return;
    let stored: string | null = null;
    if (key) {
      stored = readAppliedCode() ?? linked.current;
      linked.current = null;
    }
    dispatch({ type: "SYNC", key, stored, bookingPending });
  }, [key, frozen, bookingPending]);

  const notOpen = useRef(onBookingNotOpen);
  useEffect(() => {
    notOpen.current = onBookingNotOpen;
  }, [onBookingNotOpen]);

  // Ask what the reducer decided to ask, once per question.
  const launched = useRef(-1);
  useEffect(() => {
    launchDue({
      state,
      inputs,
      deps: { previewCoupon, setBookingCoupon },
      launched,
      dispatch,
      onNotOpen: () => notOpen.current(),
    });
  }, [state, inputs]);

  // What the browser keeps follows what the server confirmed (and a code
  // refused only for the newsletter is kept for her way back from her details).
  useEffect(() => {
    const persist = persistOf({
      phase: state.phase,
      code: state.code,
      dropStored: state.dropStored,
      notice: state.notice,
      rejected: state.rejected,
    });
    if (persist?.kind === "write") writeAppliedCode(persist.code);
    else if (persist?.kind === "clear") clearAppliedCode();
  }, [state.phase, state.code, state.dropStored, state.notice, state.rejected]);

  // Plain functions: the React Compiler memoizes them, and a hand-written
  // `useCallback` here only fights its inference.
  // What she does goes through `userEvent`: nothing is taken while the
  // confirmation is in flight.
  const send = (event: Parameters<typeof userEvent>[1]) => {
    const taken = userEvent(frozen, event);
    if (taken) dispatch(taken);
  };
  const apply = (text: string) => send({ type: "APPLY", text, bookingPending });
  const remove = () => send({ type: "REMOVE", bookingPending });
  const dismiss = () => send({ type: "DISMISS" });
  // What the confirmation says is not a user action: it is let through
  // whatever `frozen` says (it is what ends the freeze).
  const refuse: CouponStep["refuse"] = (
    reason,
    { nothingCharged, bookingId: madeId },
  ) =>
    dispatch({
      type: "REFUSED",
      reason,
      nothingCharged,
      key: inputsKey({ ...inputs, bookingId: madeId ?? inputs.bookingId }),
    });
  // Only ever after a booking was made, so it is a booking that waits for its
  // payment: the code is put on it again before the figures are shown.
  const recheck: CouponStep["recheck"] = ({ bookingId: madeId }) =>
    dispatch({
      type: "RECHECK",
      key: inputsKey({ ...inputs, bookingId: madeId ?? inputs.bookingId }),
      bookingPending: true,
    });

  return { view, apply, remove, dismiss, refuse, recheck };
}
