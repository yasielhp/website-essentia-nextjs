import { describe, expect, test } from "bun:test";
import type { ContactBooking } from "@/types/contact";
import {
  payableBookings,
  payableOf,
  stillAhead,
  type PayableBooking,
} from "./payable-bookings";
import type { ContactPanelLoad } from "./use-contact-panel";

const NOW = Date.parse("2026-12-10T12:00:00Z");

function booking(over: Partial<ContactBooking> = {}): ContactBooking {
  return {
    id: "b1",
    service_id: "manual-therapies",
    service_title: "Manual Therapies",
    duration: "60",
    date: "2026-12-12",
    time: "10:00",
    location: "centro",
    location_address: null,
    status: "pending",
    payment_status: "pending",
    price_eur: 60,
    amount_paid_eur: 0,
    created_by_role: "admin",
    created_at: "2026-12-09T10:00:00Z",
    ...over,
  };
}

const ids = (list: readonly PayableBooking[]) => list.map((b) => b.id);

describe("which bookings can be given a payment link", () => {
  test("a pending booking made at the desk, unpaid, with a session still to come", () => {
    expect(payableBookings([booking()], NOW)).toEqual([
      {
        id: "b1",
        serviceId: "manual-therapies",
        serviceTitle: "Manual Therapies",
        date: "2026-12-12",
        time: "10:00",
        startsAt: Date.parse("2026-12-12T10:00:00Z"),
      },
    ]);
  });

  test("the payment may be pending or failed, nothing else", () => {
    for (const payment_status of ["pending", "failed"]) {
      expect(payableBookings([booking({ payment_status })], NOW)).toHaveLength(
        1,
      );
    }
    for (const payment_status of [
      "paid",
      "deposit_paid",
      "refunded",
      "partial",
      null,
    ]) {
      expect(payableBookings([booking({ payment_status })], NOW)).toEqual([]);
    }
  });

  test("only a pending booking: a confirmed, paid, draft or cancelled one has nothing to pay", () => {
    for (const status of [
      "confirmed",
      "paid",
      "draft",
      "cancelled",
      "completed",
      null,
    ]) {
      expect(payableBookings([booking({ status })], NOW)).toEqual([]);
    }
  });

  test("only the team's bookings: admin, staff and partner, never the web form's or nobody's", () => {
    for (const created_by_role of ["admin", "staff", "partner"]) {
      expect(payableBookings([booking({ created_by_role })], NOW)).toHaveLength(
        1,
      );
    }
    for (const created_by_role of ["client", "anonymous", "", null]) {
      expect(payableBookings([booking({ created_by_role })], NOW)).toEqual([]);
    }
  });

  test("a session that has begun, or whose day is past, is not offered; read on the Canary clock in winter and summer", () => {
    const today = booking({ date: "2026-12-10", time: "10:00" });
    expect(
      payableBookings([today], Date.parse("2026-12-10T09:30:00Z")),
    ).toHaveLength(1);
    expect(
      payableBookings([today], Date.parse("2026-12-10T10:00:00Z")),
    ).toEqual([]);
    expect(
      payableBookings([today], Date.parse("2026-12-10T10:30:00Z")),
    ).toEqual([]);
    // In summer the Canaries are an hour ahead of UTC: 10:00 there is 09:00 UTC.
    const summer = booking({ date: "2026-07-10", time: "10:00" });
    expect(
      payableBookings([summer], Date.parse("2026-07-10T09:30:00Z")),
    ).toEqual([]);
    expect(
      payableBookings([summer], Date.parse("2026-07-10T08:30:00Z")),
    ).toHaveLength(1);
    expect(payableBookings([booking({ date: "2026-12-01" })], NOW)).toEqual([]);
  });

  test("a booking with no day or no hour is left out (the text says «a las …»)", () => {
    expect(payableBookings([booking({ date: null })], NOW)).toEqual([]);
    expect(payableBookings([booking({ time: null })], NOW)).toEqual([]);
    expect(payableBookings([booking({ time: "" })], NOW)).toEqual([]);
    expect(payableBookings([booking({ time: "tarde" })], NOW)).toEqual([]);
  });

  test("the hour is kept as HH:MM whatever the database sends", () => {
    expect(payableBookings([booking({ time: "10:00:00" })], NOW)[0]?.time).toBe(
      "10:00",
    );
  });

  test("the nearest session first, and the same session in a fixed order", () => {
    const list = payableBookings(
      [
        booking({ id: "late", date: "2026-12-20" }),
        booking({ id: "b", date: "2026-12-11", time: "09:30" }),
        booking({ id: "a", date: "2026-12-11", time: "09:30" }),
        booking({ id: "soon", date: "2026-12-11", time: "08:00" }),
      ],
      NOW,
    );
    expect(ids(list)).toEqual(["soon", "a", "b", "late"]);
  });

  test("nothing at all is an empty list", () => {
    expect(payableBookings([], NOW)).toEqual([]);
  });
});

describe("what the thread offers from the contact panel's read", () => {
  const panel = (payable: PayableBooking[]): ContactPanelLoad => ({
    status: "ready",
    panel: {
      id: "c1",
      name: "Ana Pérez",
      email: null,
      phone: null,
      language: "es",
      gender: null,
      birthdate: null,
      consents: { appointments: "on", marketing: "off", stoppedAt: null },
      next: null,
      payable,
    },
  });
  const [one] = payableBookings([booking()], NOW);

  test("a ready read hands its bookings on", () => {
    expect(ids(payableOf(panel([one!]), NOW))).toEqual(["b1"]);
  });

  test("with no linked contact (idle), while it loads or when it failed, there is nothing", () => {
    expect(payableOf({ status: "idle" }, NOW)).toEqual([]);
    expect(payableOf({ status: "loading" }, NOW)).toEqual([]);
    expect(payableOf({ status: "failed" }, NOW)).toEqual([]);
  });

  test("a ready read with no booking that waits has nothing to offer", () => {
    expect(payableOf(panel([]), NOW)).toEqual([]);
  });

  test("a list read hours ago drops what has begun since", () => {
    expect(stillAhead([one!], one!.startsAt - 1)).toHaveLength(1);
    expect(stillAhead([one!], one!.startsAt)).toEqual([]);
    expect(payableOf(panel([one!]), one!.startsAt + 60_000)).toEqual([]);
  });
});
