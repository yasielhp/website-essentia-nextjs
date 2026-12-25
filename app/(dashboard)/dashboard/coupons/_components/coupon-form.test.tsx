import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { INVALID_BORDER } from "@/constants/form-styles";
import { newClientConditions } from "@/lib/coupons/eligibility";
import type { CouponView } from "@/lib/coupons/read";
import { buildScopeOptions } from "@/lib/coupons/scope-options";
import { ConfirmDialog } from "../../settings/messages/email/confirm-dialog";
import type { ScopeLoad, SegmentsLoad } from "./use-coupon-data";

// The form is a page and asks before a link leaves it (`useUnsavedGuard`),
// which needs the app router. Bun's module mocks are process-wide: what the
// router really exports is kept, only the hooks that need a mounted app are
// replaced, and the real module is put back in `afterAll`.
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
const { CouponForm } = await import("./coupon-form");

const SERVICES = buildScopeOptions(
  [
    { id: "manual-therapies", title: "Manual Therapies", active: true },
    { id: "facial-therapies", title: "Therapeutic Facials", active: true },
  ],
  [
    {
      id: "AAAAAAAA-1111-4222-8333-444455556666",
      service_id: "manual-therapies",
      label: "Soma",
      duration_minutes: 60,
      price_eur: 80,
      price_center_eur: null,
      active: true,
      sort_order: 0,
    },
    {
      id: "CCCCCCCC-1111-4222-8333-444455556666",
      service_id: "manual-therapies",
      label: "Pulse",
      duration_minutes: 30,
      price_eur: 20,
      price_center_eur: null,
      active: true,
      sort_order: 1,
    },
    {
      id: "BBBBBBBB-1111-4222-8333-444455556666",
      service_id: "facial-therapies",
      label: "Aurum",
      duration_minutes: 60,
      price_eur: 90,
      price_center_eur: null,
      active: false,
      sort_order: 0,
    },
  ],
);
const READY: ScopeLoad = {
  status: "ready",
  services: SERVICES,
  // Every session type read, those of a service that is off sale too.
  tierLabels: {
    "aaaaaaaa-1111-4222-8333-444455556666": "Soma",
    "eeeeeeee-1111-4222-8333-444455556666": "Withdrawn drip",
  },
  // Every service read, on sale or not: one that is off sale has its title.
  serviceTitles: {
    "manual-therapies": "Manual Therapies",
    "facial-therapies": "Therapeutic Facials",
    "off-sale-service": "Breathing Sessions",
  },
};

const view = (extra: Partial<CouponView> = {}): CouponView => ({
  id: "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34",
  code: "BIENVENIDA10",
  name: "Bienvenida",
  discountType: "percent",
  discountValue: 10,
  serviceIds: [],
  tierIds: [],
  startsAt: null,
  endsAt: null,
  maxRedemptions: null,
  maxPerClient: 1,
  eligibility: { kind: "everyone" },
  eligibilityKey: "everyone",
  segmentMissing: false,
  active: true,
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:00:00.000Z",
  uses: 0,
  usesLeft: null,
  ...extra,
});

function render(
  props: {
    coupon?: CouponView | null;
    codeLocked?: boolean;
    scope?: ScopeLoad;
    segments?: SegmentsLoad;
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
      <CouponForm
        coupon={props.coupon ?? null}
        codeLocked={props.codeLocked ?? false}
        scope={props.scope ?? READY}
        segments={props.segments ?? { status: "idle" }}
        onRetryScope={() => {}}
        onNeedSegments={() => {}}
        onRetrySegments={() => {}}
      />
    </NextIntlClientProvider>,
  );
}

/** What a single-choice select shows as chosen: its label, or null while it shows its placeholder. */
const chosenLabel = (html: string, id: string) => {
  const trigger =
    html.match(new RegExp(`<button id="${id}"[^>]*>(.*?)</button>`))?.[1] ?? "";
  return (
    trigger.match(
      /<span class="block text-sm font-medium text-petroleum-700">(.*?)<\/span>/,
    )?.[1] ?? null
  );
};

/** The text a select's trigger shows (what is chosen, or its placeholder). */
const triggerOf = (html: string, id: string) =>
  (html.match(new RegExp(`<button id="${id}"[^>]*>(.*?)</button>`))?.[1] ?? "")
    .replace(/<[^>]+>/g, "")
    .trim();

/** The opening tag of the element with this id. */
const tagOf = (html: string, id: string) =>
  html.match(new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`))?.[0] ?? "";

describe("a new coupon", () => {
  const html = render();

  test("opens with its title, the sections and Cancel, and no question", () => {
    expect(html).toContain(">Nuevo cupón<");
    for (const section of [
      "Código y nombre",
      "Descuento",
      "Se aplica a",
      "Límites",
      "Quién puede usarlo",
    ]) {
      expect(html).toContain(`>${section}<`);
    }
    expect(html).toContain('id="coupon-cancel-button"');
    expect(html).not.toContain("¿Descartar los cambios de este cupón?");
    expect(html).not.toContain("<dialog");
  });

  test("the code is free to type and uppercase; the figure's box waits for the type", () => {
    const code = tagOf(html, "coupon-code");
    expect(code).not.toContain("readonly");
    expect(code).toContain('maxLength="32"');
    expect(html).toContain("Lo que escribe la clienta para usarlo");
    expect(html).not.toContain("ya se ha usado");
    expect(tagOf(html, "coupon-discount")).toBe("");
  });

  test("no select comes chosen; once per client, active", () => {
    expect(triggerOf(html, "coupon-discount-type")).toBe(
      "Selecciona una opción",
    );
    expect(triggerOf(html, "coupon-scope")).toBe("Selecciona una opción");
    expect(chosenLabel(html, "coupon-scope")).toBeNull();
    expect(chosenLabel(html, "coupon-who")).toBeNull();
    expect(chosenLabel(html, "coupon-discount-type")).toBeNull();
    expect(tagOf(html, "coupon-max-per-client")).toContain('value="1"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
  });

  test("it is ONE column: no side column, and the summary closes the page after the last section", () => {
    expect(html).not.toContain("lg:grid-cols-");
    expect(html).not.toContain("lg:sticky");
    const summary = html.indexOf(">Resumen<");
    expect(summary).toBeGreaterThan(-1);
    for (const section of [
      "Código y nombre",
      "Descuento",
      "Se aplica a",
      "Límites",
      "Quién puede usarlo",
    ]) {
      expect(html.indexOf(`>${section}<`)).toBeLessThan(summary);
    }
    // The note on the online discount stays with it, below it.
    expect(
      html.indexOf("no se suma al descuento por pago online"),
    ).toBeGreaterThan(summary);
  });

  test("the summary waits for a discount", () => {
    expect(html).toContain("Indica el descuento para ver el resumen.");
  });

  test("the hint that a coupon never leaves less than 1 € is always there", () => {
    expect(html).toContain(
      "nunca se aplica a un tratamiento en el que dejaría menos de 1 €",
    );
  });

  test("the coupon does not stack with the online discount, and the page says so", () => {
    expect(html).toContain("no se suma al descuento por pago online");
  });

  test("in English", () => {
    const text = render({ locale: "en" });
    expect(text).toContain(">New coupon<");
    expect(text).toContain("Who can use it");
    expect(text).toContain("Enter the discount to see the summary.");
  });
});

describe("an existing coupon", () => {
  test("is prefilled and its summary is the sentence of what it does", () => {
    const html = render({
      coupon: view({
        serviceIds: ["manual-therapies"],
        endsAt: "2026-12-31T23:59:59.999Z",
      }),
    });
    expect(tagOf(html, "coupon-code")).toContain('value="BIENVENIDA10"');
    expect(tagOf(html, "coupon-name")).toContain('value="Bienvenida"');
    expect(tagOf(html, "coupon-discount")).toContain('value="10"');
    expect(tagOf(html, "coupon-ends-on")).toContain('value="2026-12-31"');
    expect(html).toContain(">Cupón BIENVENIDA10<");
    expect(html).toContain(
      "10 % de descuento en Manual Therapies, una vez por clienta, hasta el 31 dic 2026",
    );
  });

  test("a coupon that has been used cannot change its code, and says why", () => {
    const html = render({ coupon: view({ uses: 3 }), codeLocked: true });
    const code = tagOf(html, "coupon-code");
    expect(code).toContain("readOnly");
    expect(code).toContain('aria-readonly="true"');
    expect(html).toContain("su código no se puede cambiar");
    expect(html).toContain("desactívalo");
  });

  test("a coupon not used yet can", () => {
    const html = render({ coupon: view(), codeLocked: false });
    expect(tagOf(html, "coupon-code")).not.toContain("readOnly");
  });

  test("its state is on the header", () => {
    expect(render({ coupon: view() })).toContain(">Activo<");
    expect(render({ coupon: view({ active: false }) })).toContain(
      ">Desactivado<",
    );
  });

  test("a fixed amount is shown as euros", () => {
    const html = render({
      coupon: view({ discountType: "fixed", discountValue: 700 }),
    });
    expect(tagOf(html, "coupon-discount")).toContain('value="7,00"');
    expect(html).toContain("Importe del descuento (€)");
  });
});

describe("the state of the coupon", () => {
  test("a new coupon has a plain switch in the form, on by default, saved with the rest", () => {
    const html = render();
    expect(html).not.toContain('id="coupon-state-switch"');
    expect(html).toContain('role="switch"');
    expect(html).toContain("Si está activo, funciona en las reservas nuevas");
  });

  test("an existing coupon has the real switch, named for it: an edit never writes the state", () => {
    const html = render({ coupon: view() });
    const tag = tagOf(html, "coupon-state-switch");
    expect(tag).toContain('role="switch"');
    expect(tag).toContain('aria-checked="true"');
    expect(tag).toContain(
      'aria-label="Activar o desactivar el cupón BIENVENIDA10"',
    );
    expect(
      tagOf(render({ coupon: view({ active: false }) }), "coupon-state-switch"),
    ).toContain('aria-checked="false"');
  });

  test("and says in words that nothing is deleted: to stop it, switch it off", () => {
    const html = render({ coupon: view() });
    expect(html).toContain(
      "para dejar de ofrecerlo, desactívalo (no se borra).",
    );
    // and that it saves by itself, so nobody looks for the Save button
    expect(html).toContain("Se guarda al momento, sin pulsar Guardar.");
    expect(html).not.toContain("Eliminar");
    expect(html).not.toContain("Borrar");
  });
});

describe("the page is wired to the reducer that decides what a save does", () => {
  // The decisions are the reducer's and are tested in
  // `app/lib/coupons/form-outcome.test.ts`; what is held here is that the page
  // really goes through it and does not keep a second copy of any of it.
  const source = readFileSync(join(import.meta.dir, "coupon-form.tsx"), "utf8");

  test("every answer of a save, the switch and each keystroke go through `reduce`", () => {
    expect(source).toContain("useReducer(reduce");
    expect(source).toContain('type: "outcome"');
    expect(source).toContain('type: "switched"');
    expect(source).toContain('type: "switching"');
    expect(source).toContain('type: "edit"');
    // No state of its own for what the reducer owns.
    for (const gone of [
      "setInitial",
      "setExpectedAt",
      "setCreateMaybe",
      "setReloadFor",
      "setErrors",
      "setNotice",
      "setSubmitting",
    ]) {
      expect(source).not.toContain(gone);
    }
  });

  test("Save is off exactly when the reducer says so (a save or a switch running, a stale coupon, a creation with no answer)", () => {
    expect(source).toContain("disabled={!canSave(ui)}");
    expect(source).toContain("if (inFlight.current || !canSave(ui)) return;");
  });

  test("an edit names the version of the coupon it was shown, from the reducer", () => {
    expect(source).toContain("coupon?.updatedAt");
    expect(source).toContain("expectedUpdatedAt: ui.expectedAt");
  });

  test("a coupon that changed meanwhile, and a save with no answer, ask for a reload, in both languages", () => {
    expect(source).toContain('ui.banner === "stale"');
    expect(es.coupons.errors.stale).toContain("Recarga");
    expect(en.coupons.errors.stale).toContain("Reload");
    expect(es.coupons.errors.timeout).toContain("recarga");
    expect(en.coupons.errors.timeout).toContain("reload");
  });

  test("an edit's banner offers to reload the page; a creation's, to see the list", () => {
    expect(source).toContain("window.location.reload()");
    expect(source).toContain("router.push(COUPONS_PATH)");
    expect(es.coupons.form.reload).toBe("Recargar la página");
    expect(es.coupons.form.openList).toBe("Ver los cupones");
  });

  test("the reload stands the unsaved-changes guard down first and reloads only afterwards, from an effect", () => {
    expect(source).toContain('dispatch({ type: "leave" })');
    expect(source).toContain("setReloadAsked(true)");
    expect(source).toMatch(
      /useEffect\(\(\) => \{\s*if \(reloadAsked && ui\.leaving\) window\.location\.reload\(\);/,
    );
    expect(source).toContain(
      "useUnsavedGuard(dirty && !submitting && !ui.leaving)",
    );
    // The reload is not called from the click itself: the guard would still be on.
    const click = source.slice(
      source.indexOf('dispatch({ type: "leave" })') - 200,
      source.indexOf("setReloadAsked(true)") + 40,
    );
    expect(click).not.toContain("window.location.reload()");
  });

  test("a half-typed date is read from the box before anything is sent", () => {
    expect(source).toContain("validity");
    expect(source).toContain("badInput");
    expect(source).toContain("blockedErrors(state, readBadDates(");
    expect(es.coupons.validation.dateIncomplete).toContain("a medias");
    expect(en.coupons.validation.dateIncomplete).toContain("half typed");
  });

  test("the header and the switch use the code as last saved, not the one the page was opened with", () => {
    expect(source).toContain('t("form.editTitle", { code: initial.code })');
    expect(source).toContain("code={initial.code}");
    expect(source).not.toContain("coupon.code");
  });

  test("the switch tells the form when it is saving, so Save waits for it", () => {
    expect(source).toContain(
      'onBusy={(busy) => dispatch({ type: "switching", busy })}',
    );
  });
});

describe("Cancel and Save are in the header, not at the bottom", () => {
  const html = render({ coupon: view() });
  const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  const form = html.slice(html.indexOf("<form"), html.indexOf("</form>"));
  const source = readFileSync(join(import.meta.dir, "coupon-form.tsx"), "utf8");

  test("the header holds both buttons, with Cancel's id (the question hands focus back to it)", () => {
    expect(header).toContain('id="coupon-cancel-button"');
    expect(header).toContain(">Cancelar<");
    expect(header).toContain(">Guardar<");
    expect(header).toContain('type="submit"');
  });

  test("Save is outside the <form> in the page, so it names the form it submits, and the form has that id", () => {
    expect(tagOf(header, "coupon-form")).toBe("");
    expect(header).toMatch(/<button type="submit"[^>]*form="coupon-form"/);
    expect(html).toMatch(/<form id="coupon-form"/);
    expect(source).toContain('const FORM_ID = "coupon-form"');
    expect(source).toContain('<Button type="submit" form={FORM_ID}');
    expect(source).toContain("id={FORM_ID}");
  });

  test("nothing is left at the bottom: no submit button, no Cancel, no row of buttons inside the form", () => {
    expect(form).not.toContain('type="submit"');
    expect(form).not.toContain("coupon-cancel-button");
    expect(form).not.toContain(">Guardar<");
    expect(form).not.toContain(">Cancelar<");
    expect(source.match(/type="submit"/g)).toHaveLength(1);
    expect(source.match(/<Button\b[^>]*type="submit"/g)).toHaveLength(1);
  });

  test("Cancel is always next to Save in the header's actions: nothing swaps them for a bar any more", () => {
    const actions = source.slice(
      source.indexOf("actions={"),
      source.indexOf("/>", source.indexOf("actions={")),
    );
    expect(actions).toContain('id="coupon-cancel-button"');
    expect(actions).toContain('<Button type="submit" form={FORM_ID}');
    expect(actions).not.toContain("asking");
    // not a conditional that swaps the buttons for something else
    expect(actions).not.toMatch(/^actions=\{\s*\w+ \?/);
    // both are in the markup of the page as it opens
    expect(header).toContain(">Cancelar<");
    expect(header).toContain(">Guardar<");
  });

  test("Save keeps its rules: off while a save or a switch runs, 'Guardando…' while it saves", () => {
    expect(source).toContain("disabled={!canSave(ui)}");
    expect(source).toContain('submitting ? t("form.saving") : t("form.save")');
    expect(es.coupons.form.saving).toBe("Guardando…");
  });

  test("what Save answered is drawn right under the header, above the sections, and the field errors stay under their inputs", () => {
    const at = (needle: string) => source.indexOf(needle);
    // The element, not the word in the comment above the component.
    const formAt = at("<form\n");
    expect(formAt).toBeGreaterThan(0);
    expect(at("{notice && (")).toBeGreaterThan(at("<MessagePageHeader"));
    expect(at("{notice && (")).toBeLessThan(formAt);
    expect(at("errors.fieldsToFix")).toBeLessThan(formAt);
    expect(at("{ui.banner && (")).toBeLessThan(formAt);
    // none of them is inside the form any more
    expect(source.slice(formAt).includes("errors.${notice}")).toBe(false);
    expect(source.slice(formAt).includes("fieldsToFix")).toBe(false);
    // and the fields still carry their own
    expect(source.slice(formAt)).toContain("error={errors.code}");
  });

  test("the line that says there is something to fix exists in both languages", () => {
    expect(es.coupons.errors.fieldsToFix).toContain("corregir");
    expect(en.coupons.errors.fieldsToFix).toContain("fixing");
  });

  test("Enter in a box does NOT save the form: Save, in the header, is the only way", () => {
    expect(source).toContain(
      "if (enterWouldSubmit(e.key, e.target as HTMLElement)) {",
    );
    expect(source).toContain("e.preventDefault();");
    expect(source).toContain(
      'import { enterWouldSubmit } from "@/utils/enter-key"',
    );
    expect(source).not.toContain("isFilterBox");
    expect(source).toContain("onSubmit={handleSubmit}");
    // the handler is on the form itself, so every box of it is covered
    const form = source.slice(source.indexOf("<form\n"));
    expect(form.indexOf("onKeyDown")).toBeGreaterThan(-1);
    expect(form.indexOf("onKeyDown")).toBeLessThan(form.indexOf("noValidate"));
  });
});

describe("the fields the coupon cannot do without are marked", () => {
  const html = render();
  test("code, name and discount carry the asterisk the dashboard's forms use; the optional ones do not", () => {
    const html = render({ coupon: view() });
    const label = (id: string) =>
      html.match(new RegExp(`<label for="${id}"[^>]*>(.*?)</label>`))?.[1] ??
      "";
    for (const id of ["coupon-code", "coupon-name", "coupon-discount"]) {
      expect(label(id)).toContain("*");
      expect(tagOf(html, id)).toContain('aria-required="true"');
    }
    for (const id of [
      "coupon-max-redemptions",
      "coupon-max-per-client",
      "coupon-starts-on",
      "coupon-ends-on",
    ]) {
      expect(label(id)).not.toContain("*");
    }
  });

  test("the summary is not a live region that talks over the typing", () => {
    expect(html).not.toContain("aria-live");
  });
});

describe("every single choice of the form is a select: no radio, no box", () => {
  test("the whole form, new and existing, draws no radio and no checkbox", () => {
    for (const html of [
      render(),
      render({ coupon: view({ serviceIds: ["manual-therapies"] }) }),
      render({
        coupon: view({ eligibility: null, eligibilityKey: "unreadable" }),
      }),
      render({ locale: "en" }),
    ]) {
      expect(html).not.toContain('type="radio"');
      expect(html).not.toContain('type="checkbox"');
      expect(html).not.toContain("<legend");
    }
  });

  test("the discount's type is a select with a visible label bound to it, showing the chosen type", () => {
    const html = render({ coupon: view() });
    expect(html).toMatch(
      /<label for="coupon-discount-type"[^>]*>Tipo de descuento<\/label>/,
    );
    const tag = tagOf(html, "coupon-discount-type");
    expect(tag).toContain('role="combobox"');
    expect(tag).not.toContain("aria-label");
    expect(chosenLabel(html, "coupon-discount-type")).toBe("Porcentaje");
    expect(
      chosenLabel(
        render({
          coupon: view({ discountType: "fixed", discountValue: 700 }),
        }),
        "coupon-discount-type",
      ),
    ).toBe("Importe fijo");
    expect(render({ locale: "en" })).toMatch(
      /<label for="coupon-discount-type"[^>]*>Type of discount<\/label>/,
    );
  });

  test("changing the type does what it did with the radios (sets it and clears the figure typed for the other), and the arrows only move through the list", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-form.tsx"),
      "utf8",
    );
    expect(source).toContain('<OptionSelect<DiscountType | "">');
    expect(source).toContain(
      'change({ discountType: type, discountValue: "" }, [',
    );
    expect(source).toContain("commitOnArrows={false}");
    expect(source).not.toContain('type="radio"');
  });

  test("the field below the type keeps its label, help and placeholder for the type chosen", () => {
    const percent = render({ coupon: view() });
    expect(percent).toContain("Porcentaje de descuento");
    expect(tagOf(percent, "coupon-discount")).toContain('placeholder="10"');
    const fixed = render({
      coupon: view({ discountType: "fixed", discountValue: 700 }),
    });
    expect(fixed).toContain("Importe del descuento (€)");
    expect(tagOf(fixed, "coupon-discount")).toContain('value="7,00"');
  });
});

describe("the dates have no explanatory line under them", () => {
  test("the From and Until fields stay, the line about Canary time is gone", () => {
    const html = render();
    expect(tagOf(html, "coupon-starts-on")).toContain('type="date"');
    expect(tagOf(html, "coupon-ends-on")).toContain('type="date"');
    expect(html).not.toContain("Los días son de hora de Canarias");
    expect(render({ locale: "en" })).not.toContain("Canary Islands time");
    const source = readFileSync(
      join(import.meta.dir, "coupon-form.tsx"),
      "utf8",
    );
    expect(source).not.toContain("datesHelp");
    expect("datesHelp" in es.coupons.limits).toBe(false);
    expect("datesHelp" in en.coupons.limits).toBe(false);
  });
});

describe("what applies to", () => {
  test("'only some' is two selects with visible labels, bound to them, and no box left to tick", () => {
    const html = render({ coupon: view({ serviceIds: ["manual-therapies"] }) });
    expect(chosenLabel(html, "coupon-scope")).toBe(
      "Solo algunos servicios o tratamientos",
    );
    for (const [id, name] of [
      ["coupon-scope-services", "Servicios completos"],
      ["coupon-scope-tiers", "Tratamientos concretos"],
    ] as const) {
      expect(html).toContain(`<label for="${id}"`);
      expect(html).toMatch(
        new RegExp(`<label for="${id}"[^>]*>${name}</label>`),
      );
      expect(tagOf(html, id)).toContain('role="combobox"');
    }
    expect(html).not.toContain('type="checkbox"');
  });

  test("a whole service is chosen in the first select, and its treatments are not chosen in the second: they are included, not picked", () => {
    const html = render({ coupon: view({ serviceIds: ["manual-therapies"] }) });
    expect(triggerOf(html, "coupon-scope-services")).toBe("Manual Therapies");
    expect(triggerOf(html, "coupon-scope-tiers")).toBe("Elige tratamientos…");
  });

  test("a session type chosen alone is in the second select, and one switched off is still chosen", () => {
    const html = render({
      coupon: view({ tierIds: ["bbbbbbbb-1111-4222-8333-444455556666"] }),
    });
    expect(triggerOf(html, "coupon-scope-services")).toBe("Elige servicios…");
    expect(triggerOf(html, "coupon-scope-tiers")).toBe("Aurum");
  });

  test("what the coupon names that is not offered is listed with a way to remove it: a service and a session type by their names when the read knows them, else 'withdrawn', never by an id", () => {
    const html = render({
      coupon: view({
        serviceIds: ["off-sale-service", "gone-service"],
        tierIds: [
          "eeeeeeee-1111-4222-8333-444455556666",
          "dddddddd-1111-4222-8333-444455556666",
        ],
      }),
    });
    expect(html).toContain("Ya no se ofrecen; puedes quitarlos");
    // a service known by its title, one that is not known at all
    expect(html).toContain("Servicio Breathing Sessions");
    expect(html).toContain("Servicio retirado");
    expect(html).toContain('aria-label="Quitar Breathing Sessions"');
    expect(html).toContain('aria-label="Quitar Servicio retirado"');
    // the same for a session type
    expect(html).toContain("Tratamiento Withdrawn drip");
    expect(html).toContain("Tratamiento retirado");
    expect(html).toContain('aria-label="Quitar Withdrawn drip"');
    expect(html).toContain('aria-label="Quitar Tratamiento retirado"');
    // No id, whole or cut, reaches the screen as a name.
    for (const id of [
      "gone-service",
      "off-sale-service",
      "dddddddd",
      "eeeeeeee",
    ]) {
      expect(html).not.toContain(id);
    }
  });

  test("the box is about a coupon limited to some services: with 'everything' it is not drawn", () => {
    // Both lists empty means "everything": nothing is unknown.
    expect(render({ coupon: view() })).not.toContain("Ya no se ofrecen");
  });

  test("while the services load, the coupon's own ids are not called unknown", () => {
    const html = render({
      coupon: view({ serviceIds: ["manual-therapies"] }),
      scope: { status: "loading" },
    });
    expect(html).not.toContain("Ya no se ofrecen");
    expect(html).toContain('aria-label="Cargando los servicios"');
  });

  test("a read that failed says so, with a way to try again, and does not call what the coupon holds unknown", () => {
    const html = render({
      coupon: view({ serviceIds: ["manual-therapies"] }),
      scope: { status: "failed" },
    });
    expect(html).toContain(
      "No se pudo cargar la lista de servicios y tratamientos",
    );
    expect(html).toContain("Se mantiene tal cual");
    expect(html).toContain(">Reintentar<");
    expect(html).not.toContain("Ya no se ofrecen");
    expect(html).not.toContain("Servicio manual-therapies");
  });

  test("a coupon with nothing held says the plain 'could not load' line", () => {
    const html = render({
      coupon: view(),
      scope: { status: "failed" },
    });
    expect(html).not.toContain("Se mantiene tal cual");
  });
});

describe("the hint that a discount would apply to nothing", () => {
  test("a fixed amount above every price says the coupon would apply to nothing", () => {
    const html = render({
      coupon: view({ discountType: "fixed", discountValue: 50000 }),
    });
    expect(html).toContain("el cupón no se aplicaría a nada");
  });

  test("one that blocks only some treatments says how many", () => {
    // Soma costs 80 € and Pulse 20 € (Aurum is switched off and does not
    // count): 19,50 € off leaves 60,50 € on the first and 50 cents on the
    // second, which the bank would not charge.
    const html = render({
      coupon: view({ discountType: "fixed", discountValue: 1950 }),
    });
    expect(html).toContain(
      "En 1 de los 2 tratamientos que cubre, este descuento dejaría menos de 1 € por pagar",
    );
    expect(html).not.toContain("el cupón no se aplicaría a nada");
  });

  test("a modest discount shows no warning", () => {
    expect(render({ coupon: view() })).not.toContain("no se aplicaría");
  });
});

describe("who can use it", () => {
  test("the conditions are ONE select with a visible label, showing what is chosen, and no boxes", () => {
    const html = render({
      coupon: view({
        eligibility: {
          kind: "conditions",
          conditions: newClientConditions({
            newClients: true,
            newsletterOnly: true,
          }),
        },
        eligibilityKey: "new_newsletter",
      }),
    });
    expect(chosenLabel(html, "coupon-who")).toBe(
      "Clientas que cumplan condiciones",
    );
    expect(html).toMatch(
      /<label for="coupon-who-conditions"[^>]*>Condiciones<\/label>/,
    );
    expect(tagOf(html, "coupon-who-conditions")).toContain('role="combobox"');
    expect(triggerOf(html, "coupon-who-conditions")).toBe(
      "Solo clientas nuevas, Suscritas a la newsletter",
    );
    expect(html).not.toContain('type="checkbox"');
  });

  test("with one condition only that one shows", () => {
    const only = (newClients: boolean, newsletterOnly: boolean) =>
      render({
        coupon: view({
          eligibility: {
            kind: "conditions",
            conditions: newClientConditions({ newClients, newsletterOnly }),
          },
          eligibilityKey: newClients ? "new" : "newsletter",
        }),
      });
    expect(triggerOf(only(true, false), "coupon-who-conditions")).toBe(
      "Solo clientas nuevas",
    );
    expect(triggerOf(only(false, true), "coupon-who-conditions")).toBe(
      "Suscritas a la newsletter",
    );
  });

  test("conditions the form cannot build are shown as custom and kept", () => {
    const html = render({
      coupon: view({
        eligibility: {
          kind: "conditions",
          conditions: {
            ...newClientConditions({ newClients: true }),
            language: "es",
          },
        },
        eligibilityKey: "custom",
      }),
    });
    expect(chosenLabel(html, "coupon-who")).toBe("Condiciones personalizadas");
    expect(html).toContain("Condiciones personalizadas");
  });

  test("an unreadable value reaches nobody, says so, and picks nothing for her", () => {
    const html = render({
      coupon: view({ eligibility: null, eligibilityKey: "unreadable" }),
    });
    expect(html).toContain(
      "no se pueden leer, así que ahora no lo puede usar nadie",
    );
    expect(chosenLabel(html, "coupon-who")).toBeNull();
    expect(triggerOf(html, "coupon-who")).toBe("Elige quién puede usarlo");
    // ...and the summary says it too instead of sounding like "everyone".
    expect(html).toContain("con condiciones que no se pueden leer");
  });

  test("a segment is picked from the saved ones, with the note about 'never booked'", () => {
    const html = render({
      coupon: view({
        eligibility: {
          kind: "segment",
          segmentId: "0a1b2c3d-1111-4222-8333-444455556666",
        },
        eligibilityKey: "segment",
      }),
      segments: {
        status: "ready",
        segments: [{ id: "0a1b2c3d-1111-4222-8333-444455556666", name: "VIP" }],
      },
    });
    expect(chosenLabel(html, "coupon-who")).toBe(
      "Un segmento guardado de Campañas",
    );
    expect(html).toContain("VIP");
    expect(html).toContain(
      "solo cuenta reservas confirmadas o completadas, no las pendientes de pago",
    );
    expect(html).not.toContain("ya no existe");
  });

  test("a segment that was deleted is said on the page, not left to the server", () => {
    const html = render({
      coupon: view({
        eligibility: {
          kind: "segment",
          segmentId: "0a1b2c3d-1111-4222-8333-444455556666",
        },
        eligibilityKey: "segment",
        segmentMissing: true,
      }),
      segments: { status: "ready", segments: [{ id: "other", name: "VIP" }] },
    });
    expect(html).toContain("Este segmento ya no existe");
  });

  test("the segments are not shown with counts: they are the campaigns' count, not a coupon's", () => {
    const html = render({
      coupon: view({
        eligibility: { kind: "segment", segmentId: "s1" },
        eligibilityKey: "segment",
      }),
      segments: { status: "ready", segments: [{ id: "s1", name: "VIP" }] },
    });
    expect(html).not.toMatch(/\d+ personas/);
  });
});

describe("the page asks before it loses what was typed: one modal, for Cancel and for a link", () => {
  const source = readFileSync(join(import.meta.dir, "coupon-form.tsx"), "utf8");

  test("a link that leaves is guarded while something is unsaved and nothing is being saved", () => {
    expect(source).toContain(
      "useUnsavedGuard(dirty && !submitting && !ui.leaving)",
    );
  });

  test("the inline bar and the yellow bar are gone: no DiscardBar, no UnsavedBar, not even imported", () => {
    expect(source).not.toContain("DiscardBar");
    expect(source).not.toContain("UnsavedBar");
    expect(source).not.toContain("useDialogFocus");
  });

  test("there is ONE ConfirmDialog, shown only while a question is open, and it starts on 'keep editing'", () => {
    expect(source.match(/<ConfirmDialog/g)).toHaveLength(1);
    expect(source).toContain("{question && (");
    expect(source).toContain(
      "const question = discardQuestion(asking, guard.pending);",
    );
    expect(source).toContain('title={t("form.discardTitle")}');
    expect(source).toContain('body={t("form.discardBody")}');
    expect(source).toContain('yesLabel={t("form.discardYes")}');
    expect(source).toContain('noLabel={t("form.discardKeep")}');
    // focus returns to Cancel, the button that is always there
    expect(source).toContain('returnTo="coupon-cancel-button"');
  });

  test("Cancel with changes opens it, Cancel with none goes straight back, through the same decision the template form uses", () => {
    expect(source).toContain("closeDecision({ dirty, submitting })");
    expect(source).toContain('decision === "close"');
    expect(source).toContain('decision === "ask") setAsking(true)');
  });

  test("answering it: for a link, 'keep editing' is the guard's stay and 'discard' is its leave; for Cancel, 'discard' goes to the list", () => {
    const dialog = source.slice(source.indexOf("<ConfirmDialog"));
    expect(dialog).toContain('if (question === "link") guard.stay();');
    expect(dialog).toContain('if (question === "link") guard.leave();');
    expect(dialog).toContain("else closeToList();");
    // both answers close Cancel's question too, so nothing stays open behind
    expect(dialog.match(/setAsking\(false\)/g)).toHaveLength(2);
  });

  test("the form as it opens has no dialog and no question on screen", () => {
    const html = render({ coupon: view() });
    expect(html).not.toContain("<dialog");
    expect(html).not.toContain('role="alertdialog"');
    expect(html).not.toContain("Seguir editando");
  });

  test("the modal says what the owner asked, as the shared dialog draws it", () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="es" messages={{ dashboard: es }}>
        <ConfirmDialog
          title={es.coupons.form.discardTitle}
          body={es.coupons.form.discardBody}
          yesLabel={es.coupons.form.discardYes}
          workingLabel={es.coupons.form.discardYes}
          noLabel={es.coupons.form.discardKeep}
          returnTo="coupon-cancel-button"
          busy={false}
          onCancel={() => {}}
          onConfirm={() => {}}
        />
      </NextIntlClientProvider>,
    );
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain("¿Descartar los cambios?");
    expect(html).toContain(
      "Tienes cambios sin guardar. Si sales ahora, se perderán.",
    );
    // the safe answer is first and takes the focus; the other one is the danger button
    expect(html.indexOf("Seguir editando")).toBeLessThan(
      html.indexOf("Descartar<"),
    );
    expect(html).toMatch(/data-autofocus[^>]*>[\s\S]*Seguir editando/);
  });

  test("the words exist in both languages, and the old question is gone", () => {
    expect(es.coupons.form.discardTitle).toBe("¿Descartar los cambios?");
    expect(es.coupons.form.discardBody).toBe(
      "Tienes cambios sin guardar. Si sales ahora, se perderán.",
    );
    expect(es.coupons.form.discardKeep).toBe("Seguir editando");
    expect(es.coupons.form.discardYes).toBe("Descartar");
    expect(en.coupons.form.discardTitle).toBe("Discard your changes?");
    expect(en.coupons.form.discardBody).toBe(
      "You have unsaved changes. If you leave now, they will be lost.",
    );
    expect(en.coupons.form.discardKeep).toBe("Keep editing");
    expect(en.coupons.form.discardYes).toBe("Discard");
    expect("discardConfirm" in es.coupons.form).toBe(false);
    expect("discardConfirm" in en.coupons.form).toBe(false);
  });
});

describe("an 'Until' date that has passed", () => {
  test("a coupon whose end is in the past says so under the dates, as information (the form still saves it)", () => {
    const html = render({
      coupon: view({ endsAt: "2020-12-31T23:59:59.999Z" }),
    });
    expect(html).toContain(
      "La fecha «Hasta» ya ha pasado: el cupón no funcionará.",
    );
    // not an error: no alert, no red
    const line = html.match(
      /<p role="status"[^>]*>La fecha «Hasta»[^<]*<\/p>/,
    )?.[0];
    expect(line).toBeTruthy();
    expect(line).not.toContain("text-red");
    expect(
      render({
        coupon: view({ endsAt: "2020-12-31T23:59:59.999Z" }),
        locale: "en",
      }),
    ).toContain("The “Until” date has passed: the coupon will not work.");
  });

  test("a coupon with a future end, or none, does not", () => {
    expect(
      render({ coupon: view({ endsAt: "2099-12-31T23:59:59.999Z" }) }),
    ).not.toContain("ya ha pasado");
    expect(render()).not.toContain("ya ha pasado");
  });

  test("it is drawn from the day typed, with the clock read once", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-form.tsx"),
      "utf8",
    );
    expect(source).toContain("endDatePassed(state.endsOn, now)");
    expect(source).toContain("const [now] = useState(() => new Date());");
  });
});

describe("the pill of a coupon's state: amber when it is on and cannot work now", () => {
  const pill = (html: string) =>
    html.match(
      /<span class="inline-flex items-center rounded-full[^"]*">([^<]*)<\/span>/,
    );

  test("on and working: green 'Activo'", () => {
    expect(pill(render({ coupon: view() }))?.[1]).toBe("Activo");
    expect(pill(render({ coupon: view() }))?.[0]).toContain("bg-green-100");
  });

  test("on but expired, not started or used up: amber, and says which", () => {
    const expired = render({
      coupon: view({ endsAt: "2020-12-31T23:59:59.999Z" }),
    });
    expect(pill(expired)?.[1]).toBe("Activo, caducado");
    expect(pill(expired)?.[0]).toContain("bg-yellow-100");
    expect(
      pill(
        render({ coupon: view({ startsAt: "2099-01-01T00:00:00.000Z" }) }),
      )?.[1],
    ).toBe("Activo, aún no empieza");
    expect(
      pill(
        render({ coupon: view({ maxRedemptions: 5, uses: 5, usesLeft: 0 }) }),
      )?.[1],
    ).toBe("Activo, sin usos");
    expect(
      pill(
        render({
          coupon: view({ endsAt: "2020-12-31T23:59:59.999Z" }),
          locale: "en",
        }),
      )?.[1],
    ).toBe("Active, expired");
  });

  test("off: grey 'Desactivado', whatever its dates", () => {
    const html = render({
      coupon: view({ active: false, endsAt: "2020-12-31T23:59:59.999Z" }),
    });
    expect(pill(html)?.[1]).toBe("Desactivado");
    expect(pill(html)?.[0]).toContain("bg-sand-100");
  });

  test("a new coupon has no pill", () => {
    expect(pill(render())).toBeNull();
  });

  test("the pill judges the coupon AS SAVED: the baseline, not what is typed", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-form.tsx"),
      "utf8",
    );
    expect(source).toContain("standingOf(initial, coupon?.uses ?? 0, now)");
  });
});

describe("the fields that were refused have a red border", () => {
  test("the coupon's field adds the red border to the control, kept while it has the focus", () => {
    const source = readFileSync(join(import.meta.dir, "field.tsx"), "utf8");
    expect(source).toContain("INVALID_BORDER");
    expect(INVALID_BORDER).toContain("aria-[invalid=true]:border-red-400");
    expect(INVALID_BORDER).toContain(
      "aria-[invalid=true]:focus:border-red-400",
    );
  });

  test("the selects carry the same, on their button, so a refused select is red too", () => {
    for (const file of ["option-select.tsx", "multi-option-select.tsx"]) {
      const source = readFileSync(
        join(import.meta.dir, "../../../../components/ui", file),
        "utf8",
      );
      expect(source).toContain("aria-[invalid=true]:border-red-400");
    }
  });

  test("a refused field marks the control and puts the border class on it (the render the form shows)", async () => {
    const { Field } = await import("./field");
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="es" messages={{ dashboard: es }}>
        <Field id="x" label="X" error="nameRequired">
          <input id="x" className="base" />
        </Field>
      </NextIntlClientProvider>,
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("base aria-[invalid=true]:border-red-400");
    const clean = renderToStaticMarkup(
      <NextIntlClientProvider locale="es" messages={{ dashboard: es }}>
        <Field id="x" label="X">
          <input id="x" className="base" />
        </Field>
      </NextIntlClientProvider>,
    );
    expect(clean).not.toContain("aria-invalid");
  });
});

describe("Enter in a box never saves the coupon", () => {
  test("every input of the form is covered by the form's own handler, and the filter box of a select too", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-form.tsx"),
      "utf8",
    );
    const markup = source.slice(source.indexOf("<form\n"));
    expect(markup.indexOf("enterWouldSubmit(e.key")).toBeGreaterThan(-1);
    expect(markup.indexOf("enterWouldSubmit(e.key")).toBeLessThan(
      markup.indexOf("noValidate"),
    );
  });
});
