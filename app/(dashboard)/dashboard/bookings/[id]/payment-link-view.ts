import type { getPaymentLinkState } from "@/actions/payment-link";

/**
 * What the booking page says about the payment link of a booking the team made
 * «pendiente de pago» (point 2.5 of the corrections).
 *
 * `getPaymentLinkState` answers `heldUntil` for ANY booking that ever had a
 * link, whatever became of it: a booking that was paid through the link, or
 * cancelled, still has the entry. «La hora está reservada hasta…» would be
 * false there, so the decision is taken here with the booking's status: only a
 * booking still `pending` shows anything, and a booking with no link and no
 * way to make one shows nothing. Pure, with the clock handed in.
 */

export type PayLinkStateRead = Extract<
  Awaited<ReturnType<typeof getPaymentLinkState>>,
  { ok: true }
>;

export type PayLinkCardView =
  | { show: false }
  | {
      show: true;
      /**
       * `none`: no link has been made. `held`: the latest link still works and
       * so the hour is held. `expired`: the latest link's deadline has passed
       * and the booking still waits (the cron may release it at any moment).
       */
      hold: "none" | "held" | "expired";
      /** UTC instant of the deadline, when there is one. */
      heldUntil: string | null;
      /** A link can be made now. */
      canIssue: boolean;
      /** Why not, when it cannot. */
      problem: PayLinkStateRead["problem"];
    };

export function payLinkCardView({
  status,
  state,
  now,
}: {
  /** The booking's status; null while it is not known. */
  status: string | null;
  /** The state read; null when it failed or has not come yet. */
  state: PayLinkStateRead | null;
  now: Date;
}): PayLinkCardView {
  if (!state || status !== "pending") return { show: false };

  const parsed = state.heldUntil ? Date.parse(state.heldUntil) : NaN;
  const heldUntil = Number.isNaN(parsed) ? null : state.heldUntil;
  if (!state.canIssue && heldUntil === null) return { show: false };

  const hold =
    heldUntil === null ? "none" : parsed > now.getTime() ? "held" : "expired";
  return {
    show: true,
    hold,
    heldUntil,
    canIssue: state.canIssue,
    problem: state.problem,
  };
}
