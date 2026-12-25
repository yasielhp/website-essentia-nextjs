import { describe, expect, test } from "bun:test";
import { accountLockedEmail } from "./account-locked";
import { accountUnlockedEmail } from "./account-unlocked";
import { bookingCancelledEmail } from "./booking-cancelled";
import { bookingConfirmationEmail } from "./booking-confirmation";
import { bookingConfirmedEmail } from "./booking-confirmed";
import { bookingReminderEmail } from "./booking-reminder";
import { bookingRescheduledEmail } from "./booking-rescheduled";
import { staffNewBookingEmail } from "./staff-new-booking";

/** A name is whatever a visitor typed: it is text in every email, never HTML. */
const NAME = '<a href="//evil.test">Pay</a>';

const all = {
  name: NAME,
  clientName: NAME,
  clientEmail: NAME,
  clientPhone: NAME,
  service: "Massage",
  serviceName: "Massage",
  date: "1 Jan",
  time: "10:00",
  duration: "60 min",
  attempts: 5,
  minutes: 30,
  unlockUrl: "https://example.test/unlock",
  bookingId: "b-1",
  dashboardUrl: "https://example.test",
};

const templates = {
  accountLockedEmail,
  accountUnlockedEmail,
  bookingCancelledEmail,
  bookingConfirmationEmail,
  bookingConfirmedEmail,
  bookingReminderEmail,
  bookingRescheduledEmail,
  staffNewBookingEmail,
} as Record<string, unknown> as Record<
  string,
  (values: Record<string, unknown>) => string
>;

describe("a typed name is text", () => {
  for (const [label, render] of Object.entries(templates)) {
    for (const locale of ["es", "en"]) {
      test(`${label} (${locale})`, () => {
        const html = render({ ...all, locale });
        expect(html).not.toContain(NAME);
        expect(html).toContain("&lt;a href=");
      });
    }
  }
});
