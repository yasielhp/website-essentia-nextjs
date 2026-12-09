import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../messages/es/common.json";
import en from "../../../messages/en/common.json";
import Newsletter from "./newsletter";

/**
 * The footer's newsletter form links the privacy page in the visitor's
 * language, as the capture window's consent box does (`getPathname`): its two
 * links (beside the consent box and in the data-protection fold) were a plain
 * `/privacy`, which opened the English page from a Spanish form.
 */

const render = (locale: "es" | "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ common: locale === "es" ? es : en }}
      onError={(error) => {
        throw error;
      }}
    >
      <Newsletter />
    </NextIntlClientProvider>,
  );

const privacyLinks = (html: string) =>
  [...html.matchAll(/href="([^"]*privacy[^"]*)"/g)].map((m) => m[1]);

describe("the newsletter form's privacy links", () => {
  test("Spanish: both go to /es/privacy", () => {
    expect(privacyLinks(render("es"))).toEqual(["/es/privacy", "/es/privacy"]);
  });

  test("English: both go to /privacy", () => {
    expect(privacyLinks(render("en"))).toEqual(["/privacy", "/privacy"]);
  });
});
