import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { PAY_LINK_BLOCKERS, type PayLinkBlocker } from "./pay-link";
import { PayLinkSwitch } from "./pay-link-switch";

/**
 * «Cobrar por enlace de pago»: what the switch says when it can be used, when
 * it is on (the counter's money is locked and why) and for each reason it is
 * locked. Both languages.
 */

function render(
  locale: "es" | "en",
  props: { checked?: boolean; blocker?: PayLinkBlocker | null },
): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <PayLinkSwitch
        checked={props.checked ?? false}
        blocker={props.blocker ?? null}
        onToggle={() => {}}
      />
    </NextIntlClientProvider>,
  );
}

const html = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

describe("the payment link switch", () => {
  test("off and available: the label and the one-line help, a live switch", () => {
    const out = render("es", {});
    expect(out).toContain('role="switch"');
    expect(out).toContain('aria-checked="false"');
    expect(out).not.toContain("disabled");
    expect(out).toContain("Cobrar por enlace de pago");
    expect(out).toContain(
      html(
        "La reserva queda pendiente de pago y se genera un enlace de 24 horas para enviárselo a la clienta. Solo en el centro.",
      ),
    );
    // Nothing to explain yet.
    expect(out).not.toContain("<p id=");
  });

  test("on: it says nothing is taken at the counter and why", () => {
    const out = render("es", { checked: true });
    expect(out).toContain('aria-checked="true"');
    expect(out).toContain("no se cobra nada en el mostrador");
    expect(out).toContain("aria-describedby");
    const en_ = render("en", { checked: true });
    expect(en_).toContain("nothing is taken at the counter");
  });

  test.each(PAY_LINK_BLOCKERS)(
    "%s: locked, off, and the reason is written under it in both languages",
    (blocker) => {
      for (const locale of ["es", "en"] as const) {
        const out = render(locale, { blocker });
        expect(out).toContain("disabled");
        expect(out).toContain('aria-checked="false"');
        const messages = locale === "es" ? es : en;
        const reason = (
          messages.bookings.payLink.switch.blocked as Record<string, string>
        )[blocker]!;
        expect(out).toContain(html(reason));
        expect(out).not.toContain("blocked.");
      }
    },
  );

  test("English label", () => {
    expect(render("en", {})).toContain("Charge by payment link");
  });
});
