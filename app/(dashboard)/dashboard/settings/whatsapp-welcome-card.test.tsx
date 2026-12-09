import { afterAll, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../messages/es/dashboard.json";
import en from "../../../../messages/en/dashboard.json";
import {
  WELCOME_AFTER_SILENCE_DAYS,
  WELCOME_OFF,
  type WelcomeSetting,
} from "@/lib/whatsapp/inbox/welcome-rules";

// The card is drawn without a mounted app: the router's hooks are replaced and
// the real module put back afterwards (`mock.module` is process-wide).
const realNavigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
});
const { WhatsAppWelcomeView } = await import("./whatsapp-welcome-card");

/**
 * «Bienvenida automática de WhatsApp» in Settings, drawn on the server in both
 * languages and in every state it can be in. A translation key that is missing
 * throws, so every word exists in Spanish and in English. What a save DOES is
 * the server's (`welcome-settings.test.ts`).
 */

type Locale = "es" | "en";
const MESSAGES = { es, en };
const LOCALES: Locale[] = ["es", "en"];

const render = (node: ReactNode, locale: Locale = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: MESSAGES[locale] }}
      onError={(error) => {
        throw error;
      }}
    >
      {node}
    </NextIntlClientProvider>,
  );

const GOOD: WelcomeSetting = {
  enabled: true,
  es: "Hola, gracias por escribir a Essentia.",
  en: "Hello, thank you for writing to Essentia.",
};

const view = (
  over: Partial<Parameters<typeof WhatsAppWelcomeView>[0]> = {},
  locale: Locale = "es",
) =>
  render(
    <WhatsAppWelcomeView
      load="ready"
      draft={WELCOME_OFF}
      dirty={false}
      busy={false}
      notice={null}
      onChange={() => {}}
      onSave={() => {}}
      onRetry={() => {}}
      onReplace={() => {}}
      {...over}
    />,
    locale,
  );

describe("the card, in both languages", () => {
  for (const locale of LOCALES) {
    test(`${locale}: every state draws without a missing word`, () => {
      for (const load of [
        "loading",
        "ready",
        "unreadable",
        "replacing",
        "failed",
      ] as const) {
        expect(() => view({ load }, locale)).not.toThrow();
      }
      for (const notice of [
        "saved",
        "invalid",
        "failed",
        "forbidden",
      ] as const) {
        expect(() => view({ notice }, locale)).not.toThrow();
      }
      expect(() =>
        view({ draft: GOOD, dirty: true, busy: true }, locale),
      ).not.toThrow();
    });
  }

  test("says what it is, when it is sent and what it is not", () => {
    const html = view();
    expect(html).toContain("Bienvenida automática de WhatsApp");
    expect(html).toContain(
      `después de ${WELCOME_AFTER_SILENCE_DAYS} días sin hablar`,
    );
    expect(html).toContain("No cuenta como respuesta");
    expect(html).toContain("No se envía a quien ha escrito BAJA o STOP");
    const english = view({}, "en");
    expect(english).toContain("Automatic WhatsApp welcome");
    expect(english).toContain(
      `after ${WELCOME_AFTER_SILENCE_DAYS} days of silence`,
    );
    expect(english).toContain("does not count as an answer");
  });
});

describe("what it shows", () => {
  test("the setting of a database that never saw it is off, with empty texts and the Save button waiting for a change", () => {
    const html = view();
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="false"');
    expect((html.match(/<textarea/g) ?? []).length).toBe(2);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*\sdisabled=""/);
    // Off: no warning about empty languages.
    expect(html).not.toContain("falta el texto");
  });

  test("on with a language empty, it says that language sends nothing", () => {
    const html = view({ draft: { ...GOOD, en: "" } });
    expect(html).toContain("falta el texto en: inglés");
    expect(view({ draft: { ...GOOD, es: "", en: "" } })).toContain(
      "falta el texto en: español, inglés",
    );
    expect(view({ draft: GOOD })).not.toContain("falta el texto");
    expect(view({ draft: { ...GOOD, en: "" } }, "en")).toContain(
      "the text is missing in: English",
    );
  });

  test("the texts are drawn as the text they are, and the counter says how much is left", () => {
    const html = view({
      draft: { ...GOOD, es: "<b>Hola</b> & adiós" },
    });
    expect(html).toContain("&lt;b&gt;Hola&lt;/b&gt; &amp; adiós");
    expect(html).not.toContain("<b>Hola</b>");
    expect(html).toContain("19 / 1000");
  });

  test("changes enable Save, and a save in progress disables everything", () => {
    expect(view({ draft: GOOD, dirty: true })).not.toMatch(
      /<button[^>]*type="submit"[^>]*\sdisabled=""/,
    );
    const busy = view({ draft: GOOD, dirty: true, busy: true });
    expect(busy).toContain("Guardando…");
    expect(busy).toMatch(/<textarea[^>]*\sdisabled=""/);
  });

  test("a stored row that cannot be read is said, with no form until «Reemplazar» is pressed", () => {
    const html = view({ load: "unreadable" });
    expect(html).toContain("Lo guardado no se puede leer");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain('role="switch"');
    // Nothing to try again: reading it again would say the same. The way out
    // is to replace it, on purpose.
    expect(html).not.toContain("Reintentar");
    expect(html).toContain("Reemplazar");
    expect(view({ load: "unreadable" }, "en")).toContain("Replace");
  });

  test("replacing it opens the form, empty, with a note that saving replaces what could not be read", () => {
    const html = view({ load: "replacing", dirty: true });
    expect(html).toContain("al guardar, sustituye a lo que no se podía leer");
    expect((html.match(/<textarea/g) ?? []).length).toBe(2);
    expect(html).toContain('aria-checked="false"');
    // Saving switched off and empty is a replacement too.
    expect(html).not.toMatch(/<button[^>]*type="submit"[^>]*\sdisabled=""/);
    expect(view({ load: "replacing", dirty: true }, "en")).toContain(
      "saving it replaces what could not be read",
    );
  });

  test("a read that failed offers to try again and shows no form", () => {
    const html = view({ load: "failed" });
    expect(html).toContain("No se ha podido leer la bienvenida automática");
    expect(html).toContain("Reintentar");
    expect(html).not.toContain("Reemplazar");
    expect(html).not.toContain("<textarea");
  });

  test("loading shows no form either", () => {
    const html = view({ load: "loading" });
    expect(html).toContain("Cargando…");
    expect(html).not.toContain("<textarea");
  });

  test("the answers are said as status or alert", () => {
    expect(view({ notice: "saved" })).toMatch(/role="status"[^>]*>Guardado\./);
    expect(view({ notice: "failed" })).toMatch(
      /role="alert"[^>]*>No se ha podido guardar/,
    );
  });
});
