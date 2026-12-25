import { bookableServices, type BookableService } from "@/data/services-data";
import type { ResumeResult } from "@/lib/bookings/resume-link";
import { normalizeCouponCode } from "@/lib/coupons/rules";
import {
  CONFIRM_STEP_INDEX,
  DATETIME_STEP_INDEX,
  type ResumedFormState,
} from "./booking-state";

/**
 * What the form does with the server's answer to the link of the «payment not
 * completed» email (`resumeBooking`). Pure, so the decision is tested on its
 * own; `booking-content.tsx` carries it out.
 *
 *  - `invalid`: the link does not work (any reason; the server never says
 *    which). She is told so and gets the form as it would be without the link.
 *    So is a booking of a service the form does not offer (`services`: the
 *    form hands in the ones that can be booked from the website today): it is
 *    not brought back to the step that pays. The server refuses it as well
 *    (`resumeBookingCore` reads the service's switches itself).
 *  - `resume`: the form is rebuilt with the booking's values on the step that
 *    PAYS, as a NEW booking (the caller drops any draft id: the last step then
 *    writes a booking afresh). The coupon's code, when the booking carried one,
 *    is for the caller to keep where the payment step reads it, which judges it
 *    again. When the session's hour has already passed she lands on the
 *    calendar instead, with the day and the hour cleared and everything else
 *    kept; an hour that is merely taken by now is found out by the last step
 *    itself (`slot_taken`), which sends her to the calendar the usual way.
 */

export type ResumePlan =
  | { kind: "invalid" }
  | {
      kind: "resume";
      state: ResumedFormState;
      couponCode: string | null;
      landing: "confirm" | "datetime";
    };

const INVALID: ResumePlan = { kind: "invalid" };

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";
const textOrNull = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** `YYYY-MM-DD` as the form holds a day: midnight of that day, local. */
function localDay(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const day = new Date(y, m - 1, d);
  return day.getFullYear() === y &&
    day.getMonth() === m - 1 &&
    day.getDate() === d
    ? day
    : null;
}

export function resumePlan(
  answer: ResumeResult | null | undefined,
  services: readonly BookableService[] = bookableServices,
): ResumePlan {
  if (!answer || answer.ok !== true) return INVALID;
  const b = answer.booking as Partial<
    Extract<ResumeResult, { ok: true }>["booking"]
  > | null;
  if (!b || typeof b !== "object") return INVALID;

  const service = services.find((s) => s.id === b.serviceId) ?? null;
  const tierId = textOrNull(b.tierId);
  const day = localDay(text(b.date));
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(text(b.time))
    ? text(b.time)
    : null;
  if (!service || !tierId || !day || !time) return INVALID;

  const hourPassed = b.hourPassed === true;
  return {
    kind: "resume",
    landing: hourPassed ? "datetime" : "confirm",
    couponCode: normalizeCouponCode(b.couponCode),
    state: {
      step: hourPassed ? DATETIME_STEP_INDEX : CONFIRM_STEP_INDEX,
      selectedService: service,
      selectedTierId: tierId,
      selectedTierLabel: textOrNull(b.tierLabel),
      selectedTierPrice: numberOrNull(b.price),
      selectedTierPriceOnline: numberOrNull(b.priceOnline),
      selectedDuration: textOrNull(b.duration),
      // Present even when empty, so it replaces whatever the form held.
      selectedShownDuration: textOrNull(b.shownDuration) ?? undefined,
      staffId: textOrNull(b.staffId),
      staffName: textOrNull(b.staffName),
      selectedDate: hourPassed ? null : day,
      selectedTime: hourPassed ? null : time,
      details: {
        firstName: text(b.firstName),
        lastName: text(b.lastName),
        email: text(b.email),
        phone: text(b.phone),
        gender: "",
        notes: text(b.notes),
        // THE ONE EXCEPTION to "the required box is never restored ticked"
        // (`readStorage`, `resumeStep`). That rule is there because the next
        // person at a device may be somebody else. Here she ticked it for this
        // very booking, on the step it belongs to, and the link that brings
        // the booking back was sent to HER address, by the server, after her
        // booking was released: the acceptance and the consent to the notices
        // are hers already. The last step still checks the box as it always
        // does (`confirmBooking`), and a reload goes back to the old rule.
        consent: true,
        // News and offers are a yes she gives each time; never assumed.
        newsletter: false,
      },
    },
  };
}
