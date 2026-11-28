import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { newClientConditions } from "@/lib/coupons/eligibility";
import type { CouponView } from "@/lib/coupons/read";
import { buildScopeOptions } from "@/lib/coupons/scope-options";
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

/** Whether the radio of this group with this value is the chosen one. */
const chosen = (html: string, name: string, value: string) =>
  (
    html.match(
      new RegExp(`<input[^>]*name="${name}"[^>]*value="${value}"[^>]*>`),
    )?.[0] ?? ""
  ).includes('checked=""');

/** The name of the radio of a group that is chosen, if any. */
const chosenOf = (html: string, name: string) =>
  [...html.matchAll(new RegExp(`<input[^>]*name="${name}"[^>]*>`, "g"))]
    .map((m) => m[0])
    .filter((tag) => tag.includes('checked=""'))
    .map((tag) => tag.match(/value="([^"]+)"/)?.[1]);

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

  test("the code is free to type and uppercase; the discount starts as a percent", () => {
    const code = tagOf(html, "coupon-code");
    expect(code).not.toContain("readonly");
    expect(code).toContain('maxLength="32"');
    expect(html).toContain("Lo que escribe la clienta para usarlo");
    expect(html).not.toContain("ya se ha usado");
    expect(html).toContain("Porcentaje de descuento");
  });

  test("defaults: everything, everyone, once per client, active", () => {
    expect(chosen(html, "coupon-scope", "all")).toBe(true);
    expect(chosen(html, "coupon-who", "everyone")).toBe(true);
    expect(tagOf(html, "coupon-max-per-client")).toContain('value="1"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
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
      "No se borra: para dejar de ofrecerlo, desactívalo.",
    );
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

describe("the fields the coupon cannot do without are marked", () => {
  const html = render();
  const label = (id: string) =>
    html.match(new RegExp(`<label for="${id}"[^>]*>(.*?)</label>`))?.[1] ?? "";

  test("code, name and discount carry the asterisk the dashboard's forms use; the optional ones do not", () => {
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

describe("what applies to", () => {
  test("a whole service is ticked and its session types are shown as included", () => {
    const html = render({ coupon: view({ serviceIds: ["manual-therapies"] }) });
    expect(chosen(html, "coupon-scope", "some")).toBe(true);
    expect(html).toContain(">Manual Therapies<");
    expect(html).toContain("Todo el servicio");
    expect(html).toContain("Incluido");
  });

  test("a session type can be ticked alone, and one switched off is marked", () => {
    const html = render({
      coupon: view({ tierIds: ["bbbbbbbb-1111-4222-8333-444455556666"] }),
    });
    expect(html).toContain("Aurum");
    expect(html).toContain("Desactivado");
  });

  test("what the coupon names that is not offered is listed with a way to remove it, a session type by its name when the read knows it and never by a piece of its id", () => {
    const html = render({
      coupon: view({
        serviceIds: ["gone-service"],
        tierIds: [
          "eeeeeeee-1111-4222-8333-444455556666",
          "dddddddd-1111-4222-8333-444455556666",
        ],
      }),
    });
    expect(html).toContain("Ya no se ofrecen; puedes quitarlos");
    expect(html).toContain("Servicio gone-service");
    expect(html).toContain("Tratamiento Withdrawn drip");
    expect(html).toContain("Tratamiento retirado");
    expect(html).toContain('aria-label="Quitar gone-service"');
    expect(html).toContain('aria-label="Quitar Withdrawn drip"');
    expect(html).toContain('aria-label="Quitar Tratamiento retirado"');
    // No uuid, whole or cut, reaches the screen as a name.
    expect(html).not.toContain("dddddddd");
    expect(html).not.toContain("eeeeeeee");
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
  test("new clients and the newsletter are two boxes under 'conditions'", () => {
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
    expect(chosen(html, "coupon-who", "conditions")).toBe(true);
    expect(html).toContain("Solo clientas nuevas");
    expect(html).toContain("Suscritas a la newsletter");
    expect(html).toContain("ninguna reserva confirmada ni completada");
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
    expect(chosen(html, "coupon-who", "custom")).toBe(true);
    expect(html).toContain("Condiciones personalizadas");
  });

  test("an unreadable value reaches nobody, says so, and picks nothing for her", () => {
    const html = render({
      coupon: view({ eligibility: null, eligibilityKey: "unreadable" }),
    });
    expect(html).toContain(
      "no se pueden leer, así que ahora no lo puede usar nadie",
    );
    expect(chosenOf(html, "coupon-who")).toEqual([]);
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
    expect(chosen(html, "coupon-who", "segment")).toBe(true);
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

describe("the page asks before it loses what was typed", () => {
  const source = readFileSync(join(import.meta.dir, "coupon-form.tsx"), "utf8");

  test("a link that leaves is guarded while something is unsaved and nothing is being saved", () => {
    expect(source).toContain(
      "useUnsavedGuard(dirty && !submitting && !ui.leaving)",
    );
    expect(source).toContain("<UnsavedBar");
  });

  test("Cancel asks first when the form was touched, through the same decision the template form uses", () => {
    expect(source).toContain("closeDecision({ dirty, submitting })");
    expect(source).toContain('decision === "ask"');
    expect(source).toContain("<DiscardBar");
  });

  test("the question exists in both languages", () => {
    expect(es.coupons.form.discardConfirm).toBe(
      "¿Descartar los cambios de este cupón?",
    );
    expect(en.coupons.form.discardConfirm).toBe(
      "Discard the changes to this coupon?",
    );
  });
});
