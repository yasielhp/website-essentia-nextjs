import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../../messages/es/dashboard.json";
import en from "../../../../../../messages/en/dashboard.json";
import type { CouponsKnown } from "@/lib/promo/form-warnings";
import { DISCARD_RETURN_TO, discardAsk } from "@/lib/promo/discard";
import { PROMO_DELETE_ERROR_KEYS } from "@/lib/promo/form-submit";
import { defaultPromoModal, type PromoModal } from "@/lib/promo/schema";

// The page asks before a link leaves it (`useUnsavedGuard`), which needs the
// app router. Bun's module mocks are process-wide: what the router really
// exports is kept, only the hooks that need a mounted app are replaced, and the
// real module is put back in `afterAll`.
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
const { PromoForm } = await import("./promo-form");
const { ConfirmDialog } = await import("../../messages/email/confirm-dialog");

/**
 * The page of the promotional window, drawn on the server in its first state:
 * what it opens as, what it warns of, what the coupon picker holds and that the
 * picture of the window is only a picture. What a press does is the reducer's
 * and the form's pure layer's, held by their own tests; what the layout looks
 * like is for a browser.
 */

const setting = (over: Partial<PromoModal> = {}): PromoModal => ({
  ...defaultPromoModal(),
  name: "Bienvenida · apertura",
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 7,
  content: {
    es: {
      eyebrow: "Bienvenida",
      title: "10 % en tu primera sesión",
      body: "Reserva online.",
      button: "Reservar",
      url: "",
    },
    en: { eyebrow: "", title: "", body: "", button: "", url: "" },
  },
  ...over,
});

const listed = (over: Record<string, unknown> = {}) => ({
  code: "BIENVENIDA10",
  active: true,
  startsAt: null,
  endsAt: null,
  usesLeft: null,
  discountType: "percent" as const,
  discountValue: 10,
  ...over,
});

/** The window the page edits, unless a test draws the page of a new one (`windowId: null`). */
const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

function render(
  props: {
    windowId?: string | null;
    setting?: PromoModal;
    updatedAt?: string | null;
    unreadable?: boolean;
    coupons?: CouponsKnown;
    locale?: "es" | "en";
  } = {},
) {
  const locale = props.locale ?? "es";
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <PromoForm
        windowId={props.windowId === undefined ? ID : props.windowId}
        setting={props.setting ?? setting()}
        updatedAt={
          props.updatedAt === undefined
            ? "2026-12-01T09:00:00.000Z"
            : props.updatedAt
        }
        unreadable={props.unreadable ?? false}
        coupons={props.coupons ?? { status: "ready", coupons: [listed()] }}
        onRetryCoupons={() => {}}
      />
    </NextIntlClientProvider>,
  );
}

/** The `<option>` of the picker with this value, whole. */
const option = (html: string, value: string) =>
  html.match(
    new RegExp(`<option[^>]*value="${value}"[^>]*>[^<]*</option>`),
  )?.[0];

/** An `<option>` of the coupon's own picker (the kind's select comes first). */
const couponOption = (html: string, value: string) =>
  option(html.slice(html.indexOf('id="promo-coupon"')), value);

describe("what the page opens as", () => {
  test("in Spanish: the window's name as the title, the switch, the wait, the four cards and the picture", () => {
    const html = render();
    expect(html).toMatch(/<h1[^>]*>Bienvenida · apertura<\/h1>/);
    expect(html).toContain(">Activo<");
    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"/);
    expect(html).toMatch(/name="delaySeconds"[^>]*value="7"/);
    for (const section of [
      "Nombre",
      "Cuándo sale",
      "Cupón",
      "Texto",
      "Vista previa",
    ]) {
      expect(html).toContain(section);
    }
    // The text of the language on screen, in its fields.
    expect(html).toContain('value="10 % en tu primera sesión"');
    expect(html).toContain("Guardar");
  });

  test("in English too", () => {
    const html = render({ locale: "en" });
    expect(html).toContain("Window name");
    expect(html).toContain("When it shows");
    expect(html).toContain("Preview");
    expect(html).toContain("Save");
  });

  test.each(["es", "en"] as const)(
    "no text is missing in %s: a key that is not written would show as its own path",
    (locale) => {
      for (const coupons of [
        { status: "ready", coupons: [listed()] },
        { status: "loading" },
        { status: "failed" },
      ] as CouponsKnown[]) {
        const html = render({ locale, coupons, unreadable: true });
        expect(html).not.toContain("settings.welcomeWindow");
        expect(html).not.toContain("dashboard.coupons");
        expect(html).not.toContain("dashboard.settings");
      }
    },
  );

  test("the two languages are a switch over the texts; the one that cannot be shown yet is marked", () => {
    const html = render();
    expect(html).toContain('role="radiogroup"');
    // The tabs name the languages as the campaigns' own switch does.
    expect(html).toContain("Español");
    expect(html).toContain("Inglés");
    expect(render({ locale: "en" })).toContain("Spanish");
    expect(render({ locale: "en" })).toContain("English");
    // Spanish is written, English is not.
    expect(html).toContain('data-incomplete="en"');
    expect(html).not.toContain('data-incomplete="es"');
  });

  test("a window that is off opens as off", () => {
    const html = render({ setting: setting({ enabled: false }) });
    expect(html).toContain(">Inactivo<");
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/);
  });

  test("a new window opens blank, unnamed and off, titled as new, with no state, no delete and nothing flagged", () => {
    const html = render({
      windowId: null,
      setting: defaultPromoModal(),
      updatedAt: null,
      coupons: { status: "ready", coupons: [] },
    });
    expect(html).toMatch(/<h1[^>]*>Nueva ventana de bienvenida<\/h1>/);
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/);
    expect(html).toMatch(/<input[^>]*name="name"[^>]*value=""/);
    // A window not made yet has no state to tell, and nothing to delete.
    expect(html).not.toContain("Inactivo");
    expect(html).not.toContain("Eliminar");
    expect(html).not.toContain("data-incomplete");
    expect(html).not.toContain('role="status"');
    expect(
      render({ windowId: null, setting: defaultPromoModal(), locale: "en" }),
    ).toMatch(/<h1[^>]*>New welcome window<\/h1>/);
  });

  test("a new window has no kind chosen, and draws no window until it has one", () => {
    const html = render({
      windowId: null,
      setting: defaultPromoModal(),
      updatedAt: null,
    });
    expect(html).toMatch(
      /<option[^>]*value=""[^>]*disabled=""[^>]*selected=""[^>]*>Selecciona una opción/,
    );
    expect(html).not.toMatch(/value="button"[^>]*selected/);
    expect(html).toContain("Elige el tipo de ventana");
  });

  test("a saved value that cannot be read says so", () => {
    expect(render({ unreadable: true })).toContain(
      "no se puede leer, así que la página parte de una ventana en blanco",
    );
    expect(render({ unreadable: false })).not.toContain("parte de una ventana");
  });
});

describe("the coupon picker", () => {
  test("offers 'no coupon' and each coupon with what it takes off", () => {
    const html = render({
      setting: setting({ couponCode: null }),
      coupons: {
        status: "ready",
        coupons: [
          listed(),
          listed({ code: "FIJO", discountType: "fixed", discountValue: 700 }),
        ],
      },
    });
    expect(couponOption(html, "")).toContain("Sin cupón");
    expect(couponOption(html, "BIENVENIDA10")).toContain("BIENVENIDA10 · 10 %");
    expect(couponOption(html, "FIJO")).toMatch(/FIJO · 7,00/);
  });

  test.each([
    ["loading", { status: "loading" }],
    ["failed", { status: "failed" }],
  ] as const)(
    "the saved coupon is still the chosen one while the list is %s: never 'no coupon' over it",
    (_name, coupons) => {
      const html = render({ coupons });
      expect(couponOption(html, "BIENVENIDA10")).toContain("selected");
      expect(couponOption(html, "")).not.toContain("selected");
      expect(couponOption(html, "BIENVENIDA10")).toContain("sin comprobar");
    },
  );

  test("a saved code the list does not hold is offered and chosen, and called what it is", () => {
    const html = render({
      coupons: { status: "ready", coupons: [listed({ code: "OTRO" })] },
    });
    expect(couponOption(html, "BIENVENIDA10")).toContain("selected");
    expect(couponOption(html, "BIENVENIDA10")).toContain("no existe");
  });

  test("a coupon that would not work says why beside its name", () => {
    const html = render({
      coupons: {
        status: "ready",
        coupons: [
          listed({ active: false }),
          listed({ code: "B", usesLeft: 0 }),
        ],
      },
    });
    expect(couponOption(html, "BIENVENIDA10")).toContain("(desactivado)");
    expect(couponOption(html, "B")).toContain("(sin usos)");
  });

  test("a list that failed says so, with a way to read it again", () => {
    const html = render({ coupons: { status: "failed" } });
    expect(html).toContain("No se pudieron cargar los cupones");
    expect(html).toContain("Reintentar");
  });
});

describe("what the page warns of", () => {
  test("a coupon that is switched off", () => {
    const html = render({
      coupons: { status: "ready", coupons: [listed({ active: false })] },
    });
    expect(html).toContain("BIENVENIDA10 está desactivado");
  });

  test("a coupon that no longer exists", () => {
    const html = render({ coupons: { status: "ready", coupons: [] } });
    expect(html).toContain("No hay ningún cupón con el código BIENVENIDA10");
  });

  test("a language that cannot be shown, when the other can", () => {
    // The language is a word in a sentence: "inglés", "English", in the
    // dashboard's own language, never an endonym in capitals.
    expect(render()).toContain("Falta el título o el botón en inglés");
    expect(render({ locale: "en" })).toContain("missing in English");
  });

  test("on with no coupon: it announces and leads to booking", () => {
    const html = render({ setting: setting({ couponCode: null }) });
    // It is said ONCE, by the coupon section, and not again as a warning.
    expect(html).toContain(
      "Sin cupón, la ventana solo anuncia: su botón lleva a la dirección que pongas o, si no pones ninguna, a reservar.",
    );
    expect(html.match(/Sin cupón, la ventana solo anuncia/g)).toHaveLength(1);
  });

  test("on with no text at all: nothing would show", () => {
    const html = render({
      setting: setting({ content: defaultPromoModal().content }),
    });
    expect(html).toContain("ningún idioma tiene título y botón");
  });

  test("on, but its dates say it is not showing", () => {
    expect(
      render({ setting: setting({ endsAt: "2020-01-01T23:59:59.999Z" }) }),
    ).toContain("su fecha final ya ha pasado");
    expect(
      render({ setting: setting({ startsAt: "2099-01-01T00:00:00.000Z" }) }),
    ).toContain("su fecha de inicio aún no ha llegado");
  });

  test("a window in order has no warning at all", () => {
    const html = render({
      setting: setting({
        content: {
          es: {
            eyebrow: "",
            title: "Hola",
            body: "",
            button: "Reservar",
            url: "",
          },
          en: {
            eyebrow: "",
            title: "Hello",
            body: "",
            button: "Book",
            url: "",
          },
        },
      }),
    });
    expect(html).not.toContain('aria-label="Avisos"');
  });
});

describe("the picture of the window", () => {
  const previewOf = (html: string) =>
    html.match(
      /<div aria-hidden="true"[^>]*h-\[26rem\][\s\S]*?<\/div><\/div>/,
    )?.[0] ?? "";

  test("draws the eyebrow, the title, the text, the code and the button of the language on screen", () => {
    const preview = previewOf(render());
    for (const text of [
      "Bienvenida",
      "10 % en tu primera sesión",
      "Reserva online.",
      "BIENVENIDA10",
      "Reservar",
    ]) {
      expect(preview).toContain(text);
    }
  });

  test("a field still empty shows what it will need, dimmed, and no code when there is no coupon", () => {
    const preview = previewOf(
      render({
        setting: setting({
          couponCode: null,
          content: defaultPromoModal().content,
        }),
      }),
    );
    expect(preview).toContain("Sin título");
    expect(preview).toContain("Botón");
    expect(preview).not.toContain("font-mono");
  });

  test("is only a picture: hidden from assistive technology, no dialog, nothing to press or tab to", () => {
    const preview = previewOf(render());
    expect(preview.length).toBeGreaterThan(100);
    expect(preview).toContain('aria-hidden="true"');
    for (const live of [
      "role=",
      "aria-modal",
      "<button",
      "<a ",
      "<input",
      "tabindex",
      "onclick",
    ]) {
      expect(preview).not.toContain(live);
    }
  });

  test("draws what it is given as text, never as markup", () => {
    const hostile = setting({
      content: {
        es: {
          eyebrow: "<i>e</i>",
          title: '<img src=x onerror="alert(1)">',
          body: "<script>alert(2)</script>",
          button: "<b>go</b>",
          url: "",
        },
        en: { eyebrow: "", title: "", body: "", button: "", url: "" },
      },
    });
    const preview = previewOf(render({ setting: hostile }));
    expect(preview).not.toMatch(/<(img|script|i|b)[\s>]/);
    expect(preview).toContain("&lt;img src=x onerror=");
    expect(preview).toContain("&lt;script&gt;");
  });

  test("says when it shows, in the language of the page", () => {
    expect(render()).toContain("Sale 7 segundos después de entrar.");
    expect(render({ setting: setting({ delaySeconds: 0 }) })).toContain(
      "Sale nada más entrar.",
    );
    expect(render({ locale: "en" })).toContain(
      "It shows 7 seconds after the page opens.",
    );
  });
});

/**
 * The CODE of a screen, comments left out and on one line: for what a test
 * says about where things stand, a comment that names `<form>` or `type="submit"`
 * must not be taken for them.
 */
const codeOf = (name: string) =>
  readFileSync(join(import.meta.dir, name), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\s+/g, " ");

/** The source of a screen, on one line, so a test reads what it says and not how it was wrapped. */
const sourceOf = (name: string) =>
  readFileSync(join(import.meta.dir, name), "utf8").replace(/\s+/g, " ");

describe("the two date boxes and the question put to them are one contract", () => {
  const form = sourceOf("promo-form.tsx");

  test("both boxes are on the page, as dates, under the names the page asks for", () => {
    const html = render();
    expect(html).toMatch(/<input[^>]*type="date"[^>]*name="startsOn"/);
    expect(html).toMatch(/<input[^>]*type="date"[^>]*name="endsOn"/);
  });

  test("the names come from the constants in the source, written once, on the boxes", () => {
    expect(form).toContain("name={DATE_INPUT_NAMES.startsOn}");
    expect(form).toContain("name={DATE_INPUT_NAMES.endsOn}");
    // No second spelling of either name for them to drift from.
    expect(form).not.toMatch(/name="(startsOn|endsOn)"/);
  });

  test("the half-typed question is the shared one, asked of the form the page holds", () => {
    expect(form).toContain(
      'import { readBadDates } from "@/lib/promo/bad-dates"',
    );
    expect(form).toContain("readBadDates(formRef.current)");
    // The page does not carry a copy that could ask for other names.
    expect(form).not.toContain("validity");
    expect(form).not.toContain("badInput");
  });
});

describe("the save is assembled in one place, with the token and the version", () => {
  const form = sourceOf("promo-form.tsx");

  test("the page hands submitPromo what submitRequest builds, from the form as sent, the window and version it holds and the session's token, with the windows' own actions", () => {
    expect(form).toContain(
      "submitPromo( submitRequest(submitted, ui, getAccessToken(), { create: createPromoWindow, update: updatePromoWindow, }), )",
    );
  });

  test("it does not spell the version or the window out anywhere else; the token is taken once per call (the save's, the delete's and the switch's)", () => {
    expect(form).not.toContain("expectedUpdatedAt");
    expect(form.match(/getAccessToken\(\)/g)).toHaveLength(3);
    expect(form.match(/submitPromo\(/g)).toHaveLength(1);
    expect(form.match(/deletePromo\(/g)).toHaveLength(1);
  });

  test("a creation that landed moves to the new window's page, in the place of this one, once the page is left on purpose", () => {
    expect(form).toContain(
      'outcome.kind === "saved" && outcome.created) { notifySuccess(t("toasts.created")); setExit({ to: "window", id: outcome.id });',
    );
    expect(form).toContain("router.replace(welcomeWindowHref(exit.id))");
    // The move waits for the reducer to say the page is being left.
    expect(form).toContain("if (!exit || !ui.leaving) return;");
    expect(form.match(/router\.replace\(/g)).toHaveLength(1);
  });
});

describe("a refusal brings the language that has it on screen", () => {
  const form = sourceOf("promo-form.tsx");

  test("a blocked save shows the language of its first error, and only then moves the cursor", () => {
    // Side by side: the cursor is moved to a field the next frame draws, so the
    // language has to be set in the same breath, first.
    expect(form).toContain(
      "setLanguage((current) => localeToShow(early, current)); focusFirstError(formRef.current);",
    );
  });

  test("so does a refusal from the server, and only for the outcomes that carry errors", () => {
    expect(form).toContain(
      'if (outcome.kind === "blocked" || outcome.kind === "refused") { setLanguage((current) => localeToShow(outcome.errors, current)); focusFirstError(formRef.current);',
    );
  });

  test("both are the only places the language is set from an error (the switch itself aside)", () => {
    expect(form.match(/localeToShow\(/g)).toHaveLength(2);
  });
});

describe("accessibility of the fields and the warnings", () => {
  test("the title and the button have an asterisk and a hint that says what it means, and are not marked required: the page saves them empty", () => {
    const html = render();
    // Only the name is required to save; no text of the window is.
    expect(html.match(/aria-required/g)).toHaveLength(1);
    expect(html).toMatch(/<input[^>]*id="promo-name"[^>]*aria-required="true"/);
    for (const key of ["title", "button"]) {
      expect(html).not.toMatch(
        new RegExp(`<input[^>]*id="promo-es-${key}"[^>]*aria-required`),
      );
    }
    expect(html).toContain("Necesario para que se muestre la ventana");
    // The asterisk is decoration: the hint carries its meaning.
    expect(html).toMatch(/<span aria-hidden="true"[^>]*> \*<\/span>/);
    expect(
      render({ locale: "en" }).includes("Needed for the window to show"),
    ).toBe(true);
  });

  test("the warnings are a plain group, never a live region: they change as the fields are typed", () => {
    const html = render({
      coupons: { status: "ready", coupons: [listed({ active: false })] },
    });
    const group = html.match(/<div role="group" aria-label="Avisos"[^>]*>/);
    expect(group).not.toBeNull();
    expect(group![0]).not.toContain("aria-live");
    expect(html).not.toContain('role="status" aria-label="Avisos"');
    expect(html).not.toContain('aria-live="polite"');
    expect(html).not.toContain('aria-live="assertive"');
  });

  test("Enter is not let into the body: the key is held back by the shared rule, composition excepted", () => {
    const form = sourceOf("promo-form.tsx");
    // The whole guard, unbroken: the rule decides, and what it decides is
    // `preventDefault`, with nothing else in the condition.
    expect(form).toContain(
      "onKeyDown={(e) => { if ( keyAddsLineBreak({ key: e.key, composing: e.nativeEvent.isComposing, }) ) { e.preventDefault(); } }}",
    );
    // On the body alone: the fields that are one line already cannot take one.
    const body = form.indexOf("<textarea");
    expect(form.indexOf("onKeyDown", body)).toBeGreaterThan(body);
    // The body's own, and the form's (Enter in a box never saves it).
    expect(form.match(/onKeyDown/g)).toHaveLength(2);
  });

  test("a line break that is PASTED into the body is still refused on save, by its field", async () => {
    const { inputFromForm, formFromSetting } =
      await import("@/lib/promo/form-state");
    const state = formFromSetting(setting());
    state.content = {
      ...state.content,
      es: { ...state.content.es, body: "uno\ndos" },
    };
    const built = inputFromForm(state);
    expect(!built.ok && built.errors).toEqual({
      "content.es.body": "plainText",
    });
  });
});

describe("the counters count characters, as the server does", () => {
  const withTitle = (title: string) =>
    render({
      setting: setting({
        content: {
          ...setting().content,
          es: { ...setting().content.es, title },
        },
      }),
    });

  test("41 emoji are 41 of 80, not 82, and the field is not flagged", () => {
    const html = withTitle("😀".repeat(41));
    expect(html).toContain("41/80");
    expect(html).not.toContain("82/80");
    expect(html).not.toMatch(/<input[^>]*id="promo-es-title"[^>]*aria-invalid/);
  });

  test("80 emoji fill the cap; 81 go over it, in red, and the field is flagged", () => {
    expect(withTitle("😀".repeat(80))).toContain("80/80");
    const html = withTitle("😀".repeat(81));
    expect(html).toContain("81/80");
    expect(html).toMatch(
      /<input[^>]*id="promo-es-title"[^>]*aria-invalid="true"/,
    );
  });

  test("the page counts with the shared function, not with .length", () => {
    const form = sourceOf("promo-form.tsx");
    expect(form).toContain("codePointLength(text[key].trim())");
    expect(form).not.toMatch(/\.trim\(\)\.length/);
  });
});

describe("the picture does not clip a long text", () => {
  const frame = (html: string) =>
    html.match(/<div aria-hidden="true"[^>]*>/)?.[0] ?? "";

  test("its frame grows with the text (a least height, not a fixed one) and its card breaks a long word", () => {
    const html = render();
    expect(frame(html)).toContain("min-h-[26rem]");
    expect(frame(html)).not.toMatch(/(^|[ "])h-\[26rem\]/);
    expect(html).toContain("break-words");
    // The card, which holds the title, the text and the button.
    const card = html.match(/<div class="[^"]*break-words[^"]*">/);
    expect(card).not.toBeNull();
  });

  test("at the caps, the button is still drawn after an 80-letter title, a 400-letter paragraph and an unbroken run", () => {
    const hostile = setting({
      content: {
        es: {
          eyebrow: "E".repeat(60),
          title: "W".repeat(80),
          body: "x".repeat(400),
          button: "B".repeat(40),
          url: "",
        },
        en: setting().content.en,
      },
    });
    const html = render({ setting: hostile });
    const preview = html.slice(html.indexOf('<div aria-hidden="true"'));
    expect(preview.indexOf("B".repeat(40))).toBeGreaterThan(
      preview.indexOf("x".repeat(400)),
    );
    expect(preview).toContain("W".repeat(80));
    expect(preview).toContain("E".repeat(60));
  });
});

describe("the page opens from the shared decision, never from the raw answer", () => {
  const editor = sourceOf("promo-editor.tsx");

  test("what the read means is loadPromo's, called for the window of the address with the session's token inside the effect", () => {
    expect(editor).toContain(
      "loadPromo(() => getPromoWindow(getAccessToken(), id), id)",
    );
    expect(editor).toContain("setLoaded(next)");
  });

  test("a new window opens at once on the shared blank, with nothing read", () => {
    expect(editor).toContain(
      'id === null ? newWindowLoad() : { kind: "loading" }',
    );
    expect(editor).toContain("if (id === null) return;");
  });

  test("a window that is not there says so, with the way back to Settings, never a blank form", () => {
    expect(editor).toContain('loaded.kind === "not_found"');
    expect(editor).toContain('t("notFound")');
    expect(editor).toContain("href={welcomeWindowCardHref()}");
    expect(editor.indexOf('loaded.kind === "not_found"')).toBeLessThan(
      editor.indexOf("<PromoForm"),
    );
  });

  test("the crumb is the window's name once it is read", () => {
    expect(editor).toContain("useDynamicBreadcrumb(");
    expect(editor).toContain("loaded.setting.name.trim() || null");
  });

  test("the editor never reads the answer itself or falls back to the blank default", () => {
    expect(editor).not.toContain("defaultPromoModal");
    expect(editor).not.toContain("reply.ok");
    expect(editor).not.toContain("reply.setting");
    // The only `.catch(` is the coupon list's: the setting's goes through loadPromo.
    expect(editor.match(/\.catch\(/g)).toHaveLength(1);
    expect(editor.indexOf(".catch(")).toBeGreaterThan(
      editor.indexOf("listCoupons("),
    );
    // A failure is shown as one, with a way to try again.
    expect(editor).toContain('loaded.kind === "failed"');
    expect(editor).toContain("<LoadFailed");
  });

  test("the form is mounted only on a page that was read", () => {
    const failed = editor.indexOf('loaded.kind === "failed"');
    const form = editor.indexOf("<PromoForm");
    expect(failed).toBeGreaterThan(-1);
    expect(form).toBeGreaterThan(failed);
  });
});

describe("Cancel and Save are in the page's header, not at the bottom", () => {
  const html = render();
  const header = html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";
  const form = html.match(/<form[\s\S]*<\/form>/)?.[0] ?? "";
  const src = codeOf("promo-form.tsx");

  test("the header holds them, on the right of the title: Delete, Cancel (keeping the id focus returns to) and Save", () => {
    expect(header).toContain("Bienvenida · apertura");
    expect(header).toContain('id="promo-delete-button"');
    expect(header).toContain('id="promo-cancel-button"');
    expect(header).toContain("Eliminar");
    expect(header).toContain("Cancelar");
    expect(header).toContain("Guardar");
    // Where MessagePageHeader draws its actions: after the title, in its own column.
    expect(header.indexOf("<h1")).toBeLessThan(header.indexOf("Eliminar"));
    expect(header.indexOf("Eliminar")).toBeLessThan(header.indexOf("Cancelar"));
    expect(header.indexOf("Cancelar")).toBeLessThan(header.indexOf("Guardar"));
    expect(header).toContain("shrink-0");
  });

  test("Save is a submit button that NAMES the form, because the header is outside it", () => {
    const save = header.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? "";
    expect(save).toContain('form="promo-form"');
    expect(html).toMatch(/<form[^>]*id="promo-form"/);
    // It is not disabled on a window nobody has touched or saved.
    expect(save).not.toMatch(/\sdisabled(=|\s|>)/);
  });

  test("nothing of the buttons is left at the bottom: no submit, no Cancel, no Save inside the form, and no row after it", () => {
    expect(form).not.toContain('type="submit"');
    expect(form).not.toContain("promo-cancel-button");
    expect(form).not.toContain("Cancelar");
    expect(form).not.toContain("Guardar");
    expect(html.indexOf("</form>")).toBe(html.length - "</form></div>".length);
    // The whole page has exactly one submit button.
    expect(html.match(/type="submit"/g)).toHaveLength(1);
  });

  test("the sections come after the header: the buttons are above everything they save", () => {
    expect(html.indexOf("Guardar")).toBeLessThan(html.indexOf("Cuándo sale"));
    expect(html.indexOf("Guardar")).toBeLessThan(html.indexOf("Vista previa"));
  });

  test("what Enter in a text field needs is there: the form has an id and exactly one submit button belongs to it (the form's default button, wherever it stands)", () => {
    const id = html.match(/<form[^>]*id="([^"]+)"/)?.[1];
    expect(id).toBe("promo-form");
    const owned = [...html.matchAll(/<button[^>]*type="submit"[^>]*>/g)].filter(
      (m) => m[0].includes(`form="${id}"`),
    );
    expect(owned).toHaveLength(1);
    // The one thing that stops implicit submission is a default button that is
    // disabled: it is only while a save runs or after the page went stale.
    expect(src).toContain("disabled={!canSave(ui)}");
  });

  test("in the source: Save is in the header's actions slot with form=, once, and before the form", () => {
    const header = src.indexOf("<MessagePageHeader");
    const actions = src.indexOf("actions={", header);
    const save = src.indexOf('type="submit"');
    const form = src.indexOf("<form");
    expect(header).toBeGreaterThan(-1);
    expect(actions).toBeGreaterThan(header);
    expect(save).toBeGreaterThan(actions);
    expect(save).toBeLessThan(form);
    expect(src.match(/type="submit"/g)).toHaveLength(1);
    expect(src).toContain("form={PROMO_FORM_ID}");
    expect(src).toContain("id={PROMO_FORM_ID}");
    expect(src).toContain('const PROMO_FORM_ID = "promo-form"');
    // No `type="submit"` after the form opens: nothing is left at the bottom.
    expect(src.slice(form)).not.toContain('type="submit"');
  });

  test("Cancel and Save are side by side at ALL times: the header's buttons are not swapped for a question", () => {
    const header = src.indexOf("<MessagePageHeader");
    const form = src.indexOf("<form");
    const start = src.indexOf("actions={", header);
    // The header ends where the intro line under it begins.
    const actions = src.slice(
      start,
      src.indexOf('<p className="text-petroleum-400 -mt-3', start),
    );
    expect(actions.length).toBeGreaterThan(100);
    expect(start).toBeLessThan(form);
    expect(actions).toContain('id="promo-cancel-button"');
    expect(actions).toContain('type="submit"');
    expect(actions).not.toMatch(/asking|asked|\? \(|<ConfirmDialog|DiscardBar/);
  });

  test("what was already there stays: the unsaved-changes guard, the stale and timeout banners, and the labels", () => {
    expect(src).toContain(
      "useUnsavedGuard(dirty && !submitting && !ui.leaving)",
    );
    expect(src).toContain(
      'ui.banner === "stale" ? "errors.stale" : ui.createMaybe ? "errors.createTimeout" : "errors.timeout"',
    );
    expect(src).toContain('submitting ? t("form.saving") : t("form.save")');
    expect(src).toContain("disabled={submitting}");
    expect(src).toContain("onClick={requestClose}");
  });

  test("the server's notice sits right under the header, above the sections and outside the form, where the buttons are; field errors stay under their inputs", () => {
    const header = src.indexOf("<MessagePageHeader");
    const notice = src.indexOf("{notice && (");
    const form = src.indexOf("<form");
    expect(notice).toBeGreaterThan(header);
    expect(notice).toBeLessThan(form);
    expect(src.match(/\{notice && \(/g)).toHaveLength(1);
    expect(src).toContain("id={PROMO_NOTICE_ID}");
    expect(src.slice(notice, notice + 200)).toContain('role="alert"');
    // The field errors are drawn by the fields themselves.
    expect(src).toContain("error={errors.delaySeconds}");
    expect(src).toContain("error={errors.couponCode}");
  });

  test("a refusal with no field to flag still brings the notice into view, though it is outside the form", () => {
    expect(src).toContain("document.getElementById(PROMO_NOTICE_ID)");
    expect(
      src.indexOf("document.getElementById(PROMO_NOTICE_ID)"),
    ).toBeLessThan(src.indexOf("export function PromoForm"));
  });

  test("the header's own contract is kept: its actions are the slot that already exists", () => {
    const parts = readFileSync(
      join(import.meta.dir, "..", "..", "messages/email/page-parts.tsx"),
      "utf8",
    );
    expect(parts).toContain("actions?: React.ReactNode");
  });
});

describe("the address the button leads to", () => {
  const withUrls = (es: string, en = "") =>
    setting({
      couponCode: null,
      content: {
        es: { ...setting().content.es, url: es },
        en: { ...setting().content.en, url: en },
      },
    });

  test("has a field under the button's text, labelled and explained, in both languages of the dashboard", () => {
    const html = render({ setting: withUrls("") });
    expect(html).toContain("Dirección del botón (opcional)");
    expect(html).toContain(
      "Vacío: el botón lleva a reservar. Para otra página de esta web, copia la dirección de la barra del navegador sin el dominio (por ejemplo /es/bienestar). Para otra web, la dirección completa (https://…), que se abre en una pestaña nueva.",
    );
    expect(html).toContain(
      "Si la ventana anuncia un cupón, el código se guarda igualmente para el paso de pago.",
    );
    const english = render({ setting: withUrls(""), locale: "en" });
    expect(english).toContain("Button address (optional)");
    expect(english).toContain(
      "For another page of this website, copy the address from the browser bar without the domain (for example /wellness).",
    );
    expect(english).toContain(
      "If the window announces a coupon, the code is kept for the payment step either way.",
    );
  });

  test("comes right after the button's own field, and is one box of the language on screen", () => {
    const html = render({ setting: withUrls("/es/reserva") });
    const button = html.indexOf('id="promo-es-button"');
    const url = html.indexOf('id="promo-es-url"');
    expect(button).toBeGreaterThan(-1);
    expect(url).toBeGreaterThan(button);
    expect(html).toMatch(
      /<input[^>]*id="promo-es-url"[^>]*value="\/es\/reserva"/,
    );
    expect(html).not.toContain('id="promo-en-url"');
  });

  test("is an address box: no capitals, no spell check, the address keyboard, and an example in the language of the text", () => {
    const html = render({ setting: withUrls("") });
    const box = html.match(/<input[^>]*id="promo-es-url"[^>]*>/)?.[0] ?? "";
    expect(box).toContain('inputMode="url"');
    expect(box).toContain('autoCapitalize="none"');
    expect(box).toContain('spellCheck="false"');
    expect(box).toContain('placeholder="/es/bienestar"');
    expect(
      render({ setting: withUrls(""), locale: "en" }).match(
        /<input[^>]*id="promo-es-url"[^>]*>/,
      )?.[0],
    ).toContain('placeholder="/es/bienestar"');
    expect(box).toContain('name="content.es.url"');
  });

  test("shows its own counter like the other texts", () => {
    const html = render({ setting: withUrls("/es/reserva") });
    expect(html).toContain("11/500");
  });

  test("it is not a required field: no asterisk, no aria-required", () => {
    const html = render({ setting: withUrls("") });
    const label =
      html.match(/<label[^>]*for="promo-es-url"[^>]*>[\s\S]*?<\/label>/)?.[0] ??
      "";
    expect(label).not.toContain("*");
    expect(html).not.toMatch(/<input[^>]*id="promo-es-url"[^>]*aria-required/);
  });

  test("a value that is not an address is flagged on the page at once (it is over the cap), like the other texts", () => {
    const html = render({ setting: withUrls(`/${"a".repeat(500)}`) });
    expect(html).toMatch(
      /<input[^>]*id="promo-es-url"[^>]*aria-invalid="true"/,
    );
    expect(html).toContain("501/500");
  });
});

describe("the picture says where the button leads", () => {
  const frame = (html: string) =>
    html.slice(html.indexOf('<div aria-hidden="true"'));
  const withUrl = (url: string, code: string | null = null) =>
    setting({
      couponCode: code,
      content: {
        es: { ...setting().content.es, url },
        en: setting().content.en,
      },
    });

  test("with no address: booking, by default", () => {
    const preview = frame(render({ setting: withUrl("") }));
    expect(preview).toContain("Lleva a: reservar (por defecto)");
    expect(preview).not.toContain("Guarda el cupón");
  });

  test("with an address: that address, as text", () => {
    expect(frame(render({ setting: withUrl("/es/reserva") }))).toContain(
      "Lleva a: /es/reserva",
    );
    expect(
      frame(render({ setting: withUrl("https://example.com/oferta?x=1") })),
    ).toContain("Lleva a: https://example.com/oferta?x=1");
  });

  test("an address that is not one is told so, and never drawn as where the button goes", () => {
    const preview = frame(render({ setting: withUrl("javascript:alert(1)") }));
    expect(preview).toContain("La dirección no es válida");
    expect(preview).not.toContain("Lleva a: javascript");
    expect(preview).not.toContain("javascript:alert");
  });

  test("with a coupon linked it says the coupon is kept for the payment step, whatever the address", () => {
    for (const url of ["", "/es/reserva", "https://example.com/x"]) {
      const preview = frame(render({ setting: withUrl(url, "BIENVENIDA10") }));
      expect(preview).toContain(
        "Guarda el cupón BIENVENIDA10 para el paso de pago",
      );
    }
  });

  test("it is text only: the address is never a link, and the picture still has nothing to press", () => {
    const preview = frame(
      render({ setting: withUrl("/es/reserva", "BIENVENIDA10") }),
    );
    for (const live of [
      "<a ",
      "href=",
      "<button",
      "<input",
      "role=",
      "tabindex",
    ]) {
      expect(preview).not.toContain(live);
    }
    // And what is typed is escaped, as everywhere in it.
    const hostile = frame(render({ setting: withUrl('/a"b<script>') }));
    expect(hostile).not.toContain("<script>");
  });

  test("in English", () => {
    const html = render({ setting: withUrl(""), locale: "en" });
    expect(frame(html)).toContain("Leads to: booking (the default)");
    const keeps = render({
      setting: withUrl("/es/reserva", "BIENVENIDA10"),
      locale: "en",
    });
    expect(frame(keeps)).toContain(
      "Keeps the coupon BIENVENIDA10 for the payment step",
    );
  });
});

describe("'Discard your changes?' is a modal, one for both ways of asking it", () => {
  const src = codeOf("promo-form.tsx");

  test("the inline bar and the yellow unsaved bar are gone from this form", () => {
    expect(src).not.toMatch(/DiscardBar|UnsavedBar|useDialogFocus/);
    expect(src).not.toContain("discardConfirm");
    expect(src).not.toContain("guard.pending &&");
  });

  test("it is the panel's ConfirmDialog (a native dialog: focus trap, Escape, the safe answer focused), wired the way the coupons' switch-off dialog wires it", () => {
    expect(src).toContain(
      'import { ConfirmDialog } from "../../messages/email/confirm-dialog"',
    );
    // Two questions in all: this one, and "Delete this window?" (below).
    expect(src.match(/<ConfirmDialog/g)).toHaveLength(2);
    expect(src).toContain('title={t("form.discardTitle")}');
    expect(src).toContain('body={t("form.discardBody")}');
    expect(src).toContain('yesLabel={t("form.discardYes")}');
    expect(src).toContain('noLabel={t("form.discardKeep")}');
    // Nothing is written by leaving: it never works.
    expect(src).toContain("busy={false}");
    expect(src).toContain("returnTo={DISCARD_RETURN_TO[asked]}");
  });

  test("it exists only while it is asked, and only one is ever drawn", () => {
    expect(src).toContain('asked !== "none" && ( <ConfirmDialog');
    expect(src).toContain(
      "discardAsk({ pendingLink: guard.pending, cancelAsked: asking })",
    );
  });

  test("keeping always means staying: it lets go of the intercepted link and of Cancel's question both", () => {
    expect(src).toContain(
      "onCancel={() => { guard.stay(); setAsking(false); }}",
    );
  });

  test("leaving goes where it was going: the link the page held, or the Settings card", () => {
    expect(src).toContain(
      'onConfirm={asked === "link" ? guard.leave : closeToSettings}',
    );
    expect(src).toContain("welcomeWindowCardHref()");
  });

  test("Cancel with no changes leaves at once, with changes it asks, and while a save runs it does nothing", () => {
    expect(src).toContain("closeDecision({ dirty, submitting })");
    expect(src).toContain('if (decision === "close") closeToSettings();');
    expect(src).toContain('else if (decision === "ask") setAsking(true);');
  });

  test("nothing of the question is in the page until it is asked", () => {
    const html = render();
    expect(html).not.toContain("<dialog");
    expect(html).not.toContain("alertdialog");
    expect(html).not.toContain("¿Descartar los cambios?");
    expect(html).not.toContain("Tienes cambios sin guardar");
  });
});

describe("what the modal says and offers", () => {
  const ask = (locale: "es" | "en") => {
    const form = (locale === "es" ? es : en).settings.welcomeWindow.form;
    return renderToStaticMarkup(
      <ConfirmDialog
        title={form.discardTitle}
        body={form.discardBody}
        yesLabel={form.discardYes}
        workingLabel={form.discardYes}
        noLabel={form.discardKeep}
        returnTo="promo-cancel-button"
        busy={false}
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );
  };

  test("in Spanish: the title, the body, «Seguir editando» (the safe answer, focused) and «Descartar»", () => {
    const html = ask("es");
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain(">¿Descartar los cambios?<");
    expect(html).toContain(
      "Tienes cambios sin guardar. Si sales ahora, se perderán.",
    );
    const keep = html.indexOf("Seguir editando");
    const discard = html.indexOf("Descartar<");
    expect(keep).toBeGreaterThan(-1);
    expect(discard).toBeGreaterThan(keep);
    // The focus starts on the safe answer, and only on it.
    expect(html.match(/data-autofocus/g)).toHaveLength(1);
    expect(html.indexOf("data-autofocus")).toBeLessThan(keep);
    expect(html.indexOf("data-autofocus")).toBeGreaterThan(
      html.indexOf("<button"),
    );
  });

  test("in English", () => {
    const html = ask("en");
    expect(html).toContain(">Discard your changes?<");
    expect(html).toContain(
      "You have unsaved changes. If you leave now, they will be lost.",
    );
    expect(html).toContain("Keep editing");
    expect(html).toContain("Discard");
  });

  test("the old words are gone from both languages: no key is left unused", () => {
    for (const messages of [es, en]) {
      const form = messages.settings.welcomeWindow.form as Record<
        string,
        string
      >;
      expect(Object.keys(form).sort()).toEqual([
        "backToSettings",
        "discardBody",
        "discardKeep",
        "discardTitle",
        "discardYes",
        "newTitle",
        "reload",
        "save",
        "saving",
        "statusBlocked",
      ]);
    }
  });
});

describe("which question is asked, from the page's two ways of asking", () => {
  test("none, Cancel's, or the link's", () => {
    expect(discardAsk({ pendingLink: null, cancelAsked: false })).toBe("none");
    expect(discardAsk({ pendingLink: null, cancelAsked: true })).toBe("cancel");
    expect(discardAsk({ pendingLink: "/dashboard", cancelAsked: false })).toBe(
      "link",
    );
  });

  test("never both: when both are there the link's is the one, and Cancel's waits behind it", () => {
    expect(discardAsk({ pendingLink: "/dashboard", cancelAsked: true })).toBe(
      "link",
    );
  });

  test("the focus goes back to what asked: Cancel, or the page's title for a link that is no longer on the page to return to", () => {
    expect(DISCARD_RETURN_TO).toEqual({
      cancel: "promo-cancel-button",
      link: "message-title",
    });
  });
});

describe("the switch of the window's state", () => {
  const switches = (html: string) =>
    [...html.matchAll(/<button[^>]*role="switch"[^>]*>/g)].map((m) => m[0]);

  test("a saved window has ONE, in the header before the form, named by the window", () => {
    const html = render();
    const found = switches(html);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('id="promo-state-switch"');
    expect(found[0]).toContain(
      'aria-label="Activar o desactivar la ventana Bienvenida · apertura"',
    );
    expect(html.indexOf(found[0]!)).toBeLessThan(html.indexOf("<form"));
    expect(switches(render({ locale: "en" }))[0]).toContain(
      'aria-label="Switch the window Bienvenida · apertura on or off"',
    );
  });

  test("a new window, or one that cannot be read, has it in the form: there is nothing saved to switch", () => {
    for (const html of [
      render({ windowId: null, setting: defaultPromoModal(), updatedAt: null }),
      render({ unreadable: true, setting: defaultPromoModal() }),
    ]) {
      const found = switches(html);
      expect(found).toHaveLength(1);
      expect(found[0]).not.toContain("promo-state-switch");
      expect(html.indexOf(found[0]!)).toBeGreaterThan(html.indexOf("<form"));
      expect(html).toContain(">Activo<");
    }
  });

  test("it writes the switch alone, at once, and tells the form the version it wrote", () => {
    const src = sourceOf("promo-form.tsx").replace(/\s+/g, " ");
    expect(src).toContain(
      "await setPromoWindowEnabled(getAccessToken(), { id: ui.windowId, enabled, })",
    );
    expect(src).toContain(
      'dispatch({ type: "switched", enabled, updatedAt: outcome.updatedAt });',
    );
    expect(src).toContain('dispatch({ type: "switchFailed" });');
  });
});

describe("the pill of the window's state: amber when it is on and nobody would see it", () => {
  const pill = (html: string) =>
    html.match(
      /<span class="inline-flex items-center rounded-full[^"]*">([^<]*)<\/span>/,
    );

  test("on and working: no pill, the switch says it", () => {
    const html = render();
    expect(pill(html)).toBeNull();
    expect(html).toContain(">Activo<");
  });

  test("on, naming a coupon that has expired: amber, and says it does not show", () => {
    const html = render({
      coupons: {
        status: "ready",
        coupons: [listed({ endsAt: "2020-01-01T00:00:00.000Z" })],
      },
    });
    expect(pill(html)?.[1]).toBe("Activa, pero no sale");
    expect(pill(html)?.[0]).toContain("bg-yellow-100");
    expect(pill(html)?.[0]).not.toContain("bg-green-100");
    expect(
      pill(
        render({
          locale: "en",
          coupons: {
            status: "ready",
            coupons: [listed({ endsAt: "2020-01-01T00:00:00.000Z" })],
          },
        }),
      )?.[1],
    ).toBe("On, but not showing");
  });

  test("on, naming a coupon the list does not hold, or with no language complete: amber too", () => {
    expect(
      pill(
        render({
          coupons: { status: "ready", coupons: [listed({ code: "X" })] },
        }),
      )?.[1],
    ).toBe("Activa, pero no sale");
    expect(
      pill(
        render({ setting: setting({ content: defaultPromoModal().content }) }),
      )?.[1],
    ).toBe("Activa, pero no sale");
  });

  test("one language written and the other not is still working: no pill", () => {
    expect(pill(render())).toBeNull();
  });

  test("off: no pill, whatever its coupon", () => {
    const html = render({
      setting: setting({ enabled: false }),
      coupons: {
        status: "ready",
        coupons: [listed({ endsAt: "2020-01-01T00:00:00.000Z" })],
      },
    });
    expect(pill(html)).toBeNull();
    expect(html).toContain(">Inactivo<");
  });

  test("the pill is the window as SAVED, not as typed (the source judges the baseline)", () => {
    const form = sourceOf("promo-form.tsx");
    expect(form).toContain("blocksShowing(warningsOf(initial,");
  });
});

describe("a save that was refused says so where Save is", () => {
  const form = sourceOf("promo-form.tsx");

  test("a line under the header says there is something to fix, when fields were refused and the server gave no notice", () => {
    expect(form).toContain("!notice && Object.keys(errors).length > 0");
    expect(form).toContain('t("errors.fieldsToFix")');
    expect(es.settings.welcomeWindow.errors.fieldsToFix).toBe(
      "Hay datos por corregir: revisa los campos marcados en rojo.",
    );
    expect(en.settings.welcomeWindow.errors.fieldsToFix).toBe(
      "Some data needs fixing: check the fields marked in red.",
    );
    // above the form, next to the buttons
    expect(form.indexOf('t("errors.fieldsToFix")')).toBeLessThan(
      form.indexOf("<form id="),
    );
  });

  test("the fields that were refused have a red border (and the counter that went over its cap too)", () => {
    const field = sourceOf("promo-field.tsx");
    expect(field).toContain("INVALID_BORDER");
    expect(field).toContain('"aria-invalid": error || over ? true : undefined');
  });
});

describe("Enter in a box does not save the window", () => {
  const form = sourceOf("promo-form.tsx");

  test("the form stops it for every box; the body's own rule about a line break stays", () => {
    expect(form).toContain(
      "if (enterWouldSubmit(e.key, e.target as HTMLElement)) {",
    );
    const markup = form.slice(form.indexOf("<form id="));
    expect(markup.indexOf("enterWouldSubmit")).toBeLessThan(
      markup.indexOf("noValidate"),
    );
    expect(form).toContain("keyAddsLineBreak");
  });

  test("the comments no longer say Enter submits, and no bar is said to replace the buttons", () => {
    expect(form).not.toContain("Enter in a text field still does");
    expect(form).not.toContain("lets Enter in a text field go on submitting");
    expect(form).not.toMatch(/question takes their place/);
  });
});

describe("the window's name", () => {
  test("is the first field, in a card of its own, required for real, with a counter and a help that says visitors never see it", () => {
    const html = render();
    const form = html.match(/<form[\s\S]*<\/form>/)?.[0] ?? "";
    expect(form.indexOf('id="promo-name"')).toBeGreaterThan(-1);
    expect(form.indexOf('id="promo-name"')).toBeLessThan(
      form.indexOf("Cuándo sale"),
    );
    expect(html).toMatch(
      /<input[^>]*name="name"[^>]*value="Bienvenida · apertura"/,
    );
    expect(html).toContain("Nombre de la ventana");
    expect(html).toContain("las visitantes nunca lo ven");
    expect(html).toContain(">21/80<");
    // The asterisk is drawn beside its label.
    const label =
      html.match(/<label[^>]*for="promo-name"[^>]*>[\s\S]*?<\/label>/)?.[0] ??
      "";
    expect(label).toContain("*");
    expect(render({ locale: "en" })).toContain("visitors never do");
  });

  test("counts characters as the server does, and goes red past its cap", () => {
    const long = render({ setting: setting({ name: "😀".repeat(81) }) });
    expect(long).toContain("81/80");
    expect(long).toMatch(/<input[^>]*id="promo-name"[^>]*aria-invalid="true"/);
  });

  test("typing in it clears its own error, through the reducer", () => {
    const src = sourceOf("promo-form.tsx");
    expect(src).toContain(
      'onChange={(e) => change({ name: e.target.value }, ["name"])}',
    );
    expect(src).toContain("error={errors.name}");
    expect(src).toContain("codePointLength(state.name.trim())");
  });
});

describe("a refusal for an overlap", () => {
  const src = sourceOf("promo-form.tsx");

  test("marks the dates (they carry their own error lines) and says the notice, naming the other window when the server did", () => {
    expect(src).toContain("error={errors.startsAt}");
    expect(src).toContain("error={errors.endsAt}");
    expect(src).toContain(
      'notice === "overlaps" && ui.clash ? t("errors.overlapsWith", { name: ui.clash.name }) : t(`errors.${notice}`)',
    );
  });

  test("in the owner's words, in both languages, with and without the other's name", () => {
    expect(es.settings.welcomeWindow.errors.overlapsWith).toBe(
      "Las fechas chocan con la ventana “{name}”, que está activa.",
    );
    expect(es.settings.welcomeWindow.errors.overlaps).toBe(
      "Las fechas chocan con otra ventana que está activa.",
    );
    expect(en.settings.welcomeWindow.errors.overlapsWith).toBe(
      "The dates clash with the window “{name}”, which is on.",
    );
    expect(es.settings.welcomeWindow.validation.overlaps).toBeTruthy();
    expect(en.settings.welcomeWindow.validation.overlaps).toBeTruthy();
  });

  test("switching the window off answers it as much as moving a date: the switch tells the reducer", () => {
    expect(src).toContain(
      'onToggle={() => change({ enabled: !state.enabled }, ["enabled"]) }',
    );
  });
});

describe("a creation that got no answer", () => {
  test("sends her to the list to check, never to a reload of a blank form that would make another window", () => {
    const src = sourceOf("promo-form.tsx");
    expect(src).toContain(
      'setExit({ to: ui.createMaybe ? "settings" : "reload" });',
    );
    expect(src).toContain(
      't(ui.createMaybe ? "form.backToSettings" : "form.reload")',
    );
    expect(es.settings.welcomeWindow.errors.createTimeout).toContain(
      "vuelve a Ajustes para comprobarlo",
    );
    expect(en.settings.welcomeWindow.errors.createTimeout).toContain(
      "go back to Settings to check",
    );
  });
});

describe("«Eliminar», on the page of a window that exists", () => {
  const src = codeOf("promo-form.tsx");

  test("is in the header, before Cancel, in the danger outline, and only for a window that exists", () => {
    const header = render().match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";
    const button =
      header.match(/<button[^>]*id="promo-delete-button"[^>]*>/)?.[0] ?? "";
    expect(button).toContain("text-red-500");
    expect(button).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(render({ windowId: null })).not.toContain("promo-delete-button");
    expect(src).toContain("{windowId !== null && (");
    expect(src).toContain("disabled={!canDelete(ui)}");
  });

  test("asks first, in the panel's ConfirmDialog, which exists only while it is asked and gives the focus back to the button", () => {
    expect(src).toContain("{ui.deletion.asked && ( <ConfirmDialog");
    expect(src).toContain('onClick={() => dispatch({ type: "deleteAsk" })}');
    expect(src).toContain("returnTo={PROMO_DELETE_ID}");
    expect(src).toContain('const PROMO_DELETE_ID = "promo-delete-button"');
    expect(src).toContain("busy={ui.deletion.busy}");
    expect(src).toContain(
      'onCancel={() => dispatch({ type: "deleteCancel" })}',
    );
    expect(src).toContain("onConfirm={() => void handleDelete()}");
    expect(render()).not.toContain("¿Eliminar esta ventana?");
  });

  test("deletes through the windows' own action, then goes back to the Settings card; a failure stays inside the question", () => {
    expect(src).toContain(
      "deletePromo({ id: ui.windowId, token: getAccessToken(), remove: deletePromoWindow, })",
    );
    expect(src).toContain(
      'if (outcome.kind === "deleted") { notifySuccess(t("toasts.deleted")); setExit({ to: "settings" }); }',
    );
    expect(src).toContain(
      "ui.deletion.problem ? t(`delete.errors.${ui.deletion.problem}`) : null",
    );
    expect(src).toContain(
      'else if (exit.to === "settings") router.push(welcomeWindowCardHref());',
    );
  });

  test("the question names the window, warns when it is on, and says it cannot be undone, in both languages", () => {
    const ask = (locale: "es" | "en", on: boolean) => {
      const d = (locale === "es" ? es : en).settings.welcomeWindow.delete;
      return renderToStaticMarkup(
        <ConfirmDialog
          title={d.title}
          body={d.body.replace("{name}", "Navidad")}
          note={on ? d.noteOn : undefined}
          yesLabel={d.yes}
          workingLabel={d.working}
          noLabel={d.no}
          returnTo="promo-delete-button"
          busy={false}
          onCancel={() => {}}
          onConfirm={() => {}}
        />,
      );
    };
    const html = ask("es", true);
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain(">¿Eliminar esta ventana?<");
    expect(html).toContain("Se elimina “Navidad” y no se puede deshacer.");
    expect(html).toContain("deja de salir en la web");
    // The safe answer is the one focused.
    expect(html.indexOf("data-autofocus")).toBeLessThan(
      html.indexOf("Cancelar"),
    );
    expect(ask("es", false)).not.toContain("deja de salir");
    expect(ask("en", true)).toContain(
      "“Navidad” is deleted, and this cannot be undone.",
    );
    expect(src).toContain(
      'note={initial.enabled ? t("delete.noteOn") : undefined}',
    );
  });

  test("every reason a delete can fail has its words, in both languages", () => {
    for (const messages of [es, en]) {
      const errors = messages.settings.welcomeWindow.delete.errors as Record<
        string,
        string
      >;
      expect(Object.keys(errors).sort()).toEqual(
        [...PROMO_DELETE_ERROR_KEYS].sort(),
      );
    }
  });
});

describe("while the window's page loads", () => {
  test("its skeleton draws the two buttons of the header (Cancel and Save), as the page will", async () => {
    const { PromoEditor } = await import("./promo-editor");
    const html = renderToStaticMarkup(
      <NextIntlClientProvider
        locale="es"
        messages={{ dashboard: es }}
        timeZone="Atlantic/Canary"
      >
        <PromoEditor id={ID} />
      </NextIntlClientProvider>,
    );
    expect(html).toContain('role="status"');
    // The header skeleton: one title block and two button blocks.
    expect(html.match(/h-10 w-24 rounded-xl/g)).toHaveLength(2);
  });

  test("a new window has nothing to wait for: the form is drawn at once", async () => {
    const { PromoEditor } = await import("./promo-editor");
    const html = renderToStaticMarkup(
      <NextIntlClientProvider
        locale="es"
        messages={{ dashboard: es }}
        timeZone="Atlantic/Canary"
      >
        <PromoEditor id={null} />
      </NextIntlClientProvider>,
    );
    expect(html).not.toContain("Cargando la ventana de bienvenida");
    expect(html).toMatch(/<h1[^>]*>Nueva ventana de bienvenida<\/h1>/);
    expect(html).toContain('id="promo-form"');
  });
});

describe("the kind of window", () => {
  const captureSetting = (over: Partial<PromoModal> = {}): PromoModal =>
    setting({
      content: {
        kind: "capture",
        es: {
          topLine: "Bienvenida a Essentia",
          eyebrow: "TU PRIMER MOMENTO DE BIENESTAR",
          title: "−10 % en tu primera experiencia",
          body: "Suscríbete a nuestras novedades.",
          button: "ACTIVA TU 10 %",
          fineprint: "Válido en sesiones individuales. No aplicable a bonos.",
          url: "",
        },
        en: {
          topLine: "",
          eyebrow: "",
          title: "",
          body: "",
          button: "",
          fineprint: "",
          url: "",
        },
      },
      ...over,
    });

  test("a select with both kinds, set to the window's own: a button for a window that has none", () => {
    const button = render();
    expect(button).toContain("Tipo de ventana");
    expect(button).toMatch(
      /<select[^>]*id="promo-kind"[^>]*name="content.kind"/,
    );
    expect(button).toMatch(
      /<option[^>]*value="button"[^>]*selected=""[^>]*>Con botón/,
    );
    expect(option(button, "capture")).toContain("Pide el correo");
    const capture = render({ setting: captureSetting() });
    expect(capture).toMatch(
      /<option[^>]*value="capture"[^>]*selected=""[^>]*>Pide el correo/,
    );
  });

  test("the help says what each kind does: the capture's says the code is NOT in the window, comes by e-mail, and an unsubscribed address stays off", () => {
    expect(render()).toContain("lleva a reservar");
    const html = render({ setting: captureSetting() });
    expect(html).toContain("El código del cupón NO se ve en la ventana");
    expect(html).toContain("llega por correo");
    expect(html).toContain(
      "Quien se dio de baja antes no se vuelve a suscribir",
    );
  });

  test("a capture window's fields are the composition of the document, in its order, and it has no address of its own", () => {
    const html = render({ setting: captureSetting() });
    const order = [
      'id="promo-es-topLine"',
      'id="promo-es-eyebrow"',
      'id="promo-es-title"',
      'id="promo-es-body"',
      'id="promo-es-button"',
      'id="promo-es-fineprint"',
    ].map((id) => html.indexOf(id));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).not.toContain('id="promo-es-url"');
    // The button is the one that SENDS the address.
    expect(html).toContain("Botón de enviar");
    expect(html).toContain("Primera línea");
    expect(html).toContain("Letra pequeña");
  });

  test("a button window has no top line, no small print: its fields are the ones it always had", () => {
    const html = render();
    expect(html).not.toContain('id="promo-es-topLine"');
    expect(html).not.toContain('id="promo-es-fineprint"');
    expect(html).toContain('id="promo-es-url"');
    expect(html).not.toContain("Botón de enviar");
  });

  test("the coupon's help says it is the code that is e-mailed, and that the window does not show it", () => {
    const html = render({ setting: captureSetting() });
    expect(html).toContain("el código que se envía por correo");
    expect(html).toContain("la ventana no lo enseña");
    expect(html).not.toContain("El botón guarda el código");
  });

  test("in English too", () => {
    const html = render({ setting: captureSetting(), locale: "en" });
    expect(html).toContain("Kind of window");
    expect(html).toContain("Asks for the email");
    expect(html).toContain("Send button");
    expect(html).toContain("The coupon code is NOT shown in the window");
  });

  test("the picture of a capture window: its composition, the field and the consent line, the code NOWHERE, and a line that says the code is e-mailed", () => {
    const html = render({ setting: captureSetting() });
    const picture = html.slice(html.indexOf("Vista previa"));
    for (const word of [
      "Bienvenida a Essentia",
      "TU PRIMER MOMENTO DE BIENESTAR",
      "−10 % en tu primera experiencia",
      "Correo electrónico",
      "Acepto la",
      "ACTIVA TU 10 %",
      "Válido en sesiones individuales. No aplicable a bonos.",
    ]) {
      expect(picture).toContain(word);
    }
    // The chip with the code is the button window's.
    expect(picture).not.toContain("border-dashed px-4 py-1");
    expect(picture).toContain(
      "Al dar su correo, se le envía el código BIENVENIDA10 por correo. La ventana no lo enseña.",
    );
    // Nowhere to lead to: no «Lleva a».
    expect(picture).not.toContain("Lleva a:");
  });

  test("a capture window with no coupon says so under the picture: without it there is no code to send and it does not show", () => {
    const html = render({
      setting: captureSetting({ couponCode: null, enabled: false }),
    });
    expect(html).toContain("Falta elegir el cupón");
  });

  test("the kind is saved as part of the form: the page's state holds it", () => {
    const source = readFileSync(
      join(import.meta.dir, "promo-form.tsx"),
      "utf8",
    );
    expect(source).toContain('name="content.kind"');
    expect(source).toMatch(/change\(\{ kind: e\.target\.value as PromoKind \}/);
  });
});
