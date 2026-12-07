import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { GiftCardView } from "@/lib/gifts/admin";
import { GIFT_COPY, fill } from "../_lib/copy";
import {
  canRedeem,
  canResend,
  deliveryLabel,
  errorText,
  noticesOf,
  statusLabel,
} from "../_lib/view";
import { GiftTable } from "./gift-table";

const card = (over: Partial<GiftCardView> = {}): GiftCardView => ({
  id: "g-1",
  code: "ESS-ABCDEFGH",
  status: "paid",
  treatmentName: "Espira",
  minutes: 30,
  senderName: "Ana Remitente",
  senderEmail: "ana@example.test",
  recipientName: "Lucía Destinataria",
  recipientEmail: "lucia@example.test",
  locale: "es",
  redsysOrder: "12345678G001",
  deliverOn: null,
  expiresOn: "2027-12-07",
  paidAt: "2026-12-07T10:00:00.000Z",
  deliveredAt: null,
  redeemedAt: null,
  priceCents: 7000,
  amountPaidCents: 7000,
  paymentFlag: null,
  stuck: false,
  receiptPending: false,
  expired: false,
  ...over,
});

const render = (cards: GiftCardView[], locale: "es" | "en") =>
  renderToStaticMarkup(
    <GiftTable
      cards={cards}
      copy={GIFT_COPY[locale]}
      locale={locale}
      busyId={null}
      onRedeem={() => {}}
      onResend={() => {}}
    />,
  );

describe("the gift cards table", () => {
  for (const locale of ["es", "en"] as const) {
    test(`${locale}: code, treatment, people, status, delivery and expiry`, () => {
      const html = render([card()], locale);
      const copy = GIFT_COPY[locale];
      for (const text of [
        "ESS-ABCDEFGH",
        "12345678G001",
        "Espira",
        "30 min",
        "Ana Remitente",
        "Lucía Destinataria",
        "ana@example.test",
        "lucia@example.test",
        copy.status.paid,
        copy.delivery.immediate,
        copy.columns.code,
        copy.columns.actions,
        copy.redeem.action,
        copy.resend.action,
      ]) {
        expect(html).toContain(text);
      }
    });
  }

  test("what a person typed is drawn as text, never as markup", () => {
    const html = render(
      [
        card({
          senderName: "<script>alert(1)</script>",
          recipientName: '"><img src=x onerror=1>',
          treatmentName: "A & B",
        }),
      ],
      "es",
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A &amp; B");
    // No link is made of an address.
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("mailto:");
  });

  test("a redeemed or cancelled card offers no action; a delivered one both", () => {
    const copy = GIFT_COPY.es;
    for (const status of ["redeemed", "cancelled", "pending", "failed"]) {
      const html = render([card({ status })], "es");
      expect(html).not.toContain(copy.redeem.action);
      expect(html).not.toContain(copy.resend.action);
    }
    const html = render([card({ status: "delivered" })], "es");
    expect(html).toContain(copy.redeem.action);
    expect(html).toContain(copy.resend.action);
  });

  test("an expired card can be sent again but not redeemed", () => {
    const html = render([card({ expired: true })], "es");
    expect(html).not.toContain(`>${GIFT_COPY.es.redeem.action}<`);
    expect(html).toContain(GIFT_COPY.es.resend.action);
  });

  test("a card nobody knows was sent says so, and so does a differing amount", () => {
    const html = render(
      [
        card({
          stuck: true,
          paymentFlag: "amount_mismatch",
          amountPaidCents: 6500,
        }),
      ],
      "en",
    );
    expect(html).toContain(GIFT_COPY.en.flags.stuck);
    expect(html).toContain("The bank collected");
  });

  test("has no price in code: the figures come from the cards", () => {
    const source = readFileSync(
      join(import.meta.dir, "gift-table.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/€/);
  });
});

describe("what the screen says about a card", () => {
  test("both languages have the same words", () => {
    const keys = (value: unknown, path = ""): string[] =>
      typeof value === "object" && value !== null
        ? Object.entries(value).flatMap(([key, inner]) =>
            keys(inner, `${path}.${key}`),
          )
        : [path];
    expect(keys(GIFT_COPY.es)).toEqual(keys(GIFT_COPY.en));
    for (const language of ["es", "en"] as const) {
      const placeholders = (text: string) =>
        [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(placeholders(GIFT_COPY[language].unpaidHidden)).toEqual(["count"]);
      expect(placeholders(GIFT_COPY[language].delivery.on)).toEqual(["day"]);
      expect(placeholders(GIFT_COPY[language].flags.amountMismatch)).toEqual([
        "paid",
        "price",
      ]);
    }
  });

  test("makes no health claim", () => {
    expect(JSON.stringify(GIFT_COPY)).not.toMatch(
      /salud|health|cortisol|inflam|toxin/i,
    );
  });

  test("status, delivery and errors in words, never the key", () => {
    expect(statusLabel(GIFT_COPY.es, "delivered")).toBe("Enviada");
    expect(statusLabel(GIFT_COPY.en, "redeemed")).toBe("Redeemed");
    expect(statusLabel(GIFT_COPY.en, "mystery")).toBe("mystery");
    expect(
      deliveryLabel(
        GIFT_COPY.es,
        { deliverOn: "2026-12-25", deliveredAt: null },
        "es",
      ),
    ).toContain("25");
    expect(
      deliveryLabel(
        GIFT_COPY.en,
        { deliverOn: null, deliveredAt: "2026-12-07T10:00:00Z" },
        "en",
      ),
    ).toContain("Sent on");
    expect(errorText(GIFT_COPY.es, "expired")).toBe(
      GIFT_COPY.es.errors.expired,
    );
    expect(errorText(GIFT_COPY.es, "something_else")).toBe(
      GIFT_COPY.es.errors.failed,
    );
  });

  test("notices come in the order of their weight", () => {
    const notices = noticesOf(
      GIFT_COPY.es,
      card({
        paymentFlag: "amount_unreadable",
        stuck: true,
        receiptPending: true,
        expired: true,
      }),
      "es",
    );
    expect(notices).toEqual([
      GIFT_COPY.es.flags.amountUnreadable,
      GIFT_COPY.es.flags.stuck,
      GIFT_COPY.es.flags.receiptPending,
      GIFT_COPY.es.flags.expired,
    ]);
    expect(noticesOf(GIFT_COPY.es, card(), "es")).toEqual([]);
  });

  test("who may be redeemed and sent again", () => {
    expect(canRedeem({ status: "paid", expired: false })).toBe(true);
    expect(canRedeem({ status: "delivered", expired: false })).toBe(true);
    expect(canRedeem({ status: "paid", expired: true })).toBe(false);
    expect(canRedeem({ status: "pending", expired: false })).toBe(false);
    expect(canResend({ status: "redeemed" })).toBe(false);
    expect(canResend({ status: "delivered" })).toBe(true);
  });

  test("fill replaces the placeholders it knows and leaves the rest", () => {
    expect(fill("a {x} b {y}", { x: 1 })).toBe("a 1 b {y}");
  });
});
