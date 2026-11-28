import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../../messages/es/dashboard.json";
import en from "../../../../../../messages/en/dashboard.json";
import type { CouponsKnown } from "@/lib/promo/form-warnings";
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

/**
 * The page of the promotional window, drawn on the server in its first state:
 * what it opens as, what it warns of, what the coupon picker holds and that the
 * picture of the window is only a picture. What a press does is the reducer's
 * and the form's pure layer's, held by their own tests; what the layout looks
 * like is for a browser.
 */

const setting = (over: Partial<PromoModal> = {}): PromoModal => ({
  ...defaultPromoModal(),
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 7,
  content: {
    es: {
      eyebrow: "Bienvenida",
      title: "10 % en tu primera sesión",
      body: "Reserva online.",
      button: "Reservar",
    },
    en: { eyebrow: "", title: "", body: "", button: "" },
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

function render(
  props: {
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

describe("what the page opens as", () => {
  test("in Spanish: the title, the switch, the wait, the three cards and the picture", () => {
    const html = render();
    expect(html).toContain("Ventana de bienvenida");
    expect(html).toContain("Encendida");
    expect(html).toContain('role="switch"');
    expect(html).toMatch(/name="delaySeconds"[^>]*value="7"/);
    for (const section of ["Cuándo sale", "Cupón", "Texto", "Vista previa"]) {
      expect(html).toContain(section);
    }
    // The text of the language on screen, in its fields.
    expect(html).toContain('value="10 % en tu primera sesión"');
    expect(html).toContain("Guardar");
  });

  test("in English too", () => {
    const html = render({ locale: "en" });
    expect(html).toContain("Welcome window");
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
        expect(html).not.toContain("coupons.popup");
        expect(html).not.toContain("dashboard.coupons");
      }
    },
  );

  test("the two languages are a switch over the texts; the one that cannot be shown yet is marked", () => {
    const html = render();
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain("Español");
    expect(html).toContain("English");
    // Spanish is written, English is not.
    expect(html).toContain('data-incomplete="en"');
    expect(html).not.toContain('data-incomplete="es"');
  });

  test("a window that is off opens as off", () => {
    const html = render({ setting: setting({ enabled: false }) });
    expect(html).toContain("Apagada");
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/);
  });

  test("a never-saved window opens blank and off, with nothing flagged", () => {
    const html = render({
      setting: defaultPromoModal(),
      updatedAt: null,
      coupons: { status: "ready", coupons: [] },
    });
    expect(html).toContain("Apagada");
    expect(html).not.toContain("data-incomplete");
    expect(html).not.toContain('role="status"');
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
    expect(option(html, "")).toContain("Sin cupón");
    expect(option(html, "BIENVENIDA10")).toContain("BIENVENIDA10 · 10 %");
    expect(option(html, "FIJO")).toMatch(/FIJO · 7,00/);
  });

  test.each([
    ["loading", { status: "loading" }],
    ["failed", { status: "failed" }],
  ] as const)(
    "the saved coupon is still the chosen one while the list is %s: never 'no coupon' over it",
    (_name, coupons) => {
      const html = render({ coupons });
      expect(option(html, "BIENVENIDA10")).toContain("selected");
      expect(option(html, "")).not.toContain("selected");
      expect(option(html, "BIENVENIDA10")).toContain("sin comprobar");
    },
  );

  test("a saved code the list does not hold is offered and chosen, and called what it is", () => {
    const html = render({
      coupons: { status: "ready", coupons: [listed({ code: "OTRO" })] },
    });
    expect(option(html, "BIENVENIDA10")).toContain("selected");
    expect(option(html, "BIENVENIDA10")).toContain("no existe");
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
    expect(option(html, "BIENVENIDA10")).toContain("(desactivado)");
    expect(option(html, "B")).toContain("(sin usos)");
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
    expect(render()).toContain("Falta el título o el botón en English");
  });

  test("on with no coupon: it announces and leads to booking", () => {
    const html = render({ setting: setting({ couponCode: null }) });
    expect(html).toContain("Sin cupón, la ventana solo anuncia");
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
          es: { eyebrow: "", title: "Hola", body: "", button: "Reservar" },
          en: { eyebrow: "", title: "Hello", body: "", button: "Book" },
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
        },
        en: { eyebrow: "", title: "", body: "", button: "" },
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

  test("the page hands submitPromo what submitRequest builds, from the form as sent, the version it holds and the session's token", () => {
    expect(form).toContain(
      "submitPromo( submitRequest(submitted, ui.expectedAt, getAccessToken(), savePromoModal), )",
    );
  });

  test("it does not spell the version or the token out anywhere else", () => {
    expect(form).not.toContain("expectedUpdatedAt");
    expect(form.match(/getAccessToken\(\)/g)).toHaveLength(1);
    expect(form.match(/submitPromo\(/g)).toHaveLength(1);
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
    expect(html).not.toContain("aria-required");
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
    expect(form.match(/onKeyDown/g)).toHaveLength(1);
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

  test("what the read means is loadPromo's, called with the session's token inside the effect", () => {
    expect(editor).toContain(
      "loadPromo(() => getPromoModal(getAccessToken()))",
    );
    expect(editor).toContain("setLoaded(next)");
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
