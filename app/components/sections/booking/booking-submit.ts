"use client";

import { getAccessToken } from "@/lib/client-session";
import {
  confirmPublicBooking,
  savePublicDraft,
  setPublicDraftTime,
} from "@/actions/public-booking";
import { savePublicContact } from "@/actions/public-contact";
import { payBookingWithGiftCard } from "@/actions/gift-redeem";
import { saveBookingConsents } from "@/actions/whatsapp-consent";
import {
  bookingForSomeoneElse,
  marketingChoice,
  sendBookingConsents,
} from "./booking-consent";
import { bookingDetailsSchema, parseErrors } from "@/lib/schemas";
import { publicReasonOf } from "@/lib/coupons/step-outcome";
import type { PublicCouponReason } from "@/lib/coupons/types";
import { localDateStr } from "@/utils/format";
import type { DetailsState } from "@/types";
import type { BookableService } from "@/data/services-data";
import type { RedsysFormData } from "./steps/payment-overlay";
import type { GiftStepError } from "./use-gift-step";

/**
 * The three writes the public booking form makes, away from the markup.
 *
 * Each carries rules learned the hard way — a draft that must be reused rather
 * than duplicated, a contact link whose failure must be loud but must not cost
 * somebody their appointment, a price the server reads from the tier and
 * never from the form. They are here so those rules are readable without
 * scrolling past a form.
 *
 * Nothing here writes `bookings`. The draft, its day and hour, and the booking
 * itself are written by the server (`app/actions/public-booking.ts`), which
 * takes only what the visitor chose and decides the status, the price, the
 * payment and the account from her verified session. The browser's key can
 * no longer write the table (migration `20261124_bookings_close_browser_writes`).
 *
 * Nor does anything here reach the database with the browser's key at all.
 * The member check and the contact are a server action too
 * (`app/actions/public-contact.ts`), and so is turning a lead into a client
 * (the last step's own action does it): the functions they used,
 * `check_email_role`, `upsert_contact` and `promote_contact_to_client`, are
 * the service key's alone (migration
 * `20261124_revoke_public_definer_functions`).
 */

/** What the form knows by the time it can write anything. */
type Draft = {
  service: BookableService | null;
  tierId: string | null;
  tierLabel: string | null;
  tierPrice: number | null;
  tierPriceOnline: number | null;
  duration: string | null;
  staffId: string | null;
  date: Date | null;
  time: string | null;
  details: DetailsState;
};

/** The signed-in caller, with the address of her session as the browser knows it. */
type Viewer = { id: string; email?: string | null } | null;

export type DetailsStepResult =
  /** The address belongs to a member, who should sign in rather than book as a guest. */
  | { kind: "member" }
  | { kind: "saved"; contactId: string | null; bookingId: string | null };

/**
 * Saves who the booking is for, and starts or updates the draft.
 *
 * This step can run more than once — back and forward through the flow, or a
 * corrected typo — and each run used to create another draft. The one this
 * visit already started is reused.
 */
export async function saveDetailsStep({
  user,
  locale,
  draft,
  contactId,
  bookingId,
  asGuest = false,
}: {
  user: Viewer;
  locale: string;
  draft: Draft;
  contactId: string | null;
  bookingId: string | null;
  /**
   * The visitor has already been told the address belongs to a member and
   * chose to go on without signing in. She is not asked twice, and from here on
   * she is saved like any other guest: her contact, her draft, her consents.
   */
  asGuest?: boolean;
}): Promise<DetailsStepResult> {
  const { details, service } = draft;
  let resolvedContactId = contactId;

  // A signed-in client's own contact is written on the server, from her
  // verified session. The step has the server write the contact of a guest,
  // and of the person a signed-in caller is booking FOR when the form carries
  // another address than hers: that name and that phone are not the caller's,
  // and must not land on her contact.
  const forSomeoneElse =
    user !== null && bookingForSomeoneElse(user.email, details.email);

  if (!user || forSomeoneElse) {
    // One call, on the server: whether the address is a member's (somebody
    // who is signed in is not asked to sign in, nor is a member who already
    // chose to go on as a guest), and if not, her contact. The answer about
    // the address is "member" or not, never its role.
    const contact = await savePublicContact({
      email: details.email,
      firstName: details.firstName,
      lastName: details.lastName,
      phone: details.phone,
      language: locale === "es" ? "es" : "en",
      gender: details.gender || null,
      // One box, both channels, `null` when unticked (see booking-consent.ts).
      marketing: marketingChoice(details),
      checkMember: !user && !asGuest,
    }).catch(() => ({ kind: "failed" as const }));

    if (contact.kind === "member") return { kind: "member" };

    // Never swallow this. A failure here used to pass unnoticed and the draft
    // was written with no contact attached, which is how orphaned drafts — and
    // missing leads — accumulated. The booking still proceeds, because a
    // bookkeeping problem must not cost a customer their appointment, but it is
    // recorded loudly enough to be found (the reason only, never her details).
    if (contact.kind === "saved") {
      resolvedContactId = contact.contactId;
    } else {
      console.error(
        "[booking] the contact could not be saved; the draft will have no contact:",
        contact.kind,
      );
    }
  }

  // One call, on the server: it starts the draft or rewrites this visit's own,
  // and decides everything she did not choose. A failure costs her nothing
  // here: the last step writes the booking afresh when there is no draft.
  const saved = await savePublicDraft(getAccessToken(), {
    draftId: bookingId,
    contactId: resolvedContactId ?? null,
    serviceId: service?.id ?? "",
    tierId: draft.tierId,
    staffId: draft.staffId,
    firstName: details.firstName,
    lastName: details.lastName,
    email: details.email,
    phone: details.phone,
    notes: details.notes?.trim() || null,
  });
  if (!saved.ok) {
    console.error("[booking] the draft could not be saved:", saved.error);
  }
  const draftId = saved.ok ? saved.bookingId : bookingId;

  // What follows the contact: for a guest the notice consent, for a signed-in
  // client her contact, her choice on news and offers, and the notice consent.
  // All of it is ONE server action, which answers within three seconds
  // whatever the database does (`saveBookingConsents`).
  //
  // It goes LAST and is not awaited, on purpose. Next runs a page's server
  // actions one at a time, in the order they were called, so this one takes a
  // single turn of that queue, after the draft above, and can hold up what
  // comes after the step (the calendar's availability) for those three seconds
  // at most. The client moves on at once. The only cost of a lost write is a
  // WhatsApp notice that is not sent; nothing here may fail the booking.
  void sendBookingConsents({
    user,
    locale,
    details,
    effects: {
      getAccessToken,
      saveBookingConsents,
      log: (message, detail) => console.error(message, detail),
    },
  });

  return { kind: "saved", contactId: resolvedContactId, bookingId: draftId };
}

/** Records the chosen day and hour on the draft, if there is one yet. */
export async function saveDatetimeStep(
  bookingId: string | null,
  date: Date | null,
  time: string | null,
): Promise<void> {
  if (!bookingId || !date || !time) return;
  await setPublicDraftTime({
    draftId: bookingId,
    date: localDateStr(date),
    time,
  });
}

export type ConfirmResult =
  /**
   * Her details are not in order (the terms box unticked, most of all), so
   * nothing was written: back to the details step with these errors.
   */
  | {
      kind: "incomplete";
      errors: Partial<Record<keyof DetailsState, string>>;
    }
  /**
   * The booking was already confirmed somewhere else (another tab, an earlier
   * visit): no payment is opened on it from this form.
   */
  | { kind: "alreadyConfirmed" }
  /** Her gift card paid for it: confirmed, with nothing to charge. */
  | { kind: "giftPaid" }
  /**
   * The booking waits for its payment and the card was refused at the last
   * moment (somebody redeemed it meanwhile): nothing is charged, and she may
   * pay for the booking or try another card.
   */
  | { kind: "giftRefused"; reason: GiftStepError; bookingId: string }
  /** Hand over to Redsys with this form. */
  | { kind: "redsys"; formData: RedsysFormData }
  /**
   * The booking is paid already (a second tab, the back button after paying):
   * no new charge was opened, and she is shown it as paid.
   */
  | { kind: "alreadyPaid" }
  /**
   * The professional's hour was taken by another booking a moment ago (the
   * database refused it): nothing was charged, and she picks another hour.
   */
  | { kind: "slotTaken" }
  /**
   * The day and hour she chose are already past (a visit restored from days
   * ago, or a page left open): nothing was written; she picks another hour.
   */
  | { kind: "hourPassed" }
  /**
   * The booking could not be confirmed (the database did not answer, or the
   * server did not take what was sent): nothing is charged and she may try
   * again from the same step.
   */
  | { kind: "failed" }
  /**
   * Too many attempts from her address, or too many bookings of hers already
   * waiting for their payment: nothing is charged; she is asked to wait.
   */
  | { kind: "busy" }
  /** Payment could not be started; the booking stands and is chased later. */
  | { kind: "unpaid" }
  /**
   * The coupon she sent does not work for this booking (the server's PUBLIC
   * reason). Nothing was written: her draft is still a draft, no payment was
   * opened and nothing was charged. She stays on the step, is told why, and
   * the price is the normal one until she decides.
   *
   * It is NOT like the three below, which come after the booking was made.
   */
  | { kind: "couponRefused"; reason: PublicCouponReason }
  /**
   * The booking exists and waits for its payment, and the coupon died between
   * the last look and the bank (the checkout's `coupon_unavailable`): the
   * server has taken it off the booking, nothing was charged, and the form
   * shows the notice and the normal price. She presses the button again to pay
   * that price, which opens a new order.
   */
  | {
      kind: "couponUnavailable";
      reason: PublicCouponReason;
      bookingId: string;
    }
  /**
   * The booking waits for its payment but what it would cost is not what she
   * was shown (the coupon the server attached is not the one on the screen, or
   * the checkout says the booking changed under it): nothing was charged, the
   * form asks again for the price, and she decides.
   */
  | { kind: "priceChanged"; bookingId: string }
  /** The checkout was busy for a moment (a 503 `try_again`): nothing was charged; she may press again. */
  | { kind: "paymentTryAgain"; bookingId: string }
  /**
   * The checkout says the booking is not waiting for a payment (`not_open`).
   * What the form believed about it is out of date: it stops treating it as
   * hers to pay, so the next press asks the server what it is (and it says).
   */
  | { kind: "notOpen" };

/** An answer this build does not know fails closed: nothing was charged, she may try again. */
function unknownConfirmAnswer(answer: never): ConfirmResult {
  void answer;
  return { kind: "failed" };
}

/**
 * Turns the draft into a booking, opens its payment, and decides where the
 * visitor goes next.
 *
 * Navigation is the caller's: this returns what happened rather than pushing a
 * route, so the order of writes stays readable in one place.
 */
export async function confirmBooking({
  draft,
  contactId,
  bookingId,
  promotedHere = false,
  paymentDescription,
  coupon = null,
  giftCode = null,
  onBookingMade,
}: {
  draft: Draft;
  contactId: string | null;
  bookingId: string | null;
  /**
   * This visit has already turned `bookingId` from a draft into a booking (she
   * closed the payment page and is confirming again). It is hers and it is
   * pending, so it is not asked to be confirmed a second time.
   */
  promotedHere?: boolean;
  /** The service name as the card statement should read it. */
  paymentDescription: string;
  /**
   * The coupon the payment step shows, only when its answer is on screen:
   * `beaten` is the online discount being the lower price (the coupon is sent
   * all the same: the server judges it again and says whether it applied).
   * `chargeCents` is the total on the page, and the checkout is told to expect
   * exactly that (`expectedChargeCents`): if the price is not that by the time
   * the order is about to open, it answers `changed` and nothing is charged.
   * Null when she holds none, it failed or she removed it: the confirmation
   * then carries no coupon key at all, and neither does the checkout request
   * (an ordinary booking sends exactly what it always has).
   */
  coupon?: { code: string; beaten: boolean; chargeCents: number } | null;
  /** The gift card the step shows as applied: it pays, and the bank is never asked. */
  giftCode?: string | null;
  /**
   * Told the id of the booking the server just made of her draft (or wrote
   * afresh, when the draft was gone), BEFORE anything is opened on it. The
   * form keeps it: a booking written afresh has an id the form has never
   * seen, and every later step (changing the coupon, paying again) is about
   * THAT booking.
   */
  onBookingMade?: (bookingId: string) => void;
}): Promise<ConfirmResult> {
  const { service, tierId, details } = draft;
  if (!service || !tierId) return { kind: "unpaid" };

  // The last gate. The details step checks this before letting her through,
  // but the confirmation is where the booking and the payment happen, so it
  // does not take that on trust: the required box is the acceptance of the
  // Terms and the consent to the booking notices, and a form that reached this
  // point some other way (a restored visit, a step skipped) must not go on to
  // the payment without it.
  const errors = parseErrors(bookingDetailsSchema, details);
  if (Object.keys(errors).length > 0) return { kind: "incomplete", errors };

  const dateStr = draft.date ? localDateStr(draft.date) : null;
  const timeStr = draft.time ?? null;

  let resolvedBookingId = bookingId;
  if (!promotedHere || !resolvedBookingId) {
    // The server writes the booking: her draft promoted, or a booking afresh
    // when she has none. It takes what she chose and nothing else.
    const answer = await confirmPublicBooking(getAccessToken(), {
      draftId: resolvedBookingId,
      contactId,
      serviceId: service.id,
      tierId,
      staffId: draft.staffId,
      firstName: details.firstName,
      lastName: details.lastName,
      email: details.email,
      phone: details.phone,
      notes: details.notes?.trim() || null,
      date: dateStr ?? "",
      time: timeStr ?? "",
      // Only the CODE, and only when one is on screen: an ordinary booking
      // sends exactly the keys it always has. The price and the discount are
      // the server's.
      ...(coupon ? { couponCode: coupon.code } : {}),
    });
    switch (answer.kind) {
      case "promoted":
      case "created":
        resolvedBookingId = answer.bookingId;
        onBookingMade?.(answer.bookingId);
        // The booking exists now. If what it carries is not what the screen
        // showed (the online discount beat her coupon in the meantime, or the
        // other way round), the bank must not be asked for a number she has
        // not seen: she is shown the new price and presses again. The booking
        // waits for its payment all the same.
        if (coupon && answer.couponApplied !== !coupon.beaten) {
          return { kind: "priceChanged", bookingId: answer.bookingId };
        }
        break;
      // The coupon does not work. Nothing was written: her draft is a draft
      // and no payment may open. (The booking is NOT made, unlike the
      // checkout's `coupon_unavailable` below.)
      case "coupon_refused":
        return { kind: "couponRefused", reason: answer.reason };
      // It is a booking already, and this call is not the one that made it
      // so: confirmed in another tab, or on an earlier visit. Opening a
      // payment on it from here could charge for a day, an hour or a
      // treatment that is not the one it was confirmed with.
      case "not_draft":
        return { kind: "alreadyConfirmed" };
      // Somebody else's booking took the professional's hour a moment ago.
      // No payment is opened for an hour she cannot have.
      case "slot_taken":
        return { kind: "slotTaken" };
      // The day and hour are gone: nothing was written. Back to the calendar.
      case "past":
        return { kind: "hourPassed" };
      // Nothing was confirmed: the checkout opens only on a booking that is
      // waiting for its payment, so no payment is opened either.
      case "failed":
      case "invalid":
        return { kind: "failed" };
      case "rate_limited":
      case "too_many_pending":
        return { kind: "busy" };
      default:
        return unknownConfirmAnswer(answer);
    }
  }

  // Past here the booking exists and waits for its payment: every answer of
  // the checkout below leaves it so, and the form keeps its id.
  if (!resolvedBookingId) return { kind: "unpaid" };

  if (giftCode) {
    const paid = await payBookingWithGiftCard({
      bookingId: resolvedBookingId,
      code: giftCode,
    }).catch(() => ({ ok: false, error: "failed" }) as const);
    if (paid.ok) return { kind: "giftPaid" };
    if (paid.error === "not_open") return { kind: "notOpen" };
    return {
      kind: "giftRefused",
      reason: paid.error,
      bookingId: resolvedBookingId,
    };
  }

  const res = await fetch("/api/checkout/booking-session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // The session type and the price are the booking's own, read on the
    // server; the claim cookie of this browser goes with the request.
    credentials: "same-origin",
    body: JSON.stringify({
      bookingId: resolvedBookingId,
      email: details.email,
      name: `${details.firstName} ${details.lastName}`.trim(),
      description: paymentDescription,
      date: dateStr ?? undefined,
      time: timeStr ?? undefined,
      phone: details.phone || undefined,
      // The figure she was shown, only when a coupon is in play: the server
      // opens the order only if the charge it computes is exactly this.
      ...(coupon ? { expectedChargeCents: coupon.chargeCents } : {}),
    }),
  });

  // What the checkout refuses with a reason the form can act on. Nothing was
  // charged in any of them. The codes are the route's own words, written out:
  // this file must not import the route.
  if (res.status === 409 || res.status === 503) {
    const body = (await res.json().catch(() => null)) as {
      code?: unknown;
      error?: unknown;
      reason?: unknown;
    } | null;
    if (res.status === 409) {
      // Paid already: the checkout opened nothing, and the visitor is told it
      // is paid rather than sent to the "unpaid" page.
      if (body?.code === "already_paid") return { kind: "alreadyPaid" };
      // The coupon died between the last look and the bank.
      if (body?.code === "coupon_unavailable") {
        return {
          kind: "couponUnavailable",
          reason: publicReasonOf(body.reason),
          bookingId: resolvedBookingId,
        };
      }
      // The booking changed under the request: ask for the price again.
      if (body?.code === "changed") {
        return { kind: "priceChanged", bookingId: resolvedBookingId };
      }
      if (body?.code === "not_open") return { kind: "notOpen" };
    } else if (body?.error === "try_again") {
      return { kind: "paymentTryAgain", bookingId: resolvedBookingId };
    }
  }

  // The booking is already saved. If the payment session cannot be opened the
  // visitor is not sent back into the form; the unpaid booking is released by
  // the expiry cron if nobody completes it.
  if (!res.ok) return { kind: "unpaid" };

  // Nothing is sent to the client here (owner's decision, 2026-12-06): until
  // the money arrives the booking is only a hold on the hour. Her first email
  // is the paid confirmation (`booking_paid`, sent by the Redsys webhook, which
  // also tells the centre); a booking that is never paid is released by the
  // expiry cron, which writes to her once with a link to resume it
  // (`booking_payment_incomplete`).

  return { kind: "redsys", formData: (await res.json()) as RedsysFormData };
}
