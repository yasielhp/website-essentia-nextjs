import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import type { BookingRefundView } from "@/lib/bookings/refund-rules";
import { formatPrice } from "@/utils/format";
import { RefundCard } from "./refund-card";

/**
 * The refund card of a booking that stays paid but was overpaid: the screen
 * says «(pagó de más)» and that the booking stays, in both languages, and an
 * ordinary refund keeps its own words.
 */

const view = (state: BookingRefundView["state"]): BookingRefundView => ({
  orderId: "790098209516",
  onlineEur: 70,
  state,
  unverifiedEur: 0,
  refundableEur: 70,
  markableNowEur: 7,
  canMark: true,
  duplicates: [],
  canMarkDuplicates: true,
});

function render(
  locale: "es" | "en",
  state: BookingRefundView["state"],
): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <RefundCard
        bookingId="b-1"
        view={view(state)}
        locale={locale}
        onRecorded={() => {}}
      />
    </NextIntlClientProvider>,
  );
}

// next-intl escapes what it renders: compare against the HTML of the text.
const html = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

describe("the words of an overpayment exist in both languages", () => {
  const get = (messages: unknown, path: string[]): unknown =>
    path.reduce(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      messages,
    );

  test.each([
    [["bookings", "detail", "refund", "owedOverpaid"]],
    [["bookings", "detail", "refund", "owedOverpaidHelp"]],
    [["bookings", "detail", "history", "events", "overpaid"]],
  ])("%p is written in Spanish and in English", (path) => {
    for (const messages of [es, en]) {
      const value = get(messages, path);
      expect(typeof value).toBe("string");
      expect((value as string).length).toBeGreaterThan(0);
    }
    expect(get(es, path)).not.toBe(get(en, path));
  });

  test("the amount goes where the text puts it", () => {
    const owed = get(es, ["bookings", "detail", "refund", "owedOverpaid"]);
    expect(owed).toContain("{amount}");
    expect(owed).toContain("pagó de más");
    expect(get(en, ["bookings", "detail", "refund", "owedOverpaid"])).toContain(
      "{amount}",
    );
  });
});

describe("the refund card", () => {
  const excess = { kind: "owed", amountEur: 7, overpaid: true } as const;

  test("an overpaid state reads «pagó de más» and says the booking stays", () => {
    const out = render("es", excess);
    expect(out).toContain(
      html(`Reembolso pendiente: ${formatPrice(7, "es")} (pagó de más)`),
    );
    expect(out).toContain("La reserva sigue pagada y confirmada");
    // Not the cancellation's wording.
    expect(out).not.toContain(
      "Devuélvelo en el portal de Redsys con el número",
    );
  });

  test("and in English", () => {
    const out = render("en", excess);
    expect(out).toContain(
      html(`Refund pending: ${formatPrice(7, "en")} (paid too much)`),
    );
    expect(out).toContain("The booking stays paid and confirmed");
  });

  test("an ordinary refund keeps its own words", () => {
    const out = render("es", { kind: "owed", amountEur: 70 });
    expect(out).toContain(
      html(`Reembolso pendiente: ${formatPrice(70, "es")}`),
    );
    expect(out).not.toContain("pagó de más");
    expect(out).toContain("Devuélvelo en el portal de Redsys con el número");
  });
});

describe("the dialog's figures come from what can be marked NOW", () => {
  // The dialog only opens on a click, so the card is read as source: it takes
  // its starting amount and its maximum from `markDialogFigures` (which uses
  // `markableNowEur`) and never from `refundableEur`, which is what the
  // booking could return if it were CANCELLED (the whole payment).
  const source = readFileSync(join(import.meta.dir, "refund-card.tsx"), "utf8");

  test("it asks markDialogFigures for both", () => {
    expect(source).toContain("markDialogFigures(view)");
    expect(source).toContain("amountEur={markDialog.amountEur}");
    expect(source).toContain("maxEur={markDialog.maxEur}");
  });

  test("it never reads refundableEur", () => {
    expect(source).not.toContain("refundableEur");
  });
});
