import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../../messages/en/dashboard.json";
import es from "../../../../../messages/es/dashboard.json";

/**
 * What the tests of the inbox's components stand on, for tests only: nothing
 * in the app imports this file. Renders a component to static markup inside
 * the dashboard's own provider, with the real messages of either language, so
 * a test reads what the administrator would read.
 */
export function render(
  node: React.ReactNode,
  locale: "es" | "en" = "es",
): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      {node}
    </NextIntlClientProvider>,
  );
}

/** The visible text of some markup: tags dropped, the entities React wrote read back as the characters they stand for. */
export function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** The names of the elements in some markup: what a test compares to see that nothing was added by a stranger's text. */
export function tagsOf(html: string): Set<string> {
  return new Set(
    [...html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)/g)].map((m) =>
      m[1]!.toLowerCase(),
    ),
  );
}

/** Whether any element of the markup carries this attribute (not text that merely spells it). */
export function hasAttribute(html: string, name: string): boolean {
  return new RegExp(`<[^>]*\\s${name}=`, "i").test(html);
}
