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
const READY: ScopeLoad = { status: "ready", services: SERVICES };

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

describe("a save that may or may not have landed", () => {
  const source = readFileSync(join(import.meta.dir, "coupon-form.tsx"), "utf8");

  test("a creation that got no answer stops offering to save and sends her to the list: a second try could write a second coupon", () => {
    expect(source).toContain("if (!coupon) setCreateMaybe(true)");
    expect(source).toContain("disabled={submitting || blocked}");
    expect(source).toContain("afterTimeout: createMaybe");
    expect(source).toContain('case "takenAfterTimeout":');
  });

  test("and a retry that finds its own code taken is told to look at the list", () => {
    expect(es.coupons.errors.takenAfterTimeout).toContain("lista de cupones");
    expect(en.coupons.errors.takenAfterTimeout).toContain("coupon list");
  });

  test("an edit's timeout offers to reload the page; a creation's, to see the list", () => {
    expect(source).toContain("coupon ? window.location.reload()");
    expect(es.coupons.form.reload).toBe("Recargar la página");
    expect(es.coupons.form.openList).toBe("Ver los cupones");
  });
});

describe("an edit says which version it was shown", () => {
  const source = readFileSync(join(import.meta.dir, "coupon-form.tsx"), "utf8");

  test("the save carries the coupon's updatedAt, and moves it forward after a save and after a switch", () => {
    expect(source).toContain("coupon?.updatedAt");
    expect(source).toContain("expectedUpdatedAt: expectedAt");
    expect(source).toContain("setExpectedAt(outcome.updatedAt)");
    expect(source).toContain("setExpectedAt(updatedAt)");
  });

  test("a coupon that changed meanwhile asks for a reload, in both languages", () => {
    expect(source).toContain('case "stale":');
    expect(es.coupons.errors.stale).toContain("Recarga");
    expect(en.coupons.errors.stale).toContain("Reload");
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

  test("what the coupon names that is not offered is listed, by id, with a way to remove it", () => {
    const html = render({
      coupon: view({
        serviceIds: ["gone-service"],
        tierIds: ["dddddddd-1111-4222-8333-444455556666"],
      }),
    });
    expect(html).toContain("Ya no se ofrecen");
    expect(html).toContain("Servicio gone-service");
    expect(html).toContain("Tratamiento dddddddd");
    expect(html).toContain('aria-label="Quitar gone-service"');
  });

  test("while the services load, the coupon's own ids are not called unknown", () => {
    const html = render({
      coupon: view({ serviceIds: ["manual-therapies"] }),
      scope: { status: "loading" },
    });
    expect(html).not.toContain("Ya no se ofrecen");
    expect(html).toContain('aria-label="Cargando los servicios"');
  });

  test("a read that failed says so with a way to try again; it is not an empty list", () => {
    const html = render({
      coupon: view({ serviceIds: ["manual-therapies"] }),
      scope: { status: "failed" },
    });
    expect(html).toContain(
      "No se pudieron cargar los servicios y tratamientos.",
    );
    expect(html).toContain(">Reintentar<");
    // What the coupon names is still shown, so it can be seen and taken off.
    expect(html).toContain("Servicio manual-therapies");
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
    expect(html).toContain("solo con reservas confirmadas o completadas");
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
    expect(source).toContain("useUnsavedGuard(dirty && !submitting && !saved)");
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

  test("a save that may or may not have landed offers to reload (an edit) or to see the list (a creation)", () => {
    expect(source).toContain("window.location.reload()");
    expect(source).toContain('case "maybe"');
    expect(es.coupons.errors.timeout).toContain("recarga");
  });
});
