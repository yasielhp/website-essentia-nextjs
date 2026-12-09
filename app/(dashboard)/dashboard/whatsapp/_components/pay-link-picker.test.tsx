import { describe, expect, test } from "bun:test";
import { PAY_LINK_NOTICES } from "../_lib/pay-link";
import type { PayableBooking } from "../_lib/payable-bookings";
import { PayLinkPicker } from "./pay-link-picker";
import { render, textOf } from "./test-render";

/**
 * The list of bookings for a payment link, drawn to markup: what each booking
 * says, that nothing in it can send the reply form, what it does while a link
 * is being made, and a refusal said in words in both languages.
 */

const BOOKINGS: PayableBooking[] = [
  {
    id: "b1",
    serviceId: "manual-therapies",
    serviceTitle: "Manual Therapies",
    date: "2026-12-12",
    time: "10:00",
    startsAt: Date.parse("2026-12-12T10:00:00Z"),
  },
  {
    id: "b2",
    serviceId: "facial-therapies",
    serviceTitle: "Therapeutic Facials",
    date: "2026-12-19",
    time: "16:30",
    startsAt: Date.parse("2026-12-19T16:30:00Z"),
  },
];

function picker(
  over: Partial<Parameters<typeof PayLinkPicker>[0]> = {},
  locale: "es" | "en" = "es",
) {
  return render(
    <PayLinkPicker
      bookings={BOOKINGS}
      busyId={null}
      disabled={false}
      notice={null}
      locale={locale}
      onPick={() => {}}
      onCancel={() => {}}
      {...over}
    />,
    locale,
  );
}

const BOOKING_BUTTONS = /<button[^>]*data-pay-booking="[^"]*"[^>]*>/g;

describe("the list of bookings", () => {
  test("each booking says its treatment, its day and its hour, in the dashboard's language", () => {
    const text = textOf(picker());
    expect(text).toContain("Terapias manuales");
    expect(text).toContain("sábado 12 de diciembre a las 10:00");
    expect(text).toContain("Faciales terapéuticos");
    expect(text).toContain("sábado 19 de diciembre a las 16:30");
    expect(textOf(picker({}, "en"))).toContain(
      "Manual Therapies Saturday 12 December at 10:00",
    );
  });

  test("it is a labelled group that asks which booking the link is for", () => {
    const html = picker();
    expect(html).toMatch(/role="group"[^>]*aria-labelledby="[^"]+"/);
    expect(textOf(html)).toContain("¿Para qué reserva es el enlace de pago?");
    expect(textOf(picker({}, "en"))).toContain(
      "Which booking is the payment link for?",
    );
  });

  test("one button per booking, none of them able to send the reply form", () => {
    const html = picker();
    const buttons = html.match(BOOKING_BUTTONS) ?? [];
    expect(buttons).toHaveLength(2);
    // Every button of the group, the cancel one too.
    const all = html.match(/<button\b[^>]*>/g) ?? [];
    expect(all).toHaveLength(3);
    for (const button of all) expect(button).toContain('type="button"');
    expect(html).not.toContain('type="submit"');
    for (const button of buttons) expect(button).not.toContain('disabled=""');
  });

  test("it says the text is only added to the message, never sent, and how long the link works", () => {
    expect(textOf(picker())).toContain("no se envía solo");
    expect(textOf(picker())).toContain("24 horas");
    expect(textOf(picker({}, "en"))).toContain("not sent by itself");
  });

  test("a booking's name is drawn as text", () => {
    const html = picker({
      bookings: [
        { ...BOOKINGS[0]!, serviceId: null, serviceTitle: "<b>x</b>" },
      ],
    });
    expect(html).not.toContain("<b>x");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("while a link is being made", () => {
  test("every booking waits, the one pressed says so, and nothing can be cancelled", () => {
    const html = picker({ busyId: "b1" });
    for (const button of html.match(BOOKING_BUTTONS) ?? []) {
      expect(button).toContain('disabled=""');
    }
    expect(html).toMatch(/data-pay-booking="b1"[^>]*aria-busy="true"/);
    expect(html).not.toMatch(/data-pay-booking="b2"[^>]*aria-busy/);
    expect(textOf(html)).toContain("Creando el enlace de pago…");
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>\s*Cancelar/);
  });

  test("a refusal is not shown while it waits", () => {
    expect(picker({ busyId: "b1", notice: "failed" })).not.toContain(
      'role="alert"',
    );
  });

  test("something else going out (a send) holds every booking too", () => {
    for (const button of picker({ disabled: true }).match(BOOKING_BUTTONS) ??
      []) {
      expect(button).toContain('disabled=""');
    }
  });
});

describe("what is said when the link was not made", () => {
  test("no refusal, no alert", () => {
    expect(picker()).not.toContain('role="alert"');
  });

  test("each refusal is an alert with words in both languages, never its key", () => {
    for (const notice of PAY_LINK_NOTICES) {
      for (const locale of ["es", "en"] as const) {
        const html = picker({ notice }, locale);
        expect(html).toContain('role="alert"');
        expect(textOf(html)).not.toContain(`errors.${notice}`);
        expect(textOf(html)).not.toContain("payLink");
      }
    }
  });

  test("the list stays, to try again or to choose another", () => {
    const html = picker({ notice: "already_paid" });
    expect(html.match(BOOKING_BUTTONS)).toHaveLength(2);
    expect(textOf(html)).toContain("ya tiene un pago");
    expect(textOf(picker({ notice: "not_centre" }))).toContain(
      "solo vale para reservas en el centro",
    );
    expect(textOf(picker({ notice: "past" }, "en"))).toContain(
      "already started",
    );
  });
});
