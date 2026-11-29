/**
 * Once the booking is MADE (the last step turned her draft into a booking that
 * waits for its payment, and the form stayed on the step after an answer that
 * opened no payment: a coupon that died on the way to the bank, a price that
 * changed, a busy checkout), the earlier steps are no longer hers to change.
 *
 * The next press of the button skips the last step (`promotedHere`: the booking
 * is hers and already pending, so the server is not asked to confirm it again)
 * and goes straight to the checkout, which charges the booking AS IT IS. If Back
 * were open, she could pick another treatment or another hour on the screens
 * before, see another summary, press the button and pay for the ORIGINAL
 * booking. So Back is closed, and what is offered is what she may really do:
 * start a new booking (`startAgainPlan`), which lets go of this one first.
 *
 * Pure, so the decision is held by tests and not by a comment in the form.
 */

/** What the form believes about its booking (see `BookingLocalState.settled`). */
export type Settled = "promoted" | "alreadyConfirmed" | null;

/**
 * Whether the steps before the last are closed. Only for a booking that waits
 * for its payment: one confirmed somewhere else (`alreadyConfirmed`) opens no
 * payment from here at all, so there is nothing to pay for the wrong booking.
 */
export function stepsLocked(settled: Settled): boolean {
  return settled === "promoted";
}

/**
 * What "start again" does: which booking is let go of before the form is
 * emptied, if any. Only one this visit holds and made (`promoted`): the server
 * acts on it only if it is still waiting for its payment with no money, and
 * does nothing otherwise, but a booking the form does not believe is its own
 * is not even asked about.
 */
export function startAgainPlan({
  settled,
  bookingId,
}: {
  settled: Settled;
  bookingId: string | null;
}): { releaseBookingId: string | null } {
  return {
    releaseBookingId: stepsLocked(settled) && bookingId ? bookingId : null,
  };
}
