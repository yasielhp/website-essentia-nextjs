import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import es from "../../../messages/es/dashboard.json";
import en from "../../../messages/en/dashboard.json";
import { WELCOME_SWITCH_ERROR_KEYS } from "./card-status";
import { PROMO_DELETE_ERROR_KEYS, PROMO_ERROR_KEYS } from "./form-submit";
import { PROMO_VALIDATION_KEYS } from "./form-state";
import { PROMO_TEXT_KEYS } from "./schema";

/**
 * The words of the promotional window's page, in both languages: the two files
 * hold the same keys with the same placeholders, every key the code can ask
 * for has a text, and nothing is left blank. `check:messages` (the Python
 * script) skips every key built from a template, so the page's own keys are
 * held here, including the ones the code builds.
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
const SCREENS = join(
  ROOT,
  "app/(dashboard)/dashboard/settings/welcome-window/_components",
);
const CARD = join(
  ROOT,
  "app/(dashboard)/dashboard/settings/welcome-window-card.tsx",
);

type Tree = { [key: string]: string | Tree };

/** Every leaf of a tree as `a.b.c`. */
function flatten(node: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === "string") out[`${prefix}${key}`] = value;
    else Object.assign(out, flatten(value, `${prefix}${key}.`));
  }
  return out;
}

const flat = {
  es: flatten(es as unknown as Tree),
  en: flatten(en as unknown as Tree),
};

/** The names inside `{…}` of an ICU message, without the plural branches' own text. */
function placeholders(text: string): string[] {
  const names = new Set<string>();
  for (const m of text.matchAll(/\{\s*([a-zA-Z_]+)\s*[,}]/g)) names.add(m[1]!);
  return [...names].sort();
}

const PREFIX = "settings.welcomeWindow.";
const keys = (locale: "es" | "en") =>
  Object.keys(flat[locale])
    .filter((key) => key.startsWith(PREFIX))
    .sort();

describe("the window's copy is the same in both languages", () => {
  test("the same keys, none missing on either side", () => {
    expect(keys("es")).toEqual(keys("en"));
    expect(keys("es").length).toBeGreaterThan(60);
  });

  test("every text is written (no blank, no stray space around it)", () => {
    for (const locale of ["es", "en"] as const) {
      for (const key of keys(locale)) {
        const text = flat[locale][key]!;
        expect(text.trim()).not.toBe("");
        expect(text).toBe(text.trim());
      }
    }
  });

  test("each key takes the same values in both languages", () => {
    for (const key of keys("es")) {
      expect({ key, names: placeholders(flat.es[key]!) }).toEqual({
        key,
        names: placeholders(flat.en[key]!),
      });
    }
  });

  test("no text can be read as markup or as an unfinished placeholder", () => {
    for (const locale of ["es", "en"] as const) {
      for (const key of keys(locale)) {
        const text = flat[locale][key]!;
        expect({ key, angle: /[<>]/.test(text) }).toEqual({
          key,
          angle: false,
        });
        // No apostrophe: the message format reads it as an escape.
        expect({ key, quote: text.includes("'") }).toEqual({
          key,
          quote: false,
        });
      }
    }
  });

  test("the crumb and the button are named in both, and Spanish says the owner's words", () => {
    for (const locale of ["es", "en"] as const) {
      expect(
        flat[locale]["breadcrumbs.leaves.welcomeWindow"]?.trim(),
      ).toBeTruthy();
      expect(
        flat[locale]["settings.welcomeWindow.card.heading"]?.trim(),
      ).toBeTruthy();
      expect(flat[locale]["settings.welcomeWindow.title"]?.trim()).toBeTruthy();
    }
    expect(flat.es["settings.welcomeWindow.card.heading"]).toBe(
      "Ventana de bienvenida",
    );
    expect(flat.es["breadcrumbs.leaves.welcomeWindow"]).toBe(
      "Ventana de bienvenida",
    );
  });
});

describe("what the copy promises, which the public side has to keep", () => {
  test("a window someone closed does not come back unless its content changes, and a change of the switch, the wait or the dates does not bring it back", () => {
    const es = flat.es["settings.welcomeWindow.when.description"]!;
    const en = flat.en["settings.welcomeWindow.when.description"]!;
    expect(es).toContain("salvo que cambies su contenido");
    expect(es).toMatch(
      /interruptor, la espera o las fechas no hace que vuelva/,
    );
    expect(en).toContain("unless you change its content");
    expect(en).toMatch(
      /switch, the delay or the dates does not make it come back/,
    );
    // The rest of what it said before is still said.
    for (const text of [es, en]) {
      expect(text).toMatch(/cookie/);
    }
  });

  test("a change takes up to a minute to be seen on the website, and the page says so (the CDN keeps the answer for that long)", () => {
    expect(flat.es["settings.welcomeWindow.when.description"]).toContain(
      "Los cambios pueden tardar hasta un minuto en verse en la web.",
    );
    expect(flat.en["settings.welcomeWindow.when.description"]).toContain(
      "Changes can take up to a minute to show on the website.",
    );
  });

  test("a coupon that has not started yet is not announced, and the help says so beside the others", () => {
    expect(flat.es["settings.welcomeWindow.coupon.help"]).toContain(
      "aún no ha empezado",
    );
    expect(flat.en["settings.welcomeWindow.coupon.help"]).toContain(
      "has not started",
    );
  });

  test("the title and the button say what their asterisk means (the send button of a window that asks for an address too)", () => {
    for (const key of ["title", "button", "buttonCapture"]) {
      expect(flat.es[`settings.welcomeWindow.text.${key}.help`]).toContain(
        "Necesario para que se muestre la ventana",
      );
      expect(flat.en[`settings.welcomeWindow.text.${key}.help`]).toContain(
        "Needed for the window to show",
      );
    }
  });

  test("a code a window names cannot change: the coupon form says why, in both languages, of any window", () => {
    expect(flat.es["coupons.validation.codeInWindow"]).toBe(
      "Este cupón está en una ventana de bienvenida (Ajustes › Ventana de bienvenida). Cambia o quita el cupón de esa ventana antes de cambiar su código.",
    );
    expect(flat.en["coupons.validation.codeInWindow"]).toContain(
      "in a welcome window",
    );
    expect(flat.en["coupons.validation.codeInWindow"]).toContain(
      "Settings › Welcome window",
    );
    expect(flat.en["coupons.validation.codeInWindow"]).not.toContain("'");
  });

  test("the window that asks for an address says its code is not in the window and that an address that unsubscribed stays off, and the validation key says why a coupon is needed", () => {
    expect(flat.es["settings.welcomeWindow.kind.captureHelp"]).toContain(
      "NO se ve en la ventana",
    );
    expect(flat.en["settings.welcomeWindow.kind.captureHelp"]).toContain(
      "NOT shown in the window",
    );
    expect(flat.es["settings.welcomeWindow.kind.captureHelp"]).toContain(
      "no se vuelve a suscribir",
    );
    expect(flat.en["settings.welcomeWindow.kind.captureHelp"]).toContain(
      "not subscribed again",
    );
    expect(
      flat.es["settings.welcomeWindow.validation.couponRequired"],
    ).toContain("necesita un cupón");
    expect(
      flat.en["settings.welcomeWindow.validation.couponRequired"],
    ).toContain("needs a coupon");
  });

  test("a text refused as not plain says invisible characters are refused too", () => {
    expect(flat.es["settings.welcomeWindow.validation.plainText"]).toContain(
      "invisibles",
    );
    expect(flat.en["settings.welcomeWindow.validation.plainText"]).toContain(
      "invisible",
    );
  });
});

describe("every key the code builds has a text", () => {
  const sections: (readonly [string, readonly string[]])[] = [
    ["settings.welcomeWindow.errors", PROMO_ERROR_KEYS],
    ["settings.welcomeWindow.validation", PROMO_VALIDATION_KEYS],
    [
      "settings.welcomeWindow.warnings.coupon",
      ["inactive", "not_started", "expired", "exhausted"],
    ],
    [
      "settings.welcomeWindow.coupon.state",
      [
        "inactive",
        "not_started",
        "expired",
        "exhausted",
        "unknown",
        "unchecked",
      ],
    ],
    [
      "settings.welcomeWindow.warnings",
      [
        "heading",
        "couponUnknown",
        "languageIncomplete",
        "nothingToShow",
        "notStarted",
        "ended",
      ],
    ],
    ...PROMO_TEXT_KEYS.map(
      (key) =>
        [`settings.welcomeWindow.text.${key}`, ["label", "help"]] as const,
    ),
    // The kind of window and what only a window that asks for an address uses.
    [
      "settings.welcomeWindow.kind",
      [
        "description",
        "label",
        "button",
        "capture",
        "buttonHelp",
        "captureHelp",
      ],
    ],
    ["settings.welcomeWindow.sections", ["kind"]],
    ["settings.welcomeWindow.text.buttonCapture", ["label", "help"]],
    ["settings.welcomeWindow.coupon", ["captureHelp"]],
    [
      "settings.welcomeWindow.preview",
      ["captureSends", "captureNoCoupon", "emailField"],
    ],
    ["settings.welcomeWindow.delete.errors", PROMO_DELETE_ERROR_KEYS],
    ["settings.welcomeWindow.card.switchErrors", WELCOME_SWITCH_ERROR_KEYS],
    // `t(state)` of the row's pill, every state `card-status.ts` can give.
    [
      "settings.welcomeWindow.card.state",
      ["showing", "scheduled", "ended", "blocked", "off", "unreadable"],
    ],
    // The columns of the table's head, built from their names.
    [
      "settings.welcomeWindow.card.table",
      ["name", "state", "dates", "coupon", "switch"],
    ],
    // The crumbs of a new window's page and of a window's, while it is read.
    ["breadcrumbs.leaves", ["newWelcomeWindow", "editWelcomeWindow"]],
  ];

  for (const [section, wanted] of sections) {
    test(section, () => {
      for (const locale of ["es", "en"] as const) {
        for (const key of wanted) {
          expect({
            locale,
            key: `${section}.${key}`,
            text: flat[locale][`${section}.${key}`]?.trim(),
          }).toEqual({
            locale,
            key: `${section}.${key}`,
            text: expect.any(String),
          });
          expect(flat[locale][`${section}.${key}`]!.trim()).not.toBe("");
        }
      }
    });
  }

  test("every key the screens ask for in plain text exists, in both languages", () => {
    // Each component opens its own namespace (the form also has the discard bar's).
    const namespaces: Record<string, string[]> = {
      "promo-form.tsx": [
        "settings.welcomeWindow.",
        "settings.welcomeWindow.form.",
      ],
      "promo-editor.tsx": ["settings.welcomeWindow."],
      "promo-preview.tsx": ["settings.welcomeWindow.preview."],
    };
    let asked = 0;
    // [the screen, its file, the translator's name, the namespaces it opens]
    const files: [string, string, string, string[]][] = [
      ...Object.entries(namespaces).map(
        ([name, prefixes]) =>
          [name, join(SCREENS, name), "t", prefixes] as [
            string,
            string,
            string,
            string[],
          ],
      ),
      // The card in Settings: its table (`t`), and the preview of the window
      // showing now, in the page's own words (`tWindow`).
      [
        "welcome-window-card.tsx",
        CARD,
        "t",
        ["settings.welcomeWindow.card.", "settings.welcomeWindow.card.state."],
      ],
      ["welcome-window-card.tsx", CARD, "tWindow", ["settings.welcomeWindow."]],
    ];
    for (const [name, file, translator, prefixes] of files) {
      const source = readFileSync(file, "utf8");
      const calls = new RegExp(
        `(?<![\\w.])${translator}\\(\\s*"([\\w.]+)"`,
        "g",
      );
      for (const m of source.matchAll(calls)) {
        asked++;
        for (const locale of ["es", "en"] as const) {
          const found = prefixes.some(
            (prefix) => `${prefix}${m[1]!}` in flat[locale],
          );
          expect({ name, key: m[1], locale, found }).toEqual({
            name,
            key: m[1],
            locale,
            found: true,
          });
        }
      }
    }
    expect(asked).toBeGreaterThan(30);
  });

  test("the keys the form's ternaries and templates build are all written", () => {
    // `t(ui.banner === "stale" ? "errors.stale" : "errors.timeout")`, the
    // coupon's `t(state.couponCode === "" ? "coupon.noneHelp" : ...)`.
    for (const locale of ["es", "en"] as const) {
      for (const key of [
        "errors.stale",
        "errors.timeout",
        "coupon.noneHelp",
        "coupon.conditionsHelp",
        "coupon.state.unknown",
        "coupon.state.unchecked",
      ]) {
        expect(flat[locale][`${PREFIX}${key}`]?.trim()).toBeTruthy();
      }
    }
  });
});
