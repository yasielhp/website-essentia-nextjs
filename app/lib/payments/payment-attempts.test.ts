import { describe, expect, test } from "bun:test";
import {
  ANSWER_WAIT_MS,
  checkoutFigures,
  paymentAttempts,
  type PaymentEventLike,
} from "./payment-attempts";
import { formatPrice } from "@/utils/format";

let seq = 0;
function entry(
  event: string,
  createdAt: string,
  extra: Partial<PaymentEventLike> = {},
): PaymentEventLike {
  seq += 1;
  return {
    id: `e${seq}`,
    channel: "payment",
    event,
    providerId: null,
    error: null,
    summary: `${event} line`,
    createdAt,
    ...extra,
  };
}

const LATER = Date.parse("2026-12-15T12:00:00Z");

describe("the payment attempts of a booking", () => {
  test("the booking of 2026-12-15: opened, then Redsys said the client cancelled", () => {
    const events = [
      entry("created", "2026-12-15T09:12:02Z", { channel: "system" }),
      entry("checkout", "2026-12-15T09:12:04Z", {
        providerId: "797325924185",
        summary:
          "Pago iniciado · 90,00 € · pedido 797325924185 · cupón BIENVENIDA10 −10,00 €",
      }),
      entry("failed", "2026-12-15T09:12:37Z", {
        providerId: "797325924185",
        error: "Ds_Response 9915",
      }),
      entry("cancelled", "2026-12-15T09:45:40Z", { channel: "system" }),
    ];
    expect(paymentAttempts(events, { now: LATER, bookingOpen: false })).toEqual(
      [
        {
          orderId: "797325924185",
          openedAt: "2026-12-15T09:12:04Z",
          openedSummary:
            "Pago iniciado · 90,00 € · pedido 797325924185 · cupón BIENVENIDA10 −10,00 €",
          outcome: "refused",
          answeredAt: "2026-12-15T09:12:37Z",
          code: "9915",
          reason: "user_cancelled",
        },
      ],
    );
  });

  test("one attempt per order, newest first, each with its own answer", () => {
    const events = [
      entry("checkout", "2026-12-14T10:00:00Z", { providerId: "A1" }),
      entry("failed", "2026-12-14T10:01:00Z", {
        providerId: "A1",
        error: "Ds_Response 0116",
      }),
      entry("checkout", "2026-12-14T10:05:00Z", { providerId: "B2" }),
      entry("paid", "2026-12-14T10:06:00Z", { providerId: "B2" }),
    ];
    const attempts = paymentAttempts(events, {
      now: LATER,
      bookingOpen: false,
    });
    expect(attempts.map((a) => [a.orderId, a.outcome, a.reason])).toEqual([
      ["B2", "paid", null],
      ["A1", "refused", "insufficient_funds"],
    ]);
  });

  test("money that arrived outranks a refusal on the same order", () => {
    const events = [
      entry("checkout", "2026-12-14T10:00:00Z", { providerId: "A1" }),
      entry("failed", "2026-12-14T10:01:00Z", {
        providerId: "A1",
        error: "Ds_Response 0184",
      }),
      entry("paid", "2026-12-14T10:02:00Z", { providerId: "A1" }),
    ];
    const [only] = paymentAttempts(events, { now: LATER, bookingOpen: false });
    expect(only.outcome).toBe("paid");
    expect(only.reason).toBeNull();
  });

  test("a second charge is a duplicate", () => {
    const events = [
      entry("checkout", "2026-12-14T10:00:00Z", { providerId: "A1" }),
      entry("paid", "2026-12-14T10:01:00Z", { providerId: "A1" }),
      entry("checkout", "2026-12-14T10:03:00Z", { providerId: "B2" }),
      entry("duplicate", "2026-12-14T10:04:00Z", { providerId: "B2" }),
    ];
    const attempts = paymentAttempts(events, {
      now: LATER,
      bookingOpen: false,
    });
    expect(attempts.map((a) => a.outcome)).toEqual(["duplicate", "paid"]);
  });

  test("no answer: still at the bank while the booking waits, else left there", () => {
    const opened = "2026-12-15T11:50:00Z";
    const events = [entry("checkout", opened, { providerId: "A1" })];
    const soon = Date.parse(opened) + ANSWER_WAIT_MS - 1;
    const late = Date.parse(opened) + ANSWER_WAIT_MS;
    expect(
      paymentAttempts(events, { now: soon, bookingOpen: true })[0].outcome,
    ).toBe("waiting");
    expect(
      paymentAttempts(events, { now: late, bookingOpen: true })[0].outcome,
    ).toBe("no_answer");
    // A booking released or paid meanwhile is waiting for nothing.
    expect(
      paymentAttempts(events, { now: soon, bookingOpen: false })[0].outcome,
    ).toBe("no_answer");
  });

  test("an answer with no checkout line is still an attempt", () => {
    const events = [
      entry("failed", "2026-12-14T10:01:00Z", {
        providerId: "OLD1",
        error: "Ds_Response 0190",
      }),
    ];
    const [only] = paymentAttempts(events, { now: LATER, bookingOpen: false });
    expect(only).toMatchObject({
      orderId: "OLD1",
      openedAt: null,
      outcome: "refused",
      reason: "issuer_declined",
    });
  });

  test("a refusal with no code is unknown, with no code", () => {
    const events = [
      entry("checkout", "2026-12-14T10:00:00Z", { providerId: "A1" }),
      entry("failed", "2026-12-14T10:01:00Z", { providerId: "A1" }),
    ];
    const [only] = paymentAttempts(events, { now: LATER, bookingOpen: false });
    expect(only).toMatchObject({
      outcome: "refused",
      code: null,
      reason: "unknown",
    });
  });

  test("what is not an online attempt is left out", () => {
    const events = [
      // A payment taken at the desk: no order number.
      entry("paid", "2026-12-14T10:00:00Z"),
      // Refund bookkeeping, and other channels.
      entry("refund_owed", "2026-12-14T10:00:00Z", { providerId: "A1" }),
      entry("paid", "2026-12-14T10:00:00Z", {
        channel: "email",
        providerId: "x",
      }),
    ];
    expect(paymentAttempts(events, { now: LATER, bookingOpen: false })).toEqual(
      [],
    );
  });
});

describe("the figures of the checkout's line", () => {
  // Exactly as the checkout builds it (`booking-session/route.ts` and
  // `couponHistory`), with the space `formatPrice` really writes.
  const line = (eur: number, coupon?: { code: string; eur: number }) =>
    `Pago iniciado · ${formatPrice(eur, "es")} · pedido 797512783141${
      coupon ? ` · cupón ${coupon.code} −${formatPrice(coupon.eur, "es")}` : ""
    }`;

  test("the amount, and the coupon when there was one", () => {
    expect(checkoutFigures(line(90))).toEqual({ amountEur: 90, coupon: null });
    expect(checkoutFigures(line(63, { code: "BIENVENIDA10", eur: 7 }))).toEqual(
      {
        amountEur: 63,
        coupon: { code: "BIENVENIDA10", discountEur: 7 },
      },
    );
    expect(checkoutFigures(line(12345.5))?.amountEur).toBe(12345.5);
  });

  test("a line written any other way is not guessed at", () => {
    expect(checkoutFigures(null)).toBeNull();
    expect(checkoutFigures("Pago iniciado")).toBeNull();
    expect(checkoutFigures(`${line(90)} · otra cosa`)).toBeNull();
  });
});
