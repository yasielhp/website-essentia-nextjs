import { describe, expect, test } from "bun:test";
import type { ContactBooking } from "@/types/contact";
import { consentsOf, nextBooking } from "./contact-view";

const none = {
  whatsapp_opted_in_at: null,
  whatsapp_marketing_opted_in_at: null,
  whatsapp_opted_out_at: null,
  newsletter_subscribed: null,
  newsletter_unsubscribed_at: null,
};
const DAY = "2026-12-01T10:00:00Z";

describe("her consents", () => {
  test("nothing given is off", () => {
    expect(consentsOf(none)).toEqual({
      appointments: "off",
      marketing: "off",
      stoppedAt: null,
    });
  });

  test("booking notices on, and news and offers on only with both channels", () => {
    expect(
      consentsOf({ ...none, whatsapp_opted_in_at: DAY }).appointments,
    ).toBe("on");
    expect(
      consentsOf({
        ...none,
        whatsapp_marketing_opted_in_at: DAY,
        newsletter_subscribed: true,
      }).marketing,
    ).toBe("on");
    expect(consentsOf({ ...none, newsletter_subscribed: true }).marketing).toBe(
      "email_only",
    );
    expect(
      consentsOf({ ...none, whatsapp_marketing_opted_in_at: DAY }).marketing,
    ).toBe("whatsapp_only");
  });

  test("her STOP blocks both uses and says when", () => {
    const stopped = consentsOf({
      ...none,
      whatsapp_opted_in_at: DAY,
      whatsapp_marketing_opted_in_at: DAY,
      newsletter_subscribed: true,
      whatsapp_opted_out_at: "2026-12-05T08:00:00Z",
    });
    expect(stopped).toEqual({
      appointments: "blocked",
      marketing: "opted_out",
      stoppedAt: "2026-12-05T08:00:00Z",
    });
  });
});

function booking(over: Partial<ContactBooking> = {}): ContactBooking {
  return {
    id: "b1",
    service_id: "manual-therapies",
    service_title: "Manual therapies",
    duration: "60",
    date: "2026-12-12",
    time: "10:00",
    location: null,
    location_address: null,
    status: "confirmed",
    payment_status: "paid",
    price_eur: 60,
    created_by_role: "client",
    created_at: DAY,
    ...over,
  };
}

describe("her next session", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");

  test("the earliest one that is still to come", () => {
    const next = nextBooking(
      [
        booking({ id: "late", date: "2026-12-20" }),
        booking({ id: "soon", date: "2026-12-11", time: "09:30" }),
        booking({ id: "past", date: "2026-12-01" }),
      ],
      now,
    );
    expect(next).toMatchObject({
      id: "soon",
      date: "2026-12-11",
      time: "09:30",
      serviceId: "manual-therapies",
    });
  });

  test("only bookings that stand: confirmed or paid", () => {
    for (const status of ["draft", "cancelled", "pending", "completed", null]) {
      expect(nextBooking([booking({ status })], now)).toBeNull();
    }
    expect(nextBooking([booking({ status: "paid" })], now)?.id).toBe("b1");
  });

  test("read on the Canary clock: a session at 10:00 on the 10th has not begun at 09:30 UTC in winter, and has at 10:30", () => {
    const today = booking({ date: "2026-12-10", time: "10:00" });
    expect(nextBooking([today], Date.parse("2026-12-10T09:30:00Z"))?.id).toBe(
      "b1",
    );
    expect(nextBooking([today], Date.parse("2026-12-10T10:30:00Z"))).toBeNull();
    // In summer the Canaries are an hour ahead of UTC: 10:00 there is 09:00 UTC.
    const summer = booking({ date: "2026-07-10", time: "10:00" });
    expect(
      nextBooking([summer], Date.parse("2026-07-10T09:30:00Z")),
    ).toBeNull();
    expect(nextBooking([summer], Date.parse("2026-07-10T08:30:00Z"))?.id).toBe(
      "b1",
    );
  });

  test("a booking with no hour counts from the start of its day; one with no day is nobody's", () => {
    expect(
      nextBooking([booking({ time: null, date: "2026-12-11" })], now)?.time,
    ).toBeNull();
    expect(nextBooking([booking({ date: null })], now)).toBeNull();
    expect(nextBooking([], now)).toBeNull();
  });
});
