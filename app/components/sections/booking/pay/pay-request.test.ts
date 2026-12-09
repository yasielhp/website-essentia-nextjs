import { describe, expect, test } from "bun:test";
import type { PayPageReady } from "@/lib/bookings/pay-page";
import {
  CHECKOUT_URL,
  canPay,
  centsToEuros,
  checkoutBody,
  effectOf,
  openPayment,
  outcomeOf,
  payLines,
} from "./pay-request";

/**
 * What the payment page sends to the checkout and what it makes of the answer.
 * The one rule that matters most: the total the page SHOWS and the
 * `expectedChargeCents` it SENDS are the same number, taken from the same
 * field, so she is never charged a total she was not shown.
 */

const READY: PayPageReady = {
  state: "ready",
  token: "payload~signature",
  bookingId: "11111111-1111-4111-8111-111111111111",
  treatment: "Terapias manuales",
  sessionType: "Espira",
  minutes: 60,
  dateIso: "2026-12-12",
  time: "10:00",
  listCents: 6550,
  onlineDiscountPercent: 10,
  totalCents: 5895,
  firstName: "Clara",
  locale: "es",
  expiresAt: "2026-12-10T12:00:00.000Z",
  checkout: {
    email: "clienta@example.test",
    name: "Clara Prueba",
    phone: "+34 600 11 22 33",
    description: "Terapias manuales",
    date: "2026-12-12",
    time: "10:00",
  },
};

describe("the request", () => {
  test("expects exactly the total the page shows, and carries the token", () => {
    const body = checkoutBody(READY);
    expect(body.expectedChargeCents).toBe(READY.totalCents);
    expect(Number.isInteger(body.expectedChargeCents)).toBe(true);
    expect(body.payToken).toBe(READY.token);
    expect(body.bookingId).toBe(READY.bookingId);
  });

  test("the price lines and the request come from the same figure", () => {
    for (const totalCents of [5895, 7000, 1699, 100]) {
      const ready = { ...READY, totalCents };
      expect(payLines(ready).totalCents).toBe(
        checkoutBody(ready).expectedChargeCents,
      );
    }
  });

  test("sends what the Redsys form and the success address need, and no price", () => {
    expect(checkoutBody(READY)).toEqual({
      bookingId: READY.bookingId,
      payToken: "payload~signature",
      expectedChargeCents: 5895,
      locale: "es",
      email: "clienta@example.test",
      name: "Clara Prueba",
      description: "Terapias manuales",
      date: "2026-12-12",
      time: "10:00",
      phone: "+34 600 11 22 33",
    });
    // Not a tier, not an amount, not a mode: the server reads those itself.
    const keys = Object.keys(checkoutBody(READY));
    for (const forbidden of ["tierId", "amountEur", "price", "paymentMode"]) {
      expect(keys).not.toContain(forbidden);
    }
  });

  test("leaves the phone out when there is none", () => {
    const body = checkoutBody({
      ...READY,
      checkout: { ...READY.checkout, phone: null },
    });
    expect("phone" in body).toBe(false);
  });

  test("is a JSON POST to the checkout with the same-origin credentials", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ code: "changed" }), { status: 409 });
    }) as unknown as typeof fetch;
    await openPayment(READY, fake);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(CHECKOUT_URL);
    expect(calls[0]!.url).toBe("/api/checkout/booking-session");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.credentials).toBe("same-origin");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(
      checkoutBody(READY),
    );
  });
});

describe("the price lines", () => {
  test("the discount is the difference of the server's two figures", () => {
    expect(payLines(READY)).toEqual({
      listCents: 6550,
      discountCents: 655,
      percent: 10,
      totalCents: 5895,
    });
  });

  test("with no discount there is no line to draw", () => {
    const lines = payLines({
      listCents: 7000,
      totalCents: 7000,
      onlineDiscountPercent: 0,
    });
    expect(lines.discountCents).toBe(0);
    expect(lines.percent).toBe(0);
    // A percentage set with nothing taken off (a price too small to show it)
    // still draws no line.
    expect(
      payLines({ listCents: 100, totalCents: 100, onlineDiscountPercent: 1 })
        .percent,
    ).toBe(0);
  });

  test("never a negative discount", () => {
    expect(
      payLines({ listCents: 5000, totalCents: 6000, onlineDiscountPercent: 0 })
        .discountCents,
    ).toBe(0);
  });

  test("cents become euros for the formatter without losing any", () => {
    expect(centsToEuros(5895)).toBe(58.95);
    expect(centsToEuros(7000)).toBe(70);
  });
});

const FORM = {
  formUrl: "https://sis-t.redsys.es:25443/sis/realizarPago",
  Ds_MerchantParameters: "params",
  Ds_Signature: "signature",
  Ds_SignatureVersion: "HMAC_SHA256_V1",
  orderId: "123456789012",
};

describe("the checkout's answer", () => {
  test("a Redsys form is handed on whole", () => {
    expect(outcomeOf(200, FORM)).toEqual({ kind: "redsys", formData: FORM });
  });

  test("a form that is missing a field is a failure, nothing is shown to the bank", () => {
    for (const field of Object.keys(FORM)) {
      const broken = { ...FORM, [field]: "" };
      expect(outcomeOf(200, broken)).toEqual({ kind: "failed" });
      const missing: Record<string, unknown> = { ...FORM };
      delete missing[field];
      expect(outcomeOf(200, missing)).toEqual({ kind: "failed" });
    }
    expect(outcomeOf(200, null)).toEqual({ kind: "failed" });
    expect(outcomeOf(200, "ok")).toEqual({ kind: "failed" });
  });

  test("each of the route's words becomes its own outcome", () => {
    expect(outcomeOf(409, { error: "x", code: "already_paid" })).toEqual({
      kind: "paid",
    });
    expect(outcomeOf(409, { error: "x", code: "not_open" })).toEqual({
      kind: "closed",
    });
    expect(outcomeOf(409, { error: "x", code: "changed" })).toEqual({
      kind: "changed",
    });
    expect(outcomeOf(403, { error: "x", code: "not_yours" })).toEqual({
      kind: "invalid",
    });
    // The cancelled booking's answer has no code.
    expect(outcomeOf(409, { error: "Booking is no longer open" })).toEqual({
      kind: "closed",
    });
  });

  test("anything else is a failure with nothing charged", () => {
    expect(outcomeOf(503, { error: "try_again", code: "try_again" })).toEqual({
      kind: "failed",
    });
    expect(outcomeOf(400, { code: "invalid_request" })).toEqual({
      kind: "failed",
    });
    expect(outcomeOf(409, { code: "coupon_unavailable" })).toEqual({
      kind: "failed",
    });
    expect(outcomeOf(404, { error: "Booking not found" })).toEqual({
      kind: "failed",
    });
    expect(outcomeOf(500, { error: "Redsys not configured" })).toEqual({
      kind: "failed",
    });
    expect(outcomeOf(403, null)).toEqual({ kind: "failed" });
    // `not_yours` only counts on a 403.
    expect(outcomeOf(500, { code: "not_yours" })).toEqual({ kind: "failed" });
  });

  test("a network failure or an answer that is not JSON never throws", async () => {
    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await openPayment(READY, down)).toEqual({ kind: "failed" });
    const html = (async () =>
      new Response("<html>", { status: 502 })) as unknown as typeof fetch;
    expect(await openPayment(READY, html)).toEqual({ kind: "failed" });
    const okButEmpty = (async () =>
      new Response("", { status: 200 })) as unknown as typeof fetch;
    expect(await openPayment(READY, okButEmpty)).toEqual({ kind: "failed" });
  });

  test("end to end: a good answer opens the bank, a changed total does not", async () => {
    const good = (async () =>
      new Response(JSON.stringify(FORM), {
        status: 200,
      })) as unknown as typeof fetch;
    expect(await openPayment(READY, good)).toEqual({
      kind: "redsys",
      formData: FORM,
    });
    const changed = (async () =>
      new Response(JSON.stringify({ code: "changed" }), {
        status: 409,
      })) as unknown as typeof fetch;
    expect(await openPayment(READY, changed)).toEqual({ kind: "changed" });
  });
});

describe("when the button works and what the page does with an answer", () => {
  test("only with the box ticked, nothing running and the bank's window shut", () => {
    const on = { accepted: true, opening: false, overlayOpen: false };
    expect(canPay(on)).toBe(true);
    expect(canPay({ ...on, accepted: false })).toBe(false);
    expect(canPay({ ...on, opening: true })).toBe(false);
    expect(canPay({ ...on, overlayOpen: true })).toBe(false);
  });

  test("a form opens the bank's window; the booking's end states swap the page", () => {
    expect(effectOf({ kind: "redsys", formData: FORM })).toEqual({
      kind: "overlay",
      formData: FORM,
    });
    for (const state of ["paid", "closed", "invalid"] as const) {
      expect(effectOf({ kind: state })).toEqual({ kind: "terminal", state });
    }
  });

  test("a changed total and a failure keep her on the page with their own message", () => {
    expect(effectOf({ kind: "changed" })).toEqual({
      kind: "error",
      error: "changed",
    });
    expect(effectOf({ kind: "failed" })).toEqual({
      kind: "error",
      error: "failed",
    });
  });
});
