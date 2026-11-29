import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { effectivePayment } from "@/lib/payments/amounts";
import {
  couponRowOf,
  type BookingCouponView,
  type PaymentInput,
} from "./booking-coupon-line";
import es from "../../../messages/es/dashboard.json";
import en from "../../../messages/en/dashboard.json";

/**
 * The line of a booking's coupon, and the promise around it: the panel's
 * figures (what was paid, what is owed, the payment word) come out EXACTLY as
 * they did before coupons, because a booking that took a coupon already holds
 * the FINAL price in `price_eur`. The line only says what the checkout did.
 *
 * The fixtures are the same coupon on four bookings: a 50,00 EUR treatment,
 * 7,00 EUR off, 43,00 EUR charged. `price_eur` is 43 in every one; the list
 * price (50) is NOT on the booking, only in the use.
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const redemption = (
  over: Partial<BookingCouponView> = {},
): BookingCouponView => ({
  code: "BIENVENIDA10",
  listCents: 5000,
  discountCents: 700,
  finalCents: 4300,
  live: true,
  ...over,
});

const booking = (over: Partial<PaymentInput> = {}): PaymentInput => ({
  status: "confirmed",
  payment_status: "paid",
  payment_mode: "full",
  price_eur: 43,
  amount_paid_eur: 43,
  ...over,
});

const PAID = booking();
const PENDING = booking({
  status: "pending",
  payment_status: "pending",
  amount_paid_eur: 0,
});
const CANCELLED = booking({ status: "cancelled" });
// Cancelled, and the money went back: `amount_paid_eur` holds the TOTAL
// returned (`markBookingRefunded`), `payment_status` is `refunded`.
const REFUNDED = booking({
  status: "cancelled",
  payment_status: "refunded",
  amount_paid_eur: 43,
});

describe("the payment panel's figures do not know about the coupon", () => {
  test("a paid booking: paid 43, nothing owed (not 36, not 50)", () => {
    expect(effectivePayment(PAID)).toEqual({
      status: "paid",
      paidEur: 43,
      owedEur: 0,
    });
  });

  test("a pending one: 43 owed, the price it carries (not 36, not 50)", () => {
    expect(effectivePayment(PENDING)).toEqual({
      status: "pending",
      paidEur: 0,
      owedEur: 43,
    });
  });

  test("a cancelled one: what was paid stays, nothing is owed", () => {
    expect(effectivePayment(CANCELLED)).toEqual({
      status: "paid",
      paidEur: 43,
      owedEur: 0,
    });
  });

  test("a refunded one: the word is refunded and the total returned is 43", () => {
    expect(effectivePayment(REFUNDED)).toEqual({
      status: "refunded",
      paidEur: 43,
      owedEur: 0,
    });
  });

  test("building the line changes nothing: the booking is not touched and its figures are the same before and after", () => {
    for (const b of [PAID, PENDING, CANCELLED, REFUNDED]) {
      const before = JSON.stringify(b);
      const figures = effectivePayment(b);
      couponRowOf(redemption(), b);
      couponRowOf(redemption({ live: false }), b);
      expect(JSON.stringify(b)).toBe(before);
      expect(effectivePayment(b)).toEqual(figures);
    }
  });

  test("the panel's code never gets the coupon: effectivePayment and the strip that calls it do no arithmetic with one", () => {
    // The only way a discount could be taken off twice is a figure computed
    // from the use next to the booking's own. Pinned on the bodies, not on the
    // files: a comment that names coupons elsewhere in them is not a risk, and
    // the shared calculation may well learn of the coupon's price in time.
    const amounts = read("app/lib/payments/amounts.ts");
    const effective = amounts.slice(
      amounts.indexOf("export function effectivePayment"),
    );
    expect(effective.length).toBeGreaterThan(100);
    expect(effective).not.toMatch(/coupon|discount/i);
    const sections = read(
      "app/(dashboard)/dashboard/bookings/[id]/booking-detail-sections.tsx",
    );
    const strip = sections.slice(
      sections.indexOf("export function MetaStrip"),
      sections.indexOf("export function ServiceCard"),
    );
    expect(strip).toContain("effectivePayment(booking)");
    expect(strip).not.toMatch(/coupon|discountCents/i);
  });
});

describe("the line", () => {
  test("a paid booking: the three amounts in euros, and the panel's own word", () => {
    expect(couponRowOf(redemption(), PAID)).toEqual({
      code: "BIENVENIDA10",
      listEur: 50,
      discountEur: 7,
      totalEur: 43,
      paymentStatus: "paid",
      dimmed: false,
      priceNowEur: null,
    });
  });

  test("the list price is the use's, and list = discount + total", () => {
    const row = couponRowOf(redemption(), PAID)!;
    expect(row.listEur).toBe(50);
    expect(row.listEur).toBe(row.discountEur + row.totalEur);
    // ...and the total is the booking's own price, which already is final.
    expect(row.totalEur).toBe(PAID.price_eur as number);
  });

  test("a pending booking says pending: the amount is what the order was priced at, never 'paid'", () => {
    const row = couponRowOf(redemption(), PENDING)!;
    expect(row.paymentStatus).toBe("pending");
    expect(row.totalEur).toBe(43);
    expect(row.dimmed).toBe(false);
  });

  test("a cancelled booking's line is dimmed, and still says how it was paid", () => {
    const row = couponRowOf(redemption({ live: false }), CANCELLED)!;
    expect(row.dimmed).toBe(true);
    expect(row.paymentStatus).toBe("paid");
    expect(row.discountEur).toBe(7);
  });

  test("a refunded booking: dimmed, and the word is the panel's 'refunded'", () => {
    const row = couponRowOf(redemption({ live: false }), REFUNDED)!;
    expect(row.dimmed).toBe(true);
    expect(row.paymentStatus).toBe("refunded");
  });

  test("the payment word is the badge's: it follows effectivePayment for every booking", () => {
    for (const b of [PAID, PENDING, CANCELLED, REFUNDED]) {
      expect(couponRowOf(redemption(), b)!.paymentStatus).toBe(
        effectivePayment(b).status,
      );
    }
  });

  test("an old booking with no payment mode reads as it always did (settled at its price)", () => {
    const old = booking({ payment_mode: null, payment_status: null });
    expect(couponRowOf(redemption(), old)!.paymentStatus).toBe("paid");
  });

  test("a booking re-priced after the order says what it costs now, so the line never contradicts the panel", () => {
    // The edit screen re-prices a booking whose session type or place changes:
    // the use keeps its photo (43) and the booking now holds the new price.
    const repriced = booking({ price_eur: 60, amount_paid_eur: 43 });
    const row = couponRowOf(redemption(), repriced)!;
    expect(row.priceNowEur).toBe(60);
    expect(row.totalEur).toBe(43);
    // ...and the panel's own figures are the booking's, untouched by the use.
    expect(effectivePayment(repriced)).toEqual({
      status: "paid",
      paidEur: 43,
      owedEur: 17,
    });
  });

  test("a price that agrees with the use says nothing, whatever type the database sent it in", () => {
    for (const price of [43, "43", "43.00", 43.0]) {
      expect(
        couponRowOf(redemption(), booking({ price_eur: price }))!.priceNowEur,
      ).toBeNull();
    }
    expect(
      couponRowOf(redemption(), booking({ price_eur: null }))!.priceNowEur,
    ).toBeNull();
    expect(
      couponRowOf(redemption(), booking({ price_eur: "not a number" }))!
        .priceNowEur,
    ).toBeNull();
    expect(
      couponRowOf(redemption(), booking({ price_eur: 43.01 }))!.priceNowEur,
    ).toBe(43.01);
  });

  test("no use, no line: a booking without a coupon, or one that could not be read, draws nothing", () => {
    expect(couponRowOf(null, PAID)).toBeNull();
  });

  test("cents are whole in, euros out: no float noise in what is shown", () => {
    const row = couponRowOf(
      redemption({ listCents: 1999, discountCents: 1, finalCents: 1998 }),
      PAID,
    )!;
    expect(row.listEur).toBe(19.99);
    expect(row.discountEur).toBe(0.01);
    expect(row.totalEur).toBe(19.98);
  });
});

describe("what the helper may import", () => {
  test("it is safe in the browser: no database, no table's name, no server module", () => {
    const source = read("app/lib/coupons/booking-coupon-line.ts");
    expect(source).not.toMatch(/insforge|getAdminClient|auth-guard/);
    expect(source).not.toMatch(/coupon_redemptions|\.from\s*\(/);
    expect(source).not.toMatch(/["']use server["']/);
  });
});

describe("the words", () => {
  const strings = (tree: unknown) =>
    (tree as { bookings: { coupon: Record<string, string> } }).bookings.coupon;
  const holes = (text: string) =>
    [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  test("both languages have the same keys, written, with the same values to fill", () => {
    const [a, b] = [strings(es), strings(en)];
    expect(Object.keys(a)).toEqual(Object.keys(b));
    expect(Object.keys(a)).toEqual(["line", "cancelled", "repriced"]);
    for (const key of Object.keys(a)) {
      expect(a[key]!.trim()).not.toBe("");
      expect(holes(a[key]!)).toEqual(holes(b[key]!));
    }
  });

  test("the line names every figure in words and takes the true minus sign", () => {
    expect(holes(strings(es).line!)).toEqual([
      "code",
      "discount",
      "list",
      "status",
      "total",
    ]);
    for (const text of [strings(es).line!, strings(en).line!]) {
      expect(text).toContain("−{discount}");
    }
    expect(strings(es).line).toContain("descuento −{discount}");
    expect(strings(en).line).toContain("discount −{discount}");
  });

  test("the cancelled note says the use no longer counts, in both", () => {
    expect(strings(es).cancelled).toContain("este uso ya no cuenta");
    expect(strings(en).cancelled).toContain("this use no longer counts");
  });

  test("the line says 'price without coupon', not 'list price', in both", () => {
    expect(strings(es).line).toContain("precio sin cupón {list}");
    expect(strings(en).line).toContain("price without coupon {list}");
  });

  test("the re-priced note takes the price now, in both", () => {
    expect(holes(strings(es).repriced!)).toEqual(["price"]);
    expect(holes(strings(en).repriced!)).toEqual(["price"]);
  });
});
