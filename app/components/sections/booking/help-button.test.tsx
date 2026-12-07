import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en/booking.json";
import es from "../../../../messages/es/booking.json";
import { HELP_STEP_IDS } from "./help";
import { BookingHelpButton } from "./help-button";

/**
 * The floating help button as markup, in both languages: where it sits, what
 * it says, where it goes and what it never carries. Which step the form hands
 * it is `help-wiring.test.ts`.
 */
const render = (stepId: string, locale: "es" | "en" = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ booking: locale === "es" ? es : en }}
    >
      <BookingHelpButton stepId={stepId} />
    </NextIntlClientProvider>,
  );

/** The link's own tag, and the text it opens WhatsApp with. */
const tag = (html: string) => html.match(/<a [^>]*>/)?.[0] ?? "";
const classes = (html: string) => tag(html).match(/class="([^"]*)"/)?.[1] ?? "";
const hrefOf = (html: string) =>
  (tag(html).match(/href="([^"]*)"/)?.[1] ?? "").replaceAll("&amp;", "&");
const textOf = (html: string) =>
  new URL(hrefOf(html)).searchParams.get("text") ?? "";

describe("the help button", () => {
  const html = render("service");

  test("is one link, opening WhatsApp in a new tab and never handing the page's address over", () => {
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).not.toContain("<button");
    expect(tag(html)).toContain('target="_blank"');
    expect(tag(html)).toContain('rel="noopener noreferrer"');
    expect(hrefOf(html).startsWith("https://wa.me/34711510031?text=")).toBe(
      true,
    );
  });

  test("says «¿Necesitas ayuda?», and a screen reader is told it opens WhatsApp in a new tab", () => {
    expect(html).toContain("¿Necesitas ayuda?");
    expect(html).toContain('<span class="sr-only"> (se abre WhatsApp');
  });

  test("in English", () => {
    const english = render("service", "en");
    expect(english).toContain("Need help?");
    expect(english).toContain('<span class="sr-only"> (opens WhatsApp');
    expect(hrefOf(english).startsWith("https://wa.me/34711510031?text=")).toBe(
      true,
    );
  });

  test("is fixed at the bottom right, 1 rem from the edges and clear of a phone's home bar and rounded corners", () => {
    const box = classes(html).split(" ");
    for (const name of [
      "fixed",
      "right-[max(1rem,env(safe-area-inset-right))]",
      "bottom-[max(1rem,calc(env(safe-area-inset-bottom)+0.5rem))]",
      "max-w-[calc(100%-2rem)]",
      "min-h-11",
      "rounded-full",
    ]) {
      expect(box).toContain(name);
    }
    // Not at the left (the cookie button) nor in the middle (the window's pill).
    expect(box.some((c) => /^(left|inset|top)-/.test(c))).toBe(false);
  });

  test("is over the page and under the site's overlays (z-50: the member warning, the payment window)", () => {
    const box = classes(html).split(" ");
    expect(box).toContain("z-40");
    expect(box).not.toContain("z-50");
  });

  test("keeps the focus ring, and its colours are tokens the palette defines", () => {
    const box = classes(html);
    expect(box).toContain("focus-visible:ring-2");
    expect(box).toContain("bg-petroleum-700");
    expect(box).toContain("text-white");
  });
});

describe("the message it opens WhatsApp with", () => {
  test("says which step she is on, with the step's own name, on every step, in Spanish", () => {
    for (const id of HELP_STEP_IDS) {
      const label = es.steps[id as keyof typeof es.steps];
      expect(textOf(render(id))).toBe(
        `Hola, necesito ayuda con mi reserva en Essentia. Estoy en el paso «${label}».`,
      );
    }
  });

  test("and in English", () => {
    for (const id of HELP_STEP_IDS) {
      const label = en.steps[id as keyof typeof en.steps];
      expect(textOf(render(id, "en"))).toBe(
        `Hello, I need help with my booking at Essentia. I am on the "${label}" step.`,
      );
    }
  });

  test("the step with an ampersand in its name survives the trip", () => {
    expect(textOf(render("datetime", "en"))).toContain('"Date & Time"');
  });

  test("each step says a different thing", () => {
    const said = HELP_STEP_IDS.map((id) => textOf(render(id)));
    expect(new Set(said).size).toBe(HELP_STEP_IDS.length);
  });

  test("an id the form does not have says the first step", () => {
    expect(textOf(render("nonsense"))).toBe(textOf(render("service")));
  });

  test("carries the step and nothing of hers: the button takes the step's id and nothing else, and reads nothing of the visitor", () => {
    const source = readFileSync(
      join(import.meta.dir, "help-button.tsx"),
      "utf8",
    );
    expect(source).toContain(
      "export function BookingHelpButton({ stepId }: { stepId: string })",
    );
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map(
      (m) => m[1],
    );
    expect(imports.sort()).toEqual(["./help", "lucide-react", "next-intl"]);
    expect(source).not.toMatch(
      /useAuth|useSearchParams|localStorage|readStorage|sessionStorage/,
    );
    // And what leaves is the step's name inside the sentence, no address, no `@`.
    for (const id of HELP_STEP_IDS) {
      expect(textOf(render(id))).not.toMatch(/@|https?:/);
    }
  });
});
