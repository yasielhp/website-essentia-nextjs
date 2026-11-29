import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../messages/es/dashboard.json";
import en from "../../../../messages/en/dashboard.json";
import { cardListOf, type WelcomeCardList } from "@/lib/promo/card-status";
import type { CouponsKnown } from "@/lib/promo/form-warnings";
import { defaultPromoModal, type PromoModal } from "@/lib/promo/schema";
import type { PromoWindowSummary } from "@/lib/promo/windows";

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
const { WelcomeWindowSettings, WelcomeWindowsView } =
  await import("./welcome-window-card");

/**
 * The windows' card in Settings, tested the way the messages cards are: its
 * heading like the others', what it draws before it loads (nothing is read
 * until it is near the screen), the button that creates a window, and each
 * state of its table and of the window showing now. What each row's state IS
 * is `app/lib/promo/card-status.ts`'s, and its tests; this draws the lists that
 * code makes.
 */

const NOW = new Date("2026-12-10T12:00:00.000Z");
const A = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";
const B = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const C = "1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8";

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

const setting = (over: Partial<PromoModal> = {}): PromoModal => ({
  ...defaultPromoModal(),
  name: "Bienvenida",
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 6,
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
  ...over,
});
const summary = (
  id: string,
  over: Partial<PromoModal> | null = {},
): PromoWindowSummary => ({
  id,
  name: over === null ? "Rota" : (over.name ?? "Bienvenida"),
  updatedAt: "2026-12-01T09:00:00.000Z",
  window: over === null ? null : setting(over),
});
const BIENVENIDA10 = {
  code: "BIENVENIDA10",
  active: true,
  startsAt: null,
  endsAt: null,
  usesLeft: null,
  discountType: "percent" as const,
  discountValue: 10,
};
const coupons: CouponsKnown = { status: "ready", coupons: [BIENVENIDA10] };
const listOf = (
  windows: PromoWindowSummary[],
  known: CouponsKnown = coupons,
): WelcomeCardList => cardListOf({ windows, coupons: known, at: NOW });

const IDLE = { busyId: null, problem: null, onToggle: () => {} };
const view = (
  list: WelcomeCardList | "failed" | null,
  locale: "es" | "en" = "es",
  switches: {
    busyId: string | null;
    problem: string | null;
    onToggle: () => void;
  } = IDLE,
) =>
  render(
    <WelcomeWindowsView list={list} onRetry={() => {}} switches={switches} />,
    locale,
  );

/** The desktop table, alone (the cards for phones are drawn too, under it). */
const tableOf = (html: string) =>
  html.match(/<table[\s\S]*?<\/table>/)?.[0] ?? "";
/** The row of the table that holds `name`. */
const rowOf = (html: string, name: string) =>
  tableOf(html)
    .match(/<tr[\s\S]*?<\/tr>/g)
    ?.find((tr) => tr.includes(`>${name}</a>`)) ?? "";

const THREE = () =>
  listOf([
    summary(B, { name: "Enero", startsAt: "2027-01-01T00:00:00.000Z" }),
    summary(A, { name: "Bienvenida" }),
    summary(C, { name: "Vieja", enabled: false, couponCode: null }),
  ]);

describe("the card", () => {
  test("has a heading of its own like the other cards (a second-level heading in a row of the same height) and says what the windows are, and the one rule", () => {
    const html = render(<WelcomeWindowSettings />);
    expect(html).toContain("<h2");
    expect(html).toContain("h-10");
    expect(html).toContain(">Ventana de bienvenida<");
    expect(html).toContain(
      "La ventana que ven las visitantes al entrar en la web",
    );
    expect(html).toContain("Los cambios pueden tardar un minuto en verse");
    expect(html).toContain(
      "dos encendidas no pueden coincidir en ninguna fecha",
    );
  });

  test("and in English", () => {
    const html = render(<WelcomeWindowSettings />, "en");
    expect(html).toContain(">Welcome window<");
    expect(html).toContain("Changes can take about a minute to show");
    expect(html).toContain("two that are on cannot share any date");
    expect(html).toContain("Create new");
  });

  test("its button, where «Configurar» was, creates a window: it leads to the new window's page", () => {
    const html = render(<WelcomeWindowSettings />);
    expect(html).toMatch(
      /<a[^>]*href="\/dashboard\/settings\/welcome-window\/new"[^>]*>[\s\S]*Crear nueva[\s\S]*<\/a>/,
    );
    expect(html).not.toContain("Configurar");
    // Two columns from the top, like the WhatsApp card's header: the title with
    // its description, and the button to their right (below them on a phone).
    expect(html).toMatch(
      /<div class="[^"]*mb-6[^"]*flex-col[^"]*sm:flex-row[^"]*sm:items-start[^"]*sm:justify-between[^"]*"><div class="min-w-0"><div class="mb-4 flex h-10 items-center"><h2/,
    );
  });

  test("nothing is read until the card is near the screen: what is drawn first is the list's own loading shape", () => {
    const html = render(<WelcomeWindowSettings />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Cargando el estado");
    // Not a state: neither a table, nor "none", nor a failure.
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Todavía no hay ninguna ventana");
    expect(html).not.toContain("No se pudo cargar el estado");
  });

  test("it loads when it is near the screen, the pattern of the messages cards, keeps its anchor in view, and reads the coupons through the shared rule", () => {
    const source = readFileSync(
      join(import.meta.dir, "welcome-window-card.tsx"),
      "utf8",
    );
    expect(source).toContain("<LoadWhenVisible");
    // The read is inside what is mounted only when visible.
    expect(source.indexOf("<LoadWhenVisible")).toBeLessThan(
      source.indexOf("<WelcomeWindows />"),
    );
    expect(source.match(/listPromoWindows\(/g)).toHaveLength(1);
    expect(source.match(/listCoupons\(/g)).toHaveLength(1);
    // Only through `loadWelcomeData`, which asks for them only when a window names one.
    expect(source).toContain("loadWelcomeData({");
    expect(source).toContain("useKeepAnchorInView(WELCOME_WINDOW_ANCHOR)");
    // The single window of before is not read any more.
    expect(source).not.toContain("getPromoModal");
  });

  test("there are no tabs and no page header of its own in the card", () => {
    const html = render(<WelcomeWindowSettings />);
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain("<h1");
  });
});

describe("the table", () => {
  test("has the columns Nombre, Estado, Fechas, Cupón and the switch", () => {
    const head = tableOf(view(THREE())).match(/<thead[\s\S]*?<\/thead>/)?.[0];
    const columns = [...(head ?? "").matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map(
      (m) => m[1],
    );
    expect(columns).toEqual([
      "Nombre",
      "Estado",
      "Fechas",
      "Cupón",
      "Encendida",
    ]);
    const english = tableOf(view(THREE(), "en"));
    for (const column of ["Name", "State", "Dates", "Coupon", "On"]) {
      expect(english).toContain(`>${column}</th>`);
    }
  });

  test("one row per window, in the order of the list; each name leads to its page", () => {
    const html = view(THREE());
    const table = tableOf(html);
    expect(table.indexOf(">Enero</a>")).toBeLessThan(
      table.indexOf(">Bienvenida</a>"),
    );
    expect(table.indexOf(">Bienvenida</a>")).toBeLessThan(
      table.indexOf(">Vieja</a>"),
    );
    expect(rowOf(html, "Enero")).toContain(
      `href="/dashboard/settings/welcome-window/${B}"`,
    );
    expect(rowOf(html, "Enero")).toContain(
      'aria-label="Abrir la ventana Enero"',
    );
    expect(rowOf(html, "Enero")).toContain("data-row-link");
  });

  test("each state is said in its pill, green for the one showing, amber for one on that nobody sees, grey for one off", () => {
    const html = view(
      listOf([
        summary(A, { name: "Ahora" }),
        summary(B, {
          name: "Sin texto",
          startsAt: "2026-11-01T00:00:00.000Z",
          endsAt: "2026-11-30T23:59:59.999Z",
        }),
        summary(C, { name: "Apagada", enabled: false }),
      ]),
    );
    expect(rowOf(html, "Ahora")).toContain("bg-green-100 text-green-800");
    expect(rowOf(html, "Ahora")).toContain(">Sale ahora<");
    expect(rowOf(html, "Sin texto")).toContain(">Terminada<");
    expect(rowOf(html, "Apagada")).toContain("bg-sand-100 text-petroleum-500");
    expect(rowOf(html, "Apagada")).toContain(">Apagada<");
  });

  test.each([
    [
      "Programada",
      { startsAt: "2027-01-01T00:00:00.000Z" },
      "bg-petroleum-50 text-petroleum-700",
    ],
    [
      "Encendida, pero no sale",
      {
        content: {
          es: { eyebrow: "", title: "", body: "", button: "", url: "" },
          en: { eyebrow: "", title: "", body: "", button: "", url: "" },
        },
      },
      "bg-yellow-100 text-yellow-800",
    ],
  ] as const)("«%s»", (word, over, tone) => {
    const row = rowOf(view(listOf([summary(A, over)])), "Bienvenida");
    expect(row).toContain(`>${word}<`);
    expect(row).toContain(tone);
  });

  test("a coupon that would not work makes a window that is on amber, never green", () => {
    const row = rowOf(
      view(
        listOf([summary(A)], {
          status: "ready",
          coupons: [{ ...BIENVENIDA10, active: false }],
        }),
      ),
      "Bienvenida",
    );
    expect(row).toContain(">Encendida, pero no sale<");
    expect(row).not.toContain("bg-green-100");
  });

  test("a row that cannot be read says so, in red, with no switch and nothing to judge", () => {
    const html = view(listOf([summary(A, null)]));
    const row = rowOf(html, "Rota");
    expect(row).toContain(">No se puede leer<");
    expect(row).toContain("bg-red-100 text-red-700");
    expect(row).not.toContain('role="switch"');
    expect(row).toContain(">—<");
  });

  test("the dates are Canary days, «Sin fechas» when there are none, and the coupon is «—» when there is none", () => {
    const html = view(
      listOf([
        summary(A, {
          name: "Diciembre",
          couponCode: null,
          startsAt: "2026-12-01T00:00:00.000Z",
          endsAt: "2026-12-31T23:59:59.999Z",
        }),
        summary(B, { name: "Siempre" }),
        summary(C, {
          name: "Desde enero",
          enabled: false,
          startsAt: "2027-01-01T00:00:00.000Z",
        }),
      ]),
    );
    expect(rowOf(html, "Diciembre")).toMatch(
      /1 dic[^<]*2026 – 31 dic[^<]*2026/,
    );
    expect(rowOf(html, "Diciembre")).toContain(">—<");
    expect(rowOf(html, "Siempre")).toContain(">Sin fechas<");
    expect(rowOf(html, "Siempre")).toContain(">BIENVENIDA10<");
    expect(rowOf(html, "Desde enero")).toMatch(/>Desde 1 ene[^<]*2027</);
    expect(view(listOf([summary(A)]), "en")).toContain(">No dates<");
  });

  test("each window that can be read has its switch, named by the window, showing what is saved", () => {
    const html = view(THREE());
    expect(rowOf(html, "Bienvenida")).toMatch(
      /role="switch" aria-checked="true" aria-label="Encender o apagar la ventana Bienvenida"/,
    );
    expect(rowOf(html, "Vieja")).toMatch(/role="switch" aria-checked="false"/);
    // The table and the phone's cards each have their switch, with ids of their own.
    expect(html).toContain(`id="welcome-switch-${A}-table"`);
    expect(html).toContain(`id="welcome-switch-${A}-card"`);
  });

  test("while one switch waits, every switch waits: none can be pressed twice or into each other", () => {
    const html = view(THREE(), "es", { ...IDLE, busyId: A });
    const switches = [...html.matchAll(/<button[^>]*role="switch"[^>]*>/g)];
    expect(switches.length).toBe(6);
    for (const [button] of switches) {
      expect(button).toContain('aria-busy="true"');
      expect(button).toMatch(/\sdisabled=""/);
    }
    for (const [button] of [
      ...view(THREE()).matchAll(/<button[^>]*role="switch"[^>]*>/g),
    ]) {
      expect(button).not.toMatch(/\sdisabled=""/);
    }
  });

  test("a switch that did not move says why next to the table, as an alert, above it", () => {
    const html = view(THREE(), "es", {
      ...IDLE,
      problem:
        "No se puede encender “Enero”: sus fechas chocan con la ventana “Bienvenida”, que está encendida.",
    });
    const alert = html.indexOf('role="alert"');
    expect(alert).toBeGreaterThan(-1);
    expect(alert).toBeLessThan(html.indexOf("<table"));
    expect(html).toContain("chocan con la ventana “Bienvenida”");
    expect(view(THREE())).not.toContain('role="alert"');
  });

  test("on a phone the same rows are cards, each with its state, dates and coupon labelled", () => {
    const html = view(THREE());
    const cards = html.match(/<ul class="[^"]*md:hidden[\s\S]*<\/ul>/)?.[0];
    expect(cards).toBeDefined();
    expect(cards).toContain(">Enero</a>");
    expect(cards).toContain("Estado:");
    expect(cards).toContain("Fechas:");
    expect(cards).toContain("Cupón:");
  });

  test("a coupon that could not be checked is said once, above the table", () => {
    const html = view(listOf([summary(A)], { status: "failed" }));
    expect(html).toContain("No se pudieron comprobar los cupones");
    expect(html.indexOf("No se pudieron comprobar los cupones")).toBeLessThan(
      html.indexOf("<table"),
    );
    expect(view(THREE())).not.toContain("No se pudieron comprobar");
  });
});

describe("the window on the website now", () => {
  test("under the table: the preview of the window that is showing, named, with its language switch", () => {
    const html = view(THREE());
    const now = html.slice(html.indexOf("Ahora en la web"));
    expect(html.indexOf("Ahora en la web")).toBeGreaterThan(
      html.indexOf("</table>"),
    );
    expect(now).toContain(`href="/dashboard/settings/welcome-window/${A}"`);
    expect(now).toContain("Vista previa · Español");
    expect(now).toContain("Bienvenida a Essentia");
    expect(now).toContain("Reservar con un 10 %");
    // The chip: the code and what it takes off, as on the site.
    expect(now).toMatch(
      /BIENVENIDA10<\/span><span aria-hidden="true">·<\/span><span>[^<]*10[^<]*<\/span>/,
    );
    expect(now).toContain("Lleva a: reservar (por defecto)");
    expect(now).toContain("Sale 6 segundos después de entrar.");
    expect(now).toContain('role="radiogroup"');
    expect(now).toContain('id="welcome-card-language-es"');
    expect(now).not.toContain("Welcome to Essentia");
  });

  test("the first language that can be shown comes first, and the one that cannot is marked", () => {
    const html = view(
      listOf([
        summary(A, {
          content: {
            es: { eyebrow: "", title: "", body: "", button: "", url: "" },
            en: setting().content.en,
          },
        }),
      ]),
    );
    expect(html).toContain("Vista previa · Inglés");
    expect(html).toContain("Welcome to Essentia");
    expect(html).toContain("(incompleto)");
  });

  test("the picture is hidden from screen readers, so its words are said once more, out of sight", () => {
    const html = view(THREE());
    expect(html).toMatch(
      /<div class="sr-only"><p>Nuevo espacio en Santa Cruz<\/p><p>Bienvenida a Essentia<\/p>/,
    );
    expect(html).toContain('aria-hidden="true"');
  });

  test("only the window that is showing is drawn: not one scheduled, ended, blocked or off", () => {
    const html = view(
      listOf([
        summary(B, { name: "Enero", startsAt: "2027-01-01T00:00:00.000Z" }),
        summary(C, { name: "Vieja", enabled: false }),
      ]),
    );
    expect(html).toContain("Ahora en la web");
    expect(html).toContain("Ahora no sale ninguna ventana.");
    expect(html).not.toContain("Vista previa");
    expect(view(listOf([summary(A, { enabled: false })]), "en")).toContain(
      "No window is showing right now.",
    );
  });

  test("a showing window whose coupon could not be checked says so beside its preview", () => {
    const html = view(listOf([summary(A)], { status: "failed" }));
    expect(html).toContain("No se pudo comprobar el cupón BIENVENIDA10.");
  });
});

describe("empty, loading and failed", () => {
  test("no window yet: a sentence that says so and asks for the first, no table, no preview", () => {
    const html = view(listOf([]));
    expect(html).toContain("Todavía no hay ninguna ventana. Crea la primera.");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Ahora en la web");
    expect(view(listOf([]), "en")).toContain(
      "There is no window yet. Create the first one.",
    );
  });

  test("a list that could not be read says so and offers to read it again: never an empty table", () => {
    const html = view("failed");
    expect(html).toContain("No se pudo cargar el estado");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Reintentar");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Todavía no hay ninguna ventana");
    expect(html).not.toContain("Ahora no sale ninguna ventana");
  });

  test("while it reads it shows a loading shape, not a state", () => {
    const html = view(null);
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("<table");
    expect(html).not.toContain("No se pudo");
  });

  test("in English", () => {
    expect(view(THREE(), "en")).toContain(">Showing now<");
    expect(view(THREE(), "en")).toContain(">Scheduled<");
    expect(view(THREE(), "en")).toContain("Preview · Spanish");
    expect(view("failed", "en")).toContain("The status could not be loaded");
    expect(view("failed", "en")).toContain("Try again");
  });

  test("no text is missing: a key that is not written would show as its own path", () => {
    for (const locale of ["es", "en"] as const) {
      for (const list of [
        null,
        "failed" as const,
        listOf([]),
        THREE(),
        listOf([summary(A, null)]),
        listOf([summary(A)], { status: "failed" }),
        listOf([
          summary(A, { startsAt: "2027-01-01T00:00:00.000Z" }),
          summary(B, { endsAt: "2026-01-01T00:00:00.000Z" }),
          summary(C, {
            content: {
              es: { eyebrow: "", title: "", body: "", button: "", url: "" },
              en: { eyebrow: "", title: "", body: "", button: "", url: "" },
            },
          }),
        ]),
      ]) {
        const html = view(list, locale, { ...IDLE, problem: "x" });
        expect(html).not.toContain("settings.welcomeWindow");
        expect(html).not.toContain("dashboard.settings");
      }
      expect(render(<WelcomeWindowSettings />, locale)).not.toContain(
        "settings.welcomeWindow",
      );
    }
  });
});

describe("pressing a switch, in the source", () => {
  const source = readFileSync(
    join(import.meta.dir, "welcome-window-card.tsx"),
    "utf8",
  ).replace(/\s+/g, " ");

  test("it writes the switch alone, through the windows' own action, and nothing while another waits", () => {
    expect(source).toContain(
      "setPromoWindowEnabled(getAccessToken(), { id: row.id, enabled, })",
    );
    expect(source).toContain(
      "if (busyId !== null || row.enabled === null) return;",
    );
  });

  test("what the answer means is the shared decision; a refusal leaves the list as it was and is said, a success shows and reads the list again", () => {
    expect(source).toContain("const outcome = switchOutcome(reply);");
    expect(source).toContain("withEnabled(now.data, row.id, enabled)");
    // On success: shown at once, then read again.
    const done = source.indexOf('if (outcome.kind === "done")');
    const refused = source.indexOf("} else {", done);
    expect(source.slice(done, refused)).toContain("reread();");
    // A refusal moves nothing: no `withEnabled` after it.
    expect(source.slice(refused, refused + 400)).not.toContain("withEnabled");
    expect(source.slice(refused, refused + 400)).toContain("setProblem(");
    expect(source.slice(refused, refused + 400)).toContain(
      "if (outcome.reread) reread();",
    );
  });

  test("a read again does not blank the table: only Retry after a failure shows the loading shape", () => {
    expect(source).toContain("const reread = () => setAttempt((n) => n + 1);");
    expect(source.match(/setLoad\(\{ kind: "loading" \}\)/g)).toHaveLength(1);
  });
});

describe("the card in the settings page", () => {
  const sections = readFileSync(
    join(import.meta.dir, "settings-sections.tsx"),
    "utf8",
  );

  test("sits after Payments and before the messages cards, with the id every window's page leads back to", () => {
    const at = (id: string) => sections.indexOf(`<SettingsCard id="${id}">`);
    expect(at("payments")).toBeGreaterThan(-1);
    expect(at("welcome-window")).toBeGreaterThan(at("payments"));
    expect(at("messages")).toBeGreaterThan(at("welcome-window"));
    expect(sections).toContain("<WelcomeWindowSettings />");
  });
});
