import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../../messages/es/dashboard.json";
import en from "../../../../../../messages/en/dashboard.json";
import { CouponNote } from "./coupon-note";

/**
 * The line on the edit screen of a booking that took a coupon. What it says is
 * the copy; when it shows is a read in an effect, which a static render does
 * not run: so what is held here is that nothing is drawn before the read (and
 * for a booking with none), the words, and where the read goes.
 */

const render = (locale: "es" | "en" = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <CouponNote bookingId="b-1" />
    </NextIntlClientProvider>,
  );

describe("the coupon note of the edit screen", () => {
  test("draws nothing until the booking is known to have used a coupon", () => {
    expect(render()).toBe("");
    expect(render("en")).toBe("");
  });

  test("says, in both languages, what changing the session type or the place does to the price", () => {
    expect(es.bookings.edit.couponNote).toBe(
      "Esta reserva usó el cupón {code}: si cambias el tipo de sesión o el lugar, el precio pasa a ser el de la lista, sin el descuento.",
    );
    expect(en.bookings.edit.couponNote).toBe(
      "This booking used coupon {code}: if you change the session type or the place, the price becomes the list price, without the discount.",
    );
  });

  test("reads the coupon through the existing read of a booking's coupon, and never throws into the screen", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-note.tsx"),
      "utf8",
    );
    expect(source).toContain("fetchBookingCoupon(getAccessToken(), bookingId)");
    // a failed read leaves the screen as it was
    expect(source).toContain("() => {}");
    // a note read for another booking is not this one's
    expect(source).toContain("code.bookingId !== bookingId");
  });

  test("the edit screen shows it before the sections, for its own booking", () => {
    const page = readFileSync(join(import.meta.dir, "page.tsx"), "utf8");
    expect(page).toContain('import { CouponNote } from "./coupon-note";');
    expect(page).toContain("<CouponNote bookingId={id} />");
    expect(page.indexOf("<CouponNote")).toBeLessThan(
      page.indexOf("<StatusSection"),
    );
  });
});
