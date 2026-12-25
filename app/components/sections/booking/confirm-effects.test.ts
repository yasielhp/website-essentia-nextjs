import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ConfirmResult } from "./booking-submit";
import { effectsOfConfirm, usedCouponCode } from "./confirm-effects";
import type { RedsysFormData } from "./steps/payment-overlay";

/**
 * What the form does with each answer of the last step. The ones that matter
 * for a coupon: a refused coupon made NO booking, so it wipes nothing and
 * believes nothing; the answers that come from the checkout come AFTER the
 * booking was made, so the form must say it is `promoted` (or its next press
 * would confirm the booking again, be told "not a draft" and say it "was
 * already confirmed").
 */

const FORM = {
  formUrl: "https://redsys.example/pay",
  Ds_MerchantParameters: "p",
  Ds_Signature: "s",
  Ds_SignatureVersion: "HMAC_SHA256_V1",
  orderId: "o-1",
} satisfies RedsysFormData;

const BOOKING = "booking-7";

describe("an answer that made no booking leaves her saved visit and her beliefs alone", () => {
  test("a refused coupon: nothing wiped, the booking is still a draft, she stays, the coupon is told why", () => {
    const fx = effectsOfConfirm({ kind: "couponRefused", reason: "invalid" });
    expect(fx.clearVisit).toBe(false);
    expect(fx.settled).toBe("unchanged");
    expect(fx.bookingId).toBeNull();
    expect(fx.next).toEqual({ to: "stay" });
    // Said next to the button too, and the coupon row is brought into view:
    // the notice is inside the summary card, above the button she pressed.
    expect(fx.problem).toBe("couponNotApplied");
    expect(fx.scrollToCoupon).toBe(true);
    expect(fx.coupon).toEqual({
      kind: "refused",
      reason: "invalid",
      nothingCharged: false,
    });
  });

  test("every public reason is handed on as it came", () => {
    for (const reason of [
      "invalid",
      "not_for_treatment",
      "not_for_booking",
      "could_not_check",
    ] as const) {
      expect(
        effectsOfConfirm({ kind: "couponRefused", reason }).coupon,
      ).toMatchObject({ kind: "refused", reason });
    }
  });

  test("a failure, too many attempts and details not in order wipe nothing either", () => {
    for (const result of [
      { kind: "failed" },
      { kind: "busy" },
      { kind: "incomplete", errors: { consent: "consentRequired" } },
      { kind: "slotTaken" },
      { kind: "hourPassed" },
    ] as ConfirmResult[]) {
      const fx = effectsOfConfirm(result);
      expect(fx.clearVisit).toBe(false);
      expect(fx.settled).toBe("unchanged");
      expect(fx.coupon).toEqual({ kind: "none" });
    }
  });

  test("where each goes, as before", () => {
    expect(effectsOfConfirm({ kind: "failed" })).toMatchObject({
      next: { to: "stay" },
      problem: "failed",
    });
    expect(effectsOfConfirm({ kind: "busy" })).toMatchObject({
      next: { to: "stay" },
      problem: "busy",
    });
    expect(
      effectsOfConfirm({
        kind: "incomplete",
        errors: { consent: "consentRequired" },
      }).next,
    ).toEqual({ to: "details", errors: { consent: "consentRequired" } });
    expect(effectsOfConfirm({ kind: "slotTaken" })).toMatchObject({
      next: { to: "datetime" },
      slotTaken: true,
    });
  });
});

describe("an answer that made a booking, as before", () => {
  test("the bank, the paid page and the unpaid page wipe the visit and say the booking is waiting for its payment", () => {
    expect(effectsOfConfirm({ kind: "redsys", formData: FORM })).toMatchObject({
      clearVisit: true,
      settled: "promoted",
      next: { to: "redsys", formData: FORM },
    });
    expect(effectsOfConfirm({ kind: "alreadyPaid" })).toMatchObject({
      clearVisit: true,
      settled: "promoted",
      next: { to: "alreadyPaid" },
    });
    expect(effectsOfConfirm({ kind: "unpaid" })).toMatchObject({
      clearVisit: true,
      settled: "promoted",
      next: { to: "unpaid" },
    });
  });

  test("confirmed somewhere else: the visit is wiped and she is told, in a line that stays", () => {
    expect(effectsOfConfirm({ kind: "alreadyConfirmed" })).toMatchObject({
      clearVisit: true,
      settled: "alreadyConfirmed",
      next: { to: "stay" },
    });
  });
});

describe("the checkout's answers, after the booking was made", () => {
  test("the coupon died on the way to the bank: the form says the booking waits, keeps its id, shows the notice AND 'nothing was charged', and she stays", () => {
    const fx = effectsOfConfirm({
      kind: "couponUnavailable",
      reason: "invalid",
      bookingId: BOOKING,
    });
    expect(fx).toMatchObject({
      clearVisit: true,
      settled: "promoted",
      bookingId: BOOKING,
      next: { to: "stay" },
      problem: "couponNotApplied",
      scrollToCoupon: true,
      coupon: { kind: "refused", reason: "invalid", nothingCharged: true },
    });
  });

  test("the price is not the one she saw: the booking waits, the price is asked again, she stays", () => {
    expect(
      effectsOfConfirm({ kind: "priceChanged", bookingId: BOOKING }),
    ).toMatchObject({
      settled: "promoted",
      bookingId: BOOKING,
      problem: "priceChanged",
      scrollToCoupon: true,
      coupon: { kind: "recheck" },
      next: { to: "stay" },
    });
  });

  test("nothing else brings the coupon row into view", () => {
    for (const result of [
      { kind: "failed" },
      { kind: "busy" },
      { kind: "slotTaken" },
      { kind: "alreadyConfirmed" },
      { kind: "unpaid" },
      { kind: "alreadyPaid" },
      { kind: "redsys", formData: FORM },
      { kind: "paymentTryAgain", bookingId: BOOKING },
      { kind: "notOpen" },
      { kind: "incomplete", errors: {} },
    ] as ConfirmResult[]) {
      expect(effectsOfConfirm(result).scrollToCoupon).toBe(false);
    }
  });

  test("a busy checkout: the booking waits, she may press again", () => {
    expect(
      effectsOfConfirm({ kind: "paymentTryAgain", bookingId: BOOKING }),
    ).toMatchObject({
      settled: "promoted",
      bookingId: BOOKING,
      problem: "paymentTryAgain",
      next: { to: "stay" },
      coupon: { kind: "none" },
    });
  });

  test("none of them, unlike a refused coupon, may leave the form believing its booking is a draft", () => {
    for (const result of [
      { kind: "couponUnavailable", reason: "invalid", bookingId: BOOKING },
      { kind: "priceChanged", bookingId: BOOKING },
      { kind: "paymentTryAgain", bookingId: BOOKING },
    ] as ConfirmResult[]) {
      expect(effectsOfConfirm(result).settled).toBe("promoted");
    }
  });

  test("`not_open`: the form stops believing the booking waits, wipes nothing, and the next press asks the server", () => {
    expect(effectsOfConfirm({ kind: "notOpen" })).toMatchObject({
      clearVisit: false,
      settled: "reset",
      problem: "failed",
      next: { to: "stay" },
    });
  });
});

describe("the form applies them in the right order", () => {
  const CONTENT = readFileSync(
    join(import.meta.dir, "booking-content.tsx"),
    "utf8",
  );
  const start = CONTENT.indexOf("const handleConfirm = async");
  const BODY = CONTENT.slice(start, CONTENT.indexOf("\n  return (\n", start));

  test("what the visit loses is decided by `effectsOfConfirm` and by nothing else: `clearStorage()` is called once, under its flag", () => {
    expect(BODY.match(/clearStorage\(\)/g)).toHaveLength(1);
    expect(BODY).toMatch(/if \(fx\.clearVisit\) clearStorage\(\);/);
    expect(BODY).toContain("effectsOfConfirm(result, {");
    // The decision is made before the one thing it guards.
    expect(BODY.indexOf("effectsOfConfirm(result, {")).toBeLessThan(
      BODY.indexOf("clearStorage()"),
    );
  });

  test("what the form believes about its booking is written only from the effects", () => {
    expect(BODY.match(/settled:/g)).toHaveLength(1);
    expect(BODY).toMatch(
      /settled: fx\.settled === "reset" \? null : fx\.settled/,
    );
  });

  test("the confirmation is not taken while a question about the coupon is in flight, and nothing is started before that check", () => {
    const busy = BODY.indexOf("coupon.view.busy");
    expect(busy).toBeGreaterThan(-1);
    expect(busy).toBeLessThan(BODY.indexOf("CONFIRM_START"));
    expect(busy).toBeLessThan(BODY.indexOf("confirmBooking("));
  });

  test("the coupon sent is the one whose answer is on screen, never the typed text", () => {
    expect(BODY).toContain("coupon.view.codeToSend");
    // With the total on screen: the checkout is told to expect exactly that.
    expect(BODY).toMatch(
      /coupon\.view\.codeToSend && coupon\.view\.chargeCents !== null\s*\?\s*\{\s*code: coupon\.view\.codeToSend,\s*beaten: coupon\.view\.beaten,\s*chargeCents: coupon\.view\.chargeCents,\s*\}\s*:\s*null/,
    );
  });

  test("the button to the bank waits while the coupon is asked about", () => {
    expect(CONTENT).toMatch(
      /currentStepId === "confirm" &&\s*\(coupon\.view\.busy \|\| gift\.view\.line === "checking"\)/,
    );
  });
});

describe("the last step's own source", () => {
  const SUBMIT = readFileSync(
    join(import.meta.dir, "booking-submit.ts"),
    "utf8",
  );

  test("the coupon key is added only when a coupon is on screen", () => {
    expect(SUBMIT).toMatch(
      /\.\.\.\(coupon \? \{ couponCode: coupon\.code \} : \{\}\)/,
    );
    expect(SUBMIT).not.toMatch(/couponCode:\s*(null|undefined)/);
  });

  test("a refused coupon returns before anything is written or fetched: it comes before the checkout", () => {
    const refused = SUBMIT.indexOf('case "coupon_refused"');
    expect(refused).toBeGreaterThan(-1);
    expect(refused).toBeLessThan(
      SUBMIT.indexOf("/api/checkout/booking-session"),
    );
    expect(SUBMIT.slice(refused, refused + 120)).toContain(
      'return { kind: "couponRefused"',
    );
  });

  test("the answers of the last step end in a `never` default, so a kind added to the server is a build error here and fails closed at run time", () => {
    expect(SUBMIT).toMatch(/default:\s*return unknownConfirmAnswer\(answer\)/);
    expect(SUBMIT).toMatch(/function unknownConfirmAnswer\(answer: never\)/);
  });

  test("the checkout's codes are written out, not imported from the route", () => {
    expect(SUBMIT).not.toMatch(/from\s+["']@\/api\//);
    expect(SUBMIT).not.toMatch(/checkout-order/);
    for (const code of [
      "already_paid",
      "coupon_unavailable",
      "changed",
      "not_open",
      "try_again",
    ]) {
      expect(SUBMIT).toContain(`"${code}"`);
    }
  });
});

describe("the coupon noted as used when the booking goes to the bank", () => {
  const applied = { line: "applied", codeToSend: "BIENVENIDA10" } as const;

  test("a coupon applied on screen when she pressed the button, and the bank (or a booking already paid) next: that code", () => {
    expect(usedCouponCode(applied, { to: "redsys", formData: FORM })).toBe(
      "BIENVENIDA10",
    );
    expect(usedCouponCode(applied, { to: "alreadyPaid" })).toBe("BIENVENIDA10");
  });

  test("a coupon the online discount beat was not used by the booking: nothing is noted, and it stays hers after paying", () => {
    expect(
      usedCouponCode(
        { line: "beaten", codeToSend: "BIENVENIDA10" },
        { to: "redsys", formData: FORM },
      ),
    ).toBeNull();
  });

  test("no coupon applied (none held, checking, a refusal): nothing is noted", () => {
    for (const line of ["prompt", "checking", "error"] as const) {
      expect(
        usedCouponCode(
          { line, codeToSend: null },
          { to: "redsys", formData: FORM },
        ),
      ).toBeNull();
    }
    expect(
      usedCouponCode(
        { line: "applied", codeToSend: null },
        { to: "redsys", formData: FORM },
      ),
    ).toBeNull();
  });

  test("an answer that goes nowhere near the bank notes nothing: a refused coupon, a changed price, an unpaid booking", () => {
    for (const next of [
      { to: "stay" },
      { to: "details", errors: {} },
      { to: "datetime" },
      { to: "unpaid" },
    ] as const) {
      expect(usedCouponCode(applied, next)).toBeNull();
    }
  });
});

describe("a refusal is said next to the button, and the row is shown", () => {
  const CONTENT = readFileSync(
    join(import.meta.dir, "booking-content.tsx"),
    "utf8",
  );

  test("the line over the buttons is an alert with the sentence of the coupon", () => {
    expect(CONTENT).toMatch(
      /confirmProblem === "couponNotApplied"\s*\?\s*tConfirmStep\("couponNotApplied"\)/,
    );
    expect(CONTENT).toMatch(
      /\{confirmProblem && currentStepId === "confirm" && \(\s*<p\s+role="alert"/,
    );
  });

  test("bringing the row into view is guarded: a missing row, a browser without the method, reduced motion, an error", () => {
    const start = CONTENT.indexOf("function showCouponRow()");
    const body = CONTENT.slice(
      start,
      CONTENT.indexOf("function BookingContentInner", start),
    );
    expect(body).toContain("document.getElementById(COUPON_ROW_ID)");
    expect(body).toMatch(/typeof row\.scrollIntoView !== "function"/);
    expect(body).toContain("prefers-reduced-motion: reduce");
    expect(body).toMatch(/catch \{\}/);
    expect(CONTENT).toMatch(/if \(fx\.scrollToCoupon\) showCouponRow\(\);/);
  });
});

describe("`changed` with no coupon in play is not a price she was shown", () => {
  const changed = { kind: "priceChanged", bookingId: BOOKING } as const;

  test("without a coupon the neutral line is said, not «the price has changed»; the booking still waits and nothing is asked again", () => {
    const fx = effectsOfConfirm(changed, { couponInPlay: false });
    expect(fx).toMatchObject({
      clearVisit: true,
      settled: "promoted",
      bookingId: BOOKING,
      problem: "failed",
      scrollToCoupon: false,
      coupon: { kind: "none" },
      next: { to: "stay" },
    });
  });

  test("with a coupon in play it is the price that changed under her, as before", () => {
    for (const context of [{ couponInPlay: true }, {}, undefined]) {
      expect(effectsOfConfirm(changed, context)).toMatchObject({
        problem: "priceChanged",
        scrollToCoupon: true,
        coupon: { kind: "recheck" },
      });
    }
  });

  test("nothing else in the answers depends on it", () => {
    for (const result of [
      { kind: "failed" },
      { kind: "busy" },
      { kind: "couponRefused", reason: "invalid" },
      { kind: "couponUnavailable", reason: "invalid", bookingId: BOOKING },
      { kind: "paymentTryAgain", bookingId: BOOKING },
      { kind: "notOpen" },
      { kind: "unpaid" },
    ] as ConfirmResult[]) {
      expect(effectsOfConfirm(result, { couponInPlay: false })).toEqual(
        effectsOfConfirm(result, { couponInPlay: true }),
      );
    }
  });

  test("the form says whether a coupon was in play from what it sent, not from what it holds", () => {
    const CONTENT = readFileSync(
      join(import.meta.dir, "booking-content.tsx"),
      "utf8",
    );
    expect(CONTENT).toMatch(
      /effectsOfConfirm\(result, \{\s*couponInPlay: couponInPlay !== null,\s*\}\)/,
    );
    expect(CONTENT).toMatch(/coupon: couponInPlay,/);
  });
});

describe("an hour already past at the last step", () => {
  test("goes back to the calendar, with the past-hour notice instead of 'taken'", () => {
    expect(effectsOfConfirm({ kind: "hourPassed" })).toMatchObject({
      next: { to: "datetime" },
      slotTaken: true,
      hourPassed: true,
      problem: null,
    });
    expect(effectsOfConfirm({ kind: "slotTaken" }).hourPassed).toBe(false);
  });
});

describe("a gift card at the last step", () => {
  test("it paid: the visit is closed and she goes to its own confirmation", () => {
    expect(effectsOfConfirm({ kind: "giftPaid" })).toMatchObject({
      clearVisit: true,
      settled: "promoted",
      next: { to: "giftPaid" },
      problem: null,
    });
  });

  test("it was refused: the booking is made, so the next press pays that one", () => {
    expect(
      effectsOfConfirm({
        kind: "giftRefused",
        reason: "used",
        bookingId: BOOKING,
      }),
    ).toMatchObject({
      settled: "promoted",
      bookingId: BOOKING,
      next: { to: "stay" },
      problem: "giftNotApplied",
    });
  });

  test("with a card in force no coupon is sent and the bank is never asked", () => {
    const SUBMIT = readFileSync(
      join(import.meta.dir, "booking-submit.ts"),
      "utf8",
    );
    const CONTENT = readFileSync(
      join(import.meta.dir, "booking-content.tsx"),
      "utf8",
    );
    const card = SUBMIT.indexOf("if (giftCode) {");
    expect(card).toBeGreaterThan(-1);
    expect(card).toBeLessThan(SUBMIT.indexOf("/api/checkout/booking-session"));
    expect(CONTENT).toMatch(/const couponInPlay =\s*!byGift &&/);
  });
});
