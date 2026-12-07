import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en/booking.json";
import es from "../../../../messages/es/booking.json";
import { BookingWays } from "./booking-ways";

/**
 * The two ways to book, as markup, in both languages. The texts are the ones
 * of the meeting's recording (`docs/plans/2026-12-07-correcciones-web-source.md`,
 * last section), copied word for word, until Yuli's document arrives.
 */
const render = (locale: "es" | "en" = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ booking: locale === "es" ? es : en }}
    >
      <BookingWays />
    </NextIntlClientProvider>,
  );

const linkOf = (html: string) => html.match(/<a [^>]*>/)?.[0] ?? "";
const hrefOf = (html: string) =>
  (linkOf(html).match(/href="([^"]*)"/)?.[1] ?? "").replaceAll("&amp;", "&");

describe("the two ways to book, in Spanish", () => {
  const html = render();

  test("two ways, each with its own heading: «Reserva online» and «Asesoramiento personalizado»", () => {
    expect(html.match(/<h2 /g)).toHaveLength(2);
    expect(html).toMatch(/<h2[^>]*>Reserva online<\/h2>/);
    expect(html).toMatch(/<h2[^>]*>Asesoramiento personalizado<\/h2>/);
    expect(html.indexOf("Reserva online")).toBeLessThan(
      html.indexOf("Asesoramiento personalizado"),
    );
  });

  test("each is a labelled section, and the labels point at the headings that are there", () => {
    for (const id of ["booking-way-online", "booking-way-advice"]) {
      expect(html).toContain(`aria-labelledby="${id}"`);
      expect(html).toMatch(new RegExp(`<h2 id="${id}"`));
    }
  });

  test("the texts are the meeting's, word for word", () => {
    expect(html).toContain(
      "Elige tu tratamiento y reserva el momento que prefieras",
    );
    expect(html).toContain(
      "¿No sabes qué tratamiento elegir? Permítenos conocer tus necesidades y orientarte hacia la experiencia de cuidado más adecuada para ti",
    );
  });

  test("the only button is «Consultar por WhatsApp», a link to the centre's WhatsApp in a new tab", () => {
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).not.toContain("<button");
    expect(html).toContain("Consultar por WhatsApp");
    const tag = linkOf(html);
    expect(tag).toContain('target="_blank"');
    expect(tag).toContain('rel="noopener noreferrer"');
    expect(hrefOf(html).startsWith("https://wa.me/34711510031?text=")).toBe(
      true,
    );
  });

  test("its name starts with what it shows and says that it opens WhatsApp in a new tab", () => {
    expect(linkOf(html)).toContain(
      'aria-label="Consultar por WhatsApp (se abre WhatsApp en una pestaña nueva)"',
    );
  });

  test("opens with a first message already written, in Spanish", () => {
    expect(new URL(hrefOf(html)).searchParams.get("text")).toBe(
      "Hola, me gustaría recibir asesoramiento personalizado para elegir mi tratamiento en Essentia.",
    );
  });

  test("only the second card has a button: the first is the form under it, which nothing here hides", () => {
    const [first, second] = html.split("</section>");
    expect(first).not.toContain("<a ");
    expect(second).toContain("<a ");
  });

  test("the cards stack on a phone and sit side by side from md up", () => {
    expect(html).toMatch(/class="[^"]*\bgrid\b[^"]*\bmd:grid-cols-2\b/);
  });
});

describe("the two ways to book, in English", () => {
  const html = render("en");

  test("both headings, the two texts and the button", () => {
    expect(html).toMatch(/<h2[^>]*>Book online<\/h2>/);
    expect(html).toMatch(/<h2[^>]*>Personalised advice<\/h2>/);
    expect(html).toContain(
      "Choose your treatment and book the moment you prefer",
    );
    expect(html).toContain("Ask us on WhatsApp");
    expect(linkOf(html)).toContain(
      'aria-label="Ask us on WhatsApp (opens WhatsApp in a new tab)"',
    );
  });

  test("opens WhatsApp with the same number and a first message in English", () => {
    const url = new URL(hrefOf(html));
    expect(url.origin + url.pathname).toBe("https://wa.me/34711510031");
    expect(url.searchParams.get("text")).toBe(
      "Hello, I would like personalised advice to choose my treatment at Essentia.",
    );
  });
});

describe("what the two ways never say", () => {
  test("no price or euro sign, and nothing about health", () => {
    for (const html of [render("es"), render("en")]) {
      const text = html.replace(/<[^>]*>/g, " ");
      expect(text).not.toMatch(/€|\beur\b|\d/i);
      expect(text).not.toMatch(
        /salud|health|clínic|clinic|médic|medical|cortisol|inflam|toxin|grasa|\bfat\b/i,
      );
    }
  });
});
