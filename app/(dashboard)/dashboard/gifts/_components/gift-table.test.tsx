import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { GiftCardView } from "@/lib/gifts/admin";
import { GIFT_COPY, fill } from "../_lib/copy";
import {
  canCancel,
  canEditRecipient,
  canRedeem,
  canRestore,
  canResend,
  deliveryLabel,
  errorText,
  filterGifts,
  noticesOf,
  isUnpaid,
  restoreFlag,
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
  resendable: true,
  redeemedBooking: null,
  paidMethod: null,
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
      onCancel={() => {}}
      onRestore={() => {}}
      onEditRecipient={() => {}}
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
        copy.cancel.action,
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

  test("what each state offers: a paid or delivered card redeems, sends and cancels; a redeemed one only goes back; the rest nothing", () => {
    const copy = GIFT_COPY.es;
    const offers = (status: string) => {
      const html = render([card({ status })], "es");
      return {
        redeem: html.includes(`>${copy.redeem.action}<`),
        resend: html.includes(`>${copy.resend.action}<`),
        cancel: html.includes(`>${copy.cancel.action}<`),
        restore: html.includes(`>${copy.restore.action}<`),
      };
    };
    for (const status of ["paid", "delivered"]) {
      expect(offers(status)).toEqual({
        redeem: true,
        resend: true,
        cancel: true,
        restore: false,
      });
    }
    expect(offers("redeemed")).toEqual({
      redeem: false,
      resend: false,
      cancel: false,
      restore: true,
    });
    for (const status of ["cancelled", "pending", "failed"]) {
      expect(offers(status)).toEqual({
        redeem: false,
        resend: false,
        cancel: false,
        restore: false,
      });
    }
  });

  test("the payment has its own column: pending for an order nobody paid, which has no state yet, and paid for the rest", () => {
    for (const locale of ["es", "en"] as const) {
      const { payment, status: states } = GIFT_COPY[locale];
      for (const status of [
        "pending",
        "failed",
        "paid",
        "delivered",
        "redeemed",
        "cancelled",
      ]) {
        const html = render([card({ status })], locale);
        const unpaid = isUnpaid({ status });
        // In the table and in the phone's list.
        const count = (text: string) =>
          html.split(`>${text}</span>`).length - 1;
        expect(count(payment.pending)).toBe(unpaid ? 2 : 0);
        expect(count(payment.paid)).toBe(unpaid ? 0 : 2);
        const state = states[status as keyof typeof states];
        if (state) expect(count(state)).toBe(2);
        else expect(html).not.toContain(`>${status}<`);
      }
    }
  });

  test("a cancelled card says the money goes back by hand, under the code's order", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render([card({ status: "cancelled" })], locale);
      expect(html).toContain(GIFT_COPY[locale].flags.cancelled);
      expect(html).toContain("12345678G001");
    }
  });

  test("with no cards the table is there, with its columns and a line that says so", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render([], locale);
      const copy = GIFT_COPY[locale];
      expect(html).toContain("<table");
      for (const label of Object.values(copy.columns)) {
        expect(html).toContain(`>${label}</th>`);
      }
      expect(html).toContain(copy.empty);
      expect(html).not.toContain("<button");
    }
  });

  test("a phone gets the same cards as a list, with the same words", () => {
    const html = render([card()], "es");
    const phone = html.slice(html.indexOf("<ul"));
    for (const text of [
      "ESS-ABCDEFGH",
      "Espira · 30 min",
      "Ana Remitente (ana@example.test)",
      "Lucía Destinataria (lucia@example.test)",
      GIFT_COPY.es.status.paid,
      `>${GIFT_COPY.es.redeem.action}<`,
      `>${GIFT_COPY.es.cancel.action}<`,
    ]) {
      expect(phone).toContain(text);
    }
  });

  test("a card paid at the centre says how, instead of a number the bank does not know", () => {
    const order = "12345678D001";
    for (const locale of ["es", "en"] as const) {
      const copy = GIFT_COPY[locale];
      const html = render(
        [card({ paidMethod: "cash", redsysOrder: order })],
        locale,
      );
      expect(html).toContain(
        fill(copy.paidAtCentre, { method: copy.methods.cash }),
      );
      expect(html).not.toContain(order);
      // Cancelled, its money goes back at the centre, not in the bank's portal.
      const cancelled = render(
        [card({ paidMethod: "card", status: "cancelled" })],
        locale,
      );
      expect(cancelled).toContain(copy.flags.cancelledDesk);
      expect(cancelled).not.toContain(copy.flags.cancelled);
    }
  });

  test("a button that waits while another call runs", () => {
    const html = renderToStaticMarkup(
      <GiftTable
        cards={[card(), card({ id: "g-2", status: "redeemed" })]}
        copy={GIFT_COPY.es}
        locale="es"
        busyId="g-1"
        onRedeem={() => {}}
        onResend={() => {}}
        onCancel={() => {}}
        onRestore={() => {}}
        onEditRecipient={() => {}}
      />,
    );
    // paid: redeem, resend, fix the email, cancel; redeemed: restore. All
    // five wait, in the table and in the phone's cards.
    expect((html.match(/disabled=""/g) ?? []).length).toBe(10);
  });

  test("«Corregir correo» is offered on a card that still works, in both languages", () => {
    expect(GIFT_COPY.es.recipient.action).toBe("Corregir correo");
    for (const locale of ["es", "en"] as const) {
      const action = `>${GIFT_COPY[locale].recipient.action}<`;
      for (const status of ["paid", "delivered"]) {
        expect(render([card({ status })], locale)).toContain(action);
      }
      expect(render([card({ expired: true })], locale)).not.toContain(action);
      for (const status of ["redeemed", "cancelled", "pending", "failed"]) {
        expect(render([card({ status })], locale)).not.toContain(action);
      }
    }
    expect(canEditRecipient({ status: "paid", expired: false })).toBe(true);
    expect(canEditRecipient({ status: "delivered", expired: true })).toBe(
      false,
    );
    expect(canEditRecipient({ status: "redeemed", expired: false })).toBe(
      false,
    );
  });

  test("an expired card is neither redeemed nor sent again", () => {
    const html = render(
      [card({ expired: true, resendable: false, status: "delivered" })],
      "es",
    );
    expect(html).not.toContain(`>${GIFT_COPY.es.redeem.action}<`);
    expect(html).not.toContain(`>${GIFT_COPY.es.resend.action}<`);
  });

  test("a redeemed card whose booking was cancelled says so beside «Reponer», in both languages", () => {
    expect(GIFT_COPY.es.flags.bookingCancelled).toBe(
      "Reserva cancelada: revisar Reponer",
    );
    expect(GIFT_COPY.en.flags.bookingCancelled).toBe(
      "Booking cancelled: check Put back",
    );
    for (const locale of ["es", "en"] as const) {
      const copy = GIFT_COPY[locale];
      const html = render(
        [card({ status: "redeemed", redeemedBooking: "cancelled" })],
        locale,
      );
      const restoreAt = html.indexOf(`>${copy.restore.action}<`);
      const flagAt = html.indexOf(copy.flags.bookingCancelled);
      expect(restoreAt).toBeGreaterThan(0);
      // In the same cell, right after the button.
      expect(flagAt).toBeGreaterThan(restoreAt);
      expect(html.slice(restoreAt, flagAt)).not.toContain("<td");

      const unread = render(
        [card({ status: "redeemed", redeemedBooking: "unreadable" })],
        locale,
      );
      expect(unread).toContain(copy.flags.bookingUnreadable);

      const standing = render([card({ status: "redeemed" })], locale);
      expect(standing).not.toContain(copy.flags.bookingCancelled);
      expect(standing).not.toContain("data-restore-flag");
    }
  });

  test("a card set for a later day offers no «Reenviar»: it goes by itself on its day", () => {
    const html = render(
      [card({ deliverOn: "2026-12-24", resendable: false })],
      "es",
    );
    expect(html).not.toContain(`>${GIFT_COPY.es.resend.action}<`);
    // It can still be redeemed or cancelled.
    expect(html).toContain(`>${GIFT_COPY.es.redeem.action}<`);
    expect(html).toContain(`>${GIFT_COPY.es.cancel.action}<`);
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
      expect(placeholders(GIFT_COPY[language].delivery.on)).toEqual(["day"]);
      expect(placeholders(GIFT_COPY[language].flags.amountMismatch)).toEqual([
        "paid",
        "price",
      ]);
      expect(placeholders(GIFT_COPY[language].cancel.prompt)).toEqual(["code"]);
      expect(placeholders(GIFT_COPY[language].cancel.late)).toEqual(["days"]);
      expect(placeholders(GIFT_COPY[language].cancel.done)).toEqual([
        "amount",
        "order",
      ]);
      expect(placeholders(GIFT_COPY[language].restore.prompt)).toEqual([
        "code",
      ]);
      expect(placeholders(GIFT_COPY[language].recipient.prompt)).toEqual([
        "code",
      ]);
      expect(placeholders(GIFT_COPY[language].cancel.doneDesk)).toEqual([
        "amount",
      ]);
      expect(placeholders(GIFT_COPY[language].paidAtCentre)).toEqual([
        "method",
      ]);
      for (const done of Object.values(GIFT_COPY[language].form.done)) {
        expect(placeholders(done)).toEqual(["code"]);
      }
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
    expect(canResend({ status: "redeemed", resendable: true })).toBe(false);
    expect(canResend({ status: "delivered", resendable: true })).toBe(true);
    expect(canResend({ status: "paid", resendable: true })).toBe(true);
    // Set for a later day, or past its last day: the server says no.
    expect(canResend({ status: "paid", resendable: false })).toBe(false);
    expect(canResend({ status: "delivered", resendable: false })).toBe(false);
  });

  test("the flag beside «Reponer» is only for a redeemed card", () => {
    expect(
      restoreFlag(GIFT_COPY.es, {
        status: "redeemed",
        redeemedBooking: "cancelled",
      }),
    ).toBe(GIFT_COPY.es.flags.bookingCancelled);
    expect(
      restoreFlag(GIFT_COPY.es, {
        status: "paid",
        redeemedBooking: "cancelled",
      }),
    ).toBeNull();
    expect(
      restoreFlag(GIFT_COPY.en, { status: "redeemed", redeemedBooking: null }),
    ).toBeNull();
  });

  test("an unpaid order is one waiting for the bank or refused by it, and nothing else", () => {
    expect(
      [
        "pending",
        "failed",
        "paid",
        "delivered",
        "redeemed",
        "cancelled",
      ].filter((status) => isUnpaid({ status })),
    ).toEqual(["pending", "failed"]);
  });

  test("the filters, by payment and by state, each one asked only when in use", () => {
    const cards = ["pending", "failed", "paid", "delivered", "cancelled"].map(
      (status) => ({ status }),
    );
    const left = (filters: Parameters<typeof filterGifts>[1]) =>
      filterGifts(cards, filters).map(({ status }) => status);
    expect(left({})).toHaveLength(5);
    expect(left({ payment: "", status: "" })).toHaveLength(5);
    expect(left({ payment: "pending" })).toEqual(["pending", "failed"]);
    expect(left({ payment: "paid" })).toEqual([
      "paid",
      "delivered",
      "cancelled",
    ]);
    expect(left({ payment: "paid", status: "delivered" })).toEqual([
      "delivered",
    ]);
    expect(left({ payment: "pending", status: "paid" })).toEqual([]);
  });

  test("who may be cancelled and who may be put back", () => {
    for (const status of ["paid", "delivered"]) {
      expect(canCancel({ status })).toBe(true);
      expect(canRestore({ status })).toBe(false);
    }
    expect(canCancel({ status: "redeemed" })).toBe(false);
    expect(canRestore({ status: "redeemed" })).toBe(true);
    for (const status of ["pending", "failed", "cancelled"]) {
      expect(canCancel({ status })).toBe(false);
      expect(canRestore({ status })).toBe(false);
    }
  });

  test("every server answer of the two new actions has a line, in both languages", () => {
    for (const language of ["es", "en"] as const) {
      for (const key of [
        "not_cancellable",
        "already_cancelled",
        "already_redeemed",
        "not_redeemed",
        "booking_active",
        "expired",
        "scheduled",
        "in_progress",
        "not_editable",
        "not_giftable",
        "price_changed",
        "rate_limited",
        "not_found",
        "timeout",
        "forbidden",
        "invalid",
        "failed",
      ]) {
        expect(errorText(GIFT_COPY[language], key)).toBe(
          (GIFT_COPY[language].errors as Record<string, string>)[key],
        );
      }
    }
  });

  test("fill replaces the placeholders it knows and leaves the rest", () => {
    expect(fill("a {x} b {y}", { x: 1 })).toBe("a 1 b {y}");
  });
});
