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
 *    server has confirmed the code, dropped when it was removed or cannot work.
 *  - A coupon link (`urlCode`) is written to the browser's copy at once, so
 *    the step asks about it like a code typed.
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
  urlCode,
  onBookingNotOpen,
}: Options): CouponStep {
  const inputs = useMemo<CouponInputs>(
    () => ({ serviceId, tierId, email, bookingId }),
    [serviceId, tierId, email, bookingId],
  );
  const key = active ? inputsKey(inputs) : null;
  const [state, dispatch] = useReducer(couponReducer, INITIAL_COUPON_STATE);
  const view = couponView(state, key);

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

  // The step came on screen, left it, or what it is about changed.
  useEffect(() => {
    let stored: string | null = null;
    if (key) {
      stored = readAppliedCode() ?? linked.current;
      linked.current = null;
    }
    dispatch({ type: "SYNC", key, stored });
  }, [key]);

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

  // What the browser keeps follows what the server confirmed.
  useEffect(() => {
    const persist = persistOf({
      phase: state.phase,
      code: state.code,
      dropStored: state.dropStored,
    });
    if (persist?.kind === "write") writeAppliedCode(persist.code);
    else if (persist?.kind === "clear") clearAppliedCode();
  }, [state.phase, state.code, state.dropStored]);

  // Plain functions: the React Compiler memoizes them, and a hand-written
  // `useCallback` here only fights its inference.
  const apply = (text: string) =>
    dispatch({ type: "APPLY", text, bookingPending });
  const remove = () => dispatch({ type: "REMOVE", bookingPending });
  const dismiss = () => dispatch({ type: "DISMISS" });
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
  const recheck: CouponStep["recheck"] = ({ bookingId: madeId }) =>
    dispatch({
      type: "RECHECK",
      key: inputsKey({ ...inputs, bookingId: madeId ?? inputs.bookingId }),
    });

  return { view, apply, remove, dismiss, refuse, recheck };
}
