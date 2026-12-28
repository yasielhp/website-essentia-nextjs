import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en/booking.json";
import es from "../../../../messages/es/booking.json";
import { PayInFullNote } from "./pay-in-full-note";

/**
 * The pay-in-full explanation as markup, in both languages. Its Spanish is the
 * text of the meeting (`docs/plans/2026-12-07-correcciones-web-source.md`),
 * PROVISIONAL until Yuli confirms it: copied word for word, which this pins.
 */
const render = (
  locale: "es" | "en" = "es",
  align?: "left" | "center",
): string =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ booking: locale === "es" ? es : en }}
    >
      <PayInFullNote align={align} />
    </NextIntlClientProvider>,
  );

const SOURCE_ES =
  "Un tiempo exclusivamente para ti. Cada experiencia cuenta con un espacio cuidadosamente preparado y una terapeuta especializada. Al formalizar tu reserva, ese espacio, ese tiempo y toda nuestra atención quedan reservados exclusivamente para ti.";

describe("the pay-in-full note", () => {
  test("says, in Spanish, exactly what the meeting wrote: a heading (its full stop dropped, as every heading's) and the rest", () => {
    expect(`${es.payInFull.heading}. ${es.payInFull.body}`).toBe(SOURCE_ES);
    const html = render();
    expect(html).toContain(">Un tiempo exclusivamente para ti<");
    expect(html).toContain(es.payInFull.body);
  });

  test("says the same in English, whole", () => {
    const html = render("en");
    expect(html).toContain(">A time exclusively for you<");
    expect(html).toContain(
      "Every experience has a carefully prepared space and a specialist therapist. When you complete your booking, that space, that time and all our attention are reserved exclusively for you.",
    );
  });

  test("is two paragraphs, the heading first, in a block of its own", () => {
    const html = render();
    expect(html.match(/<p /g)).toHaveLength(2);
    expect(html).toContain("data-pay-in-full-note");
    expect(html.indexOf("exclusivamente para ti<")).toBeLessThan(
      html.indexOf("Cada experiencia"),
    );
  });

  test("left-aligned by default, centred where the page asks (the confirmation)", () => {
    expect(render()).toContain("text-left");
    expect(render("es", "center")).toContain("text-center");
    expect(render("es", "center")).not.toContain("text-left");
  });

  test("says nothing about a price, a percentage or a discount, and nothing about health", () => {
    for (const html of [render("es"), render("en")]) {
      const text = html.replace(/<[^>]*>/g, " ");
      expect(text).not.toMatch(/€|%|\d|descuento|discount/i);
      expect(text).not.toMatch(/salud|health|clínic|clinic|médic|medical/i);
    }
  });
});
