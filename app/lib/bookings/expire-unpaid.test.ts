import { describe, expect, it } from "bun:test";
import {
  UNPAID_EXPIRY_MS,
  isExpiredUnpaid,
  type ExpirableBooking,
} from "./expire-unpaid";

const now = new Date("2026-12-01T12:00:00Z");
const minutesAgo = (m: number) =>
  new Date(now.getTime() - m * 60 * 1000).toISOString();

const base: ExpirableBooking = {
  status: "pending",
  payment_status: "pending",
  payment_mode: "deposit",
  created_by_role: "anonymous",
  created_at: minutesAgo(31),
};

describe("isExpiredUnpaid", () => {
  it("expires an unpaid web booking older than the window", () => {
    expect(isExpiredUnpaid(base, now)).toBe(true);
    expect(isExpiredUnpaid({ ...base, created_by_role: "client" }, now)).toBe(
      true,
    );
  });

  it("keeps a booking still inside the window", () => {
    expect(isExpiredUnpaid({ ...base, created_at: minutesAgo(10) }, now)).toBe(
      false,
    );
    expect(UNPAID_EXPIRY_MS).toBe(30 * 60 * 1000);
  });

  it("never expires one that took money, or one already settled", () => {
    expect(
      isExpiredUnpaid({ ...base, payment_status: "deposit_paid" }, now),
    ).toBe(false);
    expect(isExpiredUnpaid({ ...base, payment_status: "paid" }, now)).toBe(
      false,
    );
    expect(isExpiredUnpaid({ ...base, status: "confirmed" }, now)).toBe(false);
    expect(isExpiredUnpaid({ ...base, status: "draft" }, now)).toBe(false);
  });

  it("never touches bookings made from the dashboard", () => {
    for (const role of ["admin", "staff", "partner", null]) {
      expect(isExpiredUnpaid({ ...base, created_by_role: role }, now)).toBe(
        false,
      );
    }
  });

  it("leaves bookings from before deposits alone", () => {
    expect(isExpiredUnpaid({ ...base, payment_mode: null }, now)).toBe(false);
    expect(isExpiredUnpaid({ ...base, payment_mode: "none" }, now)).toBe(false);
  });

  it("ignores a missing or unreadable creation time", () => {
    expect(isExpiredUnpaid({ ...base, created_at: null }, now)).toBe(false);
    expect(isExpiredUnpaid({ ...base, created_at: "nope" }, now)).toBe(false);
  });

  it("a declined card leaves the booking unpaid, so it expires like one never paid", () => {
    expect(isExpiredUnpaid({ ...base, payment_status: "failed" }, now)).toBe(
      true,
    );
  });

  it("money in, even a deposit, keeps the slot", () => {
    expect(
      isExpiredUnpaid({ ...base, payment_status: "deposit_paid" }, now),
    ).toBe(false);
  });
});

describe("isExpiredUnpaid, counted from the last time the payment was opened", () => {
  it("a booking started 40 minutes ago whose payment opened 10 minutes ago is not released", () => {
    expect(
      isExpiredUnpaid(
        { ...base, created_at: minutesAgo(40) },
        now,
        minutesAgo(10),
      ),
    ).toBe(false);
  });

  it("released 30 minutes after the last checkout", () => {
    expect(
      isExpiredUnpaid(
        { ...base, created_at: minutesAgo(90) },
        now,
        minutesAgo(31),
      ),
    ).toBe(true);
  });

  it("with no checkout, or an unreadable one, the booking's own age decides", () => {
    expect(isExpiredUnpaid(base, now, null)).toBe(true);
    expect(isExpiredUnpaid(base, now, "not a date")).toBe(true);
  });

  it("counts from the moment the last step made it a booking, when that is later than the draft it was made of", () => {
    // A draft started 40 minutes ago, made a booking 5 minutes ago: no order
    // was ever opened (a coupon died on the way to the bank, say).
    const old = { ...base, created_at: minutesAgo(40) };
    expect(isExpiredUnpaid(old, now, null, minutesAgo(5))).toBe(false);
    // Made a booking 35 minutes ago: the window has run out.
    expect(isExpiredUnpaid(old, now, null, minutesAgo(35))).toBe(true);
  });

  it("counts from the latest of its creation, its last payment opened and its promotion", () => {
    const old = { ...base, created_at: minutesAgo(90) };
    // The promotion is the latest.
    expect(isExpiredUnpaid(old, now, minutesAgo(60), minutesAgo(5))).toBe(
      false,
    );
    // The payment opened is the latest.
    expect(isExpiredUnpaid(old, now, minutesAgo(5), minutesAgo(60))).toBe(
      false,
    );
    // Neither is later than the window.
    expect(isExpiredUnpaid(old, now, minutesAgo(60), minutesAgo(45))).toBe(
      true,
    );
  });

  it("ignores a promotion time that cannot be read, and without one it is as before", () => {
    const old = { ...base, created_at: minutesAgo(40) };
    expect(isExpiredUnpaid(old, now, null, "not a date")).toBe(true);
    expect(isExpiredUnpaid(old, now, null, null)).toBe(true);
    expect(isExpiredUnpaid(old, now)).toBe(true);
  });

  it("a promotion cannot make a booking that is no longer waiting for its payment expire", () => {
    expect(
      isExpiredUnpaid(
        { ...base, status: "confirmed", created_at: minutesAgo(90) },
        now,
        null,
        minutesAgo(60),
      ),
    ).toBe(false);
  });
});
