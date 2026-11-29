import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../messages/es/dashboard.json";
import en from "../../../../messages/en/dashboard.json";
import type { WelcomeCardStatus } from "@/lib/promo/card-status";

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
const { WelcomeWindowSettings, WelcomeWindowStatusView } =
  await import("./welcome-window-card");

/**
 * The window's card in Settings, tested the way the messages cards are: its
 * heading like the others', what it draws before it loads (nothing is read
 * until it is near the screen), the button to the page, and each state of its
 * status. What the status IS is `app/lib/promo/card-status.ts`'s, and its tests.
 */

const render = (node: React.ReactNode, locale: "es" | "en" = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      {node}
    </NextIntlClientProvider>,
  );

const ready = (
  over: Partial<Extract<WelcomeCardStatus, { kind: "ready" }>> = {},
): WelcomeCardStatus => ({
  kind: "ready",
  enabled: true,
  neverSaved: false,
  unreadable: false,
  complete: ["es", "en"],
  couponCode: "BIENVENIDA10",
  couponChecked: true,
  warnings: [],
  blocked: false,
  content: {
    es: {
      eyebrow: "Nuevo espacio en Santa Cruz",
      title: "Bienvenida a Essentia",
      body: "Si es tu primera visita, tienes un 10 % de descuento.",
      button: "Reservar con un 10 %",
      url: "",
    },
    en: {
      eyebrow: "Our new space",
      title: "Welcome to Essentia",
      body: "Enjoy 10% off your first visit.",
      button: "Book with 10% off",
      url: "",
    },
  },
  delaySeconds: 6,
  discount: { kind: "percent", value: 10 },
  ...over,
});
const view = (status: WelcomeCardStatus | null, locale: "es" | "en" = "es") =>
  render(
    <WelcomeWindowStatusView status={status} onRetry={() => {}} />,
    locale,
  );

describe("the card", () => {
  test("has a heading of its own like the other cards (a second-level heading in a row of the same height) and says what the window is", () => {
    const html = render(<WelcomeWindowSettings />);
    expect(html).toContain("<h2");
    expect(html).toContain("h-10");
    expect(html).toContain(">Ventana de bienvenida<");
    expect(html).toContain(
      "La ventana que ven las visitantes al entrar en la web",
    );
    expect(html).toContain("con un cupón si quieres");
    expect(html).toContain("Los cambios pueden tardar un minuto en verse");
  });

  test("and in English", () => {
    const html = render(<WelcomeWindowSettings />, "en");
    expect(html).toContain(">Welcome window<");
    expect(html).toContain(
      "The window visitors see when they enter the website",
    );
    expect(html).toContain("Changes can take about a minute to show");
    expect(html).toContain("Configure");
  });

  test("its button leads to the window's page, from the card's header", () => {
    const html = render(<WelcomeWindowSettings />);
    expect(html).toMatch(
      /<a[^>]*href="\/dashboard\/settings\/welcome-window"[^>]*>[\s\S]*Configurar[\s\S]*<\/a>/,
    );
    // Two columns from the top, like the WhatsApp card's header: the title with
    // its description, and the button to their right (below them on a phone).
    expect(html).toMatch(
      /<div class="[^"]*mb-6[^"]*flex-col[^"]*sm:flex-row[^"]*sm:items-start[^"]*sm:justify-between[^"]*"><div class="min-w-0"><div class="mb-4 flex h-10 items-center"><h2/,
    );
  });

  test("nothing is read until the card is near the screen: what is drawn first is the status's own loading shape", () => {
    const html = render(<WelcomeWindowSettings />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Cargando el estado");
    // Not a state: neither "off" nor a failure.
    expect(html).not.toContain("Apagada");
    expect(html).not.toContain("Encendida");
    expect(html).not.toContain("No se pudo cargar el estado");
  });

  test("it loads when it is near the screen, the pattern of the messages cards, and says so", () => {
    const source = readFileSync(
      join(import.meta.dir, "welcome-window-card.tsx"),
      "utf8",
    );
    expect(source).toContain("<LoadWhenVisible");
    // The read is inside what is mounted only when visible.
    expect(source.indexOf("<LoadWhenVisible")).toBeLessThan(
      source.indexOf("<WelcomeWindowStatus />"),
    );
    expect(source.match(/getPromoModal\(/g)).toHaveLength(1);
    expect(source).toContain("useKeepAnchorInView(WELCOME_WINDOW_ANCHOR)");
  });

  test("there are no tabs and no page header of its own in the card", () => {
    const html = render(<WelcomeWindowSettings />);
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain("<h1");
  });
});

describe("the status", () => {
  test("on: the switch and a preview of the window as a visitor sees it, no lines of languages or coupon", () => {
    const html = view(ready());
    expect(html).toContain("Encendida");
    expect(html).not.toContain("Con título y botón");
    expect(html).not.toContain("Cupón: BIENVENIDA10");
    expect(html).not.toContain("Apagada");
    expect(html).not.toContain("No se pudo");
    // The page's own preview, in the first language that can be shown.
    expect(html).toContain("Vista previa · Español");
    expect(html).toContain("Bienvenida a Essentia");
    expect(html).toContain("Reservar con un 10 %");
    // The chip: the code and what it takes off, as on the site.
    expect(html).toMatch(
      /BIENVENIDA10<\/span><span aria-hidden="true">·<\/span><span>[^<]*10[^<]*<\/span>/,
    );
    expect(html).toContain("Lleva a: reservar (por defecto)");
    expect(html).toContain("Sale 6 segundos después de entrar.");
    expect(html).not.toContain("Welcome to Essentia");
  });

  test("the preview has a switch of language, with the one that cannot be shown marked", () => {
    const html = view(ready());
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('id="welcome-card-language-es"');
    expect(html).toContain('id="welcome-card-language-en"');
    const one = view(ready({ complete: ["en"] }));
    // The first language that can be shown comes first.
    expect(one).toContain("Vista previa · Inglés");
    expect(one).toContain("Welcome to Essentia");
    expect(one).toContain("(incompleto)");
  });

  test("the picture is hidden from screen readers, so its words are said once more, out of sight", () => {
    const html = view(ready());
    expect(html).toMatch(
      /<div class="sr-only"><p>Nuevo espacio en Santa Cruz<\/p><p>Bienvenida a Essentia<\/p>/,
    );
    expect(html).toContain('aria-hidden="true"');
  });

  test("a window off still shows its preview; one never set up, or unreadable, has nothing to draw", () => {
    expect(view(ready({ enabled: false }))).toContain("Bienvenida a Essentia");
    expect(view(ready({ enabled: false, neverSaved: true }))).not.toContain(
      "Vista previa",
    );
    expect(view(ready({ enabled: false, unreadable: true }))).not.toContain(
      "Vista previa",
    );
  });

  test("no coupon: no chip, and no discount when it is not known", () => {
    const none = view(ready({ couponCode: null, discount: null }));
    expect(none).not.toContain("BIENVENIDA10");
    const unknown = view(ready({ discount: null }));
    expect(unknown).toContain("BIENVENIDA10");
    expect(unknown).not.toContain('<span aria-hidden="true">·</span>');
  });

  test("off", () => {
    const html = view(ready({ enabled: false }));
    expect(html).toContain("Apagada");
    expect(html).not.toContain("Encendida");
  });

  test("on but nobody would see it now: an amber pill that says so, not the green 'On'", () => {
    const html = view(ready({ blocked: true }));
    expect(html).toContain("Encendida, pero no sale");
    expect(html).toContain("bg-yellow-100 text-yellow-800");
    expect(html).not.toContain("bg-green-100");
    const english = view(ready({ blocked: true }), "en");
    expect(english).toContain("On, but not showing");
  });

  test("on and working keeps the green pill, and off keeps the grey one", () => {
    expect(view(ready())).toContain("bg-green-100 text-green-800");
    const off = view(ready({ enabled: false, blocked: false }));
    expect(off).toContain("bg-sand-100 text-petroleum-500");
    expect(off).not.toContain("bg-yellow-100");
  });

  test("a window that is off says only that it is off: no word about its coupon", () => {
    const html = view(
      ready({
        enabled: false,
        couponChecked: true,
        warnings: [],
      }),
    );
    expect(html).not.toContain("bg-yellow-50");
    expect(html).not.toContain("No se pudo comprobar");
  });

  test("a window that was never set up says so, and one that cannot be read says it does not show", () => {
    expect(view(ready({ enabled: false, neverSaved: true }))).toContain(
      "Todavía no se ha configurado",
    );
    const html = view(ready({ enabled: false, unreadable: true }));
    expect(html).toContain("no se puede leer");
    expect(html).toContain("ahora mismo la ventana no sale");
  });

  test("a coupon that would not work is warned about in the page's own words", () => {
    const html = view(
      ready({
        warnings: [
          { kind: "couponProblem", code: "BIENVENIDA10", reason: "exhausted" },
        ],
      }),
    );
    expect(html).toContain("Al cupón BIENVENIDA10 no le quedan usos");
    expect(
      view(
        ready({
          warnings: [{ kind: "couponUnknown", code: "BIENVENIDA10" }],
        }),
      ),
    ).toContain("No hay ningún cupón con el código BIENVENIDA10");
    expect(view(ready({ warnings: [{ kind: "ended" }] }))).toContain(
      "su fecha final ya ha pasado",
    );
  });

  test("a coupon that could not be checked says so, and does not claim a warning", () => {
    const html = view(ready({ couponChecked: false }));
    expect(html).toContain("No se pudo comprobar el cupón BIENVENIDA10");
  });

  test("the warnings are a plain block, never a live region", () => {
    const html = view(ready({ warnings: [{ kind: "ended" }] }));
    expect(html).not.toContain("aria-live");
    expect(html).not.toContain('role="status"');
  });

  test("a status that could not be read says so and offers to read it again: never 'off', never blank", () => {
    const html = view({ kind: "failed" });
    expect(html).toContain("No se pudo cargar el estado");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Reintentar");
    expect(html).not.toContain("Apagada");
    expect(html).not.toContain("Encendida");
    expect(html).not.toContain("Vista previa");
  });

  test("while it reads it shows a loading shape, not a state", () => {
    const html = view(null);
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("Apagada");
    expect(html).not.toContain("No se pudo");
  });

  test("in English", () => {
    expect(view(ready(), "en")).toContain("On");
    expect(view(ready(), "en")).toContain("Preview · Spanish");
    expect(view(ready(), "en")).toContain("Language");
    expect(view({ kind: "failed" }, "en")).toContain(
      "The status could not be loaded",
    );
    expect(view({ kind: "failed" }, "en")).toContain("Try again");
  });

  test("no text is missing: a key that is not written would show as its own path", () => {
    for (const locale of ["es", "en"] as const) {
      for (const status of [
        null,
        { kind: "failed" } as WelcomeCardStatus,
        ready({
          neverSaved: true,
          unreadable: true,
          couponChecked: false,
          warnings: [
            { kind: "couponUnknown", code: "A" },
            { kind: "couponProblem", code: "A", reason: "inactive" },
            { kind: "notStarted" },
            { kind: "ended" },
          ],
        }),
        ready({ complete: [], couponCode: null }),
      ]) {
        const html = view(status, locale);
        expect(html).not.toContain("settings.welcomeWindow");
        expect(html).not.toContain("dashboard.settings");
      }
      expect(render(<WelcomeWindowSettings />, locale)).not.toContain(
        "settings.welcomeWindow",
      );
    }
  });
});

describe("the card in the settings page", () => {
  const sections = readFileSync(
    join(import.meta.dir, "settings-sections.tsx"),
    "utf8",
  );

  test("sits after Payments and before the messages cards, with the id the crumb of its page leads back to", () => {
    const at = (id: string) => sections.indexOf(`<SettingsCard id="${id}">`);
    expect(at("payments")).toBeGreaterThan(-1);
    expect(at("welcome-window")).toBeGreaterThan(at("payments"));
    expect(at("messages")).toBeGreaterThan(at("welcome-window"));
    expect(sections).toContain("<WelcomeWindowSettings />");
  });
});
