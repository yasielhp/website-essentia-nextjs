import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import en from "../../../../../messages/en/dashboard.json";
import es from "../../../../../messages/es/dashboard.json";
import type { GiftCardView } from "@/lib/gifts/admin";
import { GIFT_COPY, fill } from "../_lib/copy";
import {
  canCancel,
  canEdit,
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
import type { GiftCardDetail } from "@/lib/gifts/admin";
import { GiftEditForm } from "./gift-edit-form";
import {
  canChange,
  GIFT_ROWS,
  GiftHeader,
  GiftRows,
  GiftStrip,
} from "./gift-sheet";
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
    <GiftTable cards={cards} copy={GIFT_COPY[locale]} locale={locale} />,
  );

const detail = (over: Partial<GiftCardDetail> = {}): GiftCardDetail => ({
  ...card(),
  message: "Para ti",
  createdAt: "2026-12-07T09:59:00.000Z",
  tierId: "t-1",
  redeemedBookingId: null,
  valueCents: 7000,
  extras: [],
  deliverOnEditable: true,
  ...over,
});

/** The page of a card with nothing being asked or changed. */
const page = (over: Partial<GiftCardDetail>, locale: "es" | "en" = "es") => {
  const said = { card: detail(over), copy: GIFT_COPY[locale] };
  const nothing = () => {};
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <GiftHeader
        {...said}
        busy={false}
        onResend={nothing}
        onCancel={nothing}
      />
      <GiftStrip {...said} locale={locale} />
      <GiftRows
        {...said}
        locale={locale}
        open={null}
        panel={null}
        onOpen={nothing}
      />
    </NextIntlClientProvider>,
  );
};

/** What the buttons say, in their order (a button's text is split for its hover effect). */
const buttons = (html: string) =>
  html
    .split("<button")
    .slice(1)
    .map((rest) =>
      `<button${rest.slice(0, rest.indexOf("</button>"))}`
        .replace(/<[^>]+>/g, "")
        .trim(),
    );

describe("the gift cards table", () => {
  for (const locale of ["es", "en"] as const) {
    test(`${locale}: code, treatment, addresses, status and expiry, one line each; the rest is on the page`, () => {
      const html = render([card()], locale);
      const copy = GIFT_COPY[locale];
      for (const text of [
        "ESS-ABCDEFGH",
        "Espira",
        "ana@example.test",
        "lucia@example.test",
        copy.status.paid,
        copy.columns.code,
      ]) {
        expect(html).toContain(text);
      }
      for (const text of [
        "12345678G001",
        "30 min",
        "Ana Remitente",
        "Lucía Destinataria",
        copy.columns.delivery,
        copy.delivery.immediate,
      ]) {
        expect(html).not.toContain(text);
      }
    });
  }

  test("what a person typed is drawn as text, never as markup", () => {
    const html = render(
      [
        card({
          senderEmail: "<script>alert(1)</script>",
          recipientEmail: '"><img src=x onerror=1>',
          treatmentName: "A & B",
        }),
      ],
      "es",
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A &amp; B");
    // The only links are the row's own, in the table and on the phone.
    expect((html.match(/<a /g) ?? []).length).toBe(2);
    expect((html.match(/href="\/dashboard\/gifts\/g-1"/g) ?? []).length).toBe(
      2,
    );
    expect(html).not.toContain("mailto:");
  });

  test("«Estado» is the first column and there is none of actions; no button at all", () => {
    for (const locale of ["es", "en"] as const) {
      const c = GIFT_COPY[locale].columns;
      const html = render([card()], locale);
      expect(
        [...html.matchAll(/<th scope="col"[^>]*>([^<]*)<\/th>/g)].map(
          (m) => m[1],
        ),
      ).toEqual([c.status, c.code, c.treatment, c.from, c.to, c.expires]);
      expect(html).not.toContain("<button");
    }
  });

  test("each row is the link to its card's page, named by its code or, unpaid, by its order", () => {
    const html = render(
      [card(), card({ id: "g-2", code: null, status: "pending" })],
      "es",
    );
    expect(html).toContain('href="/dashboard/gifts/g-1"');
    expect(html).toContain('href="/dashboard/gifts/g-2"');
    expect(html).toContain('aria-label="Abrir la tarjeta ESS-ABCDEFGH"');
    expect(html).toContain('aria-label="Abrir la tarjeta 12345678G001"');
    expect(html).toContain("data-row-link");
  });

  test("no payment column: an order nobody paid is «Pendiente» in its state", () => {
    for (const locale of ["es", "en"] as const) {
      const { status: states } = GIFT_COPY[locale];
      for (const [status, words] of [
        ["pending", states.pending],
        ["failed", states.pending],
        ["paid", states.paid],
        ["delivered", states.delivered],
        ["redeemed", states.redeemed],
        ["cancelled", states.cancelled],
      ] as const) {
        const html = render([card({ status })], locale);
        // In the table and in the phone's list.
        expect(html.split(`>${words}</span>`)).toHaveLength(3);
      }
    }
  });

  test("a cancelled card says the money goes back by hand", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render([card({ status: "cancelled" })], locale);
      expect(html).toContain(GIFT_COPY[locale].flags.cancelled);
    }
  });

  test("with no cards the table is there, with its columns and a line that says so", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render([], locale);
      const copy = GIFT_COPY[locale];
      expect(html).toContain("<table");
      for (const label of Object.values(copy.columns)) {
        if (label === copy.columns.delivery || label === copy.columns.payment)
          continue;
        expect(html).toContain(`>${label}</th>`);
      }
      expect(html).toContain(copy.empty);
      expect(html).not.toContain("<a ");
    }
  });

  test("a phone gets the same cards as a list, with the same words", () => {
    const html = render([card()], "es");
    const phone = html.slice(html.indexOf("<ul"));
    for (const text of [
      "ESS-ABCDEFGH",
      "Espira",
      "ana@example.test",
      "lucia@example.test",
      GIFT_COPY.es.status.paid,
    ]) {
      expect(phone).toContain(text);
    }
  });

  test("a card paid at the centre says how, instead of a number the bank does not know", () => {
    const order = "12345678D001";
    for (const locale of ["es", "en"] as const) {
      const copy = GIFT_COPY[locale];
      const html = page({ paidMethod: "cash", redsysOrder: order }, locale);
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

  test("a redeemed card whose booking was cancelled says so under its status, in both languages", () => {
    expect(GIFT_COPY.es.flags.bookingCancelled).toBe(
      "Reserva cancelada: revisa si se repone",
    );
    expect(GIFT_COPY.en.flags.bookingCancelled).toBe(
      "Booking cancelled: check whether to put it back",
    );
    for (const locale of ["es", "en"] as const) {
      const copy = GIFT_COPY[locale];
      const html = render(
        [card({ status: "redeemed", redeemedBooking: "cancelled" })],
        locale,
      );
      // In the table and on the phone.
      expect(html.split(copy.flags.bookingCancelled)).toHaveLength(3);

      const unread = render(
        [card({ status: "redeemed", redeemedBooking: "unreadable" })],
        locale,
      );
      expect(unread).toContain(copy.flags.bookingUnreadable);

      const standing = render([card({ status: "redeemed" })], locale);
      expect(standing).not.toContain(copy.flags.bookingCancelled);
    }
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

describe("a card's own page", () => {
  const changes = (over: Partial<GiftCardDetail>) =>
    GIFT_ROWS.filter((row) => canChange(detail(over), row));

  test("«Reenviar» and «Anular» at the top, no «Editar», and «Cambiar» at the end of each line that can change", () => {
    for (const locale of ["es", "en"] as const) {
      const copy = GIFT_COPY[locale];
      const change = (locale === "es" ? es : en).bookings.form.change;
      const said = buttons(page({}, locale));
      expect(said).toHaveLength(2 + GIFT_ROWS.length);
      expect(said[0]).toContain(copy.resend.action);
      expect(said[1]).toContain(copy.cancel.action);
      expect(said.slice(2)).toEqual(GIFT_ROWS.map(() => change));
    }
  });

  test("what each state lets change", () => {
    expect(changes({ status: "paid" })).toEqual([...GIFT_ROWS]);
    expect(changes({ status: "delivered", deliverOnEditable: false })).toEqual([
      "status",
      "treatment",
      "to",
      "from",
      "message",
    ]);
    // Put back, and nothing else.
    expect(changes({ status: "redeemed" })).toEqual(["status"]);
    for (const status of ["cancelled", "pending", "failed"]) {
      expect(changes({ status })).toEqual([]);
      expect(page({ status })).not.toContain("<button");
    }
    // Past its last day only the cancellation is left.
    const expired = { expired: true, resendable: false };
    expect(changes(expired)).toEqual([]);
    expect(buttons(page(expired))).toHaveLength(1);
    // Set for a later day: it goes by itself.
    expect(buttons(page({ resendable: false })).join()).not.toContain(
      GIFT_COPY.es.resend.action,
    );
  });

  test("everything known about it once, its state first among the lines, and the booking it was redeemed for", () => {
    const copy = GIFT_COPY.es;
    const html = page({});
    for (const text of [
      "Espira · 30 min",
      "70",
      "Lucía Destinataria · lucia@example.test",
      "Ana Remitente · ana@example.test",
      "Para ti",
      copy.detail.dedication,
      copy.detail.created,
      copy.delivery.immediate,
    ]) {
      expect(html).toContain(text);
    }
    expect(html.split(copy.status.paid)).toHaveLength(2);
    expect(html.indexOf(copy.status.paid)).toBeLessThan(
      html.indexOf("Lucía Destinataria"),
    );
    expect(html).not.toContain("/dashboard/bookings/");
    const redeemed = page({
      status: "redeemed",
      redeemedAt: "2026-12-20T10:00:00Z",
      redeemedBookingId: "b-1",
    });
    expect(redeemed).toContain('href="/dashboard/bookings/b-1"');
    expect(redeemed).toContain("20 de diciembre de 2026");
  });

  test("a difference paid since is said beside the price", () => {
    const plain = page({}).replace(/\s/g, " ");
    const html = page({
      valueCents: 9500,
      extras: [{ cents: 2500, method: "cash" }],
    }).replace(/\s/g, " ");
    expect(plain).not.toContain(" + ");
    expect(html).toMatch(/70[^<]* \+ 25/);
  });

  test("each line asks only for its own fields; the sender's address is never one", () => {
    const form = (
      row: Parameters<typeof GiftEditForm>[0]["row"],
      over: Partial<GiftCardDetail> = {},
    ) =>
      renderToStaticMarkup(
        <GiftEditForm
          card={detail(over)}
          row={row}
          title="—"
          copy={GIFT_COPY.es}
          busy={false}
          onSave={() => {}}
          onBack={() => {}}
        />,
      );
    const names = (html: string) =>
      [...html.matchAll(/name="(\w+)"/g)].map((m) => m[1]);
    expect(names(form("to"))).toEqual(["recipientName", "recipientEmail"]);
    expect(names(form("from"))).toEqual(["senderName"]);
    expect(names(form("message"))).toEqual(["message"]);
    expect(names(form("delivery"))).toEqual(["deliverOn"]);
    expect(form("from")).not.toContain("ana@example.test");
    expect(form("to")).not.toContain(GIFT_COPY.es.edit.sent);
    expect(form("to", { deliveredAt: "2026-12-07T10:00:00Z" })).toContain(
      GIFT_COPY.es.edit.sent,
    );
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
      expect(placeholders(GIFT_COPY[language].openRow)).toEqual(["code"]);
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
    expect(canEdit({ status: "paid", expired: false })).toBe(true);
    expect(canEdit({ status: "delivered", expired: true })).toBe(false);
    expect(canEdit({ status: "redeemed", expired: false })).toBe(false);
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

  test("the filter by state: pending takes in the refused, and an empty one asks nothing", () => {
    const cards = ["pending", "failed", "paid", "delivered", "cancelled"].map(
      (status) => ({ status }),
    );
    const left = (filters: Parameters<typeof filterGifts>[1]) =>
      filterGifts(cards, filters).map(({ status }) => status);
    expect(left({})).toHaveLength(5);
    expect(left({ status: "" })).toHaveLength(5);
    expect(left({ status: "pending" })).toEqual(["pending", "failed"]);
    expect(left({ status: "delivered" })).toEqual(["delivered"]);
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
        "day_locked",
        "not_giftable",
        "price_changed",
        "treatment_changed",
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
